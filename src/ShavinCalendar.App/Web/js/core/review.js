// Daily review and weekly planning (P5-06).  Pure selectors over the persisted
// domain: a review is a query on the shared document, never a second store and
// never the diagnostic log (SEC-02).
//
// Two rules shape the module:
//   1. Nothing is written.  Every row carries only a reference back to the
//      record it came from (`source: { kind, id }`), so opening a row hands the
//      stored record to the editor that already owns it (ADR-002).  Moving a
//      task is a separate, explicitly confirmed action; this module only
//      prepares the updated record for that one write.
//   2. A missing source is reported, never faked.  A section whose data was not
//      supplied is `available: false` with a reason, so the UI can say the data
//      is not available instead of drawing an empty list that looks complete.
//
// Time is handled the way the rest of the app handles it: date-only values use
// the reference zone (ADR-005), and a day boundary is a wall-clock boundary, so
// a DST day is 23 or 25 hours long rather than a fixed 24.  The range exposes
// its real instants so that property is observable, not assumed.
import { addDaysToISO, compareISO, daysBetweenISO, isValidISO } from './civil.js';
import { isValidTimeZone, wallParts, wallTimeToInstant, weekdayIndexForISO } from './timezone.js';
import { isTaskOpen, isRecordDeleted, taskStatus } from './model.js';
import { taskDueHistoryAfterChange, taskIndex, taskWorkState } from './task-graph.js';
import { focusElapsedMs } from './focus.js';
import { jalaliToISO, parseJalaliDateKey } from './jalali.js';

export const REVIEW_PERIODS = Object.freeze(['day', 'week']);
export const REVIEW_SECTIONS = Object.freeze(['completed', 'overdue', 'waiting', 'notes', 'focus']);

/** Every section title has a UI string; the unit test keeps the two in sync. */
export const REVIEW_SECTION_LABEL_KEYS = Object.freeze({
  completed: 'reviewSectionCompleted',
  overdue: 'reviewSectionOverdue',
  waiting: 'reviewSectionWaiting',
  notes: 'reviewSectionNotes',
  focus: 'reviewSectionFocus'
});

export const REVIEW_EMPTY_KEYS = Object.freeze({
  completed: 'reviewCompletedEmpty',
  overdue: 'reviewOverdueEmpty',
  waiting: 'reviewWaitingEmpty',
  notes: 'reviewNotesEmpty',
  focus: 'reviewFocusEmpty'
});

export const REVIEW_UNAVAILABLE_REASON_KEYS = Object.freeze({
  'no-source': 'reviewUnavailableNoSource'
});

/**
 * Statements the page makes out loud.  The overdue and waiting sections answer
 * "what is late or waiting right now", not "what happened in the selected
 * period", and nothing is rescheduled without the user's confirmation.
 */
export const REVIEW_LIMITATION_KEYS = Object.freeze({
  'overdue-and-waiting-current-state': 'reviewLimitCurrentState',
  'no-automatic-reschedule': 'reviewLimitNoAuto'
});

const PRIORITY_RANK = Object.freeze({ none: 0, low: 1, normal: 2, high: 3, urgent: 4 });
const REVIEW_LIMITATIONS = Object.freeze(Object.keys(REVIEW_LIMITATION_KEYS));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : '');
const clip = (value, max) => {
  const source = text(value);
  return source.length > max ? `${source.slice(0, max - 1)}…` : source;
};

