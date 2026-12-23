import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRRule, buildRRule, expandOccurrences, eventDurationMinutes, recurrenceSummary,
  maxOccurrenceSpanDays, OCCURRENCE_LOOKBACK_DAYS, addDaysToISO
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

test('WEEKLY emits DTSTART first even when BYDAY excludes its weekday', () => {
  const event = {
    ...base,
    start: { date: '2024-01-01', time: '09:00', tz: 'UTC' },
    recurrence: parseRRule('FREQ=WEEKLY;BYDAY=WE;COUNT=3')
  };
  const occurrences = expandOccurrences(event, '2024-01-01', '2024-02-29');
  assert.deepEqual(occurrences.map((o) => o.date), ['2024-01-01', '2024-01-03', '2024-01-10']);
  assert.equal(occurrences[0].recurrenceId, '2024-01-01');

  // DTSTART counts against COUNT even when the requested window starts later.
  assert.deepEqual(
    expandOccurrences(event, '2024-01-04', '2024-02-29').map((o) => o.date),
    ['2024-01-10']
  );

  // An EXDATE removes the DTSTART occurrence but does not refund its COUNT slot.
  const excluded = { ...event, exdates: ['2024-01-01'] };
  assert.deepEqual(
    expandOccurrences(excluded, '2024-01-01', '2024-02-29').map((o) => o.date),
    ['2024-01-03', '2024-01-10']
  );

  // A RECURRENCE-ID override on the DTSTART date still replaces that occurrence.
  const overridden = {
    ...event,
    overrides: [{
      id: 'o1', recurrenceId: '2024-01-01',
      start: { date: '2024-01-01', time: '14:00', tz: 'UTC' },
      durationMinutes: 30, allDay: false
    }]
  };
  const withOverride = expandOccurrences(overridden, '2024-01-01', '2024-02-29');
  assert.deepEqual(withOverride.map((o) => o.date), ['2024-01-01', '2024-01-03', '2024-01-10']);
  assert.equal(withOverride[0].time, '14:00');
  assert.equal(withOverride[0].isOverride, true);
});

test('MONTHLY emits DTSTART first when BYMONTHDAY or BYDAY excludes it', () => {
  const byMonthDay = {
    ...base,
    start: { date: '2024-01-15', time: '09:00', tz: 'UTC' },
    recurrence: parseRRule('FREQ=MONTHLY;BYMONTHDAY=20;COUNT=3')
  };
  assert.deepEqual(
    expandOccurrences(byMonthDay, '2024-01-01', '2024-12-31').map((o) => o.date),
    ['2024-01-15', '2024-01-20', '2024-02-20']
  );

  const byDay = {
    ...base,
    start: { date: '2024-01-02', time: '09:00', tz: 'UTC' },
    recurrence: parseRRule('FREQ=MONTHLY;BYDAY=1MO;COUNT=3')
  };
  assert.deepEqual(
    expandOccurrences(byDay, '2024-01-01', '2024-12-31').map((o) => o.date),
    ['2024-01-02', '2024-02-05', '2024-03-04']
  );

  // A DTSTART that the rule already matches is not emitted twice.
  const matching = {
    ...base,
    start: { date: '2024-01-15', time: '09:00', tz: 'UTC' },
    recurrence: parseRRule('FREQ=MONTHLY;BYMONTHDAY=15;COUNT=2')
  };
  assert.deepEqual(
    expandOccurrences(matching, '2024-01-01', '2024-12-31').map((o) => o.date),
    ['2024-01-15', '2024-02-15']
  );
});

test('YEARLY emits DTSTART first when BYMONTH/BYMONTHDAY excludes it', () => {
  const event = {
    ...base,
    start: { date: '2024-01-15', time: '09:00', tz: 'UTC' },
    recurrence: parseRRule('FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=10;COUNT=3')
  };
  assert.deepEqual(
    expandOccurrences(event, '2024-01-01', '2026-12-31').map((o) => o.date),
    ['2024-01-15', '2024-03-10', '2025-03-10']
  );
});

