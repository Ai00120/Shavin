// P8-01 / ICAL-01, DAT-08, CAL-03: the import/export policy for the declared
// iCalendar subset is a golden round-trip over fixtures written in the shape
// Google, Outlook, Apple and Mozilla produce, and every property outside that
// subset is reported instead of disappearing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseICS, serializeICS, unsupportedExportProperties, resolveIcsTimeZone,
  unescapeText, escapeText, firstCategory
} from '../src/ShavinCalendar.App/Web/js/core/ics.js';
import { mergeEvents, createDefaultData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { wallTimeToInstant, zoneOffsetMinutes } from '../src/ShavinCalendar.App/Web/js/core/timezone.js';
import { expandOccurrences } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const REFERENCE_ZONE = 'Asia/Tehran';
const FIXTURE_DIR = new URL('./fixtures/ics/', import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, FIXTURE_DIR), 'utf8');
const byteLength = (text) => new TextEncoder().encode(text).length;

// A projection of everything the declared subset must carry through a full
// import -> export -> import cycle.  Anything outside the subset (an
// unsupported property, an internal id, updatedAt) is deliberately absent.
function project(event) {
  return {
    uid: event.uid,
    title: event.title,
    description: event.description,
    location: event.location,
    url: event.url,
    allDay: event.allDay,
    start: { date: event.start.date, time: event.start.time, tz: event.start.tz },
    durationMinutes: event.durationMinutes,
    recurrence: event.recurrence && {
      freq: event.recurrence.freq,
      interval: event.recurrence.interval,
      count: event.recurrence.count,
      until: event.recurrence.until,
      byDay: event.recurrence.byDay,
      byMonthDay: event.recurrence.byMonthDay,
      byMonth: event.recurrence.byMonth,
      wkst: event.recurrence.wkst,
      unsupported: event.recurrence.unsupported
    },
    exdates: event.exdates,
    rdates: event.rdates,
    reminders: event.reminders,
    category: event.category,
    color: event.color,
    priority: event.priority,
    status: event.status,
    // iCalendar time stamps have second precision.
    createdAt: event.createdAt ? new Date(event.createdAt).toISOString().slice(0, 19) : null,
    overrides: (event.overrides || []).map((override) => ({
      recurrenceId: override.recurrenceId,
      title: override.title,
      start: { date: override.start.date, time: override.start.time, tz: override.start.tz },
      durationMinutes: override.durationMinutes
    }))
  };
}

const GOLDEN = [
  'google-weekly.ics',
  'outlook-windows-zone.ics',
  'outlook-cancel.ics',
  'lightning-prefixed-zone.ics',
  'apple-overrides.ics',
  'all-day-dst.ics'
];

for (const file of GOLDEN) {
  test(`golden round-trip keeps the declared subset (${file})`, () => {
    const source = read(file);
    // The fixtures keep RFC 5545 CRLF endings (`.gitattributes` marks them
    // `-text`), so the parser is exercised on the real byte shape.
    assert.ok(source.includes('\r\n'), 'the fixture must use CRLF');
    const first = parseICS(source, { defaultTimeZone: REFERENCE_ZONE });
    assert.deepEqual(first.errors, []);
    assert.ok(first.events.length > 0, 'the fixture must import at least one event');

    const exported = serializeICS(first.events, { calendarName: 'تقویم تست' });
    assert.ok(exported.endsWith('\r\n'));
    for (const line of exported.split('\r\n')) {
      assert.ok(byteLength(line) <= 75, `unfolded export line over 75 bytes: ${line}`);
    }

    const second = parseICS(exported, { defaultTimeZone: REFERENCE_ZONE });
    assert.deepEqual(second.errors, []);
    assert.deepEqual(second.events.map(project), first.events.map(project));
    assert.deepEqual(second.events.map((event) => event.uid), first.events.map((event) => event.uid));
  });
}

