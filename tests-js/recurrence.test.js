import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRRule, buildRRule, expandOccurrences, eventDurationMinutes, recurrenceSummary
} from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';
import { wallTimeToInstant } from '../src/ShavinCalendar.App/Web/js/core/timezone.js';

const base = {
  id: 'e1', allDay: false,
  start: { date: '2024-01-01', time: '09:00', tz: 'Europe/Amsterdam' },
  durationMinutes: 60
};

test('RRULE parse and serialise round-trip', () => {
  const text = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=10;WKST=SU';
  const rule = parseRRule(text);
  assert.equal(rule.freq, 'WEEKLY');
  assert.equal(rule.interval, 2);
  assert.deepEqual(rule.byDay, [{ ordinal: null, day: 'MO' }, { ordinal: null, day: 'WE' }]);
  assert.equal(rule.count, 10);
  assert.equal(rule.wkst, 'SU');
  assert.equal(buildRRule(rule), 'FREQ=WEEKLY;INTERVAL=2;COUNT=10;BYDAY=MO,WE;WKST=SU');
  assert.throws(() => parseRRule('FREQ=HOURLY'), RangeError);
  assert.throws(() => parseRRule('COUNT=3'), RangeError);
});

test('daily COUNT limits the series from DTSTART', () => {
  const event = { ...base, recurrence: parseRRule('FREQ=DAILY;COUNT=10') };
  const occurrences = expandOccurrences(event, '2024-01-01', '2024-12-31');
  assert.equal(occurrences.length, 10);
  assert.equal(occurrences[0].date, '2024-01-01');
  assert.equal(occurrences[9].date, '2024-01-10');
});

test('weekly BYDAY expands in the requested window', () => {
  const event = { ...base, recurrence: parseRRule('FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6') };
  const occurrences = expandOccurrences(event, '2024-01-01', '2024-02-01');
  assert.deepEqual(occurrences.map((o) => o.date), [
    '2024-01-01', '2024-01-03', '2024-01-08', '2024-01-10', '2024-01-15', '2024-01-17'
  ]);
});

test('monthly on the 31st skips months without that day', () => {
  const event = { ...base, start: { date: '2024-01-31', time: '09:00', tz: 'UTC' }, recurrence: parseRRule('FREQ=MONTHLY;COUNT=5') };
  const occurrences = expandOccurrences(event, '2024-01-01', '2025-12-31');
  assert.deepEqual(occurrences.map((o) => o.date), [
    '2024-01-31', '2024-03-31', '2024-05-31', '2024-07-31', '2024-08-31'
  ]);
});

test('yearly leap-day series only occurs in leap years', () => {
  const event = { ...base, start: { date: '2024-02-29', time: '09:00', tz: 'UTC' }, recurrence: parseRRule('FREQ=YEARLY;COUNT=3') };
  const occurrences = expandOccurrences(event, '2024-01-01', '2035-12-31');
  assert.deepEqual(occurrences.map((o) => o.date), ['2024-02-29', '2028-02-29', '2032-02-29']);
});

test('monthly ordinal BYDAY and negative BYDAY', () => {
  const secondTuesday = { ...base, start: { date: '2024-01-09', time: '09:00', tz: 'UTC' }, recurrence: parseRRule('FREQ=MONTHLY;BYDAY=2TU;COUNT=3') };
  assert.deepEqual(expandOccurrences(secondTuesday, '2024-01-01', '2024-12-31').map((o) => o.date), [
    '2024-01-09', '2024-02-13', '2024-03-12'
  ]);
  const lastFriday = { ...base, start: { date: '2024-01-26', time: '09:00', tz: 'UTC' }, recurrence: parseRRule('FREQ=MONTHLY;BYDAY=-1FR;COUNT=3') };
  assert.deepEqual(expandOccurrences(lastFriday, '2024-01-01', '2024-12-31').map((o) => o.date), [
    '2024-01-26', '2024-02-23', '2024-03-29'
  ]);
});

