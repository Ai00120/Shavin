// Activity memory contract (P3-04 / CAL-08): a past day is rebuilt from the
// records the document already holds, the boundaries of the data (a cancelled
// event, a removed occurrence, a late completion, a soft delete) stay visible,
// every row points at its Event/Task/Note/Inbox source, and no second copy of
// the data — and no diagnostic log — is used as history.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildActivityMemory, activityRangeFor, activityDayFor,
  ACTIVITY_MARKER_KEYS, ACTIVITY_LIMITATIONS, ACTIVITY_MAX_DAYS, ACTIVITY_MAX_ENTRIES,
  ACTIVITY_DEFAULT_DAYS
} from '../src/ShavinCalendar.App/Web/js/core/activity.js';
import { normalizeEvent, normalizeTask } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { createInboxItem, confirmInboxKind, markInboxConverted, markInboxDeleted } from '../src/ShavinCalendar.App/Web/js/core/inbox.js';
import { jalaliDateKey, isoToJalali } from '../src/ShavinCalendar.App/Web/js/core/jalali.js';
import { addDaysToISO } from '../src/ShavinCalendar.App/Web/js/core/civil.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';
import { ALL_VIEWS, isPrimary, viewForShortcut } from '../src/ShavinCalendar.App/Web/js/core/view-nav.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const TZ = 'Asia/Tehran';
const NOW = '2026-12-16T09:00:00.000Z';

const event = (input) => normalizeEvent(
  { title: 'event', start: { tz: TZ, ...input.start }, ...input },
  { defaultTimeZone: TZ, now: NOW }
);
const task = (input) => normalizeTask(input, { now: NOW });
const noteKey = (iso) => {
  const { jy, jm, jd } = isoToJalali(iso);
  return jalaliDateKey(jy, jm, jd);
};
const build = (input) => buildActivityMemory({ timeZoneId: TZ, from: '2026-12-10', to: '2026-12-16', ...input });
const titlesOf = (model, date) => (model.days.find((day) => day.date === date)?.entries || []).map((entry) => entry.title);

test('a past day is rebuilt from the stored event, task, note and capture', () => {
  const meeting = event({ title: 'جلسه طراحی', start: { date: '2026-12-15', time: '09:00' }, durationMinutes: 60, category: 'work' });
  const deadline = task({ title: 'ارسال گزارش', dueDate: '2026-12-15', dueTime: '17:00' });
  const notes = { [noteKey('2026-12-15')]: 'تصمیم: نسخه اول تا پنجشنبه' };
  const capture = { ...createInboxItem({ rawText: 'ایده برای صفحه تاریخچه' }, { now: '2026-12-15T12:00:00.000Z' }) };

  const model = build({ events: [meeting], tasks: [deadline], notes, inbox: [capture] });
  assert.equal(model.range.days, 7);
  // Whole-day records come first, then the timed ones in clock order.
  assert.deepEqual(titlesOf(model, '2026-12-15'), ['تصمیم: نسخه اول تا پنجشنبه', 'ایده برای صفحه تاریخچه', 'جلسه طراحی', 'ارسال گزارش']);
  assert.deepEqual(
    model.days.find((day) => day.date === '2026-12-15').entries.map((entry) => entry.kind),
    ['note', 'inbox', 'event', 'task']
  );
  assert.equal(model.totals.entries, 4);
  assert.deepEqual(model.days.map((day) => day.date), ['2026-12-15'], 'a day with nothing recorded is not invented');
  assert.deepEqual(model.limitations, [...ACTIVITY_LIMITATIONS]);
});

test('the range is inclusive, ordered newest first and validated', () => {
  const inside = event({ title: 'در بازه', start: { date: '2026-12-10', time: '08:00' }, durationMinutes: 30 });
  const outside = event({ title: 'بیرون بازه', start: { date: '2026-12-09', time: '08:00' }, durationMinutes: 30 });
  const model = build({ events: [inside, outside] });
  assert.deepEqual(titlesOf(model, '2026-12-10'), ['در بازه']);
  assert.deepEqual(titlesOf(model, '2026-12-09'), [], 'the day before the range start is not included');

  assert.throws(() => buildActivityMemory({ from: '2026-12-16', to: '2026-12-10', timeZoneId: TZ }), /start is after its end/);
  assert.throws(() => buildActivityMemory({ from: '2026-12-16', to: 'not-a-date', timeZoneId: TZ }), /invalid/i);
  assert.throws(() => buildActivityMemory({ from: '2026-01-01', to: '2027-12-31', timeZoneId: TZ }), new RegExp(String(ACTIVITY_MAX_DAYS)));
  assert.throws(() => buildActivityMemory({ from: '2026-12-10', to: '2026-12-16', timeZoneId: 'Mars/Olympus' }), /Invalid time zone/);
});

