// Companion clocks and trading sessions (P3-03).  Every expectation is derived
// from Intl: the tests pin the wall clock and the automatic DST behaviour of
// four representative zones plus the overnight session boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  companionClocks, sessionWindowsForDate, sessionStateAt, nextSessionTransition,
  windowsTimeZoneToIana, resolveTimeZoneId, weekdayIndexForISO, isValidSessionTime,
  wallParts, zoneOffsetMinutes, isValidTimeZone, WINDOWS_TIME_ZONES
} from '../src/ShavinCalendar.App/Web/js/core/timezone.js';

const SOURCE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..', 'src', 'ShavinCalendar.App', 'Web', 'js', 'core', 'timezone.js'
);

const ZONES = [
  { id: 'Europe/Amsterdam', label: '', enabled: true },
  { id: 'Asia/Tehran', label: '', enabled: true },
  { id: 'America/New_York', label: '', enabled: true },
  { id: 'Australia/Lord_Howe', label: '', enabled: true }
];

const byZone = (clocks) => Object.fromEntries(clocks.map((clock) => [clock.id, clock]));

test('companion clocks show the local wall clock of each zone in winter', () => {
  const clocks = byZone(companionClocks(new Date('2024-01-15T12:00:00Z'), ZONES));
  assert.equal(clocks['Europe/Amsterdam'].time, '13:00');
  assert.equal(clocks['Europe/Amsterdam'].offsetMinutes, 60);
  assert.equal(clocks['Asia/Tehran'].time, '15:30');
  assert.equal(clocks['Asia/Tehran'].offsetMinutes, 210);
  assert.equal(clocks['America/New_York'].time, '07:00');
  assert.equal(clocks['America/New_York'].offsetMinutes, -300);
  assert.equal(clocks['Australia/Lord_Howe'].time, '23:00', 'Lord Howe is on +11:00 DST in January');
  assert.equal(clocks['Australia/Lord_Howe'].offsetMinutes, 660);
  for (const clock of Object.values(clocks)) {
    assert.equal(clock.date, '2024-01-15');
    assert.match(clock.offsetLabel, /^UTC[+-]\d{2}:\d{2}$/);
  }
});

test('the same zones follow their DST rules automatically in summer', () => {
  const clocks = byZone(companionClocks(new Date('2024-07-01T12:00:00Z'), ZONES));
  assert.equal(clocks['Europe/Amsterdam'].time, '14:00');
  assert.equal(clocks['Europe/Amsterdam'].offsetMinutes, 120);
  assert.equal(clocks['Asia/Tehran'].time, '15:30', 'Iran has no DST since 2022');
  assert.equal(clocks['Asia/Tehran'].offsetMinutes, 210);
  assert.equal(clocks['America/New_York'].time, '08:00');
  assert.equal(clocks['America/New_York'].offsetMinutes, -240);
  assert.equal(clocks['Australia/Lord_Howe'].time, '22:30', 'half-hour standard offset in July');
  assert.equal(clocks['Australia/Lord_Howe'].offsetMinutes, 630);
  for (const clock of Object.values(clocks)) {
    assert.equal(clock.offsetMinutes, zoneOffsetMinutes(clock.id, new Date('2024-07-01T12:00:00Z')),
      `${clock.id}: displayed offset must come from Intl, not a constant`);
  }
});

test('Lord Howe half-hour DST transition is reflected on the clock', () => {
  const before = byZone(companionClocks(new Date('2024-10-05T15:00:00Z'), ZONES))['Australia/Lord_Howe'];
  const after = byZone(companionClocks(new Date('2024-10-05T15:45:00Z'), ZONES))['Australia/Lord_Howe'];
  assert.equal(before.time, '01:30');
  assert.equal(before.offsetMinutes, 630);
  assert.equal(after.time, '02:45', 'the 02:00-02:30 wall clock does not exist');
  assert.equal(after.offsetMinutes, 660);
});

test('labels are clear, fall back to the IANA id, and disabled zones are hidden', () => {
  const clocks = companionClocks(new Date('2024-07-01T12:00:00Z'), [
    { id: 'Europe/Amsterdam', label: 'Amsterdam office', enabled: true },
    { id: 'Asia/Tehran', label: '', enabled: true },
    { id: 'America/New_York', label: 'New York', enabled: false }
  ]);
  assert.deepEqual(clocks.map((clock) => clock.label), ['Amsterdam office', 'Asia/Tehran']);
  assert.deepEqual(clocks.map((clock) => clock.id), ['Europe/Amsterdam', 'Asia/Tehran']);
  assert.equal(companionClocks(new Date(), []).length, 0);
  assert.equal(companionClocks(new Date(), [{ id: 'Not/AZone', enabled: true }]).length, 0);
});