test('UNTIL and EXDATE are respected', () => {
  const event = {
    ...base,
    recurrence: parseRRule('FREQ=DAILY;UNTIL=20240105'),
    exdates: ['2024-01-03']
  };
  assert.deepEqual(expandOccurrences(event, '2024-01-01', '2024-01-31').map((o) => o.date), [
    '2024-01-01', '2024-01-02', '2024-01-04', '2024-01-05'
  ]);
});

test('RECURRENCE-ID override replaces one occurrence', () => {
  const event = {
    ...base,
    recurrence: parseRRule('FREQ=DAILY;COUNT=3'),
    overrides: [{
      id: 'override1', recurrenceId: '2024-01-02',
      start: { date: '2024-01-02', time: '14:00', tz: 'Europe/Amsterdam' },
      durationMinutes: 30, allDay: false
    }]
  };
  const occurrences = expandOccurrences(event, '2024-01-01', '2024-01-31');
  assert.equal(occurrences.length, 3);
  assert.equal(occurrences[1].date, '2024-01-02');
  assert.equal(occurrences[1].time, '14:00');
  assert.equal(occurrences[1].isOverride, true);
});

test('wall-clock recurrence keeps 09:00 across DST and shifts UTC instants', () => {
  const event = { ...base, start: { date: '2024-03-25', time: '09:00', tz: 'Europe/Amsterdam' }, recurrence: parseRRule('FREQ=WEEKLY;COUNT=4') };
  const occurrences = expandOccurrences(event, '2024-03-01', '2024-04-30');
  assert.equal(occurrences.length, 4);
  const instants = occurrences.map((o) => wallTimeToInstant(o.date, o.time, 'Europe/Amsterdam').instant.toISOString());
  assert.deepEqual(occurrences.map((o) => o.time), ['09:00', '09:00', '09:00', '09:00']);
  assert.equal(instants[0], '2024-03-25T08:00:00.000Z');
  assert.equal(instants[3], '2024-04-15T07:00:00.000Z');
});

test('all-day events stay date-only with inclusive end dates', () => {
  const event = { id: 'a1', allDay: true, start: { date: '2024-05-01', tz: 'UTC' }, durationMinutes: 3 * 1440 };
  const [occurrence] = expandOccurrences(event, '2024-05-01', '2024-05-31');
  assert.equal(occurrence.time, null);
  assert.equal(occurrence.endDate, '2024-05-03');
  assert.equal(eventDurationMinutes(event), 4320);
});

test('RDATE adds an occurrence and range filtering excludes the rest', () => {
  const event = { ...base, recurrence: parseRRule('FREQ=DAILY;COUNT=2'), rdates: ['2024-02-01'] };
  assert.deepEqual(expandOccurrences(event, '2024-01-01', '2024-01-31').map((o) => o.date), ['2024-01-01', '2024-01-02']);
  assert.deepEqual(expandOccurrences(event, '2024-02-01', '2024-02-29').map((o) => o.date), ['2024-02-01']);
});

test('long daily series expansion stays fast', () => {
  const event = { ...base, start: { date: '2015-01-01', time: '09:00', tz: 'UTC' }, recurrence: parseRRule('FREQ=DAILY') };
  const started = performance.now();
  const occurrences = expandOccurrences(event, '2024-01-01', '2024-12-31');
  const elapsed = performance.now() - started;
  assert.equal(occurrences.length, 366);
  assert.ok(elapsed < 1000, `expansion took ${elapsed}ms`);
});

test('human readable recurrence summary is localised', () => {
  assert.equal(recurrenceSummary(parseRRule('FREQ=WEEKLY'), 'fa'), 'هفتگی');
  assert.match(recurrenceSummary(parseRRule('FREQ=MONTHLY;INTERVAL=2'), 'en'), /every 2 month/);
});
