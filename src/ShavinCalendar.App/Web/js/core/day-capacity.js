// Day capacity metric (P3-05 / CAL-09, BUF-01).  Pure and read-only: it turns
// the day's base window, the timed events, the task estimates and the user's
// own buffers into one number that can be explained line by line.
//
// Formula, always in this order:
//   available = base window minutes - break minutes
//   used      = union of timed events inside the window + task estimates + buffers
//   capacity  = available - used
//
// Nothing here invents a duration.  A task without `estimateMinutes` is not
// counted as zero: it is reported as unknown and the whole figure is marked as
// an estimate.  All-day values are date-only (ADR-005), so they never consume
// clock time on the axis.  An overlap is counted once because the reserved time
// is the union of the event intervals.  There is no minimum block either: a
// 15-minute event reserves 15 minutes.  The painted height floor
// (MIN_EVENT_HEIGHT_PX in day-timeline.js) is a click target for the drawing
// layer and never reaches this metric.
import { isValidISO } from './civil.js';
import { isValidTimeZone, wallTimeToInstant } from './timezone.js';
import { eventDurationMinutes } from './recurrence.js';
import { isTaskOpen } from './model.js';

// The documented default base: a ten-hour 08:00-18:00 day with no invented
// break or buffer.  A buffer only exists when the user sets one (BUF-01).
export const CAPACITY_DEFAULTS = Object.freeze({
  windowStart: '08:00',
  windowEnd: '18:00',
  breakMinutes: 0,
  bufferMinutes: 0
});
export const CAPACITY_BREAK_MAX_MINUTES = 480;
export const CAPACITY_BUFFER_MAX_MINUTES = 120;
export const CAPACITY_BREAK_DEFAULT_MINUTES = CAPACITY_DEFAULTS.breakMinutes;
export const CAPACITY_BUFFER_DEFAULT_MINUTES = CAPACITY_DEFAULTS.bufferMinutes;

const WALL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function isWallTime(value) {
  return typeof value === 'string' && WALL_TIME.test(value);
}

function boundedMinutes(value, max) {
  return Number.isInteger(value) && value >= 0 && value <= max ? value : undefined;
}

// A window is usable only when both ends are valid wall times and the end is
// after the start on the same date.  Anything else falls back to the default
// window instead of producing a negative denominator.
export function isValidCapacityWindow(windowStart, windowEnd) {
  return isWallTime(windowStart) && isWallTime(windowEnd) && windowEnd > windowStart;
}

/**
 * Per-key validation of the stored `capacityParams` preference.  Returns
 * `undefined` when the stored block is not an object at all, so the caller can
 * use the defaults; a valid block keeps every key it can validate and falls
 * back per key otherwise.  Break and buffer are always clamped by the
 * calculator to the real window, so a stored value never yields a negative
 * denominator.
 */
export function normalizeCapacityParams(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const windowStart = isWallTime(value.windowStart) ? value.windowStart : CAPACITY_DEFAULTS.windowStart;
  const windowEnd = isWallTime(value.windowEnd) && value.windowEnd > windowStart
    ? value.windowEnd
    : CAPACITY_DEFAULTS.windowEnd;
  const breakMinutes = boundedMinutes(value.breakMinutes, CAPACITY_BREAK_MAX_MINUTES)
    ?? CAPACITY_DEFAULTS.breakMinutes;
  const bufferMinutes = boundedMinutes(value.bufferMinutes, CAPACITY_BUFFER_MAX_MINUTES)
    ?? CAPACITY_DEFAULTS.bufferMinutes;
  // A stored start late enough to swallow the fallback end is not a window.
  if (windowEnd <= windowStart) {
    return { ...CAPACITY_DEFAULTS, breakMinutes, bufferMinutes };
  }
  return { windowStart, windowEnd, breakMinutes, bufferMinutes };
}

// Union length of the reserved intervals, so two concurrent events do not
// consume the same minute twice.  Intervals are absolute milliseconds.
export function unionMinutes(intervals = []) {
  const sorted = intervals
    .filter((interval) => interval.end > interval.start)
    .map((interval) => ({ start: interval.start, end: interval.end }))
    .sort((a, b) => a.start - b.start);
  let total = 0;
  let cursor = null;
  for (const interval of sorted) {
    if (cursor == null || interval.start > cursor) {
      total += interval.end - interval.start;
      cursor = interval.end;
    } else if (interval.end > cursor) {
      total += interval.end - cursor;
      cursor = interval.end;
    }
  }
  return Math.round(total / 60000);
}