function validInstant(value) {
  if (typeof value !== 'string' || !value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** The reference-zone wall date an instant falls on. */
export function reviewDayFor(instant, timeZoneId) {
  const at = instant instanceof Date ? instant : validInstant(instant);
  if (!at) return null;
  return wallParts(at, timeZoneId).date;
}

function normalizeWeekStart(value) {
  const index = Number.isInteger(value) ? value : Number(value);
  return Number.isInteger(index) && index >= 0 && index <= 6 ? index : 6;
}

/**
 * The inclusive date range of a review period.
 *
 * A day is one wall date.  A week starts on `weekStartsOn` (0 = Sunday … 6 =
 * Saturday, default Saturday) and is always seven dates, even when a DST change
 * makes it 167 or 169 hours long.  `startInstantISO`/`endInstantISO` are the
 * real wall-midnight instants in `timeZoneId`, so the DST span is visible.
 */
export function reviewRange({
  period = 'day', anchorISO, timeZoneId = 'UTC', weekStartsOn = 6
} = {}) {
  if (!REVIEW_PERIODS.includes(period)) throw new RangeError(`Unknown review period: ${period}`);
  if (!isValidISO(anchorISO)) throw new RangeError('Review anchor date is invalid');
  if (!isValidTimeZone(timeZoneId)) throw new RangeError(`Invalid time zone: ${timeZoneId}`);
  const start = normalizeWeekStart(weekStartsOn);
  let from = anchorISO;
  let to = anchorISO;
  if (period === 'week') {
    const delta = (weekdayIndexForISO(anchorISO) - start + 7) % 7;
    from = addDaysToISO(anchorISO, -delta);
    to = addDaysToISO(from, 6);
  }
  const startInstant = wallTimeToInstant(from, '00:00', timeZoneId).instant;
  const endInstant = wallTimeToInstant(addDaysToISO(to, 1), '00:00', timeZoneId).instant;
  return {
    period,
    from,
    to,
    days: daysBetweenISO(from, to) + 1,
    timeZoneId,
    weekStartsOn: start,
    startInstantISO: startInstant.toISOString(),
    endInstantISO: endInstant.toISOString(),
    spanMs: endInstant.getTime() - startInstant.getTime()
  };
}

function noteISO(key) {
  try {
    const { jy, jm, jd } = parseJalaliDateKey(key);
    const iso = jalaliToISO(jy, jm, jd);
    return isValidISO(iso) ? iso : null;
  } catch {
    return null;
  }
}

function unavailable() {
  return { available: false, reason: 'no-source', items: [] };
}

function completedItems(tasks, range, timeZoneId, totals) {
  const items = [];
  for (const task of tasks) {
    if (!isObject(task) || !task.id || isRecordDeleted(task)) continue;
    if (taskStatus(task) !== 'done') continue;
    const day = reviewDayFor(task.completedAt, timeZoneId);
    if (!day) {
      // A done task without a completion instant cannot be placed on a day; it
      // is counted so the gap is visible instead of silently dropped.
      totals.unplacedCompleted += 1;
      continue;
    }
    if (compareISO(day, range.from) < 0 || compareISO(day, range.to) > 0) continue;
    items.push({
      kind: 'task',
      id: `task:${task.id}`,
      source: { kind: 'task', id: task.id },
      title: text(task.title),
      day,
      clock: wallParts(new Date(task.completedAt), timeZoneId).time,
      completedAt: task.completedAt,
      priority: task.priority || 'normal',
      category: task.category || null
    });
  }
  items.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt)
    || String(a.title).localeCompare(String(b.title)));
  return items;
}

function taskDaysOverdue(task, todayISO) {
  if (!task?.dueDate || !isValidISO(task.dueDate)) return null;
  const days = daysBetweenISO(task.dueDate, todayISO);
  return days > 0 ? days : null;
}

function overdueItems(tasks, todayISO, index = taskIndex(tasks)) {
  const items = [];
  for (const task of tasks) {
    if (!isObject(task) || !task.id || isRecordDeleted(task) || !isTaskOpen(task)) continue;
    if (!task.dueDate || !isValidISO(task.dueDate)) continue;
    const work = taskWorkState(task, index);
    // A blocked or waiting task belongs to the waiting section so one task is
    // never listed twice; it becomes overdue again once it is ready.
    if (work.state === 'blocked' || work.state === 'waiting') continue;
    if (compareISO(task.dueDate, todayISO) >= 0) continue;
    items.push({
      kind: 'task',
      id: `task:${task.id}`,
      source: { kind: 'task', id: task.id },
      title: text(task.title),
      dueDate: task.dueDate,
      dueTime: task.dueTime || null,
      daysOverdue: taskDaysOverdue(task, todayISO),
      priority: task.priority || 'normal',
      category: task.category || null,
      status: taskStatus(task),
      movable: true
    });
  }
  items.sort((a, b) => compareISO(a.dueDate, b.dueDate)
    || (PRIORITY_RANK[b.priority] ?? 0) - (PRIORITY_RANK[a.priority] ?? 0)
    || String(a.title).localeCompare(String(b.title)));
  return items;
}

