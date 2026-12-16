// Trading-session calendar contract (P6-01 / CAL-07, TRD-01).  A session is a
// schedule in its own IANA zone: working weekdays, a wall-clock window that may
// cross midnight, and explicit non-trading dates.  The tests pin the DST and
// overnight boundaries, the exception semantics and the read-only projection
// onto the reference-zone day that the timeline draws.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SESSION_EXCEPTIONS_MAX, isValidSessionDate, sessionExceptions, isSessionException,
  sessionLabel, projectSessionBands
} from '../src/ShavinCalendar.App/Web/js/core/trading-sessions.js';
import {
  sessionWindowsForDate, sessionStateAt, nextSessionTransition
} from '../src/ShavinCalendar.App/Web/js/core/timezone.js';
import { buildDayTimeline } from '../src/ShavinCalendar.App/Web/js/core/day-timeline.js';
import { normalizePreferences } from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const session = (extra = {}) => ({
  id: 'nyse', label: 'NYSE', timeZoneId: 'America/New_York',
  weekdays: [1, 2, 3, 4, 5], start: '09:30', end: '16:00', exceptions: [], ...extra
});
const minutes = (window) => (window.endInstant - window.startInstant) / 60000;
const bands = (sessions, date, timeZoneId = 'Asia/Tehran') => projectSessionBands({ sessions, date, timeZoneId });

test('non-trading dates are validated, deduplicated, sorted and capped', () => {
  assert.equal(isValidSessionDate('2024-02-29'), true, 'a leap day is a real date');
  for (const value of ['2023-02-29', '2024-13-01', '2024-1-1', '', null, 20240101, 'tomorrow']) {
    assert.equal(isValidSessionDate(value), false, `${String(value)} is not an ISO date`);
  }

  const prefs = normalizePreferences({
    tradingSessions: [session({
      exceptions: ['2024-03-20', '2024-01-01', '2024-03-20', 'not-a-date', '2023-02-29', null]
    })]
  });
  assert.deepEqual(prefs.tradingSessions[0].exceptions, ['2024-01-01', '2024-03-20']);

  const many = Array.from({ length: SESSION_EXCEPTIONS_MAX + 10 }, (_, index) => {
    const day = String((index % 28) + 1).padStart(2, '0');
    const month = String(Math.floor(index / 28) + 1).padStart(2, '0');
    return `2025-${month}-${day}`;
  });
  const capped = normalizePreferences({ tradingSessions: [session({ exceptions: many })] });
  assert.equal(capped.tradingSessions[0].exceptions.length, SESSION_EXCEPTIONS_MAX);

  const legacy = normalizePreferences({ tradingSessions: [session({ exceptions: undefined })] });
  assert.equal(Object.hasOwn(legacy.tradingSessions[0], 'exceptions'), false,
    'a session saved before exceptions existed keeps its exact shape');

  assert.deepEqual(sessionExceptions({ exceptions: ['2024-05-01', '2024-01-01', '2024-05-01'] }), ['2024-01-01', '2024-05-01']);
  assert.equal(isSessionException(session({ exceptions: ['2024-01-01'] }), '2024-01-01'), true);
  assert.equal(isSessionException(session({ exceptions: ['2024-01-01'] }), '2024-01-02'), false);
});

test('a non-trading date closes the window that starts on that local date', () => {
  const closed = session({ exceptions: ['2024-03-11'] });
  assert.equal(sessionWindowsForDate(closed, '2024-03-11').length, 0);
  assert.equal(sessionWindowsForDate(closed, '2024-03-12').length, 1, 'the next trading day is unaffected');
  assert.equal(sessionStateAt(new Date('2024-03-11T14:00:00Z'), closed).open, false, 'Monday 10:00 EDT is closed');
  assert.equal(sessionStateAt(new Date('2024-03-12T14:00:00Z'), closed).open, true, 'Tuesday 10:00 EDT reopens');

  const overnight = session({ start: '22:00', end: '06:00', exceptions: ['2024-03-11'] });
  assert.equal(sessionWindowsForDate(overnight, '2024-03-11').length, 0);
  assert.equal(sessionStateAt(new Date('2024-03-12T03:00:00Z'), overnight).open, false,
    'the after-midnight part of a closed overnight window is closed too');
  assert.equal(sessionStateAt(new Date('2024-03-13T03:00:00Z'), overnight).open, true,
    'the following overnight window is open');

  const nextDayClosed = session({ start: '22:00', end: '06:00', exceptions: ['2024-03-12'] });
  assert.equal(sessionStateAt(new Date('2024-03-12T03:00:00Z'), nextDayClosed).open, true,
    'an exception on the next date does not close the window that started the night before');
  assert.equal(sessionStateAt(new Date('2024-03-13T03:00:00Z'), nextDayClosed).open, false,
    'the window that starts on the exception date is closed');

  const next = nextSessionTransition(new Date('2024-03-15T00:00:00Z'), session({ exceptions: ['2024-03-15'] }));
  assert.equal(next.date, '2024-03-18', 'the transition skips the closed Friday and opens on Monday');
  assert.equal(next.type, 'open');
});

