// Personal cross-module report contract (P7-05 / RPT-01, CAL-08, TRD-05): a
// pure read-only query over the persisted document.  The tests pin a
// hand-counted golden aggregate, the day/week/month boundaries in a time zone
// (including DST), the difference between "no source", "empty period" and a
// real zero, the small-sample warning, the drill-down references, purity, the
// absence of any advice and the behaviour on a large document.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPersonalReport, reportRange, reportDayFor,
  REPORT_PERIODS, REPORT_DEFAULT_PERIOD, REPORT_METRIC_IDS, REPORT_METRIC_DEFINITIONS,
  REPORT_GROUPS, REPORT_GROUP_LABEL_KEYS, REPORT_SOURCE_LABEL_KEYS,
  REPORT_LIMITATION_KEYS, REPORT_LIMITATIONS, REPORT_LOW_SAMPLE, REPORT_DRILL_MAX,
  REPORT_METRIC_STATES
} from '../src/ShavinCalendar.App/Web/js/core/reports.js';
import { normalizeEvent, normalizeTask } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE = 'src/ShavinCalendar.App/Web/js/core/reports.js';
const TZ = 'Asia/Tehran';
const NOW = '2026-12-16T09:00:00.000Z'; // 12:30 on 2026-12-16 in Tehran
const ANCHOR = '2026-12-16';

const event = (input) => normalizeEvent({ timeZoneId: TZ, ...input }, { now: NOW });
const task = (input) => normalizeTask(input, { now: NOW });

function fixture() {
  const events = [
    event({ id: 'evt_timed', title: 'جلسه', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 }),
    event({ id: 'evt_allday', title: 'تعطیل', start: { date: '2026-12-16' }, allDay: true }),
    event({
      id: 'evt_series', title: 'یادآوری روزانه',
      start: { date: '2026-12-14', time: '08:00' }, durationMinutes: 30,
      recurrence: 'FREQ=DAILY;COUNT=3'
    }),
    event({ id: 'evt_cancelled', title: 'لغوشده', start: { date: '2026-12-16', time: '11:00' }, status: 'cancelled' }),
    event({ id: 'evt_outside', title: 'دیروز', start: { date: '2026-12-15', time: '10:00' } })
  ];
  const tasks = [
    task({ id: 'task_done', title: 'ارسال گزارش', status: 'done', completedAt: '2026-12-16T06:00:00.000Z', dueDate: '2026-12-16' }),
    task({ id: 'task_done_today', title: 'پاسخ ایمیل', status: 'done', completedAt: '2026-12-16T07:00:00.000Z', dueDate: '2026-12-16' }),
    task({ id: 'task_done_old', title: 'کار دیروز', status: 'done', completedAt: '2026-12-15T06:00:00.000Z', dueDate: '2026-12-15' }),
    task({ id: 'task_open_today', title: 'خرید نان', dueDate: '2026-12-16' }),
    task({ id: 'task_overdue', title: 'تماس با فروشنده', dueDate: '2026-12-14', priority: 'high' }),
    task({ id: 'task_open_nodate', title: 'ایده‌ی بی‌تاریخ' }),
    task({ id: 'task_cancelled', title: 'منتفی', status: 'cancelled', dueDate: '2026-12-16' })
  ];
  const focus = {
    sessions: [
      { id: 'focus_1', startedAt: '2026-12-16T05:00:00.000Z', endedAt: '2026-12-16T05:30:00.000Z', elapsedMs: 1_800_000, endReason: 'ended' },
      { id: 'focus_old', startedAt: '2026-12-15T05:00:00.000Z', endedAt: '2026-12-15T06:00:00.000Z', elapsedMs: 3_600_000, endReason: 'ended' }
    ],
    active: {
      id: 'focus_active', state: 'running', startedAt: '2026-12-16T08:00:00.000Z',
      lastResumedAt: '2026-12-16T08:00:00.000Z', accumulatedMs: 600_000
    }
  };
  const trades = [
    { id: 'trade_full', state: 'approved', date: '2026-12-16', postTrade: { adherence: 'full' } },
    { id: 'trade_partial', state: 'approved', date: '2026-12-16', postTrade: { adherence: 'partial' } },
    { id: 'trade_unknown', state: 'approved', date: '2026-12-16' },
    { id: 'trade_skipped', state: 'skipped', date: '2026-12-16' },
    { id: 'trade_draft', state: 'draft', date: '2026-12-16' },
    { id: 'trade_old', state: 'approved', date: '2026-12-15', postTrade: { adherence: 'full' } }
  ];
  return { events, tasks, focus, trades };
}

