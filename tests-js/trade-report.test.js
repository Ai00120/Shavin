// Trade behaviour and adherence report (P6-05 / TRD-05): a pure aggregation
// over the trade records the user already wrote.  The tests pin the numbers a
// hand count gives for one fixture, the boundary between "no data" and a real
// 0 %, the empty period, the privacy of the record text and the absence of any
// advice field or advice string.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TRADE_FIELDS, TRADE_RULES_MAX,
  createTradeEntry, updateTradeEntry, approveTradePlan, skipTradePlan, recordTradeOutcome
} from '../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import {
  TRADE_REPORT_PERIODS, TRADE_REPORT_DEFAULT_PERIOD, TRADE_REPORT_LOW_SAMPLE,
  TRADE_REPORT_REPEAT_MIN, TRADE_REPORT_UNSPECIFIED_SESSION, TRADE_REPORT_METRIC_KEYS,
  TRADE_REPORT_DEFINITIONS, TRADE_REPORT_LIMITATION_KEYS, buildTradeReport
} from '../src/ShavinCalendar.App/Web/js/core/trade-report.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const NOW = '2026-12-16T09:00:00.000Z';
const TODAY = '2026-12-16';
const clone = (value) => JSON.parse(JSON.stringify(value));
const SOURCE = 'src/ShavinCalendar.App/Web/js/core/trade-report.js';

const R1 = { id: 'rule_trend', text: 'فقط با روند روزانه هم‌جهت می‌شوم' };
const R2 = { id: 'rule_risk', text: 'ریسک هر معامله بیش از یک درصد نباشد' };

function template(rules = []) {
  return { requiredFields: [...TRADE_FIELDS], checklist: [], rules };
}

function planned(date, sessionId, rules) {
  let entry = createTradeEntry({ date, sessionId, template: template(rules) }, { now: NOW });
  return updateTradeEntry(entry, {
    setup: `ستاپ ${date}`,
    rationale: `دلیل ${date}`,
    invalidation: `ابطال ${date}`,
    plannedRisk: { mode: 'percent', value: 1 },
    checklist: []
  }, { now: NOW });
}

function approved(date, { sessionId = null, rules = [], patch = null } = {}) {
  const entry = approveTradePlan(planned(date, sessionId, rules), { now: NOW });
  return patch ? recordTradeOutcome(entry, patch, { now: NOW }) : entry;
}

/**
 * Hand-counted fixture.  Eight approved plans, two abandoned plans and one
 * draft, all dated 2026-12-07 … 2026-12-16:
 *   adherence  full 2, partial 1, none 3, not recorded 2
 *   rules      r1 followed 1 / violated 2 / not completed 1
 *              r2 violated 1 / not reviewed 1
 */
function fixture() {
  return [
    approved('2026-12-16', {
      sessionId: 'nyse',
      rules: [R1, R2],
      patch: {
        adherence: 'full',
        outcome: 'win',
        pnl: { unit: 'percent', value: 2 },
        ruleReview: [
          { ruleId: 'rule_trend', status: 'followed', reason: '' },
          { ruleId: 'rule_risk', status: 'violated', reason: 'ریسک بیشتر شد' }
        ]
      }
    }),
    approved('2026-12-15', {
      sessionId: 'nyse',
      rules: [R1],
      patch: {
        adherence: 'full',
        outcome: 'loss',
        pnl: { unit: 'r', value: -1 },
        ruleReview: [{ ruleId: 'rule_trend', status: 'violated', reason: 'ورود زودهنگام' }]
      }
    }),
    approved('2026-12-14', {
      sessionId: 'lse',
      rules: [R1],
      patch: {
        adherence: 'partial',
        outcome: 'breakeven',
        ruleReview: [{ ruleId: 'rule_trend', status: 'not-completed', reason: '' }]
      }
    }),
    approved('2026-12-13', {
      rules: [R2],
      patch: { adherence: 'none', outcome: 'loss', pnl: { unit: 'amount', value: -50 } }
    }),
    approved('2026-12-12', {
      sessionId: 'nyse',
      rules: [R1],
      patch: { ruleReview: [{ ruleId: 'rule_trend', status: 'violated', reason: '' }] }
    }),
    approved('2026-12-11', { sessionId: 'lse' }),
    approved('2026-12-08', {
      sessionId: 'nyse',
      patch: { adherence: 'none', outcome: 'loss', pnl: { unit: 'percent', value: -3 } }
    }),
    approved('2026-12-07', {
      sessionId: 'nyse',
      patch: { adherence: 'none', outcome: 'win', pnl: { unit: 'pip', value: 12 } }
    }),
    skipTradePlan(planned('2026-12-10', 'nyse', []), { now: NOW }),
    skipTradePlan(planned('2026-12-09', null, []), { now: NOW }),
    createTradeEntry({ date: TODAY, template: template() }, { now: NOW })
  ];
}

