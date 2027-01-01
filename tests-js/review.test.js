// Daily review and weekly planning contract (P5-06): the review is a query on
// the persisted document, a missing source is reported instead of drawn as an
// empty list, every row links back to the record it came from, and a move is a
// single confirmed write to that same record.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildReview, reviewRange, planTaskMove, reviewDayFor,
  REVIEW_PERIODS, REVIEW_SECTIONS, REVIEW_SECTION_LABEL_KEYS, REVIEW_EMPTY_KEYS,
  REVIEW_UNAVAILABLE_REASON_KEYS, REVIEW_LIMITATION_KEYS
} from '../src/ShavinCalendar.App/Web/js/core/review.js';
import { normalizeTask } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { jalaliDateKey, isoToJalali } from '../src/ShavinCalendar.App/Web/js/core/jalali.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';
import { ALL_VIEWS, isPrimary, viewForShortcut } from '../src/ShavinCalendar.App/Web/js/core/view-nav.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const TZ = 'Asia/Tehran';
const NOW = '2026-12-16T09:00:00.000Z'; // 12:30 on 2026-12-16 in Tehran

const task = (input) => normalizeTask(input, { now: NOW });
const noteKey = (iso) => {
  const { jy, jm, jd } = isoToJalali(iso);
  return jalaliDateKey(jy, jm, jd);
};
const review = (input = {}) => buildReview({
  period: 'day', anchorISO: '2026-12-16', now: NOW, timeZoneId: TZ,
  weekStartsOn: 6, ...input
});
const titles = (model, section) => model.sections[section].items.map((item) => item.title);
const ids = (model, section) => model.sections[section].items.map((item) => item.source.id);

function sampleData() {
  const completed = task({
    id: 'task_done', title: 'ارسال گزارش', status: 'done',
    completedAt: '2026-12-16T06:00:00.000Z', dueDate: '2026-12-16'
  });
  const overdue = task({ id: 'task_late', title: 'تماس با فروشنده', dueDate: '2026-12-14', priority: 'high' });
  const dueToday = task({ id: 'task_today', title: 'خرید نان', dueDate: '2026-12-16' });
  const waiting = task({ id: 'task_wait', title: 'تأیید قرارداد', waitingReason: 'منتظر پاسخ مشتری' });
  const blocked = task({ id: 'task_block', title: 'تحویل نهایی', dependsOn: ['task_today'] });
  return { tasks: [completed, overdue, dueToday, waiting, blocked], notes: {}, focus: { sessions: [], active: null } };
}

test('a day review snapshots completed, overdue, waiting, notes and focus from the data', () => {
  const data = sampleData();
  data.notes = { [noteKey('2026-12-16')]: 'تصمیم: نسخه اول امروز' };
  data.focus = {
    sessions: [{ id: 'focus_1', startedAt: '2026-12-16T05:00:00.000Z', endedAt: '2026-12-16T05:30:00.000Z', elapsedMs: 1_800_000, endReason: 'ended' }],
    active: null
  };
  const model = review(data);

  assert.equal(model.period, 'day');
  assert.deepEqual([model.range.from, model.range.to], ['2026-12-16', '2026-12-16']);
  assert.equal(model.range.days, 1);
  assert.deepEqual(titles(model, 'completed'), ['ارسال گزارش']);
  assert.deepEqual(titles(model, 'overdue'), ['تماس با فروشنده']);
  // A waiting task and a dependency-blocked task both live in the waiting
  // section; neither is duplicated into overdue.
  assert.deepEqual(titles(model, 'waiting').sort(), ['تأیید قرارداد', 'تحویل نهایی'].sort());
  assert.deepEqual(titles(model, 'notes'), ['تصمیم: نسخه اول امروز']);
  assert.equal(model.sections.focus.items.length, 1);
  assert.equal(model.sections.focus.totalMs, 1_800_000);
  assert.equal(model.totals.completed, 1);
  assert.equal(model.totals.overdue, 1);
  assert.equal(model.totals.waiting, 2);
  assert.equal(model.totals.notes, 1);
  assert.equal(model.totals.focusSessions, 1);
  assert.equal(model.totals.items, 6);
  assert.deepEqual(model.limitations, Object.keys(REVIEW_LIMITATION_KEYS));
});

