// "Now & Next" contract (CAL-05): what is running now, the next event and the
// next important task, each with an explainable reason, plus the boundary cases
// the page must not get wrong: exact start/end instants, overnight events,
// all-day values, cancelled events, done tasks, an empty document and DST.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  selectNowNext, describeDistance, REASON_KEYS, PRIORITY_ORDER,
  NOW_NEXT_HORIZON_DAYS, DATE_ONLY_DUE_TIME
} from '../src/ShavinCalendar.App/Web/js/core/now-next.js';
import { normalizeEvent, normalizeTask } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { expandOccurrences } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';
import { ALL_VIEWS, isPrimary, viewForShortcut, viewLabelKey } from '../src/ShavinCalendar.App/Web/js/core/view-nav.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const TZ = 'Asia/Tehran';
const RANGE = ['2026-12-01', '2027-02-28'];

const event = (input) => normalizeEvent(
  { title: 'event', start: { tz: TZ, ...input.start }, ...input },
  { defaultTimeZone: TZ, now: '2026-12-01T00:00:00.000Z' }
);
const task = (input) => normalizeTask(input, { now: '2026-12-01T00:00:00.000Z' });
const occurrences = (...events) => events.flatMap((item) => expandOccurrences(item, RANGE[0], RANGE[1])
  .map((occurrence) => ({ event: item, occurrence })));
const at = (iso) => new Date(iso);
const select = (options) => selectNowNext({ timeZoneId: TZ, ...options });

