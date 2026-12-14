// iCalendar (RFC 5545) import/export for the supported property set.
// The parser never evaluates content and reports unsupported properties
// instead of silently dropping them.
import { addDaysToISO, isValidISO } from './civil.js';
import { wallTimeToInstant, zoneOffsetMinutes, isValidTimeZone, systemTimeZone } from './timezone.js';
import { normalizeEvent, generateId } from './model.js';
import { buildRRule, parseRRule, parseICSDateTime, toICSStamp } from './recurrence.js';

const SUPPORTED_EVENT_PROPS = new Set([
  'UID', 'DTSTAMP', 'DTSTART', 'DTEND', 'DURATION', 'SUMMARY', 'DESCRIPTION', 'LOCATION',
  'URL', 'RRULE', 'RDATE', 'EXDATE', 'RECURRENCE-ID', 'CATEGORIES', 'PRIORITY', 'STATUS',
  'CREATED', 'LAST-MODIFIED', 'CLASS', 'TRANSP', 'SEQUENCE', 'COLOR', 'X-SHAVIN-TZID'
]);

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

export function unescapeText(value) {
  return String(value ?? '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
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

function parseDateTimeProp(prop, defaultTimeZone) {
  const value = String(prop.value).trim();
  const isDate = prop.params.VALUE === 'DATE' || /^\d{8}$/.test(value);
  if (isDate) {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
    if (!m) throw new RangeError(`Invalid DATE value: ${value}`);
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null, tz: null, allDay: true };
  }
  const parsed = parseICSDateTime(value);
  const tz = parsed.utc ? 'UTC' : (prop.params.TZID || defaultTimeZone);
  if (!isValidTimeZone(tz)) throw new RangeError(`Unknown TZID: ${tz}`);
  return { date: parsed.date, time: parsed.time, tz, allDay: false, utc: parsed.utc };
}

function parseTrigger(value) {
  const minutes = parseDuration(String(value).replace(/^[-+]/, ''));
  if (minutes == null) return null;
  return Math.abs(minutes);
}

export function parseICS(text, context = {}) {
  const defaultTimeZone = context.defaultTimeZone || systemTimeZone();
  const lines = unfoldLines(text).split('\n').filter((line) => line.trim().length > 0);
  const stack = [];
  const calendars = [];
  const warnings = [];
  const errors = [];
  const unsupported = new Set();
  const timezones = new Set();

  let currentCalendar = null;
  let currentEvent = null;
  let currentAlarm = null;

  for (const line of lines) {
    const prop = parseProperty(line);
    if (!prop) {
      warnings.push(`Unparseable line: ${line.slice(0, 40)}`);
      continue;
    }
    if (prop.name === 'BEGIN') {
      const component = prop.value.trim().toUpperCase();
      stack.push(component);
      if (component === 'VCALENDAR') {
        currentCalendar = { events: [], warnings: [] };
      } else if (component === 'VEVENT') {
        currentEvent = { props: [], alarms: [], unsupported: new Set() };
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
    if (prop.name === 'X-WR-CALNAME' && currentCalendar) currentCalendar.name = unescapeText(prop.value);
  }

  const allEvents = [];
  for (const calendar of calendars) {
    for (const event of calendar.events || []) allEvents.push(event);
  }

  const byUid = new Map();
  const duplicates = [];
  const masters = [];
  for (const event of allEvents) {
    if (event.recurrenceId) {
      const master = byUid.get(event.uid);
      if (master) master.overrides.push(event);
      else masters.push(event);
      continue;
    }
    if (byUid.has(event.uid)) {
      duplicates.push(event.uid);
      event.uid = `${event.uid}.${generateId('dup')}`;
      event.id = generateId('evt');
    }
    byUid.set(event.uid, event);
    masters.push(event);
  }

  return {
    events: masters,
    calendars,
    warnings,
    errors,
    duplicates,
    unsupported: [...unsupported],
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
  const endProp = first('DTEND');
  const durationProp = first('DURATION');
  let durationMinutes;
  if (endProp) {
    const end = parseDateTimeProp(endProp, defaultTimeZone);
    if (start.allDay) {
      durationMinutes = Math.max(1440, (new Date(`${end.date}T00:00:00Z`) - new Date(`${start.date}T00:00:00Z`)) / 60000);
    } else {
      const a = wallTimeToInstant(start.date, start.time, start.tz).instant;
      const b = wallTimeToInstant(end.date, end.time, end.tz || start.tz).instant;
      durationMinutes = Math.max(0, Math.round((b - a) / 60000));
    }
  } else if (durationProp) {
    durationMinutes = parseDuration(durationProp.value) ?? 60;
  } else {
    durationMinutes = start.allDay ? 1440 : 60;
  }
  if (start.allDay) durationMinutes = Math.max(1440, Math.ceil(durationMinutes / 1440) * 1440);

  const recurrence = first('RRULE') ? parseRRule(first('RRULE').value) : null;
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
    const trigger = alarm.props.find((p) => p.name === 'TRIGGER');
    const action = alarm.props.find((p) => p.name === 'ACTION')?.value?.toUpperCase();
    if (trigger && (!action || action === 'DISPLAY')) {
      const minutes = parseTrigger(trigger.value);
      if (minutes != null) reminders.push({ minutesBefore: minutes, method: 'popup' });
    }
  }

  let recurrenceId = null;
  const rid = first('RECURRENCE-ID');
  if (rid) {
    const parsed = parseDateTimeProp(rid, defaultTimeZone);
    recurrenceId = parsed.allDay ? parsed.date : `${parsed.date}T${parsed.time}`;
  }

  const status = first('STATUS')?.value?.toUpperCase();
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
    category: unescapeText(first('CATEGORIES')?.value || '').split(',')[0]?.trim() || null,
    priority: icalPriority(first('PRIORITY')?.value),
    status: status === 'TENTATIVE' ? 'tentative' : status === 'CANCELLED' ? 'cancelled' : 'confirmed',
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
      const local = new Date(list[0].at - from * 60000);
      lines.push(`DTSTART:${local.getUTCFullYear()}${String(local.getUTCMonth() + 1).padStart(2, '0')}${String(local.getUTCDate()).padStart(2, '0')}T${String(local.getUTCHours()).padStart(2, '0')}${String(local.getUTCMinutes()).padStart(2, '0')}00`);
      lines.push(`TZOFFSETFROM:${formatOffset(from)}`);
      lines.push(`TZOFFSETTO:${formatOffset(to)}`);
      for (const transition of list.slice(1)) {
        const localDate = new Date(transition.at - transition.from * 60000);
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

function serializeEvent(event, now, master) {
  const lines = ['BEGIN:VEVENT', `UID:${escapeText(event.uid || `${event.id}@shavin.calendar`)}`, `DTSTAMP:${toICSStamp(now.toISOString())}`];
  if (event.recurrenceId) {
    const rid = String(event.recurrenceId);
    lines.push(`RECURRENCE-ID:${formatICSDate(rid.slice(0, 10), rid.length > 10 ? rid.slice(11, 16) : null)}`);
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
      lines.push(`DTSTART;TZID=${tz}:${formatICSDate(startDate, event.start.time)}`);
      lines.push(`DTEND;TZID=${tz}:${formatICSDate(event.end?.date || startDate, event.end?.time || event.start.time)}`);
      lines.push(`X-SHAVIN-TZID:${escapeText(tz)}`);
    }
  }
  lines.push(`SUMMARY:${escapeText(event.title)}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.url) lines.push(`URL:${escapeText(event.url)}`);
  if (event.category) lines.push(`CATEGORIES:${escapeText(event.category)}`);
  if (event.status && event.status !== 'confirmed') lines.push(`STATUS:${event.status.toUpperCase()}`);
  if (event.recurrence) lines.push(`RRULE:${buildRRule(event.recurrence)}`);
  if (event.exdates?.length) lines.push(`EXDATE:${event.exdates.map((d) => formatICSDate(d.slice(0, 10), d.length > 10 ? d.slice(11, 16) : null)).join(',')}`);
  if (event.rdates?.length) lines.push(`RDATE:${event.rdates.map((d) => formatICSDate(d.slice(0, 10), d.length > 10 ? d.slice(11, 16) : null)).join(',')}`);
  for (const reminder of event.reminders || []) {
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(event.title)}`, `TRIGGER:-PT${reminder.minutesBefore}M`, 'END:VALARM');
  }
  lines.push('END:VEVENT');
  return lines;
}
