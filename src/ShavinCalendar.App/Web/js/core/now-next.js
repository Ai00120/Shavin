// "Now & Next" selectors (CAL-05).  Pure and read-only: nothing here mutates
// the document, it only derives what is running now, which event comes next and
// which open task matters next from the shared Event/Task model.
import { addDaysToISO } from './civil.js';
import { isValidTimeZone, wallParts, wallTimeToInstant } from './timezone.js';
import { eventDurationMinutes } from './recurrence.js';
import { isTaskOpen } from './model.js';
import { isRecordDeleted } from './record-lifecycle.js';

export const NOW_NEXT_HORIZON_DAYS = 30;
export const PRIORITY_ORDER = Object.freeze({ none: 0, low: 1, normal: 2, high: 3, urgent: 4 });
// A task that carries only a date is due at the end of that day, so a task due
// today is not reported overdue one minute after midnight.
export const DATE_ONLY_DUE_TIME = '23:59';

// Every reason code the selector can emit has a UI string; the unit test keeps
// the two lists in sync so a card never renders a raw code.
export const REASON_KEYS = Object.freeze({
  'in-progress': 'reasonInProgress',
  'soonest-start': 'reasonSoonestStart',
  'high-priority': 'reasonHighPriority',
  overdue: 'reasonOverdue',
  'top-priority': 'reasonTopPriority',
  'next-deadline': 'reasonNextDeadline'
});

function instantOf(date, time, timeZoneId) {
  return wallTimeToInstant(date, time, timeZoneId).instant.getTime();
}

// All-day values are date-only (ADR-005), so their day boundaries are taken in
// the reference zone.  A timed occurrence is anchored to its own IANA zone and
// the end comes from the occurrence, which already carries override durations.
function eventWindow(event, occurrence, referenceTimeZone) {
  if (event.allDay) {
    const endDate = occurrence.endDate || occurrence.date;
    return {
      startMs: instantOf(occurrence.date, '00:00', referenceTimeZone),
      endMs: instantOf(addDaysToISO(endDate, 1), '00:00', referenceTimeZone),
      allDay: true
    };
  }
  const timeZoneId = event.start?.tz || referenceTimeZone;
  const startMs = instantOf(occurrence.date, occurrence.time, timeZoneId);
  const endMs = occurrence.endDate && occurrence.endTime
    ? instantOf(occurrence.endDate, occurrence.endTime, timeZoneId)
    : startMs + eventDurationMinutes(event) * 60000;
  // A zero-length event is still "now" during its own minute.
  return { startMs, endMs: endMs > startMs ? endMs : startMs + 60000, allDay: false };
}

function taskDueMs(task, timeZoneId) {
  if (!task?.dueDate) return null;
  return instantOf(task.dueDate, task.dueTime || DATE_ONLY_DUE_TIME, timeZoneId);
}

function byStartThenTitle(a, b) {
  return a.startsAtMs - b.startsAtMs || String(a.event.title).localeCompare(String(b.event.title));
}