test('a session keeps its wall clock across DST in both directions', () => {
  const spring = sessionWindowsForDate(session(), '2024-03-11')[0];
  assert.equal(minutes(spring), 390, '09:30-16:00 is 6h30m on a spring-forward day');
  assert.equal(spring.startStatus, 'ok');
  assert.equal(spring.endStatus, 'ok');

  const autumn = sessionWindowsForDate(session(), '2024-11-04')[0];
  assert.equal(minutes(autumn), 390, '09:30-16:00 is 6h30m after the autumn fold as well');

  const gap = sessionWindowsForDate(session({ weekdays: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '04:00' }), '2024-11-03')[0];
  assert.equal(minutes(gap), 300, 'the repeated hour is real elapsed time, not a faked wall-clock hour');

  const lordHowe = sessionWindowsForDate(
    session({ timeZoneId: 'Australia/Lord_Howe', weekdays: [0, 1, 2, 3, 4, 5, 6], start: '01:00', end: '03:00' }),
    '2024-10-06'
  )[0];
  assert.equal(minutes(lordHowe), 90, 'the half-hour DST jump is 90 real minutes');
  assert.equal(lordHowe.startStatus, 'ok');
  assert.equal(lordHowe.endStatus, 'ok');
});

test('an overnight session keeps its boundary on a DST night', () => {
  const overnight = session({ start: '22:00', end: '06:00', weekdays: [0, 1, 2, 3, 4, 5, 6] });
  // 2024-03-09 is the Saturday before the spring-forward Sunday in New York:
  // 22:00 EST -> 06:00 EDT is seven real hours.
  const window = sessionWindowsForDate(overnight, '2024-03-09')[0];
  assert.equal(window.overnight, true);
  assert.equal(minutes(window), 420, 'seven real hours instead of eight');
  assert.equal(window.endDate, '2024-03-10');
  assert.equal(sessionStateAt(new Date('2024-03-10T09:00:00Z'), overnight).open, true, '05:00 EDT is still open');
  assert.equal(sessionStateAt(new Date('2024-03-10T10:00:00Z'), overnight).open, false, '06:00 EDT closes');
});

test('sessions project onto the reference-zone day and clip at midnight', () => {
  const [nyse] = bands([session()], '2024-03-11');
  assert.equal(nyse.startMinute, 1020, '09:30 EDT is 17:00 in Tehran');
  assert.equal(nyse.endMinute, 1410, '16:00 EDT is 23:30 in Tehran');
  assert.equal(nyse.timeZoneId, 'America/New_York');
  assert.equal(nyse.start, '09:30');
  assert.equal(nyse.end, '16:00');
  assert.equal(nyse.continuesBefore, false);
  assert.equal(nyse.continuesAfter, false);

  const overnight = session({ start: '22:00', end: '06:00' });
  const [band] = bands([overnight], '2024-03-12');
  assert.equal(band.startMinute, 330, '22:00 EDT Monday is 05:30 Tuesday in Tehran');
  assert.equal(band.endMinute, 810, '06:00 EDT Tuesday is 13:30 in Tehran');
  assert.equal(band.startDate, '2024-03-11');
  assert.equal(band.endDate, '2024-03-12');
  assert.equal(band.overnight, true);

  // A window that ends after the reference midnight is clipped, not wrapped.
  const late = session({ start: '15:00', end: '22:00' });
  const clipped = bands([late], '2024-03-11')[0];
  assert.equal(clipped.endMinute, 1440);
  assert.equal(clipped.continuesAfter, true);
  assert.equal(clipped.startMinute, 1350, '15:00 EDT is 22:30 in Tehran');

  // A window that started before the reference midnight keeps its remaining part.
  const early = bands([session({ start: '05:00', end: '09:00' })], '2024-03-12', 'Pacific/Kiritimati')[0];
  assert.equal(early.startMinute, 0);
  assert.equal(early.continuesBefore, true);
  assert.equal(early.endMinute, 180, '09:00 EDT is 03:00 the next day in Kiritimati');
});

