// Day capacity metric (P3-05 / CAL-09, BUF-01).  Hand-calculated fixtures for
// the base window, overlapping events, all-day values, the reference and the
// event time zone, DST days, unknown durations, buffers and the overbooked
// case, plus the preference that makes the base adjustable without a schema
// change.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDayCapacity, normalizeCapacityParams, isValidCapacityWindow, unionMinutes,
  CAPACITY_DEFAULTS, CAPACITY_BREAK_MAX_MINUTES, CAPACITY_BUFFER_MAX_MINUTES
} from '../src/ShavinCalendar.App/Web/js/core/day-capacity.js';
import { normalizeEvent, normalizeTask } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { expandOccurrences } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';
import {
  SCHEMA_VERSION, defaultPreferences, normalizePreferences, describePreferenceIssues,
  createDefaultData, upgradeData, serializeData, parseDataJson, resetPreferences
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const TZ = 'Asia/Tehran';
const RANGE = ['2026-01-01', '2027-12-31'];
const params = (extra = {}) => ({ ...CAPACITY_DEFAULTS, ...extra });

const event = (input) => normalizeEvent(
  { title: 'event', start: { tz: TZ, ...input.start }, ...input },
  { defaultTimeZone: TZ, now: '2026-12-01T00:00:00.000Z' }
);
const task = (input) => normalizeTask(input, { now: '2026-12-01T00:00:00.000Z' });
const occurrences = (...events) => events.flatMap((item) => expandOccurrences(item, RANGE[0], RANGE[1])
  .map((occurrence) => ({ event: item, occurrence })));
const capacity = (date, items, extra = {}) => buildDayCapacity({
  occurrences: items || [], tasks: extra.tasks || [], date,
  timeZoneId: extra.timeZoneId || TZ, params: extra.params || params()
});

test('an empty day is exactly the base window', () => {
  const model = capacity('2026-12-16');
  assert.equal(model.window.minutes, 600, '08:00-18:00 is ten hours');
  assert.equal(model.breakMinutes, 0);
  assert.equal(model.availableMinutes, 600);
  assert.equal(model.reservedMinutes, 0);
  assert.equal(model.taskMinutes, 0);
  assert.equal(model.bufferMinutes, 0);
  assert.equal(model.capacityMinutes, 600);
  assert.equal(model.overbooked, false);
  assert.equal(model.utilization, 0);
  assert.equal(model.estimated, false);
  assert.equal(model.unknownTaskCount, 0);
  assert.deepEqual(model.unknownTaskIds, []);
  assert.deepEqual(model.params, { ...CAPACITY_DEFAULTS });
});

test('concurrent events consume their union, not their sum', () => {
  const a = event({ title: 'A', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const b = event({ title: 'B', start: { date: '2026-12-16', time: '09:30' }, durationMinutes: 60 });
  const model = capacity('2026-12-16', occurrences(a, b));
  assert.equal(model.eventCount, 2);
  assert.equal(model.reservedMinutes, 90, '09:00-10:30 is 90 minutes');
  assert.equal(model.capacityMinutes, 510);

  const c = event({ title: 'C', start: { date: '2026-12-16', time: '10:00' }, durationMinutes: 60 });
  const chain = capacity('2026-12-16', occurrences(a, b, c));
  assert.equal(chain.reservedMinutes, 120, 'the chain covers 09:00-11:00');
  assert.equal(chain.capacityMinutes, 480);
});

test('events are clipped to the base window and events outside it are ignored', () => {
  const early = event({ title: 'صبح', start: { date: '2026-12-16', time: '07:00' }, durationMinutes: 120 });
  const late = event({ title: 'شب', start: { date: '2026-12-16', time: '17:30' }, durationMinutes: 120 });
  const outside = event({ title: 'بیرون', start: { date: '2026-12-16', time: '19:00' }, durationMinutes: 60 });
  const model = capacity('2026-12-16', occurrences(early, late, outside));
  assert.equal(model.eventCount, 2, 'an event fully outside the window is not a commitment');
  assert.equal(model.reservedMinutes, 90, '60 minutes from the morning + 30 from the evening');
  assert.equal(model.capacityMinutes, 510);
});

test('all-day, cancelled and multi-day values follow ADR-005', () => {
  const allDay = event({ title: 'سفر', allDay: true, start: { date: '2026-12-16' }, durationMinutes: 1440 });
  const cancelled = event({ title: 'لغو', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60, status: 'cancelled' });
  const multi = event({
    title: 'همایش', start: { date: '2026-12-15', time: '12:00' }, durationMinutes: 2880
  });
  const model = capacity('2026-12-16', occurrences(allDay, cancelled, multi));
  assert.equal(model.eventCount, 1, 'only the timed multi-day value is on the clock');
  assert.equal(model.reservedMinutes, 600, 'the middle day is fully reserved');
  assert.equal(model.capacityMinutes, 0);
});

test('a zero-length event still reserves its own minute', () => {
  const instant = event({ title: 'لحظه', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 0 });
  const model = capacity('2026-12-16', occurrences(instant));
  assert.equal(model.reservedMinutes, 1);
  assert.equal(model.capacityMinutes, 599);
});

test('the denominator keeps the real length of a DST day', () => {
  const spring = capacity('2026-03-29', [], {
    timeZoneId: 'Europe/Berlin', params: params({ windowStart: '01:00', windowEnd: '04:00' })
  });
  assert.equal(spring.window.minutes, 120, '02:00-03:00 does not exist');
  assert.equal(spring.window.startStatus, 'ok');
  assert.equal(spring.capacityMinutes, 120);

  const autumn = capacity('2026-10-25', [], {
    timeZoneId: 'Europe/Berlin', params: params({ windowStart: '01:00', windowEnd: '04:00' })
  });
  assert.equal(autumn.window.minutes, 240, '02:00-03:00 happens twice');

  const gapBound = capacity('2026-03-29', [], {
    timeZoneId: 'Europe/Berlin', params: params({ windowStart: '02:30', windowEnd: '04:00' })
  });
  assert.equal(gapBound.window.startStatus, 'nonexistent');
  assert.equal(gapBound.window.minutes, 30, 'the nonexistent bound resolves to 03:30, not to a guess');
});

test('a wall window that collapses on a DST day is reported as empty', () => {
  const model = capacity('2026-03-29', [], {
    timeZoneId: 'Europe/Berlin', params: params({ windowStart: '02:00', windowEnd: '03:00' })
  });
  assert.equal(model.window.minutes, 0);
  assert.equal(model.windowEmpty, true);
  assert.equal(model.availableMinutes, 0);
  assert.equal(model.capacityMinutes, 0);
  assert.equal(model.overbooked, false);
});

test('a timed event resolves in its own zone inside the reference window', () => {
  const utcEvent = event({
    title: 'تماس', start: { date: '2026-12-16', time: '10:00', tz: 'UTC' }, durationMinutes: 60
  });
  const model = capacity('2026-12-16', occurrences(utcEvent));
  assert.equal(model.reservedMinutes, 60, '10:00Z is 13:30 Tehran, inside 08:00-18:00');
  assert.equal(model.capacityMinutes, 540);
});

test('task estimates subtract and unknown durations are flagged as an estimate', () => {
  const tasks = [
    task({ title: 'گزارش', dueDate: '2026-12-16', estimateMinutes: 90 }),
    task({ title: 'بدون تخمین', dueDate: '2026-12-16' }),
    task({ title: 'انجام‌شده', dueDate: '2026-12-16', status: 'done', estimateMinutes: 120 }),
    task({ title: 'فردا', dueDate: '2026-12-17', estimateMinutes: 120 })
  ];
  const model = capacity('2026-12-16', [], { tasks });
  assert.equal(model.taskMinutes, 90);
  assert.equal(model.taskCount, 1);
  assert.equal(model.capacityMinutes, 510);
  assert.equal(model.estimated, true);
  assert.equal(model.unknownTaskCount, 1);
  assert.deepEqual(model.unknownTaskIds, [tasks[1].id], 'only the unknown open task is reported');
});

test('an explicit zero estimate is known work, not an unknown duration', () => {
  const zero = task({ title: 'صفر', dueDate: '2026-12-16', estimateMinutes: 0 });
  const model = capacity('2026-12-16', [], { tasks: [zero] });
  assert.equal(model.taskMinutes, 0);
  assert.equal(model.taskCount, 1);
  assert.equal(model.estimated, false);
  assert.equal(model.unknownTaskCount, 0);
});

test('the base break and the per-commitment buffer are exactly the user numbers', () => {
  const first = event({ title: 'A', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const second = event({ title: 'B', start: { date: '2026-12-16', time: '11:00' }, durationMinutes: 30 });
  const work = task({ title: 'کار', dueDate: '2026-12-16', estimateMinutes: 45 });
  const model = capacity('2026-12-16', occurrences(first, second), {
    tasks: [work], params: params({ breakMinutes: 60, bufferMinutes: 10 })
  });
  assert.equal(model.availableMinutes, 540, '600 minute window - 60 minute break');
  assert.equal(model.reservedMinutes, 90);
  assert.equal(model.taskMinutes, 45);
  assert.equal(model.bufferMinutes, 30, '3 commitments x 10 minutes');
  assert.equal(model.usedMinutes, 165);
  assert.equal(model.capacityMinutes, 375);
  assert.equal(model.overbooked, false);
  assert.equal(model.utilization, 165 / 540);
});

test('an overbooked day reports a negative capacity instead of clamping at zero', () => {
  const meeting = event({ title: 'جلسه', start: { date: '2026-12-16', time: '08:00' }, durationMinutes: 120 });
  const work = task({ title: 'کار', dueDate: '2026-12-16', estimateMinutes: 60 });
  const model = capacity('2026-12-16', occurrences(meeting), {
    tasks: [work], params: params({ windowEnd: '10:00' })
  });
  assert.equal(model.availableMinutes, 120);
  assert.equal(model.usedMinutes, 180);
  assert.equal(model.capacityMinutes, -60);
  assert.equal(model.overbooked, true);
  assert.equal(model.utilization, 1.5);
});

test('a break larger than the window is capped and said out loud', () => {
  const model = capacity('2026-12-16', [], { params: params({ breakMinutes: CAPACITY_BREAK_MAX_MINUTES }) });
  assert.equal(model.breakMinutes, 480);
  assert.equal(model.availableMinutes, 120);
  assert.equal(model.breakClamped, false);

  const tiny = capacity('2026-12-16', [], { params: params({ windowEnd: '09:00', breakMinutes: 90 }) });
  assert.equal(tiny.window.minutes, 60);
  assert.equal(tiny.breakMinutes, 60);
  assert.equal(tiny.availableMinutes, 0);
  assert.equal(tiny.breakClamped, true);
});

test('unionMinutes merges overlapping and touching intervals', () => {
  assert.equal(unionMinutes([]), 0);
  assert.equal(unionMinutes([{ start: 0, end: 3600000 }]), 60);
  assert.equal(unionMinutes([
    { start: 0, end: 3600000 },
    { start: 1800000, end: 5400000 }
  ]), 90);
  assert.equal(unionMinutes([
    { start: 0, end: 3600000 },
    { start: 3600000, end: 7200000 }
  ]), 120, 'touching intervals do not double count the boundary');
  assert.equal(unionMinutes([{ start: 0, end: 0 }]), 0);
});

test('the calculator is pure and never rewrites its inputs', () => {
  const item = event({ title: 'A', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const work = task({ title: 'کار', dueDate: '2026-12-16' });
  const list = occurrences(item);
  const tasks = [work];
  deepFreeze(list);
  deepFreeze(tasks);
  const model = capacity('2026-12-16', list, { tasks });
  assert.equal(model.estimated, true);
  assert.equal(list[0].event.title, 'A');
  assert.equal(tasks[0].title, 'کار');
  assert.equal(JSON.stringify(model).includes('capacityMinutes'), true);
});

test('invalid dates and zones are rejected', () => {
  assert.throws(() => capacity('not-a-date'), RangeError);
  assert.throws(() => capacity('2026-12-16', [], { timeZoneId: 'Mars/Olympus' }), RangeError);
});

test('the base parameters validate per key and fall back to the documented default', () => {
  assert.deepEqual(normalizeCapacityParams({}), { ...CAPACITY_DEFAULTS });
  assert.deepEqual(normalizeCapacityParams(undefined), undefined);
  assert.deepEqual(normalizeCapacityParams('nope'), undefined);
  assert.deepEqual(normalizeCapacityParams([]), undefined);

  const custom = normalizeCapacityParams({
    windowStart: '07:30', windowEnd: '15:00', breakMinutes: 45, bufferMinutes: 10
  });
  assert.deepEqual(custom, { windowStart: '07:30', windowEnd: '15:00', breakMinutes: 45, bufferMinutes: 10 });

  const damaged = normalizeCapacityParams({
    windowStart: '25:00', windowEnd: '12:00', breakMinutes: -5, bufferMinutes: 999
  });
  assert.deepEqual(damaged, { windowStart: '08:00', windowEnd: '12:00', breakMinutes: 0, bufferMinutes: 0 },
    'each key falls back on its own, so one bad field does not wipe the rest');

  const inverted = normalizeCapacityParams({ windowStart: '18:00', windowEnd: '09:00', breakMinutes: 30 });
  assert.deepEqual(inverted, { ...CAPACITY_DEFAULTS, breakMinutes: 30 }, 'the window falls back, the rest is kept');

  assert.equal(normalizeCapacityParams({ breakMinutes: CAPACITY_BREAK_MAX_MINUTES + 1 }).breakMinutes, 0);
  assert.equal(normalizeCapacityParams({ bufferMinutes: CAPACITY_BUFFER_MAX_MINUTES + 1 }).bufferMinutes, 0);
  assert.equal(normalizeCapacityParams({ breakMinutes: 1.5 }).breakMinutes, 0);
  assert.equal(isValidCapacityWindow('08:00', '18:00'), true);
  assert.equal(isValidCapacityWindow('18:00', '08:00'), false);
  assert.equal(isValidCapacityWindow('08:00', '08:00'), false);
});

test('the base is an additive preference: no schema bump and a save round-trip', () => {
  assert.equal(SCHEMA_VERSION, 4, 'capacity stayed additive inside the current schema contract');
  assert.deepEqual(defaultPreferences().capacityParams, { ...CAPACITY_DEFAULTS });

  const stored = normalizePreferences({
    capacityParams: { windowStart: '09:00', windowEnd: '17:00', breakMinutes: 30, bufferMinutes: 5 }
  });
  assert.deepEqual(stored.capacityParams, {
    windowStart: '09:00', windowEnd: '17:00', breakMinutes: 30, bufferMinutes: 5
  });

  const damaged = normalizePreferences({ capacityParams: { windowStart: 'oops' } });
  assert.deepEqual(damaged.capacityParams, { ...CAPACITY_DEFAULTS });
  assert.deepEqual(describePreferenceIssues({ capacityParams: { windowStart: 'oops' } }).invalid, [],
    'a repairable block is normalised per key, so it is not reported as unusable');
  assert.deepEqual(describePreferenceIssues({ capacityParams: 'nope' }).invalid, ['capacityParams']);

  const data = createDefaultData();
  data.preferences = stored;
  data.events = [normalizeEvent({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00', tz: TZ }, durationMinutes: 60 })];
  const roundTrip = parseDataJson(serializeData(data));
  assert.deepEqual(roundTrip.preferences.capacityParams, stored.capacityParams);
  assert.equal(roundTrip.schemaVersion, SCHEMA_VERSION);

  const upgraded = upgradeData({ schemaVersion: 3, preferences: stored, events: [], tasks: [], notes: {} });
  assert.deepEqual(upgraded.preferences.capacityParams, stored.capacityParams);
  const legacy = upgradeData({ schemaVersion: 2, prefs: {}, events: {}, notes: {} });
  assert.deepEqual(legacy.preferences.capacityParams, { ...CAPACITY_DEFAULTS },
    'a v2 document opens with the documented base');

  const reset = resetPreferences(stored);
  assert.deepEqual(reset.capacityParams, { ...CAPACITY_DEFAULTS });
});

test('the capacity result is derived, never stored in the document', () => {
  const data = createDefaultData();
  data.events = [normalizeEvent({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00', tz: TZ }, durationMinutes: 60 })];
  const text = serializeData(data);
  assert.equal(text.includes('capacityMinutes'), false);
  assert.equal(text.includes('reservedMinutes'), false);
});

test('every capacity string exists in both locales', () => {
  const keys = [
    'dayCapacity', 'capacityFree', 'capacityOver', 'capacityEstimatedBadge', 'capacityUnknownTasks',
    'capacityMeterLabel', 'capacityAvailable', 'capacityEvents', 'capacityTasks', 'capacityBuffers',
    'capacityBreak', 'capacityRemaining', 'capacityFormula', 'capacityBaseTitle', 'capacityWindowStart',
    'capacityWindowEnd', 'capacityBreakMinutes', 'capacityBufferMinutes', 'capacityInvalidWindow',
    'capacityInvalidNumber', 'capacityEmptyWindow', 'capacityBreakClamped', 'capacityEstimateNote'
  ];
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
});

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}