// Selection policy, kept explicit because the page must explain itself:
//   * events: cancelled ones never appear; a running occurrence is "now", the
//     soonest future start is "next" (tentative ones are kept and marked by
//     their status in the editor, not hidden);
//   * tasks: done ones never appear; only dated open tasks can be "next"
//     because the page reports a time distance; overdue first, then the highest
//     priority, then the earliest deadline.
export function selectNowNext({
  occurrences = [], tasks = [], now = new Date(), timeZoneId = 'UTC', horizonDays = NOW_NEXT_HORIZON_DAYS
} = {}) {
  const instant = now instanceof Date ? now : new Date(now);
  const nowMs = instant.getTime();
  if (!Number.isFinite(nowMs)) throw new RangeError('Invalid now');
  if (!isValidTimeZone(timeZoneId)) throw new RangeError(`Invalid time zone: ${timeZoneId}`);
  const local = wallParts(instant, timeZoneId);

  const currentEvents = [];
  const upcomingEvents = [];
  const seen = new Set();
  for (const item of occurrences) {
    const event = item?.event;
    const occurrence = item?.occurrence;
    if (!event || !occurrence?.date) continue;
    if (event.status === 'cancelled') continue;
    const key = `${event.id}|${occurrence.date}|${occurrence.time || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const window = eventWindow(event, occurrence, timeZoneId);
    if (window.startMs > nowMs) {
      upcomingEvents.push({
        kind: 'event',
        event,
        occurrence,
        startsAtMs: window.startMs,
        minutesUntil: Math.round((window.startMs - nowMs) / 60000)
      });
    } else if (nowMs < window.endMs) {
      currentEvents.push({
        kind: 'event',
        event,
        occurrence,
        startsAtMs: window.startMs,
        endsAtMs: window.endMs,
        minutesLeft: Math.max(0, Math.round((window.endMs - nowMs) / 60000)),
        reason: ['in-progress']
      });
    }
  }
  currentEvents.sort(byStartThenTitle);
  upcomingEvents.sort(byStartThenTitle);

  const nextEvent = upcomingEvents[0] || null;
  if (nextEvent) {
    nextEvent.reason = ['soonest-start'];
    if ((PRIORITY_ORDER[nextEvent.event.priority] ?? 0) >= PRIORITY_ORDER.high) nextEvent.reason.push('high-priority');
  }

  const openTasks = tasks.filter((task) => task && isTaskOpen(task) && !isRecordDeleted(task) && task.dueDate);
  const dated = openTasks
    .map((task) => ({
      task,
      dueMs: taskDueMs(task, timeZoneId),
      rank: PRIORITY_ORDER[task.priority] ?? PRIORITY_ORDER.none
    }))
    .filter((entry) => Number.isFinite(entry.dueMs));
  const maxRank = dated.length ? Math.max(...dated.map((entry) => entry.rank)) : 0;
  const earliestDue = dated.length ? Math.min(...dated.map((entry) => entry.dueMs)) : 0;

  const ordered = dated.slice().sort((a, b) => {
    const aOverdue = a.dueMs < nowMs ? 1 : 0;
    const bOverdue = b.dueMs < nowMs ? 1 : 0;
    return bOverdue - aOverdue
      || b.rank - a.rank
      || a.dueMs - b.dueMs
      || String(a.task.title).localeCompare(String(b.task.title));
  });

  let nextTask = null;
  const chosen = ordered[0];
  if (chosen) {
    const overdue = chosen.dueMs < nowMs;
    const reason = [];
    if (overdue) reason.push('overdue');
    if (chosen.rank === maxRank && chosen.rank >= PRIORITY_ORDER.high) reason.push('top-priority');
    if (chosen.dueMs === earliestDue) reason.push('next-deadline');
    if (!reason.length) reason.push('next-deadline');
    nextTask = {
      kind: 'task',
      task: chosen.task,
      dueAtISO: new Date(chosen.dueMs).toISOString(),
      minutesUntil: Math.round((chosen.dueMs - nowMs) / 60000),
      overdue,
      priority: chosen.task.priority,
      reason
    };
  }

  return {
    now: { instantISO: instant.toISOString(), date: local.date, time: local.time, timeZoneId },
    currentEvents,
    nextEvent,
    nextTask,
    openTaskCount: tasks.filter((task) => task && isTaskOpen(task) && !isRecordDeleted(task)).length,
    horizonDays
  };
}

// Distance in whole minutes, split into the units the page shows.  Past values
// are negative so an overdue task and a future one share one formatter.
export function describeDistance(minutes) {
  const total = Math.round(Number(minutes) || 0);
  if (Math.abs(total) < 1) return { direction: 'now', parts: [] };
  const abs = Math.abs(total);
  const days = Math.floor(abs / 1440);
  const hours = Math.floor((abs % 1440) / 60);
  const mins = abs % 60;
  const parts = [];
  if (days) parts.push({ unit: 'day', value: days });
  if (hours) parts.push({ unit: 'hour', value: hours });
  if (!days && mins) parts.push({ unit: 'minute', value: mins });
  return { direction: total < 0 ? 'ago' : 'in', parts };
}