const SESSIONS = [
  { id: 'nyse', label: 'بورس نیویورک' },
  { id: 'lse', label: 'بورس لندن' }
];

function report(overrides = {}) {
  return buildTradeReport({
    trades: fixture(), sessions: SESSIONS, now: NOW, timeZoneId: 'UTC', weekStartsOn: 6, ...overrides
  });
}

function keysDeep(value, out = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) keysDeep(item, out);
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      out.add(key);
      keysDeep(child, out);
    }
  }
  return out;
}

test('the report counts the fixture the way a hand count does', () => {
  const model = report();
  assert.equal(model.period, TRADE_REPORT_DEFAULT_PERIOD);
  assert.deepEqual(model.range, { from: null, to: null, days: null }, 'all time has no boundary');
  assert.equal(model.todayISO, TODAY);
  assert.equal(model.empty, false);
  assert.equal(model.noDecided, false);

  assert.deepEqual(model.sample, {
    total: 11,
    inRange: 11,
    draft: 1,
    approved: 8,
    skipped: 2,
    decided: 10,
    withOutcome: 7,
    withoutOutcome: 1,
    adherenceKnown: 6,
    adherenceUnknown: 2,
    invalidDate: 0
  });

  // 2 full of the 6 recorded trades; the 2 unrecorded trades are unknown, not
  // "not adherent", and the 2 abandoned plans are not in the denominator.
  assert.equal(model.rates.adherence.numerator, 2);
  assert.equal(model.rates.adherence.denominator, 6);
  assert.equal(model.rates.adherence.sampleSize, 6);
  assert.equal(model.rates.adherence.value, 1 / 3);
  assert.equal(model.rates.adherence.percent, 33.3);
  assert.equal(model.rates.adherence.state, 'ok');
  assert.equal(model.rates.adherence.unknown, 2);
  assert.deepEqual(model.adherenceBreakdown, { full: 2, partial: 1, none: 3 });

  assert.equal(model.rates.offPlan.numerator, 3);
  assert.equal(model.rates.offPlan.denominator, 6);
  assert.equal(model.rates.offPlan.percent, 50);
  assert.equal(model.rates.offPlan.unknown, 2);

  assert.deepEqual(model.ruleTotals, {
    followed: 1, violated: 3, notCompleted: 1, unreviewed: 1, reviewed: 5
  });
  assert.equal(model.rates.ruleAdherence.numerator, 1);
  assert.equal(model.rates.ruleAdherence.denominator, 5);
  assert.equal(model.rates.ruleAdherence.percent, 20);
  assert.equal(model.rates.ruleAdherence.unknown, 1, 'an unreviewed rule is not followed');

  assert.deepEqual(model.outcomes, {
    win: 2, loss: 3, breakeven: 1, notRecorded: 2, recorded: 6
  });
  assert.deepEqual(model.pnlUnits, { percent: 2, amount: 1, pip: 1, r: 1, none: 3 });
});