function waitingItems(tasks, todayISO, index = taskIndex(tasks)) {
  const items = [];
  for (const task of tasks) {
    if (!isObject(task) || !task.id || isRecordDeleted(task) || !isTaskOpen(task)) continue;
    const work = taskWorkState(task, index);
    if (work.state !== 'blocked' && work.state !== 'waiting') continue;
    items.push({
      kind: 'task',
      id: `task:${task.id}`,
      source: { kind: 'task', id: task.id },
      title: text(task.title),
      state: work.state,
      blockedBy: [...work.blockedBy],
      missing: [...work.missing],
      waitingReason: work.waitingReason,
      dueDate: task.dueDate && isValidISO(task.dueDate) ? task.dueDate : null,
      daysOverdue: taskDaysOverdue(task, todayISO),
      priority: task.priority || 'normal',
      category: task.category || null,
      movable: Boolean(task.dueDate && isValidISO(task.dueDate))
    });
  }
  items.sort((a, b) => String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31'))
    || (a.state === b.state ? 0 : a.state === 'blocked' ? -1 : 1)
    || String(a.title).localeCompare(String(b.title)));
  return items;
}

function noteItems(notes, range) {
  const items = [];
  for (const [key, value] of Object.entries(notes)) {
    const body = text(value);
    if (!body.trim()) continue;
    const day = noteISO(key);
    if (!day || compareISO(day, range.from) < 0 || compareISO(day, range.to) > 0) continue;
    const trimmed = body.trim();
    items.push({
      kind: 'note',
      id: `note:${key}`,
      source: { kind: 'note', id: key },
      title: clip(trimmed.split('\n')[0], 120),
      preview: clip(trimmed, 280),
      day,
      noteKey: key
    });
  }
  items.sort((a, b) => compareISO(b.day, a.day) || String(a.title).localeCompare(String(b.title)));
  return items;
}

function focusItems(focus, range, nowMs, timeZoneId) {
  const items = [];
  for (const session of focus.sessions) {
    if (!isObject(session) || !session.id) continue;
    const day = reviewDayFor(session.startedAt, timeZoneId);
    if (!day || compareISO(day, range.from) < 0 || compareISO(day, range.to) > 0) continue;
    items.push({
      kind: 'focus',
      id: `focus:${session.id}`,
      source: { kind: 'focus', id: session.id },
      title: '',
      day,
      startClock: wallParts(new Date(session.startedAt), timeZoneId).time,
      endClock: session.endedAt ? wallParts(new Date(session.endedAt), timeZoneId).time : null,
      startedAt: session.startedAt,
      endedAt: session.endedAt || null,
      elapsedMs: Number.isFinite(session.elapsedMs) ? Math.max(0, Math.round(session.elapsedMs)) : 0,
      endReason: session.endReason || 'ended',
      live: false
    });
  }
  const active = focus.active;
  if (isObject(active) && active.id) {
    const day = reviewDayFor(active.startedAt, timeZoneId);
    if (day && compareISO(day, range.from) >= 0 && compareISO(day, range.to) <= 0) {
      items.push({
        kind: 'focus',
        id: `focus:${active.id}`,
        source: { kind: 'focus', id: active.id },
        title: '',
        day,
        startClock: wallParts(new Date(active.startedAt), timeZoneId).time,
        endClock: null,
        startedAt: active.startedAt,
        endedAt: null,
        elapsedMs: Math.max(0, Math.round(focusElapsedMs(active, nowMs))),
        endReason: null,
        live: true
      });
    }
  }
  items.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  return items;
}

/**
 * The section builders, in the order `buildReview` runs them.  A section is the
 * smallest unit that is sliced (ADR-018); `completed` also records how many
 * done tasks had no completion instant, which is why the steps share one
 * scratch `totals` object and must run in this order.
 */
export const REVIEW_SECTION_STEP_IDS = Object.freeze([...REVIEW_SECTIONS]);

/**
 * Everything `buildReview` needs before the first section is read: the range,
 * the reference-zone day, which sources were supplied and the section steps.
 * Exported so the page can run the same steps between slices.
 */
