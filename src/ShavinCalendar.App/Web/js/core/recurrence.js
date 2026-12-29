// Recurrence engine (RFC 5545 subset) operating on local wall-clock dates.
// Expanding in wall-clock space is what keeps "09:00 every Monday" at 09:00
// across DST transitions; instants are derived afterwards by timezone.js.
import { addDaysToISO, compareISO, daysInGregorianMonth, isoToJDN, jdnToISO } from './civil.js';
import { isRecordDeleted } from './record-lifecycle.js';

const WEEKDAYS = Object.freeze({ SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 });
const WEEKDAY_TOKENS = Object.freeze(['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']);
const MAX_ITERATIONS = 200000;

export const RECURRENCE_FREQUENCIES = Object.freeze(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);

function weekdayIndex(dateISO) {
  // 0 = Sunday ... 6 = Saturday
  return ((isoToJDN(dateISO) + 1) % 7 + 7) % 7;
}

function weekStart(dateISO, wkst) {
  const startIndex = WEEKDAYS[wkst] ?? 1;
  const delta = (weekdayIndex(dateISO) - startIndex + 7) % 7;
  return addDaysToISO(dateISO, -delta);
}

function splitISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

function pad(value, length = 2) {
  return String(value).padStart(length, '0');
}

function makeISO(y, m, d) {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

function parseByDayToken(token) {
  const match = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(String(token).trim());
  if (!match) throw new RangeError(`Invalid BYDAY token: ${token}`);
  return { ordinal: match[1] ? Number(match[1]) : null, day: match[2].toUpperCase() };
}

export function parseRRule(text) {
  if (!text) return null;
  const parts = String(text).replace(/^RRULE:/i, '').split(';');
  const rule = { freq: null, interval: 1, count: null, until: null, byDay: [], byMonthDay: [], byMonth: [], wkst: 'MO', unsupported: [] };
  for (const part of parts) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) throw new RangeError(`Invalid RRULE part: ${part}`);
    const key = part.slice(0, eq).toUpperCase();
    const value = part.slice(eq + 1).toUpperCase();
    switch (key) {
      case 'FREQ':
        if (!RECURRENCE_FREQUENCIES.includes(value)) throw new RangeError(`Unsupported FREQ: ${value}`);
        rule.freq = value;
        break;
      case 'INTERVAL':
        rule.interval = Math.max(1, Number.parseInt(value, 10) || 1);
        break;
      case 'COUNT':
        rule.count = Math.max(0, Number.parseInt(value, 10) || 0);
        break;
      case 'UNTIL':
        rule.until = value.includes('T')
          ? { instant: parseICSDateTime(value).iso }
          : { date: `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` };
        break;
      case 'BYDAY':
        rule.byDay = value.split(',').filter(Boolean).map(parseByDayToken);
        break;
      case 'BYMONTHDAY':
        rule.byMonthDay = value.split(',').filter(Boolean).map((v) => Number.parseInt(v, 10)).filter((v) => Number.isInteger(v) && v !== 0);
        break;
      case 'BYMONTH':
        rule.byMonth = value.split(',').filter(Boolean).map((v) => Number.parseInt(v, 10)).filter((v) => v >= 1 && v <= 12);
        break;
      case 'WKST':
        if (!(value in WEEKDAYS)) throw new RangeError(`Invalid WKST: ${value}`);
        rule.wkst = value;
        break;
      default:
        // Unknown RRULE parts are kept verbatim so an edit round-trip cannot
        // drop them silently; buildRRule re-emits them unchanged.
        rule.unsupported.push(part);
        break;
    }
  }
  if (!rule.freq) throw new RangeError('RRULE is missing FREQ');
  return rule;
}

