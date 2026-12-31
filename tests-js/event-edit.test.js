import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEvent, validateEvent, eventEditInitial, buildEventEditPayload, mergeReminderEdit
} from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { buildRRule, expandOccurrences } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';
import { upgradeData, createDefaultData, serializeData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

// Mirrors what dialogs.js collects from the editor when the user changes
// nothing except the fields passed in `overrides`.
function formValues(initial, overrides = {}) {
  const rule = initial.recurrence;
  return {
    title: initial.title,
    allDay: initial.allDay,
    startDate: initial.start.date,
    startTime: initial.allDay ? null : initial.start.time,
    tz: initial.start.tz,
    durationMinutes: initial.durationMinutes,
    recurrence: rule ? {
      freq: rule.freq,
      interval: rule.interval,
      count: rule.count,
      untilDate: rule.until ? (rule.until.date || String(rule.until.instant).slice(0, 10)) : '',
      byDay: (rule.byDay || []).map((day) => ({ day: day.day, ordinal: null }))
    } : null,
    reminder: {
      value: initial.reminders?.[0] ? String(initial.reminders[0].minutesBefore) : '',
      edited: false
    },
    category: initial.category,
    priority: initial.priority,
    status: initial.status,
    description: initial.description,
    location: initial.location,
    url: initial.url,
    ...overrides
  };
}

function editTitle(event, title, occurrence = null, scope = 'series') {
  const initial = eventEditInitial(event, occurrence);
  return buildEventEditPayload({
    source: event,
    occurrence,
    scope,
    values: formValues(initial, { title })
  });
}

// Save then reload the document the way the host does, so the comparison
// covers the persisted JSON and not just the in-memory object.
function reload(data) {
  return upgradeData(JSON.parse(serializeData(data)), { defaultTimeZone: data.preferences.timeZoneId });
}

function seriesEvent(overrides = {}) {
  return normalizeEvent({
    title: 'Standup',
    start: { date: '2024-03-04', time: '09:00', tz: 'Asia/Tehran' },
    durationMinutes: 45,
    reminders: [
      { minutesBefore: 10, method: 'popup' },
      { minutesBefore: 30, method: 'notification' },
      { minutesBefore: 1440, method: 'popup' }
    ],
    recurrence: { freq: 'WEEKLY', interval: 2, byDay: [{ day: 'MO', ordinal: null }], count: 8, until: null },
    ...overrides
  });
}

for (const minutes of [45, 75, 90, 105]) {
  test(`editing the title keeps a ${minutes} minute duration and every reminder`, () => {
    const event = seriesEvent({ durationMinutes: minutes });
    const edited = editTitle(event, 'Standup (renamed)');
    assert.equal(edited.durationMinutes, minutes);
    assert.equal(edited.end.time, event.end.time);
    assert.deepEqual(edited.reminders, event.reminders);
    assert.equal(edited.title, 'Standup (renamed)');
  });
}

test('editing the title keeps the recurrence rule byte for byte', () => {
  const event = seriesEvent();
  const edited = editTitle(event, 'Renamed');
  assert.equal(buildRRule(edited.recurrence), buildRRule(event.recurrence));
  assert.deepEqual(edited.recurrence, event.recurrence);
});

test('unrelated edits survive save and reload', () => {
  const event = seriesEvent({ durationMinutes: 75 });
  const edited = editTitle(event, 'Renamed');
  const data = createDefaultData();
  data.events = [edited];
  const loaded = reload(data).events[0];
  assert.equal(loaded.durationMinutes, 75);
  assert.deepEqual(loaded.reminders, event.reminders);
  assert.equal(buildRRule(loaded.recurrence), buildRRule(event.recurrence));
  assert.equal(loaded.exdates.length, 0);
  assert.equal(loaded.overrides.length, 0);
});

test('reminders with non-standard offsets keep their value and method', () => {
  const event = seriesEvent();
  const initial = eventEditInitial(event, null);
  assert.equal(String(initial.reminders[0].minutesBefore), '10');
  const edited = buildEventEditPayload({
    source: event,
    values: formValues(initial, { reminder: { value: '10', edited: false } })
  });
  assert.deepEqual(edited.reminders, [
    { minutesBefore: 10, method: 'popup' },
    { minutesBefore: 30, method: 'notification' },
    { minutesBefore: 1440, method: 'popup' }
  ]);
});

test('changing the visible reminder only rewrites the first entry', () => {
  const event = seriesEvent();
  const initial = eventEditInitial(event, null);
  const edited = buildEventEditPayload({
    source: event,
    values: formValues(initial, { reminder: { value: '60', edited: true } })
  });
  assert.deepEqual(edited.reminders, [
    { minutesBefore: 60, method: 'popup' },
    { minutesBefore: 30, method: 'notification' },
    { minutesBefore: 1440, method: 'popup' }
  ]);
});

test('clearing the visible reminder leaves the hidden reminders in place', () => {
  const edited = mergeReminderEdit(
    [{ minutesBefore: 15, method: 'popup' }, { minutesBefore: 60, method: 'notification' }],
    { value: '', edited: true }
  );
  assert.deepEqual(edited, [{ minutesBefore: 60, method: 'notification' }]);
});

test('BYMONTH, BYMONTHDAY, WKST and ordinal BYDAY survive an unrelated edit', () => {
  const event = normalizeEvent({
    title: 'Quarterly',
    start: { date: '2024-01-09', time: '10:00', tz: 'UTC' },
    durationMinutes: 60,
    recurrence: {
      freq: 'MONTHLY', interval: 1, byDay: [{ day: 'TU', ordinal: 2 }], count: 4,
      byMonth: [3, 6, 9], byMonthDay: [15], wkst: 'SU'
    }
  });
  const edited = editTitle(event, 'Quarterly review');
  assert.deepEqual(edited.recurrence.byDay, [{ ordinal: 2, day: 'TU' }]);
  assert.deepEqual(edited.recurrence.byMonth, [3, 6, 9]);
  assert.deepEqual(edited.recurrence.byMonthDay, [15]);
  assert.equal(edited.recurrence.wkst, 'SU');
  assert.equal(buildRRule(edited.recurrence), buildRRule(event.recurrence));
  assert.equal(expandOccurrences(edited, '2024-01-01', '2025-12-31').length, 4);
});

test('unknown RRULE parts are preserved instead of being dropped', () => {
  const event = normalizeEvent({
    title: 'Imported series',
    start: { date: '2024-01-01', time: '09:00', tz: 'UTC' },
    durationMinutes: 30,
    recurrence: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYSETPOS=1'
  });
  assert.deepEqual(event.recurrence.unsupported, ['BYHOUR=9', 'BYSETPOS=1']);
  const edited = editTitle(event, 'Imported series (renamed)');
  assert.deepEqual(edited.recurrence.unsupported, ['BYHOUR=9', 'BYSETPOS=1']);
  assert.equal(buildRRule(edited.recurrence), 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYSETPOS=1');
});

test('imported unsupported properties are reported and preserved on edit', () => {
  const event = normalizeEvent({
    title: 'Imported',
    start: { date: '2024-01-01', time: '09:00', tz: 'UTC' },
    durationMinutes: 30,
    unsupportedProperties: ['X-CUSTOM', 'ATTACH']
  });
  assert.deepEqual(event.unsupportedProperties, ['X-CUSTOM', 'ATTACH']);
  const edited = editTitle(event, 'Imported (renamed)');
  assert.deepEqual(edited.unsupportedProperties, ['X-CUSTOM', 'ATTACH']);
});

test('all-day multi-day events stay date-only and keep their length', () => {
  const event = normalizeEvent({
    title: 'Trip',
    allDay: true,
    start: { date: '2024-05-01', tz: 'Asia/Tehran' },
    durationMinutes: 3 * 1440
  });
  const edited = editTitle(event, 'Trip (renamed)');
  assert.equal(edited.allDay, true);
  assert.equal(edited.start.time, null);
  assert.equal(edited.durationMinutes, 4320);
  assert.equal(edited.end.date, '2024-05-03');
  assert.equal(edited.end.time, null);
});

test('EXDATE and overrides survive a series edit', () => {
  const event = seriesEvent({
    exdates: ['2024-03-18'],
    overrides: [{
      id: 'o1', recurrenceId: '2024-03-11',
      start: { date: '2024-03-11', time: '11:00', tz: 'Asia/Tehran' }, durationMinutes: 30, allDay: false
    }]
  });
  const edited = editTitle(event, 'Renamed');
  assert.deepEqual(edited.exdates, ['2024-03-18']);
  assert.equal(edited.overrides.length, 1);
  assert.equal(edited.overrides[0].recurrenceId, '2024-03-11');
});

test('editing the series from one occurrence keeps the series start', () => {
  const event = seriesEvent();
  const [, occurrence] = expandOccurrences(event, '2024-03-01', '2024-03-31');
  assert.equal(occurrence.date, '2024-03-18');
  const edited = editTitle(event, 'Renamed', occurrence, 'series');
  assert.equal(edited.start.date, '2024-03-04');
  assert.equal(edited.start.time, '09:00');
});

test('editing a single occurrence keeps the master data and targets that date', () => {
  const event = seriesEvent();
  const [, occurrence] = expandOccurrences(event, '2024-03-01', '2024-03-31');
  const initial = eventEditInitial(event, occurrence);
  assert.equal(initial.start.date, '2024-03-18');
  assert.equal(initial.durationMinutes, 45);
  assert.deepEqual(initial.reminders, event.reminders);
  const payload = buildEventEditPayload({
    source: event,
    occurrence,
    scope: 'occurrence',
    values: formValues(initial, { title: 'Standup (moved)' })
  });
  assert.equal(payload.start.date, '2024-03-18');
  assert.equal(payload.durationMinutes, 45);
  assert.deepEqual(payload.reminders, event.reminders);
  assert.equal(payload.recurrence, null);
});

test('a new event keeps the default recurrence shape', () => {
  const payload = buildEventEditPayload({
    source: null,
    values: {
      title: 'Fresh',
      allDay: false,
      startDate: '2024-06-01',
      startTime: '08:00',
      tz: 'UTC',
      durationMinutes: 90,
      recurrence: { freq: 'WEEKLY', interval: 1, count: null, untilDate: '', byDay: [{ day: 'TU', ordinal: null }] },
      reminder: { value: '15', edited: false },
      priority: 'normal',
      status: 'confirmed'
    }
  });
  assert.equal(payload.durationMinutes, 90);
  assert.deepEqual(payload.recurrence.byMonth, []);
  assert.deepEqual(payload.recurrence.byMonthDay, []);
  assert.equal(payload.recurrence.wkst, 'MO');
  assert.deepEqual(payload.reminders, [{ minutesBefore: 15, method: 'popup' }]);
  assert.equal(buildRRule(payload.recurrence), 'FREQ=WEEKLY;BYDAY=TU');
});

test('editing a duration on purpose is still applied', () => {
  const event = seriesEvent();
  const initial = eventEditInitial(event, null);
  const edited = buildEventEditPayload({
    source: event,
    values: formValues(initial, { durationMinutes: 90 })
  });
  assert.equal(edited.durationMinutes, 90);
  assert.equal(edited.end.time, '10:30');
});

test('an event whose end is not after its start is refused, not flattened', () => {
  const good = normalizeEvent({
    title: 'جلسه',
    start: { date: '2026-03-10', time: '09:00', tz: 'Asia/Tehran' },
    durationMinutes: 60
  });
  assert.equal(validateEvent(good).ok, true);

  const reversed = { ...good, end: { date: '2026-03-10', time: '09:00', tz: null } };
  const result = validateEvent(reversed);
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('event-end-before-start'), result.errors.join(','));

  // An overnight event is not a mistake: the end date is the next day.
  const overnight = { ...good, start: { ...good.start, time: '23:00' }, end: { date: '2026-03-11', time: '01:00', tz: null } };
  assert.equal(validateEvent(overnight).ok, true);

  // An end on an earlier date is reversed too, even when its hour is later.
  const earlierDate = { ...good, end: { date: '2026-03-09', time: '11:00', tz: null } };
  assert.ok(validateEvent(earlierDate).errors.includes('event-end-before-start'),
    'a timed event that ends on an earlier date is refused');

  // An all-day value compares dates only, and a one-day value ends on its start date.
  const allDay = normalizeEvent({ title: 'سفر', allDay: true, start: { date: '2026-03-10', tz: 'Asia/Tehran' }, durationMinutes: 1440 });
  assert.equal(validateEvent(allDay).ok, true);
  const reversedAllDay = { ...allDay, end: { date: '2026-03-09', time: null, tz: null } };
  assert.ok(validateEvent(reversedAllDay).errors.includes('event-end-before-start'));
});

test('an imported event with no duration still loads as a zero-minute record', () => {
  // Backwards compatibility: the legacy shape carries start and end only, and
  // an end at or before the start is clamped to 0 instead of throwing.
  const imported = normalizeEvent({
    id: 'evt_legacy_end_before_start',
    title: 'قدیمی',
    start: { date: '2026-03-10', time: '10:00', tz: 'Asia/Tehran' },
    end: { date: '2026-03-10', time: '09:00', tz: null }
  });
  assert.equal(imported.durationMinutes, 0);
  assert.equal(imported.end.time, '10:00');

  const data = createDefaultData();
  data.events.push(imported);
  const upgraded = upgradeData(JSON.parse(serializeData(data)));
  assert.equal(upgraded.events.some((event) => event.id === imported.id), true);
  assert.equal(validateEvent(upgraded.events.find((event) => event.id === imported.id)).errors.includes('event-end-before-start'), true);
});
