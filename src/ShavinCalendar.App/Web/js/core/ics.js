// iCalendar (RFC 5545) import/export for the supported property set.
// The parser never evaluates content and reports unsupported properties
// instead of silently dropping them.
import { addDaysToISO, isValidISO } from './civil.js';
import {
  wallTimeToInstant, instantToWall, zoneOffsetMinutes, isValidTimeZone, systemTimeZone, resolveTimeZoneId
} from './timezone.js';
import { normalizeEvent, generateId } from './model.js';
import { buildRRule, parseRRule, parseICSDateTime, toICSStamp } from './recurrence.js';

// Components the importer reads.  Anything else (VTODO, VJOURNAL, ...) is
// reported instead of being dropped without a trace (ADR-006).
const SUPPORTED_COMPONENTS = new Set(['VCALENDAR', 'VEVENT', 'VALARM', 'VTIMEZONE', 'STANDARD', 'DAYLIGHT']);

// Properties this importer actually stores.  Anything else that appears on a
// VEVENT is reported, so LAST-MODIFIED/CLASS/TRANSP/SEQUENCE cannot disappear
// without a trace (DAT-08).
const SUPPORTED_EVENT_PROPS = new Set([
  'UID', 'DTSTAMP', 'DTSTART', 'DTEND', 'DURATION', 'SUMMARY', 'DESCRIPTION', 'LOCATION',
  'URL', 'RRULE', 'RDATE', 'EXDATE', 'RECURRENCE-ID', 'CATEGORIES', 'PRIORITY', 'STATUS',
  'CREATED', 'COLOR'
]);

// Properties this importer reads on VCALENDAR itself.  Anything else is
// reported: a calendar-level METHOD:CANCEL or REFRESH-INTERVAL has no field in
// the document, so it is named instead of disappearing (ADR-006).  METHOD is
// accepted only as PUBLISH, which is what importing a file means; the
// scheduling methods (REQUEST/REPLY/CANCEL) carry semantics this importer does
// not apply.
const SUPPORTED_CALENDAR_PROPS = new Set(['VERSION', 'PRODID', 'CALSCALE', 'METHOD', 'X-WR-CALNAME']);

// A VALARM stores one reminder offset.  REPEAT/DURATION (a repeating alarm)
// and the attendee/attachment properties have no equivalent, so they are
// reported as VALARM:<NAME> rather than turning a repeating alarm into a
// single one without a word.
const SUPPORTED_ALARM_PROPS = new Set(['ACTION', 'TRIGGER', 'DESCRIPTION']);

const PRIORITY_CODES = Object.freeze({ urgent: 1, high: 3, normal: 5, low: 7 });

export function unfoldLines(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');
}

export function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

// One left-to-right pass: `\\n` (an escaped backslash followed by "n") must
// stay a backslash plus a letter, so the escapes cannot be rewritten in
// sequence.  Unknown escapes are left untouched rather than losing the text.
export function unescapeText(value) {
  return String(value ?? '').replace(/\\([\\;,nN])/g, (match, ch) => (ch === 'n' || ch === 'N' ? '\n' : ch));
}

// Splits a CATEGORIES value on its unescaped commas and unescapes only the
// first entry, so `کاری\,فوری` stays one category instead of being truncated.
export function firstCategory(value) {
  const text = String(value ?? '');
  const parts = [];
  let current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      current += ch + text[i + 1];
      i += 1;
    } else if (ch === ',') {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return unescapeText(parts[0]).trim() || null;
}

function splitParams(text) {
  const parts = [];
  let current = '';
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    if (ch === ';' && !quoted) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  const [name, ...rest] = parts;
  const params = {};
  for (const item of rest) {
    const eq = item.indexOf('=');
    if (eq < 0) continue;
    const key = item.slice(0, eq).toUpperCase();
    let value = item.slice(eq + 1);
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    params[key] = value;
  }
  return { name: name.toUpperCase(), params };
}