function parseICSDateTime(value) {
  // Accepts YYYYMMDD, YYYYMMDDTHHMMSS and YYYYMMDDTHHMMSSZ
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(String(value).trim());
  if (!m) throw new RangeError(`Invalid ICS date-time: ${value}`);
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4]) return { date, time: null, utc: false };
  const time = `${m[4]}:${m[5]}`;
  const iso = m[7] ? `${date}T${time}:${m[6]}Z` : `${date}T${time}:${m[6]}`;
  return { date, time, utc: Boolean(m[7]), iso };
}

export function buildRRule(rule) {
  if (!rule || !rule.freq) return null;
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval && rule.interval !== 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.count != null) parts.push(`COUNT=${rule.count}`);
  if (rule.until) parts.push(`UNTIL=${rule.until.instant ? toICSStamp(rule.until.instant) : rule.until.date.replace(/-/g, '')}`);
  if (rule.byDay?.length) parts.push(`BYDAY=${rule.byDay.map((d) => `${d.ordinal ?? ''}${d.day}`).join(',')}`);
  if (rule.byMonthDay?.length) parts.push(`BYMONTHDAY=${rule.byMonthDay.join(',')}`);
  if (rule.byMonth?.length) parts.push(`BYMONTH=${rule.byMonth.join(',')}`);
  if (rule.wkst && rule.wkst !== 'MO') parts.push(`WKST=${rule.wkst}`);
  if (Array.isArray(rule.unsupported)) for (const extra of rule.unsupported) parts.push(extra);
  return parts.join(';');
}

