// IANA time-zone helpers built on Intl.  Timed events keep a wall clock plus a
// zone id; conversion to an instant is explicit so DST gaps and overlaps can be
// surfaced to the user instead of being silently guessed.
import { addDaysToISO, isoToJDN, weekdayFromJDN } from './civil.js';

const formatterCache = new Map();

function formatterFor(timeZone) {
  let dtf = formatterCache.get(timeZone);
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    formatterCache.set(timeZone, dtf);
  }
  return dtf;
}

export function isValidTimeZone(timeZone) {
  try {
    formatterFor(timeZone).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function systemTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function wallParts(instant, timeZone) {
  const parts = Object.fromEntries(
    formatterFor(timeZone).formatToParts(instant).map((p) => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`,
    second: Number(parts.second),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute)
  };
}

export function zoneOffsetMinutes(timeZone, instant) {
  const p = wallParts(instant, timeZone);
  const asUTC = Date.UTC(
    Number(p.date.slice(0, 4)), Number(p.date.slice(5, 7)) - 1, Number(p.date.slice(8, 10)),
    p.hour, p.minute, p.second
  );
  return Math.round((asUTC - instant.getTime()) / 60000);
}

function partsMatch(instant, target, timeZone) {
  const p = wallParts(instant, timeZone);
  return p.date === target.date && p.hour === target.hour && p.minute === target.minute;
}

// Converts a wall-clock date/time in `timeZone` to an instant.
// status: ok | ambiguous | nonexistent
export function wallTimeToInstant(dateISO, timeHHMM, timeZone) {
  if (!isValidTimeZone(timeZone)) throw new RangeError(`Unknown time zone: ${timeZone}`);
  const m = /^(\d{2}):(\d{2})$/.exec(timeHHMM);
  if (!m) throw new RangeError(`Invalid time: ${timeHHMM}`);
  const [y, mo, d] = dateISO.split('-').map(Number);
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) throw new RangeError(`Invalid time: ${timeHHMM}`);
  const target = { date: dateISO, hour, minute };
  const base = Date.UTC(y, mo - 1, d, hour, minute);

  const offsets = new Set();
  for (const deltaHours of [-36, -12, 0, 12, 36]) {
    offsets.add(zoneOffsetMinutes(timeZone, new Date(base + deltaHours * 3600000)));
  }

  const candidates = [];
  for (const offset of offsets) {
    const candidate = new Date(base - offset * 60000);
    if (zoneOffsetMinutes(timeZone, candidate) === offset && partsMatch(candidate, target, timeZone)) {
      if (!candidates.some((c) => c.getTime() === candidate.getTime())) candidates.push(candidate);
    }
  }
  candidates.sort((a, b) => a.getTime() - b.getTime());

  if (candidates.length === 1) {
    return {
      instant: candidates[0],
      iso: candidates[0].toISOString(),
      offsetMinutes: zoneOffsetMinutes(timeZone, candidates[0]),
      status: 'ok',
      candidates
    };
  }
  if (candidates.length > 1) {
    return {
      instant: candidates[0],
      iso: candidates[0].toISOString(),
      offsetMinutes: zoneOffsetMinutes(timeZone, candidates[0]),
      status: 'ambiguous',
      candidates
    };
  }

  // Nonexistent wall time: resolve with the offset in force before the gap,
  // which maps 02:30 to 03:30 on a spring-forward day.
  const before = zoneOffsetMinutes(timeZone, new Date(base - 36 * 3600000));
  const resolved = new Date(base - before * 60000);
  return {
    instant: resolved,
    iso: resolved.toISOString(),
    offsetMinutes: zoneOffsetMinutes(timeZone, resolved),
    status: 'nonexistent',
    candidates: [resolved]
  };
}

export function instantToWall(instant, timeZone) {
  return wallParts(instant, timeZone);
}

export function formatOffset(offsetMinutes) {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const h = String(Math.floor(abs / 60)).padStart(2, '0');
  const m = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${h}:${m}`;
}

export function addMinutesToISO(iso, minutes) {
  return new Date(new Date(iso).getTime() + minutes * 60000).toISOString();
}

export const COMMON_TIME_ZONES = Object.freeze([
  'Asia/Tehran', 'UTC', 'Europe/London', 'Europe/Amsterdam', 'Europe/Berlin',
  'Europe/Istanbul', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai',
  'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney'
]);

// Windows registry zone ids mapped to their CLDR canonical IANA zone (the
// "001" territory default).  Only ids that are actually used as a default are
// listed; unknown ids are rejected instead of guessed.  The mapping is pure
// data, so it behaves identically on Windows, Linux and in tests.
export const WINDOWS_TIME_ZONES = Object.freeze({
  UTC: 'UTC',
  'Iran Standard Time': 'Asia/Tehran',
  'W. Europe Standard Time': 'Europe/Amsterdam',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'Romance Standard Time': 'Europe/Paris',
  'GMT Standard Time': 'Europe/London',
  'FLE Standard Time': 'Europe/Kyiv',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Israel Standard Time': 'Asia/Jerusalem',
  'Arab Standard Time': 'Asia/Riyadh',
  'Arabian Standard Time': 'Asia/Dubai',
  'Arabic Standard Time': 'Asia/Baghdad',
  'Afghanistan Standard Time': 'Asia/Kabul',
  'Pakistan Standard Time': 'Asia/Karachi',
  'India Standard Time': 'Asia/Kolkata',
  'Nepal Standard Time': 'Asia/Kathmandu',
  'Sri Lanka Standard Time': 'Asia/Colombo',
  'Bangladesh Standard Time': 'Asia/Dhaka',
  'Myanmar Standard Time': 'Asia/Yangon',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'China Standard Time': 'Asia/Shanghai',
  'Taipei Standard Time': 'Asia/Taipei',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'Singapore Standard Time': 'Asia/Singapore',
  'W. Australia Standard Time': 'Australia/Perth',
  'Cen. Australia Standard Time': 'Australia/Adelaide',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'E. Australia Standard Time': 'Australia/Brisbane',
  'Tasmania Standard Time': 'Australia/Hobart',
  'Lord Howe Standard Time': 'Australia/Lord_Howe',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Alaskan Standard Time': 'America/Anchorage',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Mountain Standard Time': 'America/Denver',
  'Central Standard Time': 'America/Chicago',
  'Eastern Standard Time': 'America/New_York',
  'Atlantic Standard Time': 'America/Halifax',
  'Newfoundland Standard Time': 'America/St_Johns',
  'SA Pacific Standard Time': 'America/Bogota',
  'Argentina Standard Time': 'America/Argentina/Buenos_Aires',
  'South Africa Standard Time': 'Africa/Johannesburg',
  'Egypt Standard Time': 'Africa/Cairo',
  'Morocco Standard Time': 'Africa/Casablanca'
});

/** IANA id for a Windows zone id, or null when the id is unknown. */
export function windowsTimeZoneToIana(windowsZone) {
  if (typeof windowsZone !== 'string') return null;
  const key = windowsZone.trim();
  if (!key) return null;
  if (Object.hasOwn(WINDOWS_TIME_ZONES, key)) return WINDOWS_TIME_ZONES[key];
  const lower = key.toLowerCase();
  for (const [name, iana] of Object.entries(WINDOWS_TIME_ZONES)) {
    if (name.toLowerCase() === lower) return iana;
  }
  return null;
}

/**
 * Accepts an IANA TZID or a Windows zone id and returns a valid IANA id.
 * Returning null (instead of a fallback zone) keeps an unknown input visible
 * to the caller rather than silently showing a different city's clock.
 */
export function resolveTimeZoneId(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  if (isValidTimeZone(raw)) return raw;
  const mapped = windowsTimeZoneToIana(raw);
  return mapped && isValidTimeZone(mapped) ? mapped : null;
}

/** Local weekday index (0 = Sunday) for a calendar date, independent of zone. */
export function weekdayIndexForISO(dateISO) {
  return weekdayFromJDN(isoToJDN(dateISO));
}

/**
 * Current wall clock in every enabled companion zone.  `enabled: false` zones
 * stay in the stored list but are not rendered, so switching a zone back on
 * does not lose its label.  DST comes from Intl on every call, so no offset is
 * cached or hard-coded.
 */
export function companionClocks(instant, zones) {
  const clocks = [];
  for (const zone of Array.isArray(zones) ? zones : []) {
    if (!zone || zone.enabled === false) continue;
    const id = resolveTimeZoneId(zone.id);
    if (!id) continue;
    const wall = wallParts(instant, id);
    const offsetMinutes = zoneOffsetMinutes(id, instant);
    clocks.push({
      id,
      label: typeof zone.label === 'string' && zone.label.trim() ? zone.label.trim() : id,
      date: wall.date,
      time: wall.time,
      hour: wall.hour,
      minute: wall.minute,
      weekday: weekdayIndexForISO(wall.date),
      offsetMinutes,
      offsetLabel: formatOffset(offsetMinutes)
    });
  }
  return clocks;
}

const SESSION_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidSessionTime(value) {
  return typeof value === 'string' && SESSION_TIME_RE.test(value);
}

/**
 * One trading session window that starts on `dateISO`.  A session whose end is
 * not after its start crosses midnight, so its end instant is resolved on the
 * next local date.  Both boundaries go through wallTimeToInstant, which keeps
 * the wall clock fixed across DST and reports gap/fold status instead of
 * hiding it.
 *
 * A non-trading date in `session.exceptions` closes the window that starts on
 * that local date (so an overnight session loses its whole after-midnight
 * part).  The check stays here, next to the window shape, so sessionStateAt,
 * nextSessionTransition and the timeline projection all honour it.
 */
export function sessionWindowsForDate(session, dateISO) {
  if (!session || !isValidSessionTime(session.start) || !isValidSessionTime(session.end)) return [];
  const timeZoneId = resolveTimeZoneId(session.timeZoneId);
  if (!timeZoneId) return [];
  const exceptions = Array.isArray(session.exceptions) ? session.exceptions : [];
  if (exceptions.includes(dateISO)) return [];
  const weekdays = Array.isArray(session.weekdays) ? session.weekdays : [];
  if (!weekdays.includes(weekdayIndexForISO(dateISO))) return [];
  if (session.end === session.start) return [];
  const overnight = session.end < session.start;
  const endDate = overnight ? addDaysToISO(dateISO, 1) : dateISO;
  const start = wallTimeToInstant(dateISO, session.start, timeZoneId);
  const end = wallTimeToInstant(endDate, session.end, timeZoneId);
  return [{
    timeZoneId,
    startDate: dateISO,
    endDate,
    overnight,
    startInstant: start.instant,
    endInstant: end.instant,
    startStatus: start.status,
    endStatus: end.status
  }];
}

/**
 * Open/closed state at `instant` plus the local wall clock and the active
 * window.  Yesterday is checked too because an overnight session that started
 * before midnight is still open after it.
 */
export function sessionStateAt(instant, session) {
  const timeZoneId = resolveTimeZoneId(session?.timeZoneId);
  if (!timeZoneId) return { open: false, timeZoneId: null, window: null, localDate: null, localTime: null };
  const wall = wallParts(instant, timeZoneId);
  const offsetMinutes = zoneOffsetMinutes(timeZoneId, instant);
  for (const dateISO of [addDaysToISO(wall.date, -1), wall.date]) {
    for (const window of sessionWindowsForDate(session, dateISO)) {
      if (instant.getTime() >= window.startInstant.getTime() && instant.getTime() < window.endInstant.getTime()) {
        return {
          open: true,
          timeZoneId,
          window,
          localDate: wall.date,
          localTime: wall.time,
          offsetMinutes
        };
      }
    }
  }
  return { open: false, timeZoneId, window: null, localDate: wall.date, localTime: wall.time, offsetMinutes };
}

/**
 * Nearest session boundary after `instant`: `{ type: 'open' | 'close', ... }`
 * with the boundary's wall clock in the session zone.  Scanning eight days is
 * enough for every weekday pattern and keeps the call bounded.
 */
export function nextSessionTransition(instant, session, { days = 8 } = {}) {
  const timeZoneId = resolveTimeZoneId(session?.timeZoneId);
  if (!timeZoneId) return null;
  const wall = wallParts(instant, timeZoneId);
  let best = null;
  for (let offset = -1; offset <= days; offset += 1) {
    const dateISO = addDaysToISO(wall.date, offset);
    for (const window of sessionWindowsForDate(session, dateISO)) {
      for (const [type, boundary] of [['open', window.startInstant], ['close', window.endInstant]]) {
        if (boundary.getTime() <= instant.getTime()) continue;
        if (!best || boundary.getTime() < best.instant.getTime()) {
          const boundaryWall = wallParts(boundary, timeZoneId);
          best = {
            type,
            instant: boundary,
            date: boundaryWall.date,
            time: boundaryWall.time,
            offsetMinutes: zoneOffsetMinutes(timeZoneId, boundary),
            status: type === 'open' ? window.startStatus : window.endStatus
          };
        }
      }
    }
  }
  return best;
}