test('a daytime session opens and closes on its local wall clock', () => {
  const session = {
    id: 'nyse', label: 'NYSE', timeZoneId: 'America/New_York',
    weekdays: [1, 2, 3, 4, 5], start: '09:30', end: '16:00', enabled: true
  };
  assert.equal(sessionStateAt(new Date('2024-03-11T13:30:00Z'), session).open, true, '09:30 EDT Monday');
  assert.equal(sessionStateAt(new Date('2024-03-11T13:29:00Z'), session).open, false, 'one minute before the open');
  assert.equal(sessionStateAt(new Date('2024-03-11T20:00:00Z'), session).open, false, '16:00 EDT is the exclusive close');
  assert.equal(sessionStateAt(new Date('2024-03-16T15:00:00Z'), session).open, false, 'Saturday is not a working day');
  const window = sessionWindowsForDate(session, '2024-03-11')[0];
  assert.equal(window.overnight, false);
  assert.equal(window.endDate, '2024-03-11');
  assert.equal(wallParts(window.startInstant, 'America/New_York').time, '09:30');
});

test('an overnight session stays open across midnight and into the next day', () => {
  const session = {
    id: 'overnight', label: 'Overnight', timeZoneId: 'America/New_York',
    weekdays: [1, 2, 3, 4, 5], start: '22:00', end: '06:00', enabled: true
  };
  const lateMonday = sessionStateAt(new Date('2024-03-12T03:00:00Z'), session);
  assert.equal(lateMonday.open, true, '23:00 EDT Monday');
  assert.equal(lateMonday.window.endDate, '2024-03-12', 'the end belongs to the next local date');
  assert.equal(lateMonday.window.endInstant.toISOString(), '2024-03-12T10:00:00.000Z', '06:00 EDT Tuesday');

  assert.equal(sessionStateAt(new Date('2024-03-12T09:00:00Z'), session).open, true, '05:00 EDT Tuesday is still Monday\'s window');
  assert.equal(sessionStateAt(new Date('2024-03-12T11:00:00Z'), session).open, false, '07:00 EDT Tuesday is closed');

  const fridayOnly = { ...session, weekdays: [5] };
  assert.equal(sessionStateAt(new Date('2024-03-16T09:00:00Z'), fridayOnly).open, true, 'Saturday 05:00 belongs to Friday\'s window');
  assert.equal(sessionStateAt(new Date('2024-03-16T11:00:00Z'), fridayOnly).open, false);
});

test('the next session transition points at the correct boundary', () => {
  const session = {
    id: 'overnight', label: 'Overnight', timeZoneId: 'America/New_York',
    weekdays: [1, 2, 3, 4, 5], start: '22:00', end: '06:00', enabled: true
  };
  const closing = nextSessionTransition(new Date('2024-03-12T03:00:00Z'), session);
  assert.equal(closing.type, 'close');
  assert.equal(closing.time, '06:00');
  assert.equal(closing.instant.toISOString(), '2024-03-12T10:00:00.000Z');

  const opening = nextSessionTransition(new Date('2024-03-12T11:00:00Z'), session);
  assert.equal(opening.type, 'open');
  assert.equal(opening.time, '22:00');
  assert.equal(opening.date, '2024-03-12');
  assert.equal(opening.instant.toISOString(), '2024-03-13T02:00:00.000Z');
  assert.equal(nextSessionTransition(new Date(), { ...session, timeZoneId: 'Not/AZone' }), null);
});

test('session wall clocks stay fixed across DST transitions', () => {
  const session = {
    id: 'amsterdam', timeZoneId: 'Europe/Amsterdam',
    weekdays: [1], start: '09:00', end: '17:00', enabled: true
  };
  const before = sessionWindowsForDate(session, '2024-03-25')[0];
  const after = sessionWindowsForDate(session, '2024-04-01')[0];
  assert.equal(wallParts(before.startInstant, 'Europe/Amsterdam').time, '09:00');
  assert.equal(wallParts(after.startInstant, 'Europe/Amsterdam').time, '09:00');
  assert.equal(before.startInstant.toISOString(), '2024-03-25T08:00:00.000Z');
  assert.equal(after.startInstant.toISOString(), '2024-04-01T07:00:00.000Z');
  assert.equal(zoneOffsetMinutes('Europe/Amsterdam', after.startInstant) - zoneOffsetMinutes('Europe/Amsterdam', before.startInstant), 60);
});