const report = (overrides = {}) => buildPersonalReport({
  period: 'day', anchorISO: ANCHOR, now: NOW, timeZoneId: TZ, weekStartsOn: 6,
  calendar: 'jalali', ...fixture(), ...overrides
});

test('the golden day aggregate matches a hand count', () => {
  const model = report();
  const m = model.metrics;

  // Plan: two timed occurrences and one all-day occurrence; the cancelled and
  // yesterday events are not in this day.
  assert.equal(m.events.value, 3);
  assert.equal(m.events.sampleSize, 3);
  assert.equal(m.events.state, 'ok');
  assert.equal(m.eventMinutes.value, 90, '60 + 30 timed minutes; all-day is excluded');
  assert.equal(m.eventMinutes.sampleSize, 2);
  assert.equal(m.busyDays.value, 1);

  // Work: two completions today, one task still open today, one overdue, one
  // open without a date and one cancelled (which is not work).
  assert.equal(m.tasksCompleted.value, 2);
  assert.equal(m.tasksOpen.value, 3);
  assert.equal(m.tasksOverdue.value, 1);
  assert.equal(m.taskCompletionRate.numerator, 2);
  assert.equal(m.taskCompletionRate.denominator, 3, 'due today: two done + one open');
  assert.equal(m.taskCompletionRate.percent, 66.7);
  assert.equal(m.taskCompletionRate.state, 'low-sample');

  // Focus: 30 closed minutes plus 70 live minutes (08:00Z → 09:00Z + 10).
  assert.equal(m.focusSessions.value, 2);
  assert.equal(m.focusMinutes.value, 100);

  // Trade: three approved + one skipped; the draft is not a decision.
  assert.equal(m.tradePlans.value, 4);
  assert.equal(m.tradeApproved.value, 3);
  assert.equal(m.tradeAdherence.numerator, 1);
  assert.equal(m.tradeAdherence.denominator, 2);
  assert.equal(m.tradeAdherence.unknown, 1);
  assert.equal(m.tradeAdherence.percent, 50);
  assert.equal(m.tradeAdherence.state, 'low-sample');
});

test('every metric names its definition, source, scope and period', () => {
  const model = report();
  assert.deepEqual(Object.keys(model.metrics).sort(), [...REPORT_METRIC_IDS].sort());
  for (const id of REPORT_METRIC_IDS) {
    const definition = REPORT_METRIC_DEFINITIONS[id];
    const metric = model.metrics[id];
    assert.ok(REPORT_GROUPS.includes(definition.group), `${id} has a group`);
    assert.ok(['events', 'tasks', 'focus', 'trades'].includes(definition.source), `${id} has a source`);
    assert.ok(['period', 'current'].includes(definition.scope), `${id} has a scope`);
    assert.ok(['count', 'minutes', 'percent'].includes(definition.unit), `${id} has a unit`);
    assert.equal(metric.id, id);
    assert.equal(metric.labelKey, definition.labelKey);
    assert.equal(metric.definitionKey, definition.definitionKey);
    assert.ok(REPORT_METRIC_STATES.includes(metric.state), `${id} has a known state`);
    if (definition.scope === 'period') {
      assert.deepEqual(metric.range, { from: '2026-12-16', to: '2026-12-16' });
    } else {
      assert.equal(metric.range, null, 'current-state metrics are not period-scoped');
    }
  }
  assert.deepEqual(model.groups.plan, ['events', 'eventMinutes', 'busyDays']);
  assert.deepEqual(model.groups.work, ['tasksCompleted', 'taskCompletionRate', 'tasksOpen', 'tasksOverdue']);
  assert.deepEqual(model.groups.focus, ['focusSessions', 'focusMinutes']);
  assert.deepEqual(model.groups.trade, ['tradePlans', 'tradeApproved', 'tradeAdherence']);
});