test('every row links to its stored record and the task is never copied', () => {
  const data = sampleData();
  data.notes = { [noteKey('2026-12-16')]: 'یادداشت' };
  data.focus = { sessions: [{ id: 'focus_1', startedAt: '2026-12-16T05:00:00.000Z', endedAt: '2026-12-16T05:30:00.000Z', elapsedMs: 600_000 }], active: null };
  const model = review(data);

  assert.deepEqual(ids(model, 'completed'), ['task_done']);
  assert.deepEqual(ids(model, 'overdue'), ['task_late']);
  assert.ok(ids(model, 'waiting').includes('task_wait'));
  assert.deepEqual(model.sections.notes.items.map((item) => item.source.kind), ['note']);
  assert.deepEqual(model.sections.focus.items.map((item) => item.source.kind), ['focus']);
  for (const name of REVIEW_SECTIONS) {
    for (const item of model.sections[name].items) {
      assert.ok(item.source && item.source.kind && item.source.id, `${name} row has a source reference`);
    }
  }
  // The review rows are wrappers, not a second copy of the record: moving a task
  // rewrites the same id.
  const moved = planTaskMove({ task: data.tasks[1], nextDueDate: '2026-12-16', now: NOW });
  assert.equal(moved.ok, true);
  assert.equal(moved.task.id, data.tasks[1].id);
  assert.equal(moved.task.title, data.tasks[1].title);
  assert.equal(moved.task.dueDate, '2026-12-16');
  assert.deepEqual(moved.task.dueHistory, [{ from: '2026-12-14', to: '2026-12-16', at: NOW }]);
});

test('overdue is evaluated against the reference-zone day, not a fixed 24h', () => {
  const dueToday = task({ id: 'a', title: 'today', dueDate: '2026-12-16' });
  const dueYesterday = task({ id: 'b', title: 'yesterday', dueDate: '2026-12-15' });
  const model = review({ tasks: [dueToday, dueYesterday] });
  assert.deepEqual(titles(model, 'overdue'), ['yesterday'], 'a task due today is not overdue yet');

  // Just before local midnight in Tehran is still the previous day.
  assert.equal(reviewDayFor('2025-12-31T20:29:00.000Z', TZ), '2025-12-31');
  assert.equal(reviewDayFor('2025-12-31T20:30:00.000Z', TZ), '2026-01-01');

  const doneLate = task({
    id: 'c', title: 'done late', status: 'done',
    completedAt: '2026-01-01T00:10:00.000Z', dueDate: '2025-12-30'
  });
  const boundary = buildReview({
    period: 'day', anchorISO: '2026-01-01', now: '2026-01-01T09:00:00.000Z', timeZoneId: TZ,
    tasks: [doneLate], notes: {}, focus: { sessions: [], active: null }
  });
  assert.deepEqual(titles(boundary, 'completed'), ['done late'], 'the completion day is the wall day');
  assert.deepEqual(titles(boundary, 'overdue'), [], 'a completed task is never overdue');
});

test('a DST day is a 23 or 25 hour wall day, and the range reports it', () => {
  const spring = reviewRange({ period: 'day', anchorISO: '2026-03-08', timeZoneId: 'America/New_York' });
  assert.equal(spring.spanMs, 23 * 3600_000, 'spring forward');
  const fall = reviewRange({ period: 'day', anchorISO: '2026-11-01', timeZoneId: 'America/New_York' });
  assert.equal(fall.spanMs, 25 * 3600_000, 'fall back');
  const normal = reviewRange({ period: 'day', anchorISO: '2026-12-16', timeZoneId: 'America/New_York' });
  assert.equal(normal.spanMs, 24 * 3600_000);

  // The wall-day boundary on the DST day still separates the two local days.
  assert.equal(reviewDayFor('2026-03-09T03:30:00.000Z', 'America/New_York'), '2026-03-08');
  assert.equal(reviewDayFor('2026-03-09T04:30:00.000Z', 'America/New_York'), '2026-03-09');
});