function parseProperty(line) {
  const colon = (() => {
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === '"') quoted = !quoted;
      if (line[i] === ':' && !quoted) return i;
    }
    return -1;
  })();
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const { name, params } = splitParams(head);
  return { name, params, value };
}

function parseDuration(value) {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value).trim().toUpperCase());
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const minutes = ((Number(match[2] || 0) * 7 + Number(match[3] || 0)) * 24 * 60)
    + Number(match[4] || 0) * 60 + Number(match[5] || 0) + Number(match[6] || 0) / 60;
  return sign * Math.round(minutes);
}

/**
 * Resolves a TZID from an .ics file to a valid IANA zone.  Exporters write
 * IANA ids, Windows zone ids ("Iran Standard Time") and vendor-prefixed ids
 * ("/mozilla.org/20050126_1/Europe/Amsterdam"); all three resolve here, and
 * an id that resolves to nothing returns null instead of a guessed zone.
 */
export function resolveIcsTimeZone(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const direct = resolveTimeZoneId(raw);
  if (direct) return { id: direct, mapped: direct !== raw };
  if (!raw.startsWith('/')) return null;
  const segments = raw.split('/').filter(Boolean);
  for (let start = 1; start < segments.length; start += 1) {
    const candidate = resolveTimeZoneId(segments.slice(start).join('/'));
    if (candidate) return { id: candidate, mapped: true };
  }
  return null;
}

function parseDateTimeProp(prop, defaultTimeZone) {
  const value = String(prop.value).trim();
  const isDate = prop.params.VALUE === 'DATE' || /^\d{8}$/.test(value);
  if (isDate) {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
    if (!m) throw new RangeError(`Invalid DATE value: ${value}`);
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null, tz: null, allDay: true };
  }
  const parsed = parseICSDateTime(value);
  if (parsed.utc) return { date: parsed.date, time: parsed.time, tz: 'UTC', allDay: false, utc: true };
  const declared = prop.params.TZID;
  const resolved = declared ? resolveIcsTimeZone(declared) : resolveIcsTimeZone(defaultTimeZone);
  if (!resolved) {
    throw new RangeError(`Unknown TZID: ${declared || defaultTimeZone}`);
  }
  return {
    date: parsed.date,
    time: parsed.time,
    tz: resolved.id,
    allDay: false,
    utc: false,
    mappedTzid: resolved.mapped ? String(declared || defaultTimeZone) : null
  };
}

/** Lines per slice when the page drives the parse in slices (ADR-018). */
export const ICS_STEP_LINES = 400;
/** Raw characters unfolded and split as one scan unit (ADR-018). */
export const ICS_SCAN_WINDOW_CHARS = 64 * 1024;

/**
 * The unfolded logical lines of one window at a time.
 *
 * Unfolding the whole file first was a single indivisible step (~26 ms at the
 * 5 MB cap).  A window may only end on a real line break — never on a fold,
 * which is a break followed by a space or a tab — so the windows unfold to
 * exactly the lines the whole-text pass produces.
 */
function* icsLineWindows(text, windowChars) {
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + windowChars);
    if (end < text.length) {
      let nl = text.indexOf('\n', end);
      while (nl !== -1 && (text[nl + 1] === ' ' || text[nl + 1] === '\t')) nl = text.indexOf('\n', nl + 1);
      end = nl === -1 ? text.length : nl + 1;
    }
    const lines = unfoldLines(text.slice(start, end)).split('\n').filter((line) => line.trim().length > 0);
    start = end;
    yield { lines, end };
  }
}

/**
 * The whole parse, synchronously.  It drains the sliced reader below, so the
 * report a caller gets here is the same object a sliced read produces.
 */
export function parseICS(text, context = {}) {
  const reader = icsParseSteps(text, context);
  let step = reader.next();
  while (!step.done) step = reader.next();
  return step.value;
}