test('every metric drills back to the records it counted', () => {
  const data = fixture();
  const model = report();
  const ids = (metricId) => model.metrics[metricId].drill.map((item) => item.id);
  const known = new Set([
    ...data.events.map((entry) => entry.id),
    ...data.tasks.map((entry) => entry.id),
    ...data.focus.sessions.map((entry) => entry.id),
    data.focus.active.id,
    ...data.trades.map((entry) => entry.id)
  ]);

  for (const id of REPORT_METRIC_IDS) {
    const metric = model.metrics[id];
    assert.equal(metric.drillTotal, metric.drill.length, `${id} is not truncated here`);
    assert.equal(metric.drillTruncated, false);
    for (const item of metric.drill) {
      assert.ok(['event', 'task', 'focus', 'trade'].includes(item.kind), `${id} drill kind`);
      assert.ok(known.has(item.id), `${id} drill ${item.id} is a real record`);
    }
  }

  assert.deepEqual(ids('events').sort(), ['evt_allday', 'evt_series', 'evt_timed']);
  assert.deepEqual(ids('eventMinutes').sort(), ['evt_series', 'evt_timed']);
  assert.deepEqual(ids('tasksCompleted').sort(), ['task_done', 'task_done_today']);
  assert.deepEqual(ids('taskCompletionRate').sort(), ['task_done', 'task_done_today', 'task_open_today']);
  assert.deepEqual(ids('tasksOpen').sort(), ['task_open_nodate', 'task_open_today', 'task_overdue']);
  assert.deepEqual(ids('tasksOverdue'), ['task_overdue']);
  assert.deepEqual(ids('focusSessions').sort(), ['focus_1', 'focus_active']);
  assert.deepEqual(ids('tradePlans').sort(), ['trade_full', 'trade_partial', 'trade_skipped', 'trade_unknown']);
  assert.deepEqual(ids('tradeApproved').sort(), ['trade_full', 'trade_partial', 'trade_unknown']);
  assert.deepEqual(ids('tradeAdherence').sort(), ['trade_full', 'trade_partial']);
});

test('a trade drill carries a reference, never the plan free text', () => {
  const model = report();
  for (const item of model.metrics.tradePlans.drill) {
    assert.equal(item.title, '', 'no plan text is copied into the report');
    assert.equal(item.setup, undefined);
    assert.equal(item.rationale, undefined);
    assert.equal(item.invalidation, undefined);
  }
});

test('a missing source is reported, not drawn as zero', () => {
  const model = buildPersonalReport({
    period: 'day', anchorISO: ANCHOR, now: NOW, timeZoneId: TZ
  });
  for (const id of REPORT_METRIC_IDS) {
    const metric = model.metrics[id];
    assert.equal(metric.available, false, `${id} is unavailable`);
    assert.equal(metric.reason, 'no-source');
    assert.equal(metric.value, null, `${id} is not a zero`);
    assert.equal(metric.sampleSize, 0);
    assert.equal(metric.state, 'no-data');
    assert.equal(metric.drill.length, 0);
  }
});

test('an empty period is a real zero with an empty warning, not "no data"', () => {
  const model = buildPersonalReport({
    period: 'day', anchorISO: ANCHOR, now: NOW, timeZoneId: TZ,
    events: [], tasks: [], focus: { sessions: [], active: null }, trades: []
  });
  for (const id of REPORT_METRIC_IDS) {
    const metric = model.metrics[id];
    assert.equal(metric.available, true);
    if (metric.unit === 'percent') {
      assert.equal(metric.value, null, `${id} has no denominator`);
      assert.equal(metric.percent, null);
      assert.equal(metric.state, 'no-data');
    } else {
      assert.equal(metric.value, 0);
      assert.equal(metric.state, 'empty');
    }
  }
  assert.equal(model.metrics.events.state, 'empty');
  assert.equal(model.metrics.tasksCompleted.state, 'empty');
});

test('a real zero rate is distinguishable from no data and from a small sample', () => {
  const none = report({
    trades: [{ id: 't_none', state: 'approved', date: ANCHOR, postTrade: { adherence: 'none' } }]
  });
  assert.equal(none.metrics.tradeAdherence.value, 0);
  assert.equal(none.metrics.tradeAdherence.percent, 0);
  assert.equal(none.metrics.tradeAdherence.state, 'low-sample', 'one record is a small sample');

  const enough = report({
    trades: Array.from({ length: REPORT_LOW_SAMPLE }, (_, index) => ({
      id: `t_${index}`, state: 'approved', date: ANCHOR, postTrade: { adherence: 'full' }
    }))
  });
  assert.equal(enough.metrics.tradeAdherence.state, 'ok');
  assert.equal(enough.metrics.tradeAdherence.percent, 100);
});