test('the week range starts on the configured first day and always covers seven dates', () => {
  const saturday = reviewRange({ period: 'week', anchorISO: '2026-12-16', timeZoneId: TZ, weekStartsOn: 6 });
  assert.equal(saturday.from, '2026-12-12');
  assert.equal(saturday.to, '2026-12-18');
  assert.equal(saturday.days, 7);
  const monday = reviewRange({ period: 'week', anchorISO: '2026-12-16', timeZoneId: TZ, weekStartsOn: 1 });
  assert.equal(monday.from, '2026-12-14');
  assert.equal(monday.to, '2026-12-20');
  assert.throws(() => reviewRange({ period: 'month', anchorISO: '2026-12-16', timeZoneId: TZ }), /Unknown review period/);
  assert.throws(() => reviewRange({ period: 'day', anchorISO: 'nope', timeZoneId: TZ }), /invalid/);
  assert.throws(() => reviewRange({ period: 'day', anchorISO: '2026-12-16', timeZoneId: 'Mars/Olympus' }), /Invalid time zone/);
});

test('the weekly review collects the whole week and the focus live session', () => {
  const completedMon = task({ id: 'm', title: 'mon', status: 'done', completedAt: '2026-12-14T07:00:00.000Z' });
  const completedSun = task({ id: 's', title: 'sun', status: 'done', completedAt: '2026-12-13T07:00:00.000Z' });
  const focus = {
    sessions: [
      { id: 'f1', startedAt: '2026-12-15T06:00:00.000Z', endedAt: '2026-12-15T06:30:00.000Z', elapsedMs: 1_800_000 },
      { id: 'f0', startedAt: '2026-12-12T06:00:00.000Z', endedAt: '2026-12-12T06:10:00.000Z', elapsedMs: 600_000 }
    ],
    active: { id: 'f2', state: 'running', startedAt: '2026-12-16T09:00:00.000Z', accumulatedMs: 0, lastResumedAt: '2026-12-16T09:00:00.000Z' }
  };
  const model = buildReview({
    period: 'week', anchorISO: '2026-12-16', now: NOW, timeZoneId: TZ, weekStartsOn: 6,
    tasks: [completedMon, completedSun], notes: {}, focus
  });
  assert.deepEqual(titles(model, 'completed').sort(), ['mon', 'sun']);
  assert.equal(model.sections.focus.items.length, 3);
  assert.equal(model.sections.focus.items.find((item) => item.source.id === 'f2').live, true);
  assert.ok(model.sections.focus.totalMs >= 2_400_000);
});

test('a section whose source is missing says so instead of showing an empty list', () => {
  const none = buildReview({ period: 'day', anchorISO: '2026-12-16', now: NOW, timeZoneId: TZ });
  for (const name of REVIEW_SECTIONS) {
    assert.equal(none.sections[name].available, false, `${name} is unavailable`);
    assert.equal(none.sections[name].reason, 'no-source');
    assert.deepEqual(none.sections[name].items, []);
  }

  const onlyTasks = review({ tasks: [task({ id: 'x', title: 'x', dueDate: '2026-12-16' })] });
  assert.equal(onlyTasks.sections.completed.available, true);
  assert.equal(onlyTasks.sections.notes.available, false);
  assert.equal(onlyTasks.sections.focus.available, false);

  const emptyButPresent = review({ tasks: [], notes: {}, focus: { sessions: [], active: null } });
  for (const name of REVIEW_SECTIONS) {
    assert.equal(emptyButPresent.sections[name].available, true, `${name} is available`);
    assert.deepEqual(emptyButPresent.sections[name].items, []);
  }
});

test('a move is one record, refuses a closed task and never happens without a caller', () => {
  const open = task({ id: 'task_open', title: 'کار', dueDate: '2026-12-10' });
  const done = task({ id: 'task_done', title: 'تمام', status: 'done', completedAt: NOW, dueDate: '2026-12-10' });

  const ok = planTaskMove({ task: open, nextDueDate: '2026-12-18', now: NOW });
  assert.equal(ok.ok, true);
  assert.equal(ok.task.dueDate, '2026-12-18');
  assert.equal(ok.task.dueHistory.at(-1).from, '2026-12-10');
  assert.equal(ok.task.dueHistory.at(-1).to, '2026-12-18');

  assert.deepEqual(planTaskMove({ task: open, nextDueDate: '2026-12-10', now: NOW }), { ok: false, reason: 'unchanged' });
  assert.deepEqual(planTaskMove({ task: open, nextDueDate: 'bad', now: NOW }), { ok: false, reason: 'invalid-date' });
  assert.deepEqual(planTaskMove({ task: done, nextDueDate: '2026-12-18', now: NOW }), { ok: false, reason: 'closed-task' });
  assert.deepEqual(planTaskMove({ task: null, nextDueDate: '2026-12-18', now: NOW }), { ok: false, reason: 'missing-task' });
  // The helper is pure: the input task is untouched.
  assert.equal(open.dueDate, '2026-12-10');
});