/**
 * The same parse as a resumable reader: it yields one progress marker every
 * `context.stepLines` lines (default `ICS_STEP_LINES`) and returns the report
 * `parseICS` returns.  The page drains it between slices so a 5 MB file does not
 * freeze the window (ADR-018); the yielded markers carry no document text.
 */
export function* icsParseSteps(text, context = {}) {
  const stepLines = Number.isFinite(context.stepLines) && context.stepLines > 0
    ? Math.floor(context.stepLines)
    : ICS_STEP_LINES;
  const defaultTimeZone = resolveIcsTimeZone(context.defaultTimeZone)?.id || systemTimeZone();
  const windowChars = Number.isFinite(context.windowChars) && context.windowChars > 0
    ? Math.floor(context.windowChars)
    : ICS_SCAN_WINDOW_CHARS;
  const raw = String(text);
  const stack = [];
  const calendars = [];
  const warnings = [];
  const errors = [];
  const unsupported = new Set();
  const unsupportedCalendar = new Set();
  const unsupportedComponents = new Set();
  const timezones = new Set();

  let currentCalendar = null;
  let currentEvent = null;
  let currentAlarm = null;
  let scanned = 0;
  let offset = 0;

  yield { phase: 'scan', processed: 0, total: raw.length };

  for (const window of icsLineWindows(raw, windowChars)) {
    for (const line of window.lines) {
      scanned += 1;
      if (scanned % stepLines === 0) yield { phase: 'scan', processed: offset, total: raw.length };
      const prop = parseProperty(line);
      if (!prop) {
        warnings.push(`Unparseable line: ${line.slice(0, 40)}`);
        continue;
      }
      if (prop.name === 'BEGIN') {
        const component = prop.value.trim().toUpperCase();
        stack.push(component);
        if (!SUPPORTED_COMPONENTS.has(component)) unsupportedComponents.add(component);
        if (component === 'VCALENDAR') {
          currentCalendar = { events: [], warnings: [] };
        } else if (component === 'VEVENT') {
          currentEvent = { props: [], alarms: [], unsupported: new Set(), warnings: [] };
        } else if (component === 'VALARM') {
          currentAlarm = { props: [] };
        }
        continue;
      }
      if (prop.name === 'END') {
        const component = prop.value.trim().toUpperCase();
        stack.pop();
        if (component === 'VEVENT' && currentEvent) {
          try {
            const event = buildEvent(currentEvent, defaultTimeZone);
            for (const name of event.unsupportedProperties || []) unsupported.add(name);
            for (const warning of currentEvent.warnings) warnings.push(`${event.uid}: ${warning}`);
            if (currentCalendar) currentCalendar.events.push(event);
            else calendars.push({ events: [event] });
          } catch (error) {
            errors.push(String(error?.message || error));
          }
          currentEvent = null;
        } else if (component === 'VALARM' && currentAlarm && currentEvent) {
          currentEvent.alarms.push(currentAlarm);
          currentAlarm = null;
        } else if (component === 'VCALENDAR' && currentCalendar) {
          calendars.push(currentCalendar);
          currentCalendar = null;
        }
        continue;
      }

      if (prop.name === 'TZID') timezones.add(prop.value.trim());

      if (currentAlarm) {
        currentAlarm.props.push(prop);
        continue;
      }
      if (currentEvent) {
        currentEvent.props.push(prop);
        if (!SUPPORTED_EVENT_PROPS.has(prop.name)) currentEvent.unsupported.add(prop.name);
        continue;
      }
      // Only a direct child of VCALENDAR is calendar metadata; the properties
      // inside VTIMEZONE/STANDARD/DAYLIGHT are the definition this importer
      // deliberately replaces with the IANA database (documented limitation).
      if (currentCalendar && stack.length === 1) {
        const value = prop.value.trim();
        if (prop.name === 'X-WR-CALNAME') currentCalendar.name = unescapeText(prop.value);
        else if (!SUPPORTED_CALENDAR_PROPS.has(prop.name)) unsupportedCalendar.add(prop.name);
        else if (prop.name === 'VERSION' && value !== '2.0') unsupportedCalendar.add(`VERSION:${value}`);
        else if (prop.name === 'METHOD' && value.toUpperCase() !== 'PUBLISH') unsupportedCalendar.add(`METHOD:${value.toUpperCase()}`);
      }
    }
    offset = window.end;
  }

  const allEvents = [];
  for (const calendar of calendars) {
    for (const event of calendar.events || []) allEvents.push(event);
  }

  // Masters are collected first so a RECURRENCE-ID that appears before its
  // master in the file (component order is not guaranteed) still attaches to
  // it instead of becoming a duplicate master.
  const byUid = new Map();
  const duplicates = [];
  const masters = [];
  let assembled = 0;
  for (const event of allEvents) {
    if (event.recurrenceId) continue;
    if (byUid.has(event.uid)) {
      duplicates.push(event.uid);
      event.uid = `${event.uid}.${generateId('dup')}`;
      event.id = generateId('evt');
    }
    byUid.set(event.uid, event);
    masters.push(event);
    assembled += 1;
    if (assembled % stepLines === 0) yield { phase: 'assemble', processed: assembled, total: allEvents.length };
  }
  const orphanOverrides = [];
  for (const event of allEvents) {
    if (!event.recurrenceId) continue;
    const master = byUid.get(event.uid);
    if (master) {
      master.overrides.push(event);
    } else {
      // The series itself is not in this file; keep the single occurrence
      // visible and say so rather than dropping it.
      orphanOverrides.push(event.uid);
      masters.push(event);
    }
    assembled += 1;
    if (assembled % stepLines === 0) yield { phase: 'assemble', processed: assembled, total: allEvents.length };
  }
  for (const uid of orphanOverrides) warnings.push(`Orphan RECURRENCE-ID without a master: ${uid}`);
  if (stack.length) warnings.push(`Unterminated component: ${stack.join('>')}`);

  return {
    events: masters,
    calendars,
    warnings,
    errors,
    duplicates,
    orphanOverrides,
    unsupported: [...new Set([...unsupported, ...unsupportedCalendar])],
    // Calendar-level names are report-only: the document has no field for
    // them, so they are not stored on an event.
    unsupportedCalendar: [...unsupportedCalendar],
    unsupportedComponents: [...unsupportedComponents],
    timezones: [...timezones]
  };
}