test('a metric drill is capped and the remainder is reported', () => {
  const tasks = Array.from({ length: REPORT_DRILL_MAX + 50 }, (_, index) => task({
    id: `task_${index}`, title: `کار ${index}`
  }));
  const model = report({ tasks });
  assert.equal(model.metrics.tasksOpen.value, REPORT_DRILL_MAX + 50);
  assert.equal(model.metrics.tasksOpen.drill.length, REPORT_DRILL_MAX);
  assert.equal(model.metrics.tasksOpen.drillTotal, REPORT_DRILL_MAX + 50);
  assert.equal(model.metrics.tasksOpen.drillTruncated, true);
});

test('the week boundary follows the week start and keeps seven dates', () => {
  const saturday = reportRange({ period: 'week', anchorISO: ANCHOR, timeZoneId: TZ, weekStartsOn: 6 });
  assert.deepEqual([saturday.from, saturday.to, saturday.days], ['2026-12-12', '2026-12-18', 7]);
  assert.equal(saturday.spanMs, 7 * 86_400_000);

  const sunday = reportRange({ period: 'week', anchorISO: ANCHOR, timeZoneId: TZ, weekStartsOn: 0 });
  assert.deepEqual([sunday.from, sunday.to, sunday.days], ['2026-12-13', '2026-12-19', 7]);
});

test('the month boundary follows the active calendar', () => {
  const jalali = reportRange({ period: 'month', anchorISO: ANCHOR, timeZoneId: TZ, calendar: 'jalali' });
  assert.deepEqual([jalali.from, jalali.to, jalali.days], ['2026-11-22', '2026-12-21', 30]);
  const gregorian = reportRange({ period: 'month', anchorISO: ANCHOR, timeZoneId: TZ, calendar: 'gregorian' });
  assert.deepEqual([gregorian.from, gregorian.to, gregorian.days], ['2026-12-01', '2026-12-31', 31]);
});

test('a DST day is 23 or 25 hours, not a fixed 24', () => {
  const spring = reportRange({ period: 'day', anchorISO: '2026-03-08', timeZoneId: 'America/New_York' });
  assert.equal(spring.spanMs, 23 * 3_600_000);
  const fall = reportRange({ period: 'day', anchorISO: '2026-11-01', timeZoneId: 'America/New_York' });
  assert.equal(fall.spanMs, 25 * 3_600_000);

  const week = reportRange({
    period: 'week', anchorISO: '2026-03-08', timeZoneId: 'America/New_York', weekStartsOn: 0
  });
  assert.deepEqual([week.from, week.to, week.days], ['2026-03-08', '2026-03-14', 7]);
  assert.equal(week.spanMs, 167 * 3_600_000, 'the week is seven dates but 167 hours');

  const month = reportRange({
    period: 'month', anchorISO: '2026-03-15', timeZoneId: 'America/New_York', calendar: 'gregorian'
  });
  assert.equal(month.spanMs, (31 * 24 - 1) * 3_600_000);
});

test('a completion is attributed to its reference-zone day', () => {
  assert.equal(reportDayFor('2026-12-16T23:59:00.000Z', 'Asia/Tehran'), '2026-12-17');
  assert.equal(reportDayFor('2026-12-16T20:29:00.000Z', 'Asia/Tehran'), '2026-12-16');
  assert.equal(reportDayFor('not-a-date', 'Asia/Tehran'), null);
});

test('the module is pure: no network, DOM, storage or logging path', () => {
  const source = fs.readFileSync(path.join(ROOT, SOURCE), 'utf8');
  for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'console.', 'document.', 'window.', 'innerHTML', 'eval(', 'http://', 'https://']) {
    assert.equal(source.includes(forbidden), false, `${SOURCE} does not use ${forbidden}`);
  }
  const imports = [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1]);
  for (const specifier of imports) {
    assert.equal(/storage|ui\/|network|api/.test(specifier), false, `no side-effecting import: ${specifier}`);
  }
});