test('both locales define every review string', () => {
  const keys = [
    'review', 'reviewTitle', 'reviewIntro', 'reviewPeriodDay', 'reviewPeriodWeek', 'reviewPeriodLabel',
    'reviewToday', 'reviewCurrentState', 'reviewPeriodScope', 'reviewPrev', 'reviewNext',
    'reviewSectionUnavailable', 'reviewOverdueDays', 'reviewDueDate', 'reviewWaitingBlocked',
    'reviewCount', 'reviewWaitingReason', 'reviewMove', 'reviewMovePickDate', 'reviewMoveConfirm', 'reviewMoveConfirmOk',
    'reviewMoved', 'reviewMoveUnchanged', 'reviewMoveReadOnly', 'reviewMoveUnavailable', 'reviewMoveClosed',
    'reviewOpenSource', 'reviewCompletedAt', 'reviewFocusTotal', 'reviewFocusSession', 'reviewFocusLive',
    'reviewUnplaced', 'reviewEmptyTitle', 'reviewEmptyBody',
    ...Object.values(REVIEW_SECTION_LABEL_KEYS),
    ...Object.values(REVIEW_EMPTY_KEYS),
    ...Object.values(REVIEW_UNAVAILABLE_REASON_KEYS),
    ...Object.values(REVIEW_LIMITATION_KEYS)
  ];
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
  assert.deepEqual(REVIEW_PERIODS, ['day', 'week']);
  assert.deepEqual(REVIEW_SECTIONS, ['completed', 'overdue', 'waiting', 'notes', 'focus']);
});

test('the page is reachable, read-only and never uses the diagnostic log', () => {
  const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
  const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  const viewsJs = read('src/ShavinCalendar.App/Web/js/ui/views.js');
  const coreJs = read('src/ShavinCalendar.App/Web/js/core/review.js');
  const packageJson = read('package.json');

  // ADR-019: the supporting pages left the flat tab strip for the twin
  // button's grouped menu, and setView still accepts every modelled view.
  assert.ok(ALL_VIEWS.includes('review'), 'the model still declares the page');
  assert.equal(isPrimary('review'), false, 'the page is a supporting view, never a tab');
  assert.match(indexHtml, /id="viewMenu"/, 'the grouped menu holds the supporting pages');
  assert.match(appJs, /ALL_VIEWS\.includes\(mode\)/, 'setView accepts the mode');
  assert.match(appJs, /this\.viewMode === 'review'\) content = renderReview\(this\)/);
  assert.match(viewsJs, /export function renderReview\(state\)/);
  assert.match(packageJson, /"test:browser:dayreview": "node tests-js\/browser\/review\.mjs"/);
  // The move path is gated by a confirmation dialog.
  assert.match(appJs, /async moveReviewTask\([\s\S]*?await openConfirm\(/);

  for (const source of [coreJs, viewsJs]) {
    assert.doesNotMatch(source, /innerHTML|outerHTML|document\.write|eval\(/);
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|localStorage|sessionStorage/);
    assert.doesNotMatch(source, /console\.(log|info|warn|error|debug)/, 'user content is never logged');
  }
  assert.doesNotMatch(coreJs, /from '\.\/storage\.js'/, 'the selector does not touch storage');
  assert.doesNotMatch(coreJs, /from '\.\.\/ui\//, 'the selector does not touch the UI');
  // The page never writes: no save path is reachable from the renderer.
  const reviewView = viewsJs.slice(viewsJs.indexOf('export function renderReview(state)'));
  assert.doesNotMatch(reviewView, /persist\(|scheduleSave\(|saveEvent\(|saveTask\(/);
});