function buildEvent(raw, defaultTimeZone) {
  const props = new Map();
  for (const prop of raw.props) {
    if (!props.has(prop.name)) props.set(prop.name, []);
    props.get(prop.name).push(prop);
  }
  const first = (name) => props.get(name)?.[0];
  const uid = first('UID')?.value?.trim() || `${generateId('uid')}@shavin.import`;
  const startProp = first('DTSTART');
  if (!startProp) throw new Error(`VEVENT ${uid} has no DTSTART`);
  const start = parseDateTimeProp(startProp, defaultTimeZone);
  // A wall time inside a DST gap or an overlap is resolved by timezone.js; the
  // import report names it so the resolution is never silent (ADR-005).
  const startInstant = start.allDay ? null : wallTimeToInstant(start.date, start.time, start.tz);
  if (startInstant && startInstant.status !== 'ok') {
    raw.warnings.push(`DTSTART ${start.date}T${start.time} ${start.tz} is ${startInstant.status === 'nonexistent' ? 'in a DST gap' : 'ambiguous at a DST change'}`);
  }
  const endProp = first('DTEND');
  const durationProp = first('DURATION');
  let durationMinutes;
  if (endProp) {
    const end = parseDateTimeProp(endProp, defaultTimeZone);
    if (start.allDay) {
      const days = (new Date(`${end.date}T00:00:00Z`) - new Date(`${start.date}T00:00:00Z`)) / 86400000;
      if (!(days >= 1)) raw.warnings.push(`DTEND ${end.date} is not after DTSTART ${start.date}`);
      durationMinutes = Math.max(1440, days * 1440);
    } else {
      const a = startInstant.instant;
      const b = wallTimeToInstant(end.date, end.time, end.tz || start.tz).instant;
      if (b < a) raw.warnings.push(`DTEND is before DTSTART`);
      durationMinutes = Math.max(0, Math.round((b - a) / 60000));
    }
  } else if (durationProp) {
    durationMinutes = parseDuration(durationProp.value) ?? 60;
  } else {
    durationMinutes = start.allDay ? 1440 : 60;
  }
  if (start.allDay) durationMinutes = Math.max(1440, Math.ceil(durationMinutes / 1440) * 1440);

  // A recurrence the engine cannot expand must not cost the user the event:
  // the single occurrence is imported and the rule is reported instead.
  let recurrence = null;
  const rruleProp = first('RRULE');
  if (rruleProp) {
    try {
      recurrence = parseRRule(rruleProp.value);
      for (const part of recurrence.unsupported || []) {
        raw.unsupported.add(`RRULE:${String(part).split('=')[0].toUpperCase()}`);
      }
    } catch (error) {
      raw.unsupported.add('RRULE');
      raw.warnings.push(`RRULE not imported: ${String(error?.message || error)}`);
    }
  }
  const exdates = [];
  for (const prop of props.get('EXDATE') || []) {
    for (const value of prop.value.split(',')) {
      try {
        const parsed = parseDateTimeProp({ ...prop, value }, defaultTimeZone);
        exdates.push(parsed.allDay ? parsed.date : `${parsed.date}T${parsed.time}`);
      } catch (error) {
        raw.unsupported.add('EXDATE');
      }
    }
  }
  const rdates = [];
  for (const prop of props.get('RDATE') || []) {
    for (const value of prop.value.split(',')) {
      try {
        const parsed = parseDateTimeProp({ ...prop, value }, defaultTimeZone);
        rdates.push(parsed.allDay ? parsed.date : `${parsed.date}T${parsed.time}`);
      } catch {
        raw.unsupported.add('RDATE');
      }
    }
  }

  const reminders = [];
  for (const alarm of raw.alarms || []) {
    for (const prop of alarm.props) {
      if (!SUPPORTED_ALARM_PROPS.has(prop.name)) raw.unsupported.add(`VALARM:${prop.name}`);
    }
    const trigger = alarm.props.find((p) => p.name === 'TRIGGER');
    const action = (alarm.props.find((p) => p.name === 'ACTION')?.value || 'DISPLAY').toUpperCase();
    if (action !== 'DISPLAY') {
      raw.unsupported.add(`VALARM:${action}`);
      continue;
    }
    const value = String(trigger?.value ?? '').trim();
    // An absolute trigger or a positive offset (after the start) has no
    // `minutesBefore` equivalent; report it instead of moving the reminder.
    const relative = /^-P/.exec(value);
    const minutes = relative && trigger.params.VALUE !== 'DATE-TIME' ? parseDuration(value.slice(1)) : null;
    if (minutes == null) {
      raw.unsupported.add('VALARM:TRIGGER');
      continue;
    }
    const relatedToEnd = String(trigger.params.RELATED || '').toUpperCase() === 'END';
    const minutesBefore = relatedToEnd ? durationMinutes + minutes : minutes;
    reminders.push({ minutesBefore: Math.max(0, minutesBefore), method: 'popup' });
  }

  let recurrenceId = null;
  const rid = first('RECURRENCE-ID');
  if (rid) {
    if (rid.params.RANGE) raw.unsupported.add('RECURRENCE-ID:RANGE');
    const parsed = parseDateTimeProp(rid, defaultTimeZone);
    recurrenceId = parsed.allDay ? parsed.date : `${parsed.date}T${parsed.time}`;
  }
  if (start.mappedTzid) raw.warnings.push(`TZID ${start.mappedTzid} mapped to ${start.tz}`);

  const status = first('STATUS')?.value?.toUpperCase();
  const colorValue = String(first('COLOR')?.value || '').trim();
  if (colorValue && !/^#[0-9a-fA-F]{6}$/.test(colorValue)) raw.unsupported.add('COLOR');
  const created = first('CREATED')?.value;
  let createdAt;
  if (created) {
    try {
      createdAt = parseICSDateTime(created).iso;
    } catch {
      raw.unsupported.add('CREATED');
    }
  }
  const event = normalizeEvent({
    id: generateId('evt'),
    uid,
    title: unescapeText(first('SUMMARY')?.value || ''),
    description: unescapeText(first('DESCRIPTION')?.value || ''),
    location: unescapeText(first('LOCATION')?.value || ''),
    url: first('URL')?.value || '',
    allDay: start.allDay,
    start: { date: start.date, time: start.time, tz: start.tz || defaultTimeZone },
    durationMinutes,
    recurrence,
    exdates,
    rdates,
    reminders,
    category: firstCategory(first('CATEGORIES')?.value),
    color: /^#[0-9a-fA-F]{6}$/.test(colorValue) ? colorValue : null,
    priority: icalPriority(first('PRIORITY')?.value),
    status: status === 'TENTATIVE' ? 'tentative' : status === 'CANCELLED' ? 'cancelled' : 'confirmed',
    createdAt,
    recurrenceId
  });
  if (raw.unsupported.size) event.unsupportedProperties = [...raw.unsupported];
  return event;
}

function icalPriority(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 'none';
  if (n <= 2) return 'urgent';
  if (n <= 4) return 'high';
  if (n <= 6) return 'normal';
  return 'low';
}

export function formatICSDate(dateISO, time) {
  const compact = dateISO.replace(/-/g, '');
  return time ? `${compact}T${time.replace(':', '')}00` : compact;
}

function foldLine(line) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const output = [];
  let current = '';
  let currentBytes = 0;
  for (const ch of line) {
    const bytes = encoder.encode(ch).length;
    const limit = output.length === 0 ? 75 : 74;
    if (currentBytes + bytes > limit) {
      output.push(current);
      current = ch;
      currentBytes = bytes;
    } else {
      current += ch;
      currentBytes += bytes;
    }
  }
  if (current) output.push(current);
  return output.join('\r\n ');
}