function toICSStamp(iso) {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function monthDays(year, month) {
  return daysInGregorianMonth(year, month);
}

function clampDay(year, month, day) {
  const max = monthDays(year, month);
  if (day > 0) return day <= max ? day : null;
  const fromEnd = max + day + 1;
  return fromEnd >= 1 ? fromEnd : null;
}

function ordinalWeekdayDays(year, month, dayIndex, ordinal) {
  const days = [];
  const total = monthDays(year, month);
  for (let d = 1; d <= total; d += 1) {
    if (weekdayIndex(makeISO(year, month, d)) === dayIndex) days.push(d);
  }
  if (ordinal == null) return days;
  if (ordinal > 0) return days[ordinal - 1] ? [days[ordinal - 1]] : [];
  return days[days.length + ordinal] ? [days[days.length + ordinal]] : [];
}

function yearlyOrdinalWeekdayDays(year, dayIndex, ordinal) {
  const days = [];
  const start = makeISO(year, 1, 1);
  const end = makeISO(year, 12, 31);
  let cursor = start;
  while (compareISO(cursor, end) <= 0) {
    if (weekdayIndex(cursor) === dayIndex) days.push(cursor);
    cursor = addDaysToISO(cursor, 1);
  }
  if (ordinal == null) return days;
  if (ordinal > 0) return days[ordinal - 1] ? [days[ordinal - 1]] : [];
  return days[days.length + ordinal] ? [days[days.length + ordinal]] : [];
}

// `rangeStartISO` is an optional lower bound. When the caller knows that the
// series has no COUNT, every occurrence before it is discarded later anyway, so
// DAILY/WEEKLY can start at the first interval step that can still reach it
// instead of walking the whole history from DTSTART. The phase is unchanged:
// the step index is still a multiple of `interval` from DTSTART.
function candidateDates(rule, startDate, rangeEndISO, rangeStartISO = null) {
  const { y: sy, m: sm, d: sd } = splitISO(startDate);
  const dates = [];
  const interval = Math.max(1, rule.interval || 1);
  const byDay = rule.byDay || [];
  const byMonth = rule.byMonth || [];
  const byMonthDay = rule.byMonthDay || [];
  const horizon = rangeEndISO || '4000-12-31';

  if (rule.freq === 'DAILY') {
    const maxDays = Math.min(MAX_ITERATIONS, isoToJDN(horizon) - isoToJDN(startDate));
    let first = 0;
    if (rangeStartISO) {
      const offset = isoToJDN(rangeStartISO) - isoToJDN(startDate);
      if (offset > 0) first = Math.ceil(offset / interval) * interval;
    }
    for (let k = first; k <= Math.max(0, maxDays); k += interval) {
      dates.push(addDaysToISO(startDate, k));
    }
  } else if (rule.freq === 'WEEKLY') {
    const wkst = rule.wkst || 'MO';
    const firstWeek = weekStart(startDate, wkst);
    const days = byDay.length ? byDay.map((d) => WEEKDAYS[d.day]) : [weekdayIndex(startDate)];
    const maxWeeks = Math.min(MAX_ITERATIONS, Math.ceil((isoToJDN(horizon) - isoToJDN(firstWeek)) / 7) + 1);
    let first = 0;
    if (rangeStartISO) {
      const offsetWeeks = Math.round((isoToJDN(weekStart(rangeStartISO, wkst)) - isoToJDN(firstWeek)) / 7);
      if (offsetWeeks > 0) first = Math.ceil(offsetWeeks / interval) * interval;
    }
    for (let k = first; k <= Math.max(0, maxWeeks); k += interval) {
      const week = addDaysToISO(firstWeek, k * 7);
      const weekDates = [];
      for (const dayIndex of days) {
        const offset = (dayIndex - WEEKDAYS[wkst] + 7) % 7;
        const date = addDaysToISO(week, offset);
        if (compareISO(date, startDate) >= 0) weekDates.push(date);
      }
      // BYDAY is an unordered set: the week's dates must reach COUNT/UNTIL in
      // chronological order, not in the order the tokens were written.
      weekDates.sort(compareISO);
      dates.push(...weekDates);
    }
  } else if (rule.freq === 'MONTHLY') {
    const horizonSplit = splitISO(horizon);
    const maxMonths = Math.min(MAX_ITERATIONS, (horizonSplit.y - sy) * 12 + (horizonSplit.m - sm) + 1);
    for (let k = 0; k <= Math.max(0, maxMonths); k += interval) {
      const index = sy * 12 + (sm - 1) + k;
      const year = Math.floor(index / 12);
      const month = ((index % 12) + 12) % 12 + 1;
      if (byMonth.length && !byMonth.includes(month)) continue;
      const monthDates = [];
      if (byMonthDay.length) {
        for (const value of byMonthDay) {
          const day = clampDay(year, month, value);
          if (day) monthDates.push(makeISO(year, month, day));
        }
      } else if (byDay.length) {
        for (const token of byDay) {
          for (const day of ordinalWeekdayDays(year, month, WEEKDAYS[token.day], token.ordinal)) {
            monthDates.push(makeISO(year, month, day));
          }
        }
      } else {
        const day = clampDay(year, month, sd);
        if (day) monthDates.push(makeISO(year, month, day));
      }
      for (const date of monthDates) if (compareISO(date, startDate) >= 0) dates.push(date);
    }
  } else if (rule.freq === 'YEARLY') {
    const horizonYear = splitISO(horizon).y;
    const maxYears = Math.min(MAX_ITERATIONS, horizonYear - sy + 1);
    for (let k = 0; k <= Math.max(0, maxYears); k += interval) {
      const year = sy + k;
      const months = byMonth.length ? byMonth : [sm];
      const yearDates = [];
      if (byMonth.length === 0 && byDay.length && byDay.some((t) => t.ordinal != null)) {
        for (const token of byDay) {
          yearDates.push(...yearlyOrdinalWeekdayDays(year, WEEKDAYS[token.day], token.ordinal));
        }
      } else {
        for (const month of months) {
          if (byMonthDay.length) {
            for (const value of byMonthDay) {
              const day = clampDay(year, month, value);
              if (day) yearDates.push(makeISO(year, month, day));
            }
          } else if (byDay.length) {
            for (const token of byDay) {
              for (const day of ordinalWeekdayDays(year, month, WEEKDAYS[token.day], token.ordinal)) {
                yearDates.push(makeISO(year, month, day));
              }
            }
          } else {
            const day = clampDay(year, month, sd);
            if (day) yearDates.push(makeISO(year, month, day));
          }
        }
      }
      for (const date of yearDates) if (compareISO(date, startDate) >= 0) dates.push(date);
    }
  }
  return dates;
}

function occurrenceEndDate(startDate, startTime, durationMinutes, allDay) {
  if (allDay) {
    const days = Math.max(1, Math.round(durationMinutes / 1440));
    return addDaysToISO(startDate, days - 1);
  }
  const total = Math.max(0, durationMinutes);
  const base = new Date(`${startDate}T${startTime || '00:00'}:00Z`);
  const end = new Date(base.getTime() + total * 60000);
  return {
    date: `${end.getUTCFullYear()}-${pad(end.getUTCMonth() + 1)}-${pad(end.getUTCDate())}`,
    time: `${pad(end.getUTCHours())}:${pad(end.getUTCMinutes())}`
  };
}

export function eventDurationMinutes(event) {
  if (Number.isFinite(event.durationMinutes)) return Math.max(0, event.durationMinutes);
  if (event.allDay) return 1440;
  const start = event.start || {};
  const end = event.end || {};
  if (!start.date || !start.time || !end.date || !end.time) return 60;
  const a = new Date(`${start.date}T${start.time}:00Z`);
  const b = new Date(`${end.date}T${end.time}:00Z`);
  return Math.max(0, Math.round((b - a) / 60000));
}

// The historical lookback bound: a window query never reaches further back
// than this, even if a record claims a longer span.
export const OCCURRENCE_LOOKBACK_DAYS = 370;

// The longest number of days any occurrence of `events` can span. A window
// query only has to look back this far: an occurrence that started earlier
// ends before the window. Capped at OCCURRENCE_LOOKBACK_DAYS so the result
// never reaches further back than the fixed lookback it replaces.
export function maxOccurrenceSpanDays(events) {
  let span = 1;
  const consider = (item) => {
    if (!item) return;
    const days = Math.ceil(eventDurationMinutes(item) / 1440);
    if (days > span) span = days;
  };
  for (const event of events || []) {
    consider(event);
    for (const override of event.overrides || []) consider(override);
  }
  return Math.min(OCCURRENCE_LOOKBACK_DAYS, span);
}

function exdateMatches(exdates, date, time) {
  if (!exdates?.length) return false;
  return exdates.some((value) => {
    if (!value) return false;
    const text = String(value);
    if (text.length <= 10) return text.slice(0, 10) === date;
    return text.slice(0, 10) === date && text.slice(11, 16) === time;
  });
}

export function expandOccurrences(event, rangeStartISO, rangeEndISO, options = {}) {
  // A soft-deleted event has no occurrences in any derived query; the stored
  // record keeps its recurrence details so Undo can bring the series back.
  if (isRecordDeleted(event)) return [];
  const allDay = Boolean(event.allDay);
  const start = event.start || {};
  if (!start.date) return [];
  const startTime = allDay ? null : (start.time || '00:00');
  const duration = eventDurationMinutes(event);
  const rule = event.recurrence ? (typeof event.recurrence === 'string' ? parseRRule(event.recurrence) : event.recurrence) : null;
  const overrides = new Map();
  for (const override of event.overrides || []) {
    if (override?.recurrenceId) overrides.set(String(override.recurrenceId).slice(0, 10), override);
  }

  const build = (date, extra = {}) => {
    const override = extra.override;
    const useDate = override?.start?.date || date;
    const useTime = allDay ? null : (override?.start?.time || startTime);
    const useDuration = override ? eventDurationMinutes(override) : duration;
    const end = occurrenceEndDate(useDate, useTime, useDuration, allDay);
    return {
      eventId: event.id,
      date: useDate,
      time: useTime,
      endDate: typeof end === 'string' ? end : end.date,
      endTime: typeof end === 'string' ? null : end.time,
      allDay,
      isRecurring: Boolean(rule),
      recurrenceId: rule ? date : null,
      ...extra
    };
  };

  const results = [];
  const seen = new Set();
  const push = (date, extra) => {
    if (seen.has(date)) return;
    seen.add(date);
    results.push(build(date, extra));
  };

  if (!rule) {
    push(start.date);
  } else {
    // A COUNT series must be walked from DTSTART so the skipped occurrences
    // still consume their slot; without COUNT the earlier dates are dropped by
    // the window filter below, so generation can begin at the window edge.
    const generateFrom = rule.count == null ? rangeStartISO : null;
    const candidates = candidateDates(rule, start.date, rangeEndISO, generateFrom)
      .sort(compareISO)
      .filter((date, index, list) => index === 0 || list[index - 1] !== date);
    // RFC 5545 3.8.5.3: DTSTART defines the first instance of the set, even
    // when a BY* filter does not match it, and it consumes one COUNT slot.
    if (candidates[0] !== start.date) candidates.unshift(start.date);
    let count = 0;
    for (const date of candidates) {
      if (compareISO(date, start.date) < 0) continue;
      if (rule.count != null && count >= rule.count) break;
      if (rule.until) {
        if (rule.until.date && compareISO(date, rule.until.date) > 0) break;
        if (rule.until.instant && compareISO(date, rule.until.instant.slice(0, 10)) > 0) break;
      }
      if (compareISO(date, rangeEndISO) > 0 && rule.count == null) break;
      count += 1;
      if (exdateMatches(event.exdates, date, startTime)) continue;
      if (compareISO(date, rangeStartISO) < 0) {
        // Still count it, but it is outside the requested window.
        continue;
      }
      if (compareISO(date, rangeEndISO) > 0) continue;
      const override = overrides.get(date);
      if (override) {
        if (override.status === 'CANCELLED') continue;
        push(date, { override, isOverride: true });
      } else {
        push(date);
      }
    }
  }

  for (const rdate of event.rdates || []) {
    const date = String(rdate).slice(0, 10);
    if (compareISO(date, rangeStartISO) >= 0 && compareISO(date, rangeEndISO) <= 0) push(date);
  }

  // Overrides may move an occurrence into the window from outside it.
  for (const override of event.overrides || []) {
    if (!override?.recurrenceId || override.status === 'CANCELLED') continue;
    const moved = override.start?.date || String(override.recurrenceId).slice(0, 10);
    if (compareISO(moved, rangeStartISO) >= 0 && compareISO(moved, rangeEndISO) <= 0) {
      if (!seen.has(moved)) {
        seen.add(moved);
        results.push(build(moved, { override, isOverride: true }));
      }
    }
  }

  const limit = options.maxOccurrences || 5000;
  return results
    .sort((a, b) => compareISO(a.date, b.date) || String(a.time).localeCompare(String(b.time)))
    .slice(0, limit);
}

export function recurrenceSummary(rule, locale = 'fa') {
  if (!rule) return locale === 'fa' ? 'بدون تکرار' : 'Does not repeat';
  const freq = typeof rule === 'string' ? parseRRule(rule) : rule;
  const labels = {
    fa: { DAILY: 'روزانه', WEEKLY: 'هفتگی', MONTHLY: 'ماهانه', YEARLY: 'سالانه' },
    en: { DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly', YEARLY: 'Yearly' }
  };
  const base = labels[locale === 'fa' ? 'fa' : 'en'][freq.freq];
  const every = freq.interval > 1 ? (locale === 'fa' ? ` هر ${freq.interval} ` : ` every ${freq.interval} `) : ' ';
  const unit = locale === 'fa'
    ? { DAILY: 'روز', WEEKLY: 'هفته', MONTHLY: 'ماه', YEARLY: 'سال' }[freq.freq]
    : { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[freq.freq];
  return freq.interval > 1 ? `${base}${every}${unit}` : base;
}

export { WEEKDAYS, WEEKDAY_TOKENS, toICSStamp, parseICSDateTime, addDaysToISO };