test('a running event is "now" and the soonest later start is "next"', () => {
  const meeting = event({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const later = event({ title: 'ناهار', start: { date: '2026-12-16', time: '13:00' }, durationMinutes: 30 });
  const model = select({ occurrences: occurrences(meeting, later), now: at('2026-12-16T06:00:00.000Z') });

  assert.equal(model.currentEvents.length, 1);
  assert.equal(model.currentEvents[0].event.title, 'جلسه');
  assert.equal(model.currentEvents[0].minutesLeft, 30);
  assert.deepEqual(model.currentEvents[0].reason, ['in-progress']);
  assert.equal(model.nextEvent.event.title, 'ناهار');
  assert.equal(model.nextEvent.minutesUntil, 210);
  assert.deepEqual(model.nextEvent.reason, ['soonest-start']);
  assert.equal(model.now.date, '2026-12-16');
  assert.equal(model.now.time, '09:30');
  assert.equal(model.now.timeZoneId, TZ);
});

test('the start instant is inside the window and the end instant is outside it', () => {
  const meeting = event({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });

  const atStart = select({ occurrences: occurrences(meeting), now: at('2026-12-16T05:30:00.000Z') });
  assert.equal(atStart.currentEvents.length, 1, 'an event is current at its own start minute');
  assert.equal(atStart.currentEvents[0].minutesLeft, 60);

  const atEnd = select({ occurrences: occurrences(meeting), now: at('2026-12-16T06:30:00.000Z') });
  assert.deepEqual(atEnd.currentEvents, [], 'an event is no longer current at its end instant');
  assert.equal(atEnd.nextEvent, null, 'an event that already ended is not the next one');
});

test('an overnight event is still current after midnight in its own zone', () => {
  const overnight = event({ title: 'شیفت شب', start: { date: '2026-12-16', time: '23:00' }, durationMinutes: 120 });
  const [entry] = occurrences(overnight);
  assert.equal(entry.occurrence.endDate, '2026-12-17', 'the occurrence ends on the following date');

  // 2026-12-16T21:00Z is 00:30 on the 17th in Tehran.
  const model = select({ occurrences: occurrences(overnight), now: at('2026-12-16T21:00:00.000Z') });
  assert.equal(model.now.date, '2026-12-17');
  assert.equal(model.currentEvents.length, 1);
  assert.equal(model.currentEvents[0].minutesLeft, 30);
  assert.equal(model.nextEvent, null);
});

test('all-day values use date-only days in the reference zone', () => {
  const today = event({ title: 'سفر', allDay: true, start: { date: '2026-12-16' }, durationMinutes: 1440 });
  const tomorrow = event({ title: 'تعطیل رسمی', allDay: true, start: { date: '2026-12-17' }, durationMinutes: 1440 });
  const model = select({ occurrences: occurrences(today, tomorrow), now: at('2026-12-16T06:00:00.000Z') });

  assert.deepEqual(model.currentEvents.map((entry) => entry.event.title), ['سفر']);
  assert.equal(model.nextEvent.event.title, 'تعطیل رسمی');
  // Local midnight of the 17th in Tehran (UTC+03:30) is 20:30Z on the 16th.
  assert.equal(model.nextEvent.minutesUntil, 870);
  assert.equal(model.nextEvent.occurrence.allDay, true);
});

test('a multi-day all-day event stays current on every day it covers', () => {
  const trip = event({ title: 'سفر', allDay: true, start: { date: '2026-12-15' }, durationMinutes: 3 * 1440 });
  const model = select({ occurrences: occurrences(trip), now: at('2026-12-17T06:00:00.000Z') });
  assert.equal(model.currentEvents.length, 1, 'the middle day of the range is covered');
  assert.equal(model.currentEvents[0].occurrence.date, '2026-12-15');
});

test('cancelled events never appear, in either card', () => {
  const cancelled = event({
    title: 'لغو شده', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60, status: 'cancelled'
  });
  const cancelledLater = event({
    title: 'لغو شده بعدی', start: { date: '2026-12-16', time: '15:00' }, durationMinutes: 60, status: 'cancelled'
  });
  const model = select({ occurrences: occurrences(cancelled, cancelledLater), now: at('2026-12-16T06:00:00.000Z') });
  assert.deepEqual(model.currentEvents, []);
  assert.equal(model.nextEvent, null);
});

test('tentative events are kept; the editor shows their status', () => {
  const tentative = event({
    title: 'احتمالی', start: { date: '2026-12-16', time: '11:00' }, durationMinutes: 60, status: 'tentative'
  });
  const model = select({ occurrences: occurrences(tentative), now: at('2026-12-16T06:00:00.000Z') });
  assert.equal(model.nextEvent.event.status, 'tentative');
});

test('a high-priority next event says so in its reasons', () => {
  const urgent = event({
    title: 'مهلت مالیات', start: { date: '2026-12-16', time: '12:00' }, durationMinutes: 30, priority: 'urgent'
  });
  const model = select({ occurrences: occurrences(urgent), now: at('2026-12-16T06:00:00.000Z') });
  assert.deepEqual(model.nextEvent.reason, ['soonest-start', 'high-priority']);
});

test('overdue open tasks win over a nearer normal deadline', () => {
  const overdue = task({ title: 'عقب‌افتاده', dueDate: '2026-12-15', priority: 'low' });
  const soon = task({ title: 'امروز', dueDate: '2026-12-16', priority: 'urgent' });
  const model = select({ tasks: [soon, overdue], now: at('2026-12-16T06:00:00.000Z') });

  assert.equal(model.nextTask.task.title, 'عقب‌افتاده');
  assert.equal(model.nextTask.overdue, true);
  assert.ok(model.nextTask.minutesUntil < 0);
  assert.ok(model.nextTask.reason.includes('overdue'));
  assert.equal(model.nextTask.dueAtISO, '2026-12-15T20:29:00.000Z', `${DATE_ONLY_DUE_TIME} local end of day`);
});

test('without an overdue task the highest priority wins, then the earliest deadline', () => {
  const high = task({ title: 'مهم', dueDate: '2026-12-20', priority: 'high' });
  const normal = task({ title: 'زودتر', dueDate: '2026-12-17', priority: 'normal' });
  const top = select({ tasks: [normal, high], now: at('2026-12-16T06:00:00.000Z') });
  assert.equal(top.nextTask.task.title, 'مهم');
  assert.ok(top.nextTask.reason.includes('top-priority'));
  assert.ok(!top.nextTask.reason.includes('next-deadline'), 'a later deadline is not the nearest one');

  const sameRankA = task({ title: 'ب', dueDate: '2026-12-18', priority: 'normal' });
  const sameRankB = task({ title: 'الف', dueDate: '2026-12-17', priority: 'normal' });
  const tie = select({ tasks: [sameRankA, sameRankB], now: at('2026-12-16T06:00:00.000Z') });
  assert.equal(tie.nextTask.task.title, 'الف');
  assert.deepEqual(tie.nextTask.reason, ['next-deadline']);
});

test('done and undated tasks are not candidates; a task due today is not overdue yet', () => {
  const done = task({ title: 'انجام شد', dueDate: '2026-12-16', done: true });
  const undated = task({ title: 'بدون مهلت', priority: 'urgent' });
  const today = task({ title: 'امروز', dueDate: '2026-12-16' });

  const onlyDone = select({ tasks: [done, undated], now: at('2026-12-16T06:00:00.000Z') });
  assert.equal(onlyDone.nextTask, null);
  assert.equal(onlyDone.openTaskCount, 1, 'the undated task is open but has no distance to report');

  const model = select({ tasks: [done, undated, today], now: at('2026-12-16T06:00:00.000Z') });
  assert.equal(model.nextTask.task.title, 'امروز');
  assert.equal(model.nextTask.overdue, false);
  assert.deepEqual(model.nextTask.reason, ['next-deadline']);
});

test('an empty document produces empty cards instead of errors', () => {
  const model = select({ now: at('2026-12-16T06:00:00.000Z') });
  assert.deepEqual(model.currentEvents, []);
  assert.equal(model.nextEvent, null);
  assert.equal(model.nextTask, null);
  assert.equal(model.openTaskCount, 0);
  assert.equal(model.horizonDays, NOW_NEXT_HORIZON_DAYS);
});

test('the same instant is reported in the reference zone', () => {
  // A timed occurrence keeps its own zone, so both references agree that it is
  // running; only the displayed wall clock differs.
  const evening = event({ title: 'شب', start: { date: '2026-12-16', time: '23:30' }, durationMinutes: 30 });
  const instant = at('2026-12-16T20:00:00.000Z');
  const tehran = select({ occurrences: occurrences(evening), now: instant });
  const utc = selectNowNext({ occurrences: occurrences(evening), now: instant, timeZoneId: 'UTC' });

  assert.equal(tehran.now.date, '2026-12-16');
  assert.equal(tehran.now.time, '23:30');
  assert.equal(tehran.currentEvents.length, 1);
  assert.equal(utc.now.time, '20:00');
  assert.equal(utc.currentEvents.length, 1, 'the timed event keeps its own zone');

  // An all-day value is date-only, so the reference zone decides which day it
  // covers: 20:45Z is still the 16th in UTC but already the 17th in Tehran.
  const allDay = event({ title: 'سفر', allDay: true, start: { date: '2026-12-16' }, durationMinutes: 1440 });
  const late = at('2026-12-16T20:45:00.000Z');
  const tehranLate = select({ occurrences: occurrences(allDay), now: late });
  const utcLate = selectNowNext({ occurrences: occurrences(allDay), now: late, timeZoneId: 'UTC' });

  assert.equal(tehranLate.now.date, '2026-12-17');
  assert.equal(tehranLate.now.time, '00:15');
  assert.deepEqual(tehranLate.currentEvents, [], 'the Tehran day has already turned over');
  assert.equal(utcLate.now.date, '2026-12-16');
  assert.equal(utcLate.currentEvents.length, 1, 'in UTC the same day is still running');
});

test('a DST gap is resolved by the shared zone helper, not by a hidden guess', () => {
  const gapEvent = normalizeEvent({
    title: 'نشست', start: { date: '2026-03-29', time: '02:30', tz: 'Europe/Berlin' }, durationMinutes: 60
  }, { defaultTimeZone: 'Europe/Berlin' });
  const model = selectNowNext({
    occurrences: occurrences(gapEvent),
    now: at('2026-03-29T00:00:00.000Z'),
    timeZoneId: 'Europe/Berlin'
  });
  assert.equal(model.nextEvent.event.title, 'نشست');
  // The wall time does not exist; wallTimeToInstant moves it to 03:30 CEST.
  assert.equal(model.nextEvent.minutesUntil, 90);
});

test('invalid input is rejected instead of guessed', () => {
  assert.throws(() => selectNowNext({ now: new Date('nope'), timeZoneId: TZ }), RangeError);
  assert.throws(() => selectNowNext({ now: new Date(), timeZoneId: 'Mars/Olympus' }), RangeError);
});

test('selecting never mutates the document it reads', () => {
  const meeting = event({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const list = occurrences(meeting);
  const tasks = [task({ title: 'کار', dueDate: '2026-12-16', priority: 'high' })];
  const deepFreeze = (value) => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) deepFreeze(child);
      Object.freeze(value);
    }
    return value;
  };
  deepFreeze(list);
  deepFreeze(tasks);
  const model = select({ occurrences: list, tasks, now: at('2026-12-16T06:00:00.000Z') });
  assert.equal(model.currentEvents.length, 1);
  assert.equal(model.nextTask.task.title, 'کار');
  assert.equal(meeting.updatedAt, '2026-12-01T00:00:00.000Z', 'the event object is untouched');
});

test('distance formatting covers now, minutes, hours, days and the past', () => {
  assert.deepEqual(describeDistance(0), { direction: 'now', parts: [] });
  assert.deepEqual(describeDistance(0.4), { direction: 'now', parts: [] });
  assert.deepEqual(describeDistance(45), { direction: 'in', parts: [{ unit: 'minute', value: 45 }] });
  assert.deepEqual(describeDistance(90), { direction: 'in', parts: [{ unit: 'hour', value: 1 }, { unit: 'minute', value: 30 }] });
  assert.deepEqual(describeDistance(120), { direction: 'in', parts: [{ unit: 'hour', value: 2 }] });
  assert.deepEqual(describeDistance(1500), { direction: 'in', parts: [{ unit: 'day', value: 1 }, { unit: 'hour', value: 1 }] });
  assert.deepEqual(describeDistance(-30), { direction: 'ago', parts: [{ unit: 'minute', value: 30 }] });
  assert.deepEqual(describeDistance(-2880), { direction: 'ago', parts: [{ unit: 'day', value: 2 }] });
});

test('every emitted reason code has a UI string', () => {
  const codes = new Set(Object.keys(REASON_KEYS));
  const urgent = event({ title: 'x', start: { date: '2026-12-16', time: '12:00' }, durationMinutes: 30, priority: 'urgent' });
  const running = event({ title: 'y', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const model = select({
    occurrences: occurrences(urgent, running),
    tasks: [task({ title: 't', dueDate: '2026-12-15', priority: 'high' })],
    now: at('2026-12-16T06:00:00.000Z')
  });
  const emitted = [
    ...model.currentEvents.flatMap((entry) => entry.reason),
    ...model.nextEvent.reason,
    ...model.nextTask.reason
  ];
  assert.ok(emitted.length >= 4);
  for (const code of emitted) assert.ok(codes.has(code), `${code} must map to a UI string`);
  assert.equal(PRIORITY_ORDER.urgent > PRIORITY_ORDER.high, true);
});

test('both locales define every Now & Next string', () => {
  const i18nJs = read('src/ShavinCalendar.App/Web/js/core/i18n.js');
  const keys = [
    'nowNext', 'nowNow', 'nowNextEvent', 'nowNextTask', 'nowNextNoCurrent', 'nowNextNoEvent',
    'nowNextNoTask', 'timeLeft', 'endsSoon', 'distanceNow', 'distanceIn', 'distanceAgo',
    'unitDay', 'unitHour', 'unitMinute', 'durationJoin',
    ...Object.values(REASON_KEYS)
  ];
  for (const key of keys) {
    assert.equal((i18nJs.match(new RegExp(`\\n    ${key}: `, 'g')) || []).length, 2, `${key} must exist in fa and en`);
  }
});

test('the page is reachable from the full view, and is read-only', () => {
  const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
  const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  const viewsJs = read('src/ShavinCalendar.App/Web/js/ui/views.js');
  const coreJs = read('src/ShavinCalendar.App/Web/js/core/now-next.js');

  // ADR-019: the supporting pages left the flat tab strip for the twin
  // button's grouped menu, and setView still accepts every modelled view.
  assert.ok(ALL_VIEWS.includes('nownext'), 'the model still declares the page');
  assert.equal(isPrimary('nownext'), false, 'the page is a supporting view, never a tab');
  assert.match(indexHtml, /id="viewMenu"/, 'the grouped menu holds the supporting pages');
  assert.match(appJs, /ALL_VIEWS\.includes\(mode\)/, 'setView accepts the mode');
  // P1: the daily popup carries no Now & Next shortcut; the page is reached
  // from the full surface's grouped menu instead.
  assert.doesNotMatch(indexHtml, /id="popupNowNext"/, 'the daily panel has no now/next button');
  // The accepted-view list is allowed to grow; only membership matters here.
  assert.match(appJs, /this\.viewMode === 'nownext'\) content = renderNowNext\(this\)/);
  assert.match(appJs, /tab\.textContent = this\.t\(viewLabelKey\(tab\.dataset\.view\)\)/, 'the tab label is localised');
  assert.equal(viewLabelKey('nownext'), 'nowNext', 'the label key keeps the nowNext spelling');
  assert.match(viewsJs, /export function renderNowNext\(state\)/);

  // No write path, no network, no unsafe HTML in the new code.
  for (const source of [coreJs, viewsJs]) {
    assert.doesNotMatch(source, /innerHTML|outerHTML|document\.write|eval\(/);
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|localStorage|persist\(/);
  }
  assert.doesNotMatch(coreJs, /from '\.\/storage\.js'/, 'the selector does not touch storage');
});