function formatOffset(offsetMinutes) {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}${String(abs % 60).padStart(2, '0')}`;
}

export function buildVTimezone(timeZone, startYear, endYear) {
  if (timeZone === 'UTC' || !isValidTimeZone(timeZone)) {
    return [
      'BEGIN:VTIMEZONE',
      `TZID:${timeZone}`,
      'X-LIC-LOCATION:' + escapeText(timeZone),
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0000',
      'TZOFFSETTO:+0000',
      'END:STANDARD',
      'END:VTIMEZONE'
    ];
  }
  const transitions = [];
  const start = Date.UTC(startYear - 1, 0, 1);
  const end = Date.UTC(endYear + 1, 0, 1);
  let previousOffset = zoneOffsetMinutes(timeZone, new Date(start));
  let previousStamp = start;
  for (let stamp = start + 6 * 3600000; stamp <= end; stamp += 6 * 3600000) {
    const offset = zoneOffsetMinutes(timeZone, new Date(stamp));
    if (offset !== previousOffset) {
      let low = previousStamp;
      let high = stamp;
      while (high - low > 60000) {
        const mid = Math.floor((low + high) / 2 / 60000) * 60000;
        if (mid === low || mid === high) break;
        if (zoneOffsetMinutes(timeZone, new Date(mid)) === previousOffset) low = mid;
        else high = mid;
      }
      transitions.push({ at: high, from: previousOffset, to: offset });
      previousOffset = offset;
    }
    previousStamp = stamp;
  }
  const lines = ['BEGIN:VTIMEZONE', `TZID:${timeZone}`, `X-LIC-LOCATION:${escapeText(timeZone)}`];
  const groups = new Map();
  for (const transition of transitions) {
    const key = `${transition.from}:${transition.to}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(transition);
  }
  if (!groups.size) {
    const offset = zoneOffsetMinutes(timeZone, new Date(Date.UTC(startYear, 0, 1)));
    lines.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${formatOffset(offset)}`, `TZOFFSETTO:${formatOffset(offset)}`, 'END:STANDARD');
  } else {
    for (const [key, list] of groups) {
      const [from, to] = key.split(':').map(Number);
      const isDaylight = to > from;
      lines.push(`BEGIN:${isDaylight ? 'DAYLIGHT' : 'STANDARD'}`);
      // An observance starts at the local wall time in force *before* the
      // change, so the offset is added to the transition instant.
      const local = new Date(list[0].at + from * 60000);
      lines.push(`DTSTART:${local.getUTCFullYear()}${String(local.getUTCMonth() + 1).padStart(2, '0')}${String(local.getUTCDate()).padStart(2, '0')}T${String(local.getUTCHours()).padStart(2, '0')}${String(local.getUTCMinutes()).padStart(2, '0')}00`);
      lines.push(`TZOFFSETFROM:${formatOffset(from)}`);
      lines.push(`TZOFFSETTO:${formatOffset(to)}`);
      for (const transition of list.slice(1)) {
        const localDate = new Date(transition.at + transition.from * 60000);
        lines.push(`RDATE:${localDate.getUTCFullYear()}${String(localDate.getUTCMonth() + 1).padStart(2, '0')}${String(localDate.getUTCDate()).padStart(2, '0')}T${String(localDate.getUTCHours()).padStart(2, '0')}${String(localDate.getUTCMinutes()).padStart(2, '0')}00`);
      }
      lines.push(`END:${isDaylight ? 'DAYLIGHT' : 'STANDARD'}`);
    }
  }
  lines.push('END:VTIMEZONE');
  return lines;
}

export function serializeICS(events, options = {}) {
  const now = new Date();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Shavin Calendar//4.0//FA',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeText(options.calendarName || 'Shavin Calendar')}`
  ];
  const years = new Set();
  const zones = new Set();
  for (const event of events) {
    years.add(Number(event.start.date.slice(0, 4)));
    if (!event.allDay) zones.add(event.start.tz || 'UTC');
    for (const override of event.overrides || []) {
      if (override.start?.date) years.add(Number(override.start.date.slice(0, 4)));
    }
  }
  const minYear = Math.min(...years, now.getUTCFullYear()) - 1;
  const maxYear = Math.max(...years, now.getUTCFullYear()) + 2;
  for (const zone of zones) {
    if (zone !== 'UTC') lines.push(...buildVTimezone(zone, minYear, maxYear));
  }

  for (const event of events) {
    lines.push(...serializeEvent(event, now));
    for (const override of event.overrides || []) {
      lines.push(...serializeEvent({ ...override, uid: event.uid, id: event.id, overrides: [] }, now, event));
    }
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/**
 * Properties the importer recorded as unsupported.  serializeICS never writes
 * them back, so the export path reports them instead of losing them silently
 * (ADR-006, DAT-08).
 */
export function unsupportedExportProperties(events) {
  const names = new Set();
  const collect = (list) => {
    for (const name of list || []) names.add(String(name));
  };
  for (const event of events || []) {
    collect(event?.unsupportedProperties);
    for (const override of event?.overrides || []) collect(override?.unsupportedProperties);
  }
  return [...names].sort();
}

// A stored date or date-time in the series' own form: an all-day value stays
// VALUE=DATE (never a UTC instant, so a DST change cannot move the day), a UTC
// value keeps the `Z` form, and a zoned value carries its TZID.
function dateValueLine(name, value, form) {
  const text = String(value);
  const date = text.slice(0, 10);
  const time = text.length > 10 ? text.slice(11, 16) : null;
  if (form.allDay || !time) return `${name};VALUE=DATE:${formatICSDate(date)}`;
  if (form.tz === 'UTC') return `${name}:${formatICSDate(date, time)}Z`;
  return `${name};TZID=${form.tz}:${formatICSDate(date, time)}`;
}

function dateListLines(name, values, form) {
  const dateOnly = [];
  const timed = [];
  for (const value of values) {
    const text = String(value);
    (text.length > 10 ? timed : dateOnly).push(text);
  }
  const lines = [];
  if (dateOnly.length) {
    lines.push(`${name};VALUE=DATE:${dateOnly.map((d) => formatICSDate(d.slice(0, 10))).join(',')}`);
  }
  if (timed.length) {
    const times = timed.map((d) => formatICSDate(d.slice(0, 10), d.slice(11, 16)));
    lines.push(form.tz === 'UTC' ? `${name}:${times.map((t) => `${t}Z`).join(',')}` : `${name};TZID=${form.tz}:${times.join(',')}`);
  }
  return lines;
}

function serializeEvent(event, now, master) {
  const lines = ['BEGIN:VEVENT', `UID:${escapeText(event.uid || `${event.id}@shavin.calendar`)}`, `DTSTAMP:${toICSStamp(now.toISOString())}`];
  if (event.createdAt && !Number.isNaN(Date.parse(event.createdAt))) {
    lines.push(`CREATED:${toICSStamp(event.createdAt)}`);
  }
  const form = { allDay: Boolean(master ? master.allDay : event.allDay), tz: event.start.tz || 'UTC' };
  if (event.recurrenceId) {
    lines.push(dateValueLine('RECURRENCE-ID', event.recurrenceId, form));
  }
  const startDate = event.start.date;
  const endDate = event.end?.date || startDate;
  if (event.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${formatICSDate(startDate)}`);
    lines.push(`DTEND;VALUE=DATE:${formatICSDate(addDaysToISO(endDate, 1))}`);
  } else {
    const tz = event.start.tz || 'UTC';
    if (tz === 'UTC') {
      const startInstant = wallTimeToInstant(startDate, event.start.time, 'UTC').instant;
      const endInstant = new Date(startInstant.getTime() + event.durationMinutes * 60000);
      lines.push(`DTSTART:${toICSStamp(startInstant.toISOString())}`);
      lines.push(`DTEND:${toICSStamp(endInstant.toISOString())}`);
    } else {
      // DTEND is derived from the stored duration in real minutes, not from the
      // wall-clock end, so a series that crosses a DST change keeps its length.
      const startInstant = wallTimeToInstant(startDate, event.start.time, tz).instant;
      const endWall = instantToWall(new Date(startInstant.getTime() + event.durationMinutes * 60000), tz);
      lines.push(`DTSTART;TZID=${tz}:${formatICSDate(startDate, event.start.time)}`);
      lines.push(`DTEND;TZID=${tz}:${formatICSDate(endWall.date, endWall.time)}`);
    }
  }
  lines.push(`SUMMARY:${escapeText(event.title)}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.url) lines.push(`URL:${escapeText(event.url)}`);
  if (event.category) lines.push(`CATEGORIES:${escapeText(event.category)}`);
  if (event.color) lines.push(`COLOR:${event.color}`);
  if (PRIORITY_CODES[event.priority] != null) lines.push(`PRIORITY:${PRIORITY_CODES[event.priority]}`);
  if (event.status && event.status !== 'confirmed') lines.push(`STATUS:${event.status.toUpperCase()}`);
  if (event.recurrence) lines.push(`RRULE:${buildRRule(event.recurrence)}`);
  if (event.exdates?.length) lines.push(...dateListLines('EXDATE', event.exdates, form));
  if (event.rdates?.length) lines.push(...dateListLines('RDATE', event.rdates, form));
  for (const reminder of event.reminders || []) {
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(event.title)}`, `TRIGGER:-PT${reminder.minutesBefore}M`, 'END:VALARM');
  }
  lines.push('END:VEVENT');
  return lines;
}