function eventInterval(item, timeZoneId, windowStartMs, windowEndMs) {
  const event = item?.event;
  const occurrence = item?.occurrence;
  if (!event || !occurrence?.date) return null;
  if (event.allDay || occurrence.allDay) return null;
  if (event.status === 'cancelled') return null;

  const zone = event.start?.tz || timeZoneId;
  const startsAt = wallTimeToInstant(occurrence.date, occurrence.time || '00:00', zone).instant.getTime();
  const endsAt = occurrence.endDate && occurrence.endTime
    ? wallTimeToInstant(occurrence.endDate, occurrence.endTime, zone).instant.getTime()
    : startsAt + eventDurationMinutes(event) * 60000;
  // A zero-length event still occupies its own minute, like the day timeline.
  const safeEnd = endsAt > startsAt ? endsAt : startsAt + 60000;

  const start = Math.max(startsAt, windowStartMs);
  const end = Math.min(safeEnd, windowEndMs);
  return end > start ? { start, end } : null;
}

/**
 * Capacity for one day, in minutes, derived only from the shared document and
 * the user's base parameters.
 *
 * @returns {{
 *   date: string, timeZoneId: string, params: object,
 *   window: { start: string, end: string, minutes: number, startStatus: string, endStatus: string },
 *   breakMinutes: number, availableMinutes: number,
 *   reservedMinutes: number, eventCount: number,
 *   taskMinutes: number, taskCount: number, bufferMinutes: number,
 *   usedMinutes: number, capacityMinutes: number,
 *   overbooked: boolean, utilization: number|null,
 *   estimated: boolean, unknownTaskCount: number, unknownTaskIds: string[],
 *   windowEmpty: boolean, breakClamped: boolean
 * }}
 */
export function buildDayCapacity({
  occurrences = [], tasks = [], date, timeZoneId = 'UTC', params = CAPACITY_DEFAULTS
} = {}) {
  if (!isValidISO(date)) throw new RangeError(`Invalid date: ${date}`);
  if (!isValidTimeZone(timeZoneId)) throw new RangeError(`Invalid time zone: ${timeZoneId}`);

  const settings = normalizeCapacityParams(params) ?? { ...CAPACITY_DEFAULTS };
  const startResolved = wallTimeToInstant(date, settings.windowStart, timeZoneId);
  const endResolved = wallTimeToInstant(date, settings.windowEnd, timeZoneId);
  const windowStartMs = startResolved.instant.getTime();
  const windowEndMs = endResolved.instant.getTime();
  // A DST day keeps its real length: the window is resolved on the wall clock
  // and the difference is the actual elapsed time.
  const windowMinutes = Math.max(0, Math.round((windowEndMs - windowStartMs) / 60000));
  const breakMinutes = Math.min(settings.breakMinutes, windowMinutes);
  const availableMinutes = windowMinutes - breakMinutes;

  const intervals = [];
  let eventCount = 0;
  for (const item of occurrences) {
    const interval = eventInterval(item, timeZoneId, windowStartMs, windowEndMs);
    if (!interval) continue;
    intervals.push(interval);
    eventCount += 1;
  }
  const reservedMinutes = unionMinutes(intervals);

  let taskMinutes = 0;
  let taskCount = 0;
  let unknownTaskCount = 0;
  const unknownTaskIds = [];
  for (const task of tasks) {
    if (!task || task.dueDate !== date) continue;
    // A finished or cancelled task is not work for this day (P5-01).
    if (!isTaskOpen(task)) continue;
    if (task.estimateMinutes == null) {
      unknownTaskCount += 1;
      if (task.id) unknownTaskIds.push(task.id);
      continue;
    }
    taskMinutes += Math.max(0, Math.round(task.estimateMinutes));
    taskCount += 1;
  }

  // One user-defined buffer per counted commitment (event or estimated task).
  // The model has no travel or preparation field, so the buffer is never
  // derived from content; it is exactly the number the user set.
  const commitments = eventCount + taskCount;
  const bufferMinutes = commitments * settings.bufferMinutes;

  const usedMinutes = reservedMinutes + taskMinutes + bufferMinutes;
  const capacityMinutes = availableMinutes - usedMinutes;

  return {
    date,
    timeZoneId,
    params: settings,
    window: {
      start: settings.windowStart,
      end: settings.windowEnd,
      minutes: windowMinutes,
      startStatus: startResolved.status,
      endStatus: endResolved.status
    },
    breakMinutes,
    availableMinutes,
    reservedMinutes,
    eventCount,
    taskMinutes,
    taskCount,
    bufferMinutes,
    usedMinutes,
    capacityMinutes,
    overbooked: capacityMinutes < 0,
    utilization: availableMinutes > 0 ? usedMinutes / availableMinutes : null,
    estimated: unknownTaskCount > 0,
    unknownTaskCount,
    unknownTaskIds,
    windowEmpty: windowMinutes === 0,
    breakClamped: settings.breakMinutes > windowMinutes
  };
}