test('Lord Howe sessions keep their wall clock across the half-hour DST shift', () => {
  const session = {
    id: 'lord-howe', timeZoneId: 'Australia/Lord_Howe',
    weekdays: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '17:00', enabled: true
  };
  const winter = sessionWindowsForDate(session, '2024-07-01')[0];
  const summer = sessionWindowsForDate(session, '2024-10-06')[0];
  assert.equal(wallParts(winter.startInstant, 'Australia/Lord_Howe').time, '09:00');
  assert.equal(wallParts(summer.startInstant, 'Australia/Lord_Howe').time, '09:00');
  assert.equal(winter.startInstant.toISOString(), '2024-06-30T22:30:00.000Z');
  assert.equal(summer.startInstant.toISOString(), '2024-10-05T22:00:00.000Z');
});

test('DST gap and overlap are reported on session boundaries, not hidden', () => {
  const gap = sessionWindowsForDate({
    timeZoneId: 'Europe/Amsterdam', weekdays: [0], start: '02:00', end: '04:00'
  }, '2024-03-31')[0];
  assert.equal(gap.startStatus, 'nonexistent');
  assert.equal(wallParts(gap.startInstant, 'Europe/Amsterdam').time, '03:00', 'resolved to the first valid wall time');
  assert.equal(gap.endStatus, 'ok');

  const overlap = sessionWindowsForDate({
    timeZoneId: 'Europe/Amsterdam', weekdays: [0], start: '02:30', end: '04:00'
  }, '2024-10-27')[0];
  assert.equal(overlap.startStatus, 'ambiguous');
  assert.equal(overlap.startInstant.toISOString(), '2024-10-27T00:30:00.000Z', 'the first occurrence is used');
});

test('invalid sessions never produce a window', () => {
  assert.equal(isValidSessionTime('09:30'), true);
  assert.equal(isValidSessionTime('24:00'), false);
  assert.equal(isValidSessionTime('9:30'), false);
  assert.equal(sessionWindowsForDate({ timeZoneId: 'UTC', weekdays: [1], start: '10:00', end: '10:00' }, '2024-03-11').length, 0);
  assert.equal(sessionWindowsForDate({ timeZoneId: 'Not/AZone', weekdays: [1], start: '10:00', end: '11:00' }, '2024-03-11').length, 0);
  assert.equal(sessionWindowsForDate({ timeZoneId: 'UTC', weekdays: [2], start: '10:00', end: '11:00' }, '2024-03-11').length, 0, 'Monday is not a working day');
});

test('weekdayIndexForISO is the calendar weekday, independent of the host zone', () => {
  assert.equal(weekdayIndexForISO('2024-03-11'), 1, 'Monday');
  assert.equal(weekdayIndexForISO('2024-03-16'), 6, 'Saturday');
});

test('Windows time zone ids map to IANA ids and reject unknown names', () => {
  assert.equal(windowsTimeZoneToIana('Iran Standard Time'), 'Asia/Tehran');
  assert.equal(windowsTimeZoneToIana('W. Europe Standard Time'), 'Europe/Amsterdam');
  assert.equal(windowsTimeZoneToIana('Eastern Standard Time'), 'America/New_York');
  assert.equal(windowsTimeZoneToIana('Lord Howe Standard Time'), 'Australia/Lord_Howe');
  assert.equal(windowsTimeZoneToIana('UTC'), 'UTC');
  assert.equal(windowsTimeZoneToIana('eastern standard time'), 'America/New_York', 'lookup is case-insensitive');
  assert.equal(windowsTimeZoneToIana('  Iran Standard Time  '), 'Asia/Tehran', 'surrounding spaces are ignored');
  assert.equal(windowsTimeZoneToIana('Mars Standard Time'), null);
  assert.equal(windowsTimeZoneToIana(''), null);
  assert.equal(windowsTimeZoneToIana(null), null);
  assert.equal(windowsTimeZoneToIana(42), null);

  for (const [windowsId, iana] of Object.entries(WINDOWS_TIME_ZONES)) {
    assert.equal(isValidTimeZone(iana), true, `${windowsId} maps to a valid IANA zone (${iana})`);
    assert.equal(resolveTimeZoneId(windowsId), iana);
  }
  assert.equal(resolveTimeZoneId('Asia/Tehran'), 'Asia/Tehran');
  assert.equal(resolveTimeZoneId(' Not/AZone '), null);
  assert.equal(resolveTimeZoneId(undefined), null);
});

test('companion clocks never use a fixed offset or the host zone', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');
  assert.equal(source.includes('getTimezoneOffset'), false, 'the host offset must not leak into zone display');
  assert.equal(/(?:offsetMinutes|offsetLabel)\s*[:=]\s*[+-]?\d/.test(source), false, 'offsets are computed by Intl, never assigned as numbers');
});