test('the output has no prediction, recommendation or advice field', () => {
  const model = report();
  const forbidden = /signal|recommend|forecast|direction|besttime|best-time|side|advice/i;
  const walk = (value, trail) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${trail}[${index}]`));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        assert.equal(forbidden.test(key), false, `unexpected field ${trail}.${key}`);
        walk(child, `${trail}.${key}`);
      }
    }
  };
  walk(model, 'report');
  assert.ok(model.limitations.includes('no-forecast'));
  assert.deepEqual(model.limitations, REPORT_LIMITATIONS);
});

test('no report string suggests a direction or a time to act', () => {
  const forbidden = ['خرید', 'فروش', 'بخر', 'بفروش', 'بهترین زمان', 'بهترین ساعت', 'buy', 'sell', 'best time', 'best hour'];
  for (const locale of ['fa', 'en']) {
    for (const [key, value] of Object.entries(STRINGS[locale])) {
      if (!key.startsWith('report')) continue;
      for (const term of forbidden) {
        assert.equal(String(value).toLowerCase().includes(term.toLowerCase()), false,
          `${locale}.${key} does not contain "${term}"`);
      }
    }
  }
});

test('every report string exists in both locales', () => {
  const keys = new Set([
    'reports', 'reportsTitle', 'reportsIntro', 'reportPeriodLabel', 'reportPeriodDay',
    'reportPeriodWeek', 'reportPeriodMonth', 'reportPrev', 'reportNext', 'reportToday',
    'reportSummary', 'reportSourceLabel', 'reportScopePeriod', 'reportScopeCurrent',
    'reportSample', 'reportStateEmpty', 'reportStateLowSample', 'reportStateNoData',
    'reportSourceMissing', 'reportDrillShow', 'reportDrillHide', 'reportDrillEmpty',
    'reportDrillCount', 'reportDrillTruncated', 'reportOpenSource', 'reportRowEvent',
    'reportRowTask', 'reportRowFocus', 'reportRowTrade', 'reportTradeApprovedState',
    'reportTradeSkippedState', 'reportTradeUnknown', 'reportLimitsTitle',
    'reportUnitCount', 'reportUnitMinutes', 'reportUnitPercent'
  ]);
  for (const key of Object.values(REPORT_GROUP_LABEL_KEYS)) keys.add(key);
  for (const key of Object.values(REPORT_SOURCE_LABEL_KEYS)) keys.add(key);
  for (const key of Object.values(REPORT_LIMITATION_KEYS)) keys.add(key);
  for (const definition of Object.values(REPORT_METRIC_DEFINITIONS)) {
    keys.add(definition.labelKey);
    keys.add(definition.definitionKey);
    if (definition.numeratorKey) keys.add(definition.numeratorKey);
    if (definition.denominatorKey) keys.add(definition.denominatorKey);
  }
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
    assert.ok(STRINGS.fa[key].length > 0 && STRINGS.en[key].length > 0, `${key} is not empty`);
  }
});

test('building the report twice gives the same answer and never mutates the data', () => {
  const data = fixture();
  const before = JSON.stringify(data);
  const first = report();
  const second = report();
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(data), before, 'the source records are untouched');
});

test('an unusable input is refused instead of guessed', () => {
  assert.throws(() => reportRange({ period: 'quarter', anchorISO: ANCHOR, timeZoneId: TZ }), RangeError);
  assert.throws(() => reportRange({ period: 'day', anchorISO: '16-12-2026', timeZoneId: TZ }), RangeError);
  assert.throws(() => reportRange({ period: 'day', anchorISO: ANCHOR, timeZoneId: 'Mars/Olympus' }), RangeError);
  assert.throws(() => buildPersonalReport({ period: 'day', anchorISO: ANCHOR, now: 'nope', timeZoneId: TZ }), RangeError);
  assert.equal(REPORT_DEFAULT_PERIOD, 'day');
  assert.deepEqual([...REPORT_PERIODS], ['day', 'week', 'month']);
});

test('a large document stays fast and correct', () => {
  const events = [];
  for (let index = 0; index < 2000; index += 1) {
    const day = String((index % 28) + 1).padStart(2, '0');
    events.push({
      id: `evt_${index}`,
      title: `رویداد ${index}`,
      start: { date: `2026-12-${day}`, time: '09:00', tz: TZ },
      allDay: false,
      durationMinutes: 60,
      status: 'confirmed'
    });
  }
  const started = Date.now();
  const model = buildPersonalReport({
    period: 'month', anchorISO: ANCHOR, now: NOW, timeZoneId: TZ,
    calendar: 'gregorian', events, tasks: [], focus: { sessions: [], active: null }, trades: []
  });
  const elapsed = Date.now() - started;
  assert.equal(model.metrics.events.value, 2000);
  assert.equal(model.metrics.eventMinutes.value, 2000 * 60);
  assert.equal(model.metrics.busyDays.value, 28);
  assert.ok(elapsed < 5000, `a month over 2000 events built in ${elapsed} ms`);
});