test('every metric names its numerator, its denominator and its sample size', () => {
  const model = report();
  for (const key of TRADE_REPORT_METRIC_KEYS) {
    const metric = model.rates[key];
    assert.equal(typeof metric.numerator, 'number', `${key} numerator`);
    assert.equal(typeof metric.denominator, 'number', `${key} denominator`);
    assert.equal(metric.sampleSize, metric.denominator, `${key} sample size is the denominator`);
    assert.equal(typeof metric.unknown, 'number', `${key} unknown`);
    assert.ok(['ok', 'low-sample', 'no-data'].includes(metric.state), `${key} state`);
    assert.ok(TRADE_REPORT_DEFINITIONS[key].numerator, `${key} has a numerator definition key`);
    assert.ok(TRADE_REPORT_DEFINITIONS[key].denominator, `${key} has a denominator definition key`);
  }
});

test('the weekday distribution is ordered from the week start and shares use the decided plans', () => {
  const model = report();
  const byWeekday = new Map(model.distributions.weekday.map((bucket) => [bucket.weekday, bucket]));
  // 2026-12-16 is Wednesday (3), 2026-12-13 is Sunday (0), 2026-12-12 Saturday (6).
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => byWeekday.get(weekday).count),
    [1, 2, 2, 2, 1, 1, 1]
  );
  assert.equal(byWeekday.get(3).approved, 1);
  assert.equal(byWeekday.get(3).skipped, 1);
  assert.equal(byWeekday.get(2).approved, 2);
  assert.deepEqual(
    model.distributions.weekday.map((bucket) => bucket.weekday),
    [6, 0, 1, 2, 3, 4, 5],
    'the list starts on Saturday (weekStartsOn = 6)'
  );
  const total = model.distributions.weekday.reduce((sum, bucket) => sum + bucket.count, 0);
  assert.equal(total, model.sample.decided, 'the denominator is every decided plan');
  assert.equal(model.distributions.weekday.find((bucket) => bucket.weekday === 3).share, 0.2);
});

test('the session distribution labels a known session and keeps an unknown one visible', () => {
  const model = report();
  assert.deepEqual(model.distributions.session.map((bucket) => [bucket.sessionId, bucket.count]), [
    ['nyse', 6], ['lse', 2], [TRADE_REPORT_UNSPECIFIED_SESSION, 2]
  ]);
  assert.equal(model.distributions.session[0].label, 'بورس نیویورک');
  assert.equal(model.distributions.session[0].known, true);
  assert.equal(model.distributions.session[2].label, null);
  assert.equal(model.distributions.session[2].known, false);
});

test('a repeated pattern is counted with its own denominator and threshold', () => {
  const model = report();
  const [r1, r2] = model.patterns.rules;
  assert.equal(r1.ruleId, 'rule_trend');
  assert.equal(r1.text, R1.text);
  assert.equal(r1.records, 4);
  assert.equal(r1.reviewed, 4);
  assert.equal(r1.violated, 2);
  assert.equal(r1.violationShare, 0.5);
  assert.equal(r1.repeated, true, 'two violations reach the repeat threshold');
  assert.equal(r2.ruleId, 'rule_risk');
  assert.equal(r2.unreviewed, 1);
  assert.equal(r2.reviewed, 1);
  assert.equal(r2.repeated, false);

  const nyse = model.patterns.offPlanSessions.find((row) => row.sessionId === 'nyse');
  assert.equal(nyse.recorded, 4);
  assert.equal(nyse.offPlan, 2);
  assert.equal(nyse.share, 0.5);
  assert.equal(nyse.repeated, true);
  assert.equal(model.patterns.offPlanSessions.find((row) => row.sessionId === 'lse').repeated, false);

  assert.equal(model.patterns.repeatedWeekdays.length, 3, 'three weekdays carry two plans');
  for (const bucket of model.patterns.repeatedWeekdays) {
    assert.equal(bucket.count >= TRADE_REPORT_REPEAT_MIN, true);
    assert.equal(bucket.repeated, true);
  }
});