test('a capture near midnight belongs to the day of the reference zone', () => {
  const capture = { id: 'inbox_zone', rawText: 'ثبت نیمه‌شب', state: 'open', createdAt: '2026-01-01T00:30:00.000Z', updatedAt: '2026-01-01T00:30:00.000Z' };
  const tehran = buildActivityMemory({
    inbox: [capture], from: '2025-12-30', to: '2026-01-02', timeZoneId: 'Asia/Tehran'
  });
  const losAngeles = buildActivityMemory({
    inbox: [capture], from: '2025-12-30', to: '2026-01-02', timeZoneId: 'America/Los_Angeles'
  });
  assert.deepEqual(tehran.days.map((day) => day.date), ['2026-01-01'], 'Tehran is already on the next day');
  assert.deepEqual(losAngeles.days.map((day) => day.date), ['2025-12-31'], 'Los Angeles is still on the previous day');
  assert.equal(activityDayFor('2026-01-01T00:30:00.000Z', 'Asia/Tehran'), '2026-01-01');
  assert.equal(activityDayFor('2026-01-01T00:30:00.000Z', 'America/Los_Angeles'), '2025-12-31');
});

test('a timed event keeps its own wall date whatever the reference zone is', () => {
  const late = event({ title: 'شیفت شب', start: { date: '2026-12-14', time: '23:30' }, durationMinutes: 60 });
  const tehran = build({ events: [late] });
  const utc = buildActivityMemory({ events: [late], from: '2026-12-10', to: '2026-12-16', timeZoneId: 'UTC' });
  // The event starts late on the 14th and crosses midnight, so it covers both
  // days; the start day is the same in every reference zone.
  assert.deepEqual(tehran.days.map((day) => day.date), ['2026-12-15', '2026-12-14']);
  assert.deepEqual(utc.days.map((day) => day.date), ['2026-12-15', '2026-12-14'], 'the stored wall date is not re-projected');
  const startDay = tehran.days.find((day) => day.date === '2026-12-14').entries[0];
  assert.equal(startDay.time, '23:30');
  assert.deepEqual(startDay.markers, ['continues']);
  assert.deepEqual(tehran.days.find((day) => day.date === '2026-12-15').entries[0].markers, ['started-before']);
});

test('a multi-day record covers every day and says where it starts and ends', () => {
  const trip = event({ title: 'سفر', allDay: true, start: { date: '2026-12-12' }, durationMinutes: 2880 });
  const model = build({ events: [trip] });
  assert.deepEqual(model.days.map((day) => day.date), ['2026-12-13', '2026-12-12']);
  assert.deepEqual(model.days[0].entries[0].markers, ['started-before']);
  assert.deepEqual(model.days[1].entries[0].markers, ['continues']);
});

test('a recurring series is expanded and its removals stay visible', () => {
  const series = event({
    title: 'تمرین', start: { date: '2026-12-10', time: '07:00' }, durationMinutes: 30,
    recurrence: { freq: 'DAILY', interval: 1 }
  });
  series.exdates = ['2026-12-12'];
  const model = build({ events: [series] });
  const dates = model.days.map((day) => day.date);
  assert.equal(dates.includes('2026-12-12'), true, 'the removed occurrence is still reported');
  assert.deepEqual(titlesOf(model, '2026-12-12'), ['تمرین']);
  assert.deepEqual(model.days.find((day) => day.date === '2026-12-12').entries[0].markers, ['occurrence-removed']);
  assert.deepEqual(model.days.find((day) => day.date === '2026-12-11').entries[0].markers, []);
  assert.equal(model.totals.removed, 1);
});