test('AC-2: a known VTIMEZONE resolves to the IANA wall clock', () => {
  const { events, errors } = parseICS(read('google-weekly.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(errors, []);
  const event = events[0];
  assert.equal(event.start.tz, 'Europe/Amsterdam');
  assert.equal(event.start.date, '2024-03-25');
  assert.equal(event.start.time, '09:00');
  const expected = wallTimeToInstant('2024-03-25', '09:00', 'Europe/Amsterdam').instant;
  assert.equal(wallTimeToInstant(event.start.date, event.start.time, event.start.tz).instant.getTime(), expected.getTime());
  // 2024-03-25 is still CET (+01:00); the zone switches on 31 March, so a
  // guessed summer offset would move the instant by an hour.
  assert.equal(zoneOffsetMinutes('Europe/Amsterdam', expected), 60);
  const summer = wallTimeToInstant('2024-07-01', '09:00', 'Europe/Amsterdam').instant;
  assert.equal(zoneOffsetMinutes('Europe/Amsterdam', summer), 120);
});

test('AC-2: the exported VTIMEZONE describes the real transitions', () => {
  const { events } = parseICS(read('google-weekly.ics'), { defaultTimeZone: REFERENCE_ZONE });
  const lines = serializeICS(events).split('\r\n');
  const block = lines.slice(lines.indexOf('BEGIN:VTIMEZONE'), lines.indexOf('END:VTIMEZONE') + 1);
  assert.ok(block.length > 4, 'a zoned event must carry its VTIMEZONE');

  const blocks = [];
  let current = null;
  for (const line of block) {
    if (line === 'BEGIN:DAYLIGHT' || line === 'BEGIN:STANDARD') {
      current = { kind: line.slice(6), offsets: {}, starts: [] };
    } else if (current && line.startsWith('TZOFFSET')) {
      current.offsets[line.slice(0, line.indexOf(':'))] = line.slice(line.indexOf(':') + 1);
    } else if (current && (line.startsWith('DTSTART:') || line.startsWith('RDATE:'))) {
      current.starts.push(line.slice(line.indexOf(':') + 1));
    } else if (current && (line === 'END:DAYLIGHT' || line === 'END:STANDARD')) {
      blocks.push(current);
      current = null;
    }
  }
  assert.ok(blocks.length >= 2, 'a DST zone needs a STANDARD and a DAYLIGHT block');

  const minutes = (offset) => {
    const sign = offset.startsWith('-') ? -1 : 1;
    return sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(3, 5)));
  };
  for (const entry of blocks) {
    const from = minutes(entry.offsets.TZOFFSETFROM);
    const to = minutes(entry.offsets.TZOFFSETTO);
    assert.equal(entry.kind === 'DAYLIGHT', to > from, `${entry.kind} must move the clock forward`);
    for (const stamp of entry.starts) {
      const local = Date.parse(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:00Z`);
      // DTSTART/RDATE inside a block are written in the offset *before* the
      // change, and the onset instant itself already uses the new offset.
      const instant = new Date(local - from * 60000);
      assert.equal(zoneOffsetMinutes('Europe/Amsterdam', new Date(instant.getTime() - 60000)), from, `${stamp} must start at ${from}`);
      assert.equal(zoneOffsetMinutes('Europe/Amsterdam', instant), to, `${stamp} must switch to ${to}`);
    }
  }
});

test('AC-3: every property outside the subset is reported, none is dropped silently', () => {
  const result = parseICS(read('google-weekly.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(result.unsupported.sort(), [
    'ATTENDEE', 'LAST-MODIFIED', 'SEQUENCE', 'TRANSP', 'X-GOOGLE-CONFERENCE', 'X-WR-TIMEZONE'
  ]);
  // The event-level report is also stored on the event, so a later export can
  // repeat it; calendar metadata has no field in the document and stays in the
  // report only.
  assert.deepEqual(result.events[0].unsupportedProperties.sort(), [
    'ATTENDEE', 'LAST-MODIFIED', 'SEQUENCE', 'TRANSP', 'X-GOOGLE-CONFERENCE'
  ]);
  assert.deepEqual(result.unsupportedCalendar, ['X-WR-TIMEZONE']);

  const todo = parseICS([
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VTODO', 'UID:todo-1', 'SUMMARY:کار', 'DUE:20240301T090000Z', 'END:VTODO',
    'BEGIN:VEVENT', 'UID:ok-1', 'DTSTAMP:20240101T000000Z', 'DTSTART:20240301T090000Z', 'SUMMARY:رویداد', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n'));
  assert.deepEqual(todo.unsupportedComponents, ['VTODO']);
  assert.equal(todo.events.length, 1);
  assert.deepEqual(todo.errors, []);
});

test('AC-3: calendar-level metadata is reported instead of disappearing', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', 'CALSCALE:GREGORIAN',
    'METHOD:REQUEST', 'X-WR-TIMEZONE:Asia/Tehran', 'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
    'BEGIN:VEVENT', 'UID:method-1', 'DTSTAMP:20240101T000000Z', 'DTSTART:20240301T090000Z',
    'SUMMARY:دعوت', 'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n');
  const result = parseICS(ics, { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.unsupportedCalendar.sort(), ['METHOD:REQUEST', 'REFRESH-INTERVAL', 'X-WR-TIMEZONE']);
  assert.deepEqual(result.unsupported.sort(), result.unsupportedCalendar);
  // A scheduling method is not applied and has nowhere to be stored, so the
  // record itself must not claim it.
  assert.equal(result.events[0].unsupportedProperties, undefined);

  // METHOD:PUBLISH is what importing a file means, so the common Google and
  // Outlook header stays quiet.
  const published = parseICS(ics.replace('METHOD:REQUEST', 'METHOD:PUBLISH'), { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(published.unsupportedCalendar.sort(), ['REFRESH-INTERVAL', 'X-WR-TIMEZONE']);
  const legacy = parseICS(ics.replace('VERSION:2.0', 'VERSION:1.0'), { defaultTimeZone: REFERENCE_ZONE });
  assert.ok(legacy.unsupportedCalendar.includes('VERSION:1.0'), 'a vCalendar 1.0 header must not pass as 2.0');
});

test('AC-3: a repeating alarm is reported, and one reminder is stored', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:repeat-alarm-1', 'DTSTAMP:20240101T000000Z',
    'DTSTART;TZID=Asia/Tehran:20240301T090000', 'DTEND;TZID=Asia/Tehran:20240301T100000',
    'SUMMARY:یادآوری تکرارشونده',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:یادآوری', 'TRIGGER:-PT30M',
    'REPEAT:3', 'DURATION:PT5M', 'ATTENDEE:mailto:sara@example.com', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n');
  const { events, unsupported, errors } = parseICS(ics, { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(errors, []);
  assert.deepEqual(unsupported.sort(), ['VALARM:ATTENDEE', 'VALARM:DURATION', 'VALARM:REPEAT']);
  // The reminder itself is kept; only the repetition is reported.
  assert.deepEqual(events[0].reminders, [{ minutesBefore: 30, method: 'popup' }]);
  assert.deepEqual(unsupportedExportProperties(events), ['VALARM:ATTENDEE', 'VALARM:DURATION', 'VALARM:REPEAT']);
  const exported = serializeICS(events);
  assert.match(exported, /TRIGGER:-PT30M/);
  assert.doesNotMatch(exported, /REPEAT:/);
});

test('AC-1/AC-3: an Outlook cancellation imports and round-trips with its report', () => {
  const result = parseICS(read('outlook-cancel.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(result.errors, []);
  assert.equal(result.events.length, 1);
  const [event] = result.events;
  assert.equal(event.status, 'cancelled');
  assert.equal(event.title, 'جلسهٔ بازبینی فصلی با تیم محصول و طراحی و مهندسی — این جلسه لغو شد');
  assert.equal(event.description, 'این جلسه لغو شده است; لطفاً تقویم خود را به‌روز کنید.', 'the escaped semicolon must survive unfolding');
  assert.deepEqual(result.unsupportedCalendar, ['METHOD:CANCEL', 'X-WR-TIMEZONE']);
  assert.deepEqual(event.unsupportedProperties.sort(), [
    'ATTENDEE', 'CLASS', 'SEQUENCE', 'VALARM:DURATION', 'VALARM:REPEAT'
  ]);

  const exported = serializeICS(result.events);
  assert.doesNotMatch(exported, /METHOD:/, 'a cancellation is not re-published as a normal calendar');
  assert.match(exported, /STATUS:CANCELLED/);
  const second = parseICS(exported, { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(second.errors, []);
  assert.deepEqual(second.events.map(project), result.events.map(project));
});

test('AC-3: an RRULE part the engine cannot expand is reported and preserved', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:byhour-1', 'DTSTAMP:20240101T000000Z',
    'DTSTART;TZID=Asia/Tehran:20240301T090000', 'DTEND;TZID=Asia/Tehran:20240301T100000',
    'RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=9;BYMINUTE=30', 'SUMMARY:جمعه‌ها', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const { events, unsupported, errors } = parseICS(ics, { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(errors, []);
  assert.equal(events.length, 1, 'the event itself must survive');
  assert.deepEqual(unsupported.sort(), ['RRULE:BYHOUR', 'RRULE:BYMINUTE']);
  assert.deepEqual(events[0].recurrence.unsupported, ['BYHOUR=9', 'BYMINUTE=30']);
  const exported = serializeICS(events);
  assert.match(exported, /RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=9;BYMINUTE=30/);
  // The exported file re-imports to the same rule, so a later edit cannot lose it.
  assert.deepEqual(parseICS(exported).events[0].recurrence.unsupported, ['BYHOUR=9', 'BYMINUTE=30']);
});

test('AC-3: a recurrence the engine does not support keeps its single occurrence', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:hourly-1', 'DTSTAMP:20240101T000000Z',
    'DTSTART;TZID=Asia/Tehran:20240301T090000', 'DTEND;TZID=Asia/Tehran:20240301T093000',
    'RRULE:FREQ=HOURLY;COUNT=5', 'SUMMARY:ساعتی', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const { events, unsupported, errors, warnings } = parseICS(ics, { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(errors, []);
  assert.equal(events.length, 1, 'an unsupported rule must not cost the user the event');
  assert.equal(events[0].recurrence, null);
  assert.ok(unsupported.includes('RRULE'));
  assert.ok(warnings.some((warning) => warning.includes('RRULE')));
  assert.equal(events[0].title, 'ساعتی');
});

test('AC-3: alarms outside ACTION:DISPLAY and after-start triggers are reported', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:alarm-1', 'DTSTAMP:20240101T000000Z',
    'DTSTART;TZID=Asia/Tehran:20240301T090000', 'DTEND;TZID=Asia/Tehran:20240301T100000',
    'SUMMARY:یادآوری‌ها',
    'BEGIN:VALARM', 'ACTION:EMAIL', 'TRIGGER:-PT30M', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT10M', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER;VALUE=DATE-TIME:20240301T080000Z', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT20M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n');
  const { events, unsupported } = parseICS(ics, { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(events[0].reminders, [{ minutesBefore: 20, method: 'popup' }]);
  assert.ok(unsupported.includes('VALARM:EMAIL'));
  assert.ok(unsupported.includes('VALARM:TRIGGER'));
});

test('AC-3: an alarm relative to the event end keeps its real offset', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:related-end-1', 'DTSTAMP:20240101T000000Z',
    'DTSTART;TZID=Asia/Tehran:20240301T090000', 'DTEND;TZID=Asia/Tehran:20240301T110000',
    'SUMMARY:جلسهٔ دو ساعته',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER;RELATED=END:-PT15M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n');
  const { events, unsupported } = parseICS(ics, { defaultTimeZone: REFERENCE_ZONE });
  // 15 minutes before the end of a 120-minute event is 135 minutes before its start.
  assert.deepEqual(events[0].reminders, [{ minutesBefore: 135, method: 'popup' }]);
  assert.deepEqual(unsupported, []);
});

test('AC-3: RECURRENCE-ID RANGE is reported instead of half-applied', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:range-1', 'DTSTAMP:20240101T000000Z',
    'DTSTART;TZID=Asia/Tehran:20240301T090000', 'DTEND;TZID=Asia/Tehran:20240301T100000',
    'RRULE:FREQ=DAILY;COUNT=5', 'SUMMARY:سری', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:range-1', 'DTSTAMP:20240101T000000Z',
    'RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Asia/Tehran:20240303T090000',
    'DTSTART;TZID=Asia/Tehran:20240303T110000', 'DTEND;TZID=Asia/Tehran:20240303T120000',
    'SUMMARY:از این به بعد', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const { events, unsupported } = parseICS(ics, { defaultTimeZone: REFERENCE_ZONE });
  assert.equal(events.length, 1);
  assert.equal(events[0].overrides.length, 1);
  assert.ok(unsupported.includes('RECURRENCE-ID:RANGE'));
});

test('AC-3: the export path reports the properties it cannot write', () => {
  const { events } = parseICS(read('google-weekly.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(unsupportedExportProperties(events), [
    'ATTENDEE', 'LAST-MODIFIED', 'SEQUENCE', 'TRANSP', 'X-GOOGLE-CONFERENCE'
  ]);
  assert.deepEqual(unsupportedExportProperties([]), []);
  assert.deepEqual(unsupportedExportProperties([{ title: 'x' }]), []);
  const exported = serializeICS(events);
  for (const name of unsupportedExportProperties(events)) {
    assert.ok(!exported.includes(`\r\n${name}`), `${name} must not be invented on export`);
  }
});

test('AC-4: a malformed file changes no data and reports every failure', () => {
  const result = parseICS(read('malformed.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(result.events, []);
  assert.equal(result.errors.length, 3);
  assert.ok(result.errors.some((error) => error.includes('DTSTART')));
  assert.ok(result.errors.some((error) => error.includes('not-a-date')));
  assert.ok(result.errors.some((error) => error.includes('Mars/Olympus')));
  assert.ok(result.warnings.some((warning) => warning.includes('Unterminated')));

  const document = createDefaultData();
  document.events.push(...parseICS(read('google-weekly.ics'), { defaultTimeZone: REFERENCE_ZONE }).events);
  // mergeEvents stamps meta.updatedAt on every commit, so the invariant is
  // that no user data changes, not that the bytes never move.
  const userData = (data) => JSON.stringify({
    events: data.events,
    tasks: data.tasks,
    notes: data.notes,
    inbox: data.inbox,
    trades: data.trades,
    focus: data.focus,
    preferences: data.preferences,
    calendars: data.calendars
  });
  const before = userData(document);
  const merged = mergeEvents(document, { events: result.events, tasks: [], notes: {} }, 'skip');
  assert.equal(merged.added, 0);
  assert.equal(merged.replaced, 0);
  assert.equal(userData(document), before, 'an invalid import must not change user data');
  assert.equal(document.events.length, 1);
});

test('AC-4: parse never throws on damaged input', () => {
  const inputs = [
    '', 'BEGIN:VCALENDAR', 'BEGIN:VEVENT\nEND:VEVENT',
    'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART;TZID=No/Such:20240101T090000\r\nEND:VEVENT\r\nEND:VCALENDAR',
    'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20240101T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR',
    'not a calendar at all', '\r\n\r\n', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:20240101T090000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=XX\r\nEND:VEVENT\r\nEND:VCALENDAR'
  ];
  for (const input of inputs) {
    const result = parseICS(input, { defaultTimeZone: REFERENCE_ZONE });
    assert.ok(Array.isArray(result.events));
    assert.ok(Array.isArray(result.errors));
  }
  const unknownZone = parseICS(inputs[3], { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(unknownZone.events, []);
  assert.ok(unknownZone.errors.some((error) => error.includes('No/Such')));
});

test('CAL-03: all-day values stay date-only across a DST change', () => {
  const { events, errors } = parseICS(read('all-day-dst.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.deepEqual(errors, []);
  const [trip, dstDay, , fold] = events;
  assert.equal(trip.allDay, true);
  assert.equal(trip.start.date, '2024-03-30');
  assert.equal(trip.durationMinutes, 3 * 1440);
  assert.equal(dstDay.start.date, '2024-03-31');
  assert.equal(dstDay.durationMinutes, 1440);
  assert.deepEqual(dstDay.exdates, ['2025-03-31']);

  const exported = serializeICS(events);
  assert.match(exported, /DTSTART;VALUE=DATE:20240330/);
  assert.match(exported, /DTEND;VALUE=DATE:20240402/);
  assert.match(exported, /EXDATE;VALUE=DATE:20250331/);
  assert.ok(!/DTSTART:20240330T000000Z/.test(exported), 'an all-day value must never become a UTC instant');

  // The same file read in a UTC+14 reference zone keeps the same calendar days.
  const east = parseICS(read('all-day-dst.ics'), { defaultTimeZone: 'Pacific/Kiritimati' });
  assert.deepEqual(east.events.slice(0, 2).map((event) => event.start.date), ['2024-03-30', '2024-03-31']);
  assert.equal(east.events[1].durationMinutes, 1440);

  const occurrences = expandOccurrences(dstDay, '2024-03-01', '2026-12-31');
  assert.deepEqual(occurrences.map((occurrence) => occurrence.date), ['2024-03-31', '2025-03-31'].filter((date) => date !== '2025-03-31'));
  assert.equal(occurrences[0].allDay, true);
  assert.equal(occurrences[0].time, null);
  assert.equal(fold.start.time, '02:30');
});

test('DST gap and overlap resolutions are named in the import report', () => {
  const { warnings } = parseICS(read('all-day-dst.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.ok(warnings.some((warning) => warning.includes('DST gap')));
  assert.ok(warnings.some((warning) => warning.includes('ambiguous')));
});

test('duplicate UIDs are reported and renamed; an override before its master still attaches', () => {
  const duplicates = parseICS([
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:same', 'DTSTAMP:20240101T000000Z', 'DTSTART:20240101T090000Z', 'SUMMARY:A', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:same', 'DTSTAMP:20240101T000000Z', 'DTSTART:20240102T090000Z', 'SUMMARY:B', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n'));
  assert.equal(duplicates.events.length, 2);
  assert.equal(duplicates.duplicates.length, 1);
  assert.notEqual(duplicates.events[0].uid, duplicates.events[1].uid);
  assert.notEqual(duplicates.events[0].id, duplicates.events[1].id);

  const apple = parseICS(read('apple-overrides.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.equal(apple.events.length, 1, 'an override before its master must not become a second event');
  assert.equal(apple.events[0].overrides.length, 1);
  assert.equal(apple.events[0].overrides[0].title, 'جلسه منتقل‌شده');
  assert.deepEqual(apple.events[0].reminders, [
    { minutesBefore: 70, method: 'popup' },
    { minutesBefore: 60, method: 'popup' }
  ]);

  const orphan = parseICS([
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:orphan', 'DTSTAMP:20240101T000000Z',
    'RECURRENCE-ID:20240102T090000Z', 'DTSTART:20240102T100000Z', 'SUMMARY:تنها', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n'));
  assert.equal(orphan.events.length, 1, 'an orphan override stays visible');
  assert.deepEqual(orphan.orphanOverrides, ['orphan']);
  assert.ok(orphan.warnings.some((warning) => warning.includes('Orphan')));
});

test('TZID values resolve from IANA, Windows and vendor-prefixed ids', () => {
  assert.deepEqual(resolveIcsTimeZone('Europe/Amsterdam'), { id: 'Europe/Amsterdam', mapped: false });
  assert.deepEqual(resolveIcsTimeZone('W. Europe Standard Time'), { id: 'Europe/Amsterdam', mapped: true });
  assert.deepEqual(resolveIcsTimeZone('/mozilla.org/20050126_1/Asia/Tehran'), { id: 'Asia/Tehran', mapped: true });
  assert.equal(resolveIcsTimeZone('Mars/Olympus'), null);
  assert.equal(resolveIcsTimeZone(''), null);
  assert.equal(resolveIcsTimeZone(undefined), null);

  const outlook = parseICS(read('outlook-windows-zone.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.equal(outlook.events[1].start.tz, 'Europe/Amsterdam');
  assert.ok(outlook.warnings.some((warning) => warning.includes('W. Europe Standard Time')));

  const lightning = parseICS(read('lightning-prefixed-zone.ics'), { defaultTimeZone: REFERENCE_ZONE });
  assert.equal(lightning.events[0].start.tz, 'Asia/Tehran');
  assert.equal(lightning.events[0].start.time, '18:30');
});

test('text escaping survives a round-trip, including backslashes and escaped commas', () => {
  assert.equal(unescapeText('a\\\\nb'), 'a\\nb');
  assert.equal(unescapeText('a\\,b'), 'a,b');
  assert.equal(unescapeText('a\\;b'), 'a;b');
  assert.equal(unescapeText('a\\Nb'), 'a\nb');
  assert.equal(unescapeText('a\\xb'), 'a\\xb', 'an unknown escape keeps its text');
  const original = 'پوشهٔ C:\\کار\\گزارش، نسخهٔ ۲؛ خط دوم\nخط سوم';
  assert.equal(unescapeText(escapeText(original)), original);
  assert.equal(firstCategory('مطالعه\\,عمیق,شخصی'), 'مطالعه,عمیق');
  assert.equal(firstCategory('کاری,شخصی'), 'کاری');
  assert.equal(firstCategory(''), null);
});

test('the report strings exist in both locales', () => {
  for (const key of ['unsupportedComponents', 'icsExportUnsupported', 'unsupportedProps']) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
  assert.match(STRINGS.en.icsExportUnsupported, /\{props\}/);
  assert.match(STRINGS.fa.icsExportUnsupported, /\{props\}/);
});