test('the period filters on the plan date, inclusively, from the reference-zone today', () => {
  const trades = [
    approved(TODAY, { patch: { adherence: 'full' } }),
    approved('2026-11-17', { patch: { adherence: 'none' } }), // 29 days back
    approved('2026-11-16', { patch: { adherence: 'none' } }) // 30 days back
  ];
  const last30 = buildTradeReport({ trades, period: '30d', now: NOW, timeZoneId: 'UTC' });
  assert.deepEqual(last30.range, { from: '2026-11-17', to: TODAY, days: 30 });
  assert.equal(last30.sample.inRange, 2);
  assert.equal(last30.sample.total, 3);
  assert.equal(last30.rates.offPlan.numerator, 1);
  assert.equal(last30.rates.offPlan.denominator, 2);

  const last90 = buildTradeReport({ trades, period: '90d', now: NOW, timeZoneId: 'UTC' });
  assert.equal(last90.sample.inRange, 3);
  assert.equal(last90.rates.offPlan.denominator, 3);
  assert.equal(last90.rates.offPlan.state, 'low-sample', 'three records is a small sample');
});

test('a period without a trade reports no data instead of a misleading zero', () => {
  const model = buildTradeReport({
    trades: fixture(), period: '30d', now: '2027-06-01T09:00:00.000Z', timeZoneId: 'UTC'
  });
  assert.equal(model.empty, true);
  assert.equal(model.noDecided, true);
  assert.equal(model.sample.inRange, 0);
  assert.equal(model.sample.total, 11, 'the records still exist, they are just outside the period');
  for (const key of TRADE_REPORT_METRIC_KEYS) {
    const metric = model.rates[key];
    assert.equal(metric.denominator, 0, `${key} denominator`);
    assert.equal(metric.value, null, `${key} has no value`);
    assert.equal(metric.percent, null, `${key} renders no percentage`);
    assert.equal(metric.state, 'no-data', `${key} state`);
  }
  assert.deepEqual(model.distributions.weekday.map((bucket) => bucket.count), [0, 0, 0, 0, 0, 0, 0]);
  for (const bucket of model.distributions.weekday) assert.equal(bucket.share, null);
  assert.deepEqual(model.distributions.session, []);
  assert.deepEqual(model.patterns.rules, []);
  assert.deepEqual(model.patterns.offPlanSessions, []);
  assert.deepEqual(model.patterns.repeatedWeekdays, []);
  assert.equal(model.outcomes.recorded, 0);

  const empty = buildTradeReport({ trades: [], now: NOW, timeZoneId: 'UTC' });
  assert.equal(empty.empty, true);
  assert.equal(empty.sample.total, 0);
  assert.deepEqual(empty.limitations, Object.keys(TRADE_REPORT_LIMITATION_KEYS));
});

test('a real zero stays distinguishable from no data and from a small sample', () => {
  const zero = buildTradeReport({
    trades: [
      approved('2026-12-16', { patch: { adherence: 'full' } }),
      approved('2026-12-15', { patch: { adherence: 'full' } }),
      approved('2026-12-14', { patch: { adherence: 'full' } }),
      approved('2026-12-13', { patch: { adherence: 'full' } }),
      approved('2026-12-12', { patch: { adherence: 'full' } })
    ],
    now: NOW,
    timeZoneId: 'UTC'
  });
  assert.equal(zero.rates.offPlan.numerator, 0);
  assert.equal(zero.rates.offPlan.denominator, 5);
  assert.equal(zero.rates.offPlan.value, 0);
  assert.equal(zero.rates.offPlan.percent, 0);
  assert.equal(zero.rates.offPlan.state, 'ok', 'five records reach the low-sample boundary');
  assert.equal(zero.rates.offPlan.unknown, 0);

  const small = buildTradeReport({
    trades: [
      approved('2026-12-16', { patch: { adherence: 'full' } }),
      approved('2026-12-15', { patch: { adherence: 'partial' } }),
      approved('2026-12-14', { patch: { adherence: 'none' } }),
      approved('2026-12-13', { patch: { adherence: 'none' } })
    ],
    now: NOW,
    timeZoneId: 'UTC'
  });
  assert.equal(small.rates.offPlan.denominator, TRADE_REPORT_LOW_SAMPLE - 1);
  assert.equal(small.rates.offPlan.state, 'low-sample');
  assert.equal(small.rates.offPlan.percent, 50);
});