test('an edited occurrence and a cancelled event are marked, not hidden', () => {
  const series = event({
    title: 'جلسه هفتگی', start: { date: '2026-12-10', time: '10:00' }, durationMinutes: 60,
    recurrence: { freq: 'WEEKLY', interval: 1 }
  });
  series.overrides = [normalizeEvent({
    ...series, id: `${series.id}_override_2026-12-17`, uid: `${series.uid}_o`, recurrenceId: '2026-12-17',
    recurrence: null, overrides: [], start: { date: '2026-12-17', time: '11:00', tz: TZ }
  }, { defaultTimeZone: TZ, now: NOW })];
  const cancelled = event({ title: 'کنسل شد', start: { date: '2026-12-13', time: '12:00' }, durationMinutes: 30, status: 'cancelled' });

  const model = build({ events: [series, cancelled], to: '2026-12-17' });
  const edited = model.days.find((day) => day.date === '2026-12-17').entries.find((entry) => entry.kind === 'event');
  assert.deepEqual(edited.markers, ['occurrence-edited']);
  assert.equal(edited.time, '11:00', 'the override time is the one shown');

  const cancelledEntry = model.days.find((day) => day.date === '2026-12-13').entries[0];
  assert.deepEqual(cancelledEntry.markers, ['cancelled']);
  assert.equal(cancelledEntry.status, 'cancelled');
  assert.equal(model.totals.cancelled, 1);
});

test('a task lands on its due day, or on the day it was created when it has none', () => {
  const due = task({ title: 'با مهلت', dueDate: '2026-12-14', dueTime: '09:30' });
  const undated = task({ title: 'بدون مهلت', createdAt: '2026-12-13T08:00:00.000Z' });
  const model = build({ tasks: [due, undated] });
  assert.deepEqual(titlesOf(model, '2026-12-14'), ['با مهلت']);
  assert.equal(model.days.find((day) => day.date === '2026-12-14').entries[0].time, '09:30');
  const undatedEntry = model.days.find((day) => day.date === '2026-12-13').entries[0];
  assert.deepEqual(undatedEntry.markers, ['undated']);
  assert.equal(undatedEntry.time, null);
});

test('a task completed on a later day keeps that boundary', () => {
  const late = task({ title: 'دیر انجام شد', dueDate: '2026-12-11', done: true, completedAt: '2026-12-14T18:00:00.000Z' });
  const onTime = task({ title: 'به‌موقع انجام شد', dueDate: '2026-12-15', done: true, completedAt: '2026-12-15T10:00:00.000Z' });
  const model = build({ tasks: [late, onTime] });
  const lateEntry = model.days.find((day) => day.date === '2026-12-11').entries[0];
  assert.deepEqual(lateEntry.markers, ['done', 'completed-late']);
  assert.equal(lateEntry.completedDay, '2026-12-14');
  assert.deepEqual(model.days.find((day) => day.date === '2026-12-15').entries[0].markers, ['done']);
  assert.equal(model.totals.completed, 2);
});

test('a daily note is placed by its Jalali key and a damaged key never breaks the page', () => {
  const notes = {
    [noteKey('2026-12-15')]: 'خط اول\nخط دوم',
    [noteKey('2026-12-14')]: '   ',
    'not-a-key': 'نادیده'
  };
  const model = build({ notes });
  assert.deepEqual(model.days.map((day) => day.date), ['2026-12-15']);
  assert.equal(model.days[0].entries[0].title, 'خط اول');
  assert.equal(model.days[0].entries[0].preview, 'خط اول\nخط دوم');
  assert.equal(model.totals.notes, 1, 'an empty note is not an activity');
});

test('a deleted capture is a tombstone only when it is asked for, and undo removes it', () => {
  const open = createInboxItem({ rawText: 'کار ناتمام' }, { now: '2026-12-15T08:00:00.000Z' });
  const deleted = markInboxDeleted(open, { now: '2026-12-15T09:00:00.000Z' });

  const withoutDeleted = build({ inbox: [deleted] });
  assert.deepEqual(withoutDeleted.days, [], 'a soft-deleted item is not part of the default view');

  const withDeleted = build({ inbox: [deleted], includeDeleted: true });
  const tombstone = withDeleted.days[0].entries[0];
  assert.deepEqual(tombstone.markers, ['deleted']);
  assert.equal(tombstone.deletedDay, '2026-12-15');
  assert.equal(withDeleted.totals.deleted, 1);

  // Undo puts the record back to its editable state; the tombstone marker
  // disappears with it and only the draft marker is left.
  const undone = build({ inbox: [open], includeDeleted: true });
  assert.deepEqual(undone.days[0].entries[0].markers, ['draft']);
});