test('multiple sessions in different zones are all drawn and sorted', () => {
  const list = [
    session({ id: 'nyse', label: 'NYSE', timeZoneId: 'America/New_York', start: '09:30', end: '16:00' }),
    session({ id: 'lse', label: 'LSE', timeZoneId: 'Europe/London', start: '08:00', end: '16:30' }),
    session({ id: 'tse', label: 'TSE', timeZoneId: 'Asia/Tokyo', start: '09:00', end: '15:00' }),
    session({ id: 'off', label: 'Off', timeZoneId: 'UTC', start: '00:00', end: '23:59', enabled: false })
  ];
  const drawn = bands(list, '2024-03-11');
  assert.deepEqual(drawn.map((band) => band.sessionId), ['tse', 'lse', 'nyse'], 'sorted by start minute, disabled skipped');
  assert.equal(new Set(drawn.map((band) => band.startMinute)).size, 3);
  assert.equal(bands([], '2024-03-11').length, 0);
  assert.deepEqual(drawn.map((band) => band.timeZoneId), ['Asia/Tokyo', 'Europe/London', 'America/New_York']);
});

test('a non-trading date removes only that day from the timeline', () => {
  const closed = session({ exceptions: ['2024-03-11'] });
  assert.equal(bands([closed], '2024-03-11').length, 0);
  assert.equal(bands([closed], '2024-03-12').length, 1);
  assert.equal(bands([closed], '2024-03-18').length, 1, 'the same weekday later is open again');
});

test('the day timeline carries session bands without changing the event geometry', () => {
  const model = buildDayTimeline({
    occurrences: [], tasks: [], sessions: [session({ exceptions: ['2024-03-11'] })],
    date: '2024-03-12', timeZoneId: 'Asia/Tehran'
  });
  assert.equal(model.sessionBands.length, 1);
  assert.deepEqual(model.blocks, []);
  assert.equal(model.dayMinutes, 1440);
  assert.equal(model.gaps.length, 1);

  const withoutSessions = buildDayTimeline({ date: '2024-03-12', timeZoneId: 'Asia/Tehran' });
  assert.deepEqual(withoutSessions.sessionBands, [], 'the parameter is optional and backward compatible');

  const closed = buildDayTimeline({ sessions: [session({ exceptions: ['2024-03-11'] })], date: '2024-03-11', timeZoneId: 'Asia/Tehran' });
  assert.deepEqual(closed.sessionBands, []);
});

test('the projection is read-only and carries no market signal', () => {
  const stored = [session({ exceptions: ['2024-03-11'] })];
  const snapshot = JSON.parse(JSON.stringify(stored));
  const drawn = bands(stored, '2024-03-12');
  assert.deepEqual(stored, snapshot, 'the stored session is never rewritten');
  for (const band of drawn) {
    for (const key of Object.keys(band)) {
      assert.doesNotMatch(key, /price|signal|recommend|forecast|action|order|position/i, `unexpected band field ${key}`);
    }
  }
  const source = read('src/ShavinCalendar.App/Web/js/core/trading-sessions.js');
  assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket|https?:\/\//, 'no network egress in the session model');
  const view = read('src/ShavinCalendar.App/Web/js/ui/views.js');
  assert.doesNotMatch(view, /innerHTML|document\.write|eval\s*\(/, 'the timeline uses safe DOM construction only');
});

test('labels fall back to the local hours and every session string exists in both locales', () => {
  assert.equal(sessionLabel({ label: 'NYSE', start: '09:30', end: '16:00' }), 'NYSE');
  assert.equal(sessionLabel({ label: '  ', start: '09:30', end: '16:00' }), '09:30–16:00');
  for (const key of [
    'sessionExceptions', 'sessionExceptionDate', 'addException', 'noExceptions',
    'sessionExceptionExists', 'sessionExceptionsFull', 'invalidSessionDate',
    'sessionExceptionToday', 'sessionsToday', 'noSessionToday'
  ]) {
    assert.ok(STRINGS.fa[key], `fa is missing ${key}`);
    assert.ok(STRINGS.en[key], `en is missing ${key}`);
  }
});