test('a draft is not a trade and never enters a rate', () => {
  const model = buildTradeReport({
    trades: [
      createTradeEntry({ date: TODAY, template: template() }, { now: NOW }),
      skipTradePlan(planned('2026-12-15', 'nyse', []), { now: NOW })
    ],
    now: NOW,
    timeZoneId: 'UTC'
  });
  assert.equal(model.sample.draft, 1);
  assert.equal(model.sample.decided, 1);
  assert.equal(model.rates.adherence.denominator, 0);
  assert.equal(model.rates.adherence.state, 'no-data');
  assert.equal(model.distributions.weekday.reduce((sum, bucket) => sum + bucket.count, 0), 1);
});

test('a damaged record is counted, not silently dropped', () => {
  const trades = [
    { ...approved(TODAY, { patch: { adherence: 'full' } }) },
    { id: 'trade_bad', state: 'approved', date: '2026-13-40' }
  ];
  const model = buildTradeReport({ trades, now: NOW, timeZoneId: 'UTC' });
  assert.equal(model.sample.invalidDate, 1);
  assert.equal(model.sample.inRange, 1);
  assert.equal(model.sample.approved, 1);
});

test('the report carries no free text of a plan and no advice field', () => {
  const secret = 'متن-حساس-یکتا';
  const entry = approved(TODAY, {
    rules: [R1],
    patch: {
      adherence: 'none',
      outcome: 'loss',
      exitReason: `${secret}-خروج`,
      lessons: `${secret}-درس`,
      ruleReview: [{ ruleId: 'rule_trend', status: 'violated', reason: `${secret}-دلیل` }]
    }
  });
  const trades = [{ ...entry, setup: `${secret}-ستاپ`, rationale: `${secret}-دلیل`, invalidation: `${secret}-ابطال` }];
  const model = buildTradeReport({ trades, now: NOW, timeZoneId: 'UTC' });
  const serialized = JSON.stringify(model);
  for (const text of ['setup', 'rationale', 'invalidation', 'exitReason', 'lessons', 'reason']) {
    assert.equal(serialized.includes(`${secret}-${text}`), false, `the ${text} text never reaches the report`);
  }
  assert.equal(serialized.includes(R1.text), true, 'the rule text is shown so the rule can be recognised');

  const keys = keysDeep(model);
  for (const forbidden of ['signal', 'recommendation', 'advice', 'side', 'direction', 'bestTime', 'forecast', 'prediction']) {
    assert.equal(keys.has(forbidden), false, `the report has no "${forbidden}" key`);
  }
});

test('the module is pure: no network, DOM, storage or logging path', () => {
  const source = fs.readFileSync(SOURCE, 'utf8');
  for (const forbidden of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'console.', 'document.', 'window.', 'innerHTML', 'eval(']) {
    assert.equal(source.includes(forbidden), false, `the report module never uses ${forbidden}`);
  }
});

test('building the report twice gives the same answer and never mutates the records', () => {
  const trades = fixture();
  const before = clone(trades);
  const first = buildTradeReport({ trades, sessions: SESSIONS, now: NOW, timeZoneId: 'UTC' });
  const second = buildTradeReport({ trades, sessions: SESSIONS, now: NOW, timeZoneId: 'UTC' });
  assert.deepEqual(first, second);
  assert.deepEqual(trades, before, 'the aggregation is read-only');
});

