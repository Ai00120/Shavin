// Trading session calendar (P6-01 / CAL-07, TRD-01).  A session is a schedule,
// not market data: an IANA zone, working weekdays, a local wall-clock window
// that may cross midnight, and explicit non-trading dates.  Nothing here reads
// a price, emits a signal or writes the document; the day view only draws the
// open windows this module returns.
import { addDaysToISO, isValidISO } from './civil.js';
import { resolveTimeZoneId, sessionWindowsForDate, wallTimeToInstant } from './timezone.js';

// A session keeps at most this many non-trading dates.  storage.js imports the
// same constant so the saved shape and the selector cannot drift apart.
export const SESSION_EXCEPTIONS_MAX = 60;

export function isValidSessionDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && isValidISO(value);
}

/** Non-trading dates of a session, sorted and deduplicated, invalid ones dropped. */
export function sessionExceptions(session) {
  const list = Array.isArray(session?.exceptions) ? session.exceptions : [];
  return [...new Set(list.filter(isValidSessionDate))].sort();
}

/**
 * A non-trading date closes the window that *starts* on that local date, so an
 * overnight session is closed with its whole after-midnight part.  The next
 * local date's window is unaffected: a holiday belongs to the trading day it
 * starts, not to the calendar day its close happens to fall on.
 */
export function isSessionException(session, dateISO) {
  return sessionExceptions(session).includes(dateISO);
}

/** Local hours of a session, e.g. "09:30–16:00". */
export function sessionHoursLabel(session) {
  return `${session?.start ?? ''}–${session?.end ?? ''}`;
}

/** Display label of a session: the user label, else its hours. */
export function sessionLabel(session) {
  const label = typeof session?.label === 'string' ? session.label.trim() : '';
  return label || sessionHoursLabel(session);
}

/**
 * Projects every enabled session onto one reference-zone day.  A window is
 * resolved in the session's own zone (so DST keeps the wall clock fixed) and
 * clipped to the reference day, which is what the timeline draws.  The result
 * is read-only: it carries no price, signal or recommendation.
 */
export function projectSessionBands({
  sessions = [], date, timeZoneId, dayStartMs, dayEndMs, dayMinutes
} = {}) {
  if (!isValidISO(date)) throw new RangeError(`Invalid date: ${date}`);
  const referenceZone = resolveTimeZoneId(timeZoneId);
  if (!referenceZone) throw new RangeError(`Invalid time zone: ${timeZoneId}`);
  const startMs = dayStartMs ?? wallTimeToInstant(date, '00:00', referenceZone).instant.getTime();
  const endMs = dayEndMs ?? wallTimeToInstant(addDaysToISO(date, 1), '00:00', referenceZone).instant.getTime();
  const totalMinutes = dayMinutes ?? Math.round((endMs - startMs) / 60000);

  const bands = [];
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || session.enabled === false) continue;
    const sessionZone = resolveTimeZoneId(session.timeZoneId);
    if (!sessionZone) continue;
    // A session zone can be a day ahead or behind the reference zone, and an
    // overnight window reaches into the following local date.
    for (let offset = -2; offset <= 1; offset += 1) {
      const localDate = addDaysToISO(date, offset);
      for (const window of sessionWindowsForDate(session, localDate)) {
        const from = Math.max(window.startInstant.getTime(), startMs);
        const to = Math.min(window.endInstant.getTime(), endMs);
        if (to <= from) continue;
        bands.push({
          kind: 'session',
          sessionId: session.id,
          label: sessionLabel(session),
          timeZoneId: sessionZone,
          start: session.start,
          end: session.end,
          hours: sessionHoursLabel(session),
          startDate: window.startDate,
          endDate: window.endDate,
          overnight: window.overnight,
          startInstant: window.startInstant,
          endInstant: window.endInstant,
          startMinute: Math.round((from - startMs) / 60000),
          endMinute: Math.min(totalMinutes, Math.max(0, Math.round((to - startMs) / 60000))),
          continuesBefore: window.startInstant.getTime() < startMs,
          continuesAfter: window.endInstant.getTime() > endMs,
          startStatus: window.startStatus,
          endStatus: window.endStatus
        });
      }
    }
  }
  bands.sort((a, b) => a.startMinute - b.startMinute
    || a.endMinute - b.endMinute
    || a.label.localeCompare(b.label));
  return bands;
}