export function prepareReview({
  period = 'day', anchorISO, now = new Date(), timeZoneId = 'UTC',
  weekStartsOn = 6, tasks, notes, focus
} = {}) {
  const instant = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(instant.getTime())) throw new RangeError('Invalid now');
  const range = reviewRange({ period, anchorISO, timeZoneId, weekStartsOn });
  const todayISO = wallParts(instant, timeZoneId).date;

  const hasTasks = Array.isArray(tasks);
  // One lookup for the whole review: the sections ask about every task, and
  // rebuilding the index per task is quadratic on a large document.
  const index = hasTasks ? taskIndex(tasks) : null;
  const hasNotes = isObject(notes);
  const hasFocus = isObject(focus) && Array.isArray(focus.sessions);
  const nowMs = instant.getTime();
  const totals = {
    completed: 0, overdue: 0, waiting: 0, notes: 0, focusSessions: 0,
    focusMs: 0, items: 0, unplacedCompleted: 0
  };
  const builders = {
    completed: () => (hasTasks ? completedItems(tasks, range, timeZoneId, totals) : []),
    overdue: () => (hasTasks ? overdueItems(tasks, todayISO, index) : []),
    waiting: () => (hasTasks ? waitingItems(tasks, todayISO, index) : []),
    notes: () => (hasNotes ? noteItems(notes, range) : []),
    focus: () => (hasFocus ? focusItems(focus, range, nowMs, timeZoneId) : [])
  };

  return {
    period,
    anchor: anchorISO,
    todayISO,
    range,
    hasTasks,
    hasNotes,
    hasFocus,
    totals,
    steps: REVIEW_SECTION_STEP_IDS.map((id) => ({ id, build: builders[id] }))
  };
}

/** Fills the totals and assembles the page model from the section lists. */
export function finishReview(prepared, lists) {
  const { totals, hasTasks, hasNotes, hasFocus } = prepared;
  const completed = lists.completed || [];
  const overdue = lists.overdue || [];
  const waiting = lists.waiting || [];
  const noteList = lists.notes || [];
  const focusList = lists.focus || [];

  totals.completed = completed.length;
  totals.overdue = overdue.length;
  totals.waiting = waiting.length;
  totals.notes = noteList.length;
  totals.focusSessions = focusList.length;
  totals.focusMs = focusList.reduce((sum, item) => sum + item.elapsedMs, 0);
  totals.items = completed.length + overdue.length + waiting.length + noteList.length + focusList.length;

  return {
    period: prepared.period,
    anchor: prepared.anchor,
    todayISO: prepared.todayISO,
    range: prepared.range,
    sections: {
      completed: hasTasks ? { available: true, reason: null, items: completed } : unavailable(),
      overdue: hasTasks ? { available: true, reason: null, items: overdue } : unavailable(),
      waiting: hasTasks ? { available: true, reason: null, items: waiting } : unavailable(),
      notes: hasNotes ? { available: true, reason: null, items: noteList } : unavailable(),
      focus: hasFocus ? { available: true, reason: null, items: focusList, totalMs: totals.focusMs } : unavailable()
    },
    totals,
    limitations: [...REVIEW_LIMITATIONS]
  };
}

/**
 * Builds the day/week review.
 *
 * `tasks`, `notes` and `focus` are the persisted sources.  A source that is not
 * supplied (or has the wrong shape) makes its sections `available: false`
 * instead of showing an empty list that would read as "nothing to do".
 *
 * Period-scoped sections: completed tasks (by `completedAt`), day notes and
 * focus sessions.  Current-state sections: overdue and waiting, evaluated
 * against the reference-zone day of `now`.
 */
export function buildReview(options = {}) {
  const prepared = prepareReview(options);
  const lists = {};
  for (const step of prepared.steps) lists[step.id] = step.build();
  return finishReview(prepared, lists);
}

/**
 * Prepares the single write a move needs.  It returns the same record (same id)
 * with the new due date and the recorded move history, or a refusal reason; it
 * never creates a second record (AC-2) and never saves (AC-3).  The caller owns
 * the confirmation dialog and the persistence.
 */
export function planTaskMove({ task, nextDueDate, now = new Date() } = {}) {
  if (!isObject(task) || !task.id) return { ok: false, reason: 'missing-task' };
  if (!isValidISO(nextDueDate)) return { ok: false, reason: 'invalid-date' };
  const current = task.dueDate && isValidISO(task.dueDate) ? task.dueDate : null;
  if (current === nextDueDate) return { ok: false, reason: 'unchanged' };
  if (!isTaskOpen(task)) return { ok: false, reason: 'closed-task' };
  const at = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(at.getTime())) return { ok: false, reason: 'invalid-now' };
  return {
    ok: true,
    task: {
      ...task,
      dueDate: nextDueDate,
      dueHistory: taskDueHistoryAfterChange(task, nextDueDate, { now: at.toISOString() })
    }
  };
}