test('a converted capture points at the record it became', () => {
  const capture = createInboxItem({ rawText: 'زنگ به دکتر' }, { now: '2026-12-15T08:00:00.000Z' });
  const converted = markInboxConverted(confirmInboxKind(capture, 'task'), { type: 'task', id: 'task_1' }, { now: '2026-12-15T08:05:00.000Z' });
  const model = build({ inbox: [converted] });
  const entry = model.days[0].entries[0];
  assert.deepEqual(entry.markers, ['converted']);
  assert.deepEqual(entry.convertedTo, { type: 'task', id: 'task_1' });
  assert.deepEqual(entry.source, { kind: 'inbox', id: converted.id });
});

test('search reads the record text and never a stored copy', () => {
  const meeting = event({ title: 'جلسه بودجه', description: 'بررسی ارقام سه‌ماهه', start: { date: '2026-12-15', time: '09:00' }, durationMinutes: 30 });
  const other = event({ title: 'ناهار', start: { date: '2026-12-14', time: '13:00' }, durationMinutes: 30 });
  const notes = { [noteKey('2026-12-13')]: 'یادداشت درباره بودجه' };

  assert.deepEqual(titlesOf(build({ events: [meeting, other], notes }), '2026-12-15'), ['جلسه بودجه']);
  const byTitle = build({ events: [meeting, other], notes, query: 'بودجه' });
  assert.deepEqual(byTitle.days.map((day) => day.date), ['2026-12-15', '2026-12-13']);
  assert.equal(byTitle.totals.matched, 2);
  assert.equal(byTitle.totals.entries, 2);

  const byDescription = build({ events: [meeting, other], notes, query: 'ارقام' });
  assert.deepEqual(byDescription.days.map((day) => day.date), ['2026-12-15']);

  const byBody = build({ events: [meeting, other], notes, query: 'یادداشت' });
  assert.deepEqual(byBody.days.map((day) => day.date), ['2026-12-13']);

  const none = build({ events: [meeting, other], notes, query: 'چیزی که نیست' });
  assert.deepEqual(none.days, []);
  assert.equal(none.totals.entries, 0);
  assert.deepEqual(build({ events: [meeting], query: '   ' }).days.map((day) => day.date), ['2026-12-15'], 'a blank query is no query');
});

test('a very large history is capped, reported and keeps the newest days', () => {
  const events = [];
  for (let index = 0; index < 400; index += 1) {
    events.push(event({
      title: `رویداد ${index}`,
      start: { date: addDaysToISO('2026-01-01', index % 120), time: '10:00' },
      durationMinutes: 30
    }));
  }
  const model = buildActivityMemory({
    events, from: '2026-01-01', to: '2026-04-30', timeZoneId: TZ, maxEntries: 50
  });
  assert.equal(model.totals.truncated, true);
  assert.equal(model.totals.entries, 50);
  assert.equal(model.days.reduce((sum, day) => sum + day.entries.length, 0), 50);
  assert.equal(model.days[0].date > model.days[model.days.length - 1].date, true, 'newest first');

  const full = buildActivityMemory({ events, from: '2026-01-01', to: '2026-04-30', timeZoneId: TZ });
  assert.equal(full.totals.entries, 400);
  assert.equal(full.totals.truncated, false);
  assert.equal(full.totals.entries <= ACTIVITY_MAX_ENTRIES, true);
});

test('building the history writes nothing and copies no record', () => {
  const deepFreeze = (value) => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(deepFreeze);
      Object.freeze(value);
    }
    return value;
  };
  const meeting = event({ title: 'جلسه', start: { date: '2026-12-15', time: '09:00' }, durationMinutes: 60 });
  const deadline = task({ title: 'کار', dueDate: '2026-12-15' });
  const capture = createInboxItem({ rawText: 'ثبت' }, { now: '2026-12-15T08:00:00.000Z' });
  const input = deepFreeze({
    events: [meeting], tasks: [deadline], notes: { [noteKey('2026-12-15')]: 'یادداشت' }, inbox: [capture]
  });
  const before = JSON.stringify(input);

  const first = build(input);
  const second = build(input);

  assert.equal(JSON.stringify(input), before, 'the document is untouched');
  assert.deepEqual(first, second, 'the derivation is stable');
  for (const day of first.days) {
    for (const entry of day.entries) {
      assert.deepEqual(Object.keys(entry.source).sort(), ['id', 'kind'], 'a row carries a reference, not a copy');
      assert.equal(typeof entry.source.id, 'string');
      assert.equal(Object.values(entry).some((value) => value && typeof value === 'object' && 'createdAt' in value), false);
    }
  }
});

