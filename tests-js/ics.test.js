import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseICS, serializeICS, unfoldLines, escapeText, unescapeText, buildVTimezone
} from '../src/ShavinCalendar.App/Web/js/core/ics.js';

const sample = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Test//EN',
  'BEGIN:VEVENT',
  'UID:test-1@example.org',
  'DTSTAMP:20240101T000000Z',
  'DTSTART;TZID=Europe/Amsterdam:20240325T090000',
  'DTEND;TZID=Europe/Amsterdam:20240325T100000',
  'SUMMARY:جلسه تیم',
  'DESCRIPTION:خط اول\\nخط دوم با ویرگول\\, و نقطه‌ویرگول\\;',
  'LOCATION:اتاق ۱',
  'RRULE:FREQ=WEEKLY;COUNT=3',
  'EXDATE;TZID=Europe/Amsterdam:20240401T090000',
  'CATEGORIES:کاری',
  'PRIORITY:2',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'TRIGGER:-PT15M',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

test('line unfolding, escaping and unescaping', () => {
  assert.equal(unfoldLines('A:1\r\n 2\r\nB:3'), 'A:12\nB:3');
  assert.equal(escapeText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
  assert.equal(unescapeText('a\\,b\\;c\\\\d\\ne'), 'a,b;c\\d\ne');
});

test('parses the supported VEVENT property set', () => {
  const result = parseICS(sample, { defaultTimeZone: 'UTC' });
  assert.equal(result.errors.length, 0);
  assert.equal(result.events.length, 1);
  const event = result.events[0];
  assert.equal(event.title, 'جلسه تیم');
  assert.equal(event.description, 'خط اول\nخط دوم با ویرگول, و نقطه‌ویرگول;');
  assert.equal(event.location, 'اتاق ۱');
  assert.equal(event.start.date, '2024-03-25');
  assert.equal(event.start.time, '09:00');
  assert.equal(event.start.tz, 'Europe/Amsterdam');
  assert.equal(event.durationMinutes, 60);
  assert.equal(event.recurrence.freq, 'WEEKLY');
  assert.equal(event.recurrence.count, 3);
  assert.deepEqual(event.exdates, ['2024-04-01T09:00']);
  assert.deepEqual(event.reminders, [{ minutesBefore: 15, method: 'popup' }]);
  assert.equal(event.priority, 'urgent');
});

test('all-day and UTC values keep their semantics', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:all-day', 'DTSTAMP:20240101T000000Z',
    'DTSTART;VALUE=DATE:20240501', 'DTEND;VALUE=DATE:20240504',
    'SUMMARY:سفر', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:utc', 'DTSTAMP:20240101T000000Z',
    'DTSTART:20240501T120000Z', 'DTEND:20240501T133000Z', 'SUMMARY:UTC meeting',
    'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n');
  const { events } = parseICS(ics, { defaultTimeZone: 'Asia/Tehran' });
  assert.equal(events[0].allDay, true);
  assert.equal(events[0].start.time, null);
  assert.equal(events[0].durationMinutes, 4320);
  assert.equal(events[1].start.tz, 'UTC');
  assert.equal(events[1].durationMinutes, 90);
});

test('export and re-import preserve title, zone, recurrence and alarms', () => {
  const { events } = parseICS(sample);
  const exported = serializeICS(events, { calendarName: 'تست' });
  assert.match(exported, /BEGIN:VTIMEZONE/);
  assert.match(exported, /TZID:Europe\/Amsterdam/);
  assert.match(exported, /BEGIN:VALARM/);
  assert.match(exported, /SUMMARY:جلسه تیم/);
  assert.ok(exported.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75));
  const round = parseICS(exported);
  assert.equal(round.errors.length, 0);
  assert.equal(round.events.length, 1);
  const event = round.events[0];
  assert.equal(event.title, 'جلسه تیم');
  assert.equal(event.start.tz, 'Europe/Amsterdam');
  assert.equal(event.start.time, '09:00');
  assert.equal(event.recurrence.freq, 'WEEKLY');
  assert.equal(event.recurrence.count, 3);
  assert.deepEqual(event.reminders, [{ minutesBefore: 15, method: 'popup' }]);
});

test('RECURRENCE-ID overrides are grouped under the master UID', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:series', 'DTSTAMP:20240101T000000Z',
    'DTSTART;TZID=Europe/Amsterdam:20240101T090000', 'DTEND;TZID=Europe/Amsterdam:20240101T100000',
    'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:Series', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:series', 'DTSTAMP:20240101T000000Z', 'RECURRENCE-ID:20240102T090000',
    'DTSTART;TZID=Europe/Amsterdam:20240102T140000', 'DTEND;TZID=Europe/Amsterdam:20240102T150000',
    'SUMMARY:Moved', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const { events } = parseICS(ics);
  assert.equal(events.length, 1);
  assert.equal(events[0].overrides.length, 1);
  assert.equal(events[0].overrides[0].title, 'Moved');
  assert.equal(events[0].overrides[0].start.time, '14:00');
});

test('duplicate UIDs and unsupported properties are reported', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:same', 'DTSTAMP:20240101T000000Z', 'DTSTART:20240101T090000Z', 'SUMMARY:A', 'X-UNKNOWN:1', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:same', 'DTSTAMP:20240101T000000Z', 'DTSTART:20240102T090000Z', 'SUMMARY:B', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const result = parseICS(ics);
  assert.equal(result.events.length, 2);
  assert.equal(result.duplicates.length, 1);
  assert.ok(result.unsupported.includes('X-UNKNOWN'));
});

test('invalid files and invalid dates produce a clear error report', () => {
  const bad = parseICS('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:not-a-date\r\nEND:VEVENT\r\nEND:VCALENDAR');
  assert.equal(bad.events.length, 0);
  assert.ok(bad.errors.length >= 1);
  const noStart = parseICS('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:No start\r\nEND:VEVENT\r\nEND:VCALENDAR');
  assert.ok(noStart.errors.some((e) => e.includes('DTSTART')));
});

test('VTIMEZONE generator emits real transitions for a DST zone', () => {
  const lines = buildVTimezone('Europe/Amsterdam', 2023, 2026);
  assert.ok(lines.includes('BEGIN:DAYLIGHT'));
  assert.ok(lines.includes('BEGIN:STANDARD'));
  assert.ok(lines.some((line) => line === 'TZOFFSETTO:+0200'));
  assert.ok(lines.some((line) => line === 'TZOFFSETTO:+0100'));
});
