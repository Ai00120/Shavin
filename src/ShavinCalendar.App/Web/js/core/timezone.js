// IANA time-zone helpers built on Intl.  Timed events keep a wall clock plus a
// zone id; conversion to an instant is explicit so DST gaps and overlaps can be
// surfaced to the user instead of being silently guessed.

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