test('an empty document is a valid, empty history', () => {
  const model = buildActivityMemory({ from: '2026-12-10', to: '2026-12-16', timeZoneId: TZ });
  assert.deepEqual(model.days, []);
  assert.equal(model.totals.entries, 0);
  assert.deepEqual(model.limitations, [...ACTIVITY_LIMITATIONS]);
});

test('activityRangeFor builds an inclusive window that ends on the anchor', () => {
  assert.deepEqual(activityRangeFor('2026-12-16', 7), { from: '2026-12-10', to: '2026-12-16', days: 7 });
  assert.deepEqual(activityRangeFor('2026-12-16'), {
    from: addDaysToISO('2026-12-16', -(ACTIVITY_DEFAULT_DAYS - 1)), to: '2026-12-16', days: ACTIVITY_DEFAULT_DAYS
  });
  assert.equal(activityRangeFor('2026-12-16', 5000).days, ACTIVITY_MAX_DAYS);
  assert.equal(activityRangeFor('2026-12-16', 0).days, ACTIVITY_DEFAULT_DAYS);
  assert.throws(() => activityRangeFor('nope'), /invalid/);
});

test('every marker and limitation has a Persian and an English string', () => {
  const keys = [...Object.values(ACTIVITY_MARKER_KEYS)];
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
  assert.deepEqual(ACTIVITY_LIMITATIONS, ['hard-delete-not-recorded', 'note-edits-not-dated']);
  for (const key of ['activityTitle', 'activityIntro', 'activityQueryLabel', 'activityEmptyTitle', 'activityNoMatch',
    'activityShowDeleted', 'activityHideDeleted', 'activityOpenSource', 'activityBoundaryTitle', 'history',
    'activityKindEvent', 'activityKindTask', 'activityKindNote', 'activityKindInbox', 'activityNoSource',
    'activityDeletedAt', 'activityConvertedTo', 'activityRangeDays', 'activityCount', 'activityOlder', 'activityNewer']) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
});

test('the page is reachable, read-only, and never uses the diagnostic log', () => {
  const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
  const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  const viewsJs = read('src/ShavinCalendar.App/Web/js/ui/views.js');
  const coreJs = read('src/ShavinCalendar.App/Web/js/core/activity.js');
  const packageJson = read('package.json');

  // ADR-019: the supporting pages left the flat tab strip for the twin
  // button's grouped menu, and setView still accepts every modelled view.
  assert.ok(ALL_VIEWS.includes('history'), 'the model still declares the page');
  assert.equal(isPrimary('history'), false, 'the page is a supporting view, never a tab');
  assert.match(indexHtml, /id="viewMenu"/, 'the grouped menu holds the supporting pages');
  assert.match(appJs, /ALL_VIEWS\.includes\(mode\)/, 'setView accepts the mode');
  assert.match(appJs, /this\.viewMode === 'history'\) content = renderActivity\(this\)/);
  // The digits are the model's table now, so a shortcut cannot drift from the
  // page it opens (ADR-019).
  assert.match(appJs, /else if \(viewForShortcut\(event\.key\)\)/);
  assert.equal(viewForShortcut('8'), 'history', 'history keeps its digit');
  assert.match(viewsJs, /export function renderActivity\(state\)/);
  assert.match(viewsJs, /export function renderActivityResults\(state\)/);
  assert.match(packageJson, /"test:browser:activity": "node tests-js\/browser\/activity\.mjs"/);

  for (const source of [coreJs, viewsJs]) {
    assert.doesNotMatch(source, /innerHTML|outerHTML|document\.write|eval\(/);
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|localStorage|sessionStorage/);
    assert.doesNotMatch(source, /console\.(log|info|warn|error|debug)/, 'user content is never logged');
  }
  assert.doesNotMatch(coreJs, /from '\.\/storage\.js'/, 'the selector does not touch storage');
  assert.doesNotMatch(coreJs, /from '\.\.\/ui\//, 'the selector does not touch the UI');
  assert.match(coreJs, /from '\.\/recurrence\.js'/, 'occurrences come from the shared expander');
  // The page never writes: no save/persist path is reachable from the renderer.
  const activityView = viewsJs.slice(viewsJs.indexOf('export function renderActivity(state)'));
  assert.doesNotMatch(activityView, /persist\(|scheduleSave\(|saveEvent\(|saveTask\(/);
});