test('WEEKLY BYDAY is expanded chronologically, not in input order', () => {
  const event = {
    ...base,
    start: { date: '2024-01-01', time: '09:00', tz: 'UTC' },
    recurrence: parseRRule('FREQ=WEEKLY;BYDAY=FR,MO;COUNT=3')
  };
  assert.deepEqual(
    expandOccurrences(event, '2024-01-01', '2024-02-29').map((o) => o.date),
    ['2024-01-01', '2024-01-05', '2024-01-08']
  );

  const until = { ...event, recurrence: parseRRule('FREQ=WEEKLY;BYDAY=FR,MO;UNTIL=20240108') };
  assert.deepEqual(
    expandOccurrences(until, '2024-01-01', '2024-02-29').map((o) => o.date),
    ['2024-01-01', '2024-01-05', '2024-01-08']
  );

  const midWeek = {
    ...event,
    start: { date: '2024-01-03', time: '09:00', tz: 'UTC' },
    recurrence: parseRRule('FREQ=WEEKLY;BYDAY=SA,WE;COUNT=3;WKST=SU')
  };
  assert.deepEqual(
    expandOccurrences(midWeek, '2024-01-03', '2024-02-29').map((o) => o.date),
    ['2024-01-03', '2024-01-06', '2024-01-10']
  );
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

// PERF-01: a window query used to expand every occurrence from DTSTART even
// though it discards the ones before the window. DAILY/WEEKLY now start at the
// window edge when the rule has no COUNT. These tests pin the produced set to
// the full-history expansion so the fast-forward cannot change a date.
test('windowed expansion matches the full-history expansion', () => {
  const historyStart = '1900-01-01';
  const rules = [
    'FREQ=DAILY',
    'FREQ=DAILY;INTERVAL=3',
    'FREQ=DAILY;UNTIL=20240110',
    'FREQ=DAILY;COUNT=10',
    'FREQ=WEEKLY',
    'FREQ=WEEKLY;INTERVAL=2',
    'FREQ=WEEKLY;BYDAY=MO,WE,FR',
    'FREQ=WEEKLY;BYDAY=TU;WKST=SU;INTERVAL=3',
    'FREQ=WEEKLY;UNTIL=20240120',
    'FREQ=WEEKLY;COUNT=5',
    'FREQ=MONTHLY;BYDAY=2TU',
    'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=10'
  ];
  const windows = [['2023-12-20', '2024-01-15'], ['2024-02-01', '2024-02-29'], ['2024-01-04', '2024-01-05']];
  const shape = (occurrences) => occurrences.map((o) => [o.date, o.time, o.recurrenceId, Boolean(o.isOverride)]);
  for (const text of rules) {
    const event = { ...base, start: { date: '2024-01-01', time: '09:00', tz: 'UTC' }, recurrence: parseRRule(text) };
    for (const [from, to] of windows) {
      const windowed = expandOccurrences(event, from, to);
      const full = expandOccurrences(event, historyStart, to, { maxOccurrences: 100000 })
        .filter((occurrence) => occurrence.date >= from);
      assert.deepEqual(shape(windowed), shape(full), `${text} in ${from}..${to}`);
    }
  }
});

test('a late window of a long weekly series returns only its tail', () => {
  const event = { ...base, start: { date: '2000-01-03', time: '09:00', tz: 'UTC' }, recurrence: parseRRule('FREQ=WEEKLY') };
  const occurrences = expandOccurrences(event, '2024-01-01', '2024-01-31');
  assert.deepEqual(occurrences.map((o) => o.date), ['2024-01-01', '2024-01-08', '2024-01-15', '2024-01-22', '2024-01-29']);
});

test('maxOccurrenceSpanDays measures the longest occurrence and caps at the lookback bound', () => {
  const hourly = { ...base, durationMinutes: 60 };
  const allDayThree = { id: 'a', allDay: true, start: { date: '2024-05-01', tz: 'UTC' }, durationMinutes: 3 * 1440 };
  const timedTwoDays = { ...base, durationMinutes: 2000 };
  assert.equal(maxOccurrenceSpanDays([]), 1);
  assert.equal(maxOccurrenceSpanDays([hourly]), 1);
  assert.equal(maxOccurrenceSpanDays([hourly, allDayThree]), 3);
  assert.equal(maxOccurrenceSpanDays([hourly, timedTwoDays]), 2);

  const withOverride = {
    ...hourly,
    overrides: [{ id: 'o', recurrenceId: '2024-01-02', start: { date: '2024-01-02', time: '09:00', tz: 'UTC' }, durationMinutes: 5 * 1440, allDay: false }]
  };
  assert.equal(maxOccurrenceSpanDays([hourly, withOverride]), 5);

  const huge = { ...base, durationMinutes: 400 * 1440 };
  assert.equal(maxOccurrenceSpanDays([huge]), OCCURRENCE_LOOKBACK_DAYS);
});

test('the computed lookback keeps every multi-day occurrence the 370-day lookback kept', () => {
  const multiDayWeekly = {
    id: 'weekly-span', allDay: false,
    start: { date: '2024-01-01', time: '09:00', tz: 'UTC' },
    durationMinutes: 5 * 1440,
    recurrence: parseRRule('FREQ=WEEKLY')
  };
  const longSingle = {
    id: 'single-span', allDay: false,
    start: { date: '2024-03-01', time: '09:00', tz: 'UTC' },
    durationMinutes: 10 * 1440
  };
  const events = [multiDayWeekly, longSingle];
  const from = '2024-03-07';
  const to = '2024-03-12';
  const collect = (lookback) => {
    const out = [];
    for (const event of events) {
      for (const occurrence of expandOccurrences(event, addDaysToISO(from, -lookback), to)) {
        if (occurrence.endDate < from) continue;
        if (occurrence.date > to) continue;
        out.push([event.id, occurrence.date, occurrence.endDate]);
      }
    }
    return out.sort((a, b) => String(a).localeCompare(String(b)));
  };
  const tight = collect(maxOccurrenceSpanDays(events));
  assert.deepEqual(tight, collect(OCCURRENCE_LOOKBACK_DAYS));
  // The 2024-03-04 occurrence spans into 2024-03-07, so a one-day lookback
  // would drop it; the computed lookback keeps it.
  assert.ok(tight.some((row) => row[0] === 'weekly-span' && row[1] === '2024-03-04'));
  assert.ok(!collect(1).some((row) => row[0] === 'weekly-span' && row[1] === '2024-03-04'));
});