test('an unusable input is refused instead of guessed', () => {
  assert.throws(() => buildTradeReport({ trades: [], period: '7d' }), RangeError);
  assert.throws(() => buildTradeReport({ trades: [], now: NOW, timeZoneId: 'Mars/Olympus' }), RangeError);
  assert.throws(() => buildTradeReport({ trades: [], now: 'not-a-date' }), RangeError);
  assert.throws(() => buildTradeReport({ trades: [], period: 'x' }), RangeError);
  assert.deepEqual([...TRADE_REPORT_PERIODS], ['all', '30d', '90d', '365d']);
});

test('every definition and limitation string exists in both locales', () => {
  const keys = new Set();
  for (const definition of Object.values(TRADE_REPORT_DEFINITIONS)) {
    keys.add(definition.numerator);
    keys.add(definition.denominator);
  }
  for (const key of Object.values(TRADE_REPORT_LIMITATION_KEYS)) keys.add(key);
  for (const key of [
    'tradeReportTitle', 'tradeReportIntro', 'tradeReportPeriodLabel', 'tradeReportPeriodAll',
    'tradeReportPeriod30', 'tradeReportPeriod90', 'tradeReportPeriod365', 'tradeReportSampleLine',
    'tradeReportSampleDetail', 'tradeReportEmptyTitle', 'tradeReportEmptyBody', 'tradeReportDraftOnly',
    'tradeReportMetricAdherence', 'tradeReportMetricOffPlan', 'tradeReportMetricRule',
    'tradeReportNoData', 'tradeReportNoDataHint', 'tradeReportPercent', 'tradeReportFraction',
    'tradeReportSampleShort', 'tradeReportUnknown', 'tradeReportLowSample', 'tradeReportDefinitionsTitle',
    'tradeReportDistWeekday', 'tradeReportDistSession', 'tradeReportDistEmpty',
    'tradeReportPatternsTitle', 'tradeReportPatternsEmpty', 'tradeReportPatternRepeat',
    'tradeReportRepeatThreshold', 'tradeReportPatternRuleRow', 'tradeReportPatternSessionRow',
    'tradeReportPatternWeekdayRow', 'tradeReportOutcomesTitle', 'tradeReportOutcomeNotRecorded',
    'tradeReportPnlUnitsTitle', 'tradeReportPnlNone', 'tradeReportLimitsTitle'
  ]) keys.add(key);
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
});

test('no report string suggests a direction or a time to trade', () => {
  // The limitation text may mention a signal or a forecast only to deny it, so
  // the scan looks for a direction or a timing claim instead.
  const forbidden = ['خرید', 'فروش', 'بخر', 'بفروش', 'بهترین زمان', 'بهترین ساعت', 'buy', 'sell', 'best time', 'best hour'];
  for (const locale of ['fa', 'en']) {
    for (const [key, value] of Object.entries(STRINGS[locale])) {
      if (!key.startsWith('tradeReport')) continue;
      for (const term of forbidden) {
        assert.equal(String(value).toLowerCase().includes(term.toLowerCase()), false,
          `${locale}.${key} does not contain "${term}"`);
      }
    }
  }
});

test('the rule snapshot cap is still the journal cap, not a report cap', () => {
  const rules = Array.from({ length: TRADE_RULES_MAX + 5 }, (_, index) => ({
    id: `rule_${index}`, text: `قانون ${index}`
  }));
  const entry = approved(TODAY, { rules, patch: { ruleReview: [{ ruleId: 'rule_0', status: 'followed', reason: '' }] } });
  const model = buildTradeReport({ trades: [entry], now: NOW, timeZoneId: 'UTC' });
  assert.equal(entry.rules.length, TRADE_RULES_MAX, 'the journal already caps the snapshot');
  assert.equal(model.patterns.rules.length, TRADE_RULES_MAX);
  assert.equal(model.rates.ruleAdherence.denominator, 1);
  assert.equal(model.rates.ruleAdherence.unknown, TRADE_RULES_MAX - 1);
});
