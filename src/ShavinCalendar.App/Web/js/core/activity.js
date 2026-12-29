// Activity memory (P3-04 / CAL-08): reconstruct what happened on past days from
// the shared document instead of keeping a second history store.
//
// Two rules drive the whole module:
//   1. Nothing is written.  Every entry is derived from an Event, Task, Note or
//      Inbox record that already exists and carries only a reference back to it
//      (`source.id`), never a copy that could drift from the record (ADR-002).
//   2. Nothing is invented.  What the document no longer holds cannot be shown:
//      a hard-deleted event, task or note leaves no tombstone in schema v3, so
//      the view reports that boundary instead of pretending to be an audit log.
//      The traces that do exist in the document (a cancelled event, a removed
//      occurrence, a completed task, a soft-deleted inbox item) are surfaced as
//      explicit markers.
//
// The module is pure and read-only: no DOM, no storage import, no network, no
// logging of user content (SEC-02 forbids using the diagnostic log as history).
import { addDaysToISO, compareISO, daysBetweenISO, isValidISO } from './civil.js';
import { isValidTimeZone, wallParts } from './timezone.js';
import { expandOccurrences } from './recurrence.js';
import { isRecordDeleted } from './record-lifecycle.js';
import { jalaliToISO, parseJalaliDateKey } from './jalali.js';

export const ACTIVITY_KINDS = Object.freeze(['event', 'task', 'note', 'inbox']);
/** Order inside one day: a whole-day record before a timed one, then by kind. */
const ACTIVITY_KIND_ORDER = Object.freeze({ event: 0, task: 1, note: 2, inbox: 3 });

/** A range longer than this is refused, not silently truncated. */
export const ACTIVITY_MAX_DAYS = 366;
/** Newest entries survive a very large document; the cap is reported. */
export const ACTIVITY_MAX_ENTRIES = 1500;
export const ACTIVITY_DEFAULT_DAYS = 30;
export const ACTIVITY_PREVIEW_MAX = 280;
export const ACTIVITY_TITLE_MAX = 120;
/** A multi-day record covers at most this many days; a guard against a bad end. */
const MAX_COVERAGE_DAYS = 400;

/** Every marker the selector can emit has a UI string (kept in sync by tests). */
export const ACTIVITY_MARKER_KEYS = Object.freeze({
  cancelled: 'activityMarkCancelled',
  'occurrence-edited': 'activityMarkOccurrenceEdited',
  'occurrence-removed': 'activityMarkOccurrenceRemoved',
  continues: 'activityMarkContinues',
  'started-before': 'activityMarkStartedBefore',
  done: 'activityMarkDone',
  'completed-late': 'activityMarkCompletedLate',
  undated: 'activityMarkUndated',
  deleted: 'activityMarkDeleted',
  converted: 'activityMarkConverted',
  draft: 'activityMarkDraft'
});

/**
 * Statements the page must make out loud, because the data cannot answer them.
 * They are returned with every result so the UI cannot silently drop them.
 */
export const ACTIVITY_LIMITATIONS = Object.freeze([
  'hard-delete-not-recorded',
  'note-edits-not-dated'
]);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : '');
const clip = (value, max) => {
  const source = text(value);
  return source.length > max ? `${source.slice(0, max - 1)}…` : source;
};

/**
 * The search predicate. It reads the record's own text, so a query can skip a
 * record before its occurrences are expanded — the same answer for far less
 * work on a large document.
 */
function matches(needle, ...parts) {
  if (!needle) return true;
  return parts.filter(Boolean).join(' ').toLocaleLowerCase().includes(needle);
}

function validInstant(value) {
  if (typeof value !== 'string' || !value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** The date a stored instant falls on, in the reference zone. */
export function activityDayFor(instant, timeZoneId) {
  const at = instant instanceof Date ? instant : validInstant(instant);
  if (!at) return null;
  return wallParts(at, timeZoneId).date;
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

function normalizeRange(from, to, timeZoneId) {
  if (!isValidISO(from) || !isValidISO(to)) throw new RangeError('Activity range dates are invalid');
  if (compareISO(from, to) > 0) throw new RangeError('Activity range start is after its end');
  if (!isValidTimeZone(timeZoneId)) throw new RangeError(`Invalid time zone: ${timeZoneId}`);
  const days = daysBetweenISO(from, to) + 1;
  if (days > ACTIVITY_MAX_DAYS) throw new RangeError(`Activity range exceeds ${ACTIVITY_MAX_DAYS} days`);
  return days;
}

function coverageDays(occurrence, from, to) {
  const days = [];
  let cursor = occurrence.date;
  const end = occurrence.endDate && compareISO(occurrence.endDate, occurrence.date) > 0
    ? occurrence.endDate
    : occurrence.date;
  let guard = 0;
  while (compareISO(cursor, end) <= 0 && guard < MAX_COVERAGE_DAYS) {
    if (compareISO(cursor, from) >= 0 && compareISO(cursor, to) <= 0) days.push(cursor);
    cursor = addDaysToISO(cursor, 1);
    guard += 1;
  }
  return days;
}

function eventCandidates(event, range, needle) {
  if (!isObject(event) || !event.id || !event.start?.date) return [];
  if (isRecordDeleted(event)) return [];
  if (!matches(needle, event.title, event.description, event.location, event.category)) return [];
  const occurrences = expandOccurrences(event, range.from, range.to, { maxOccurrences: 2000 });
  const candidates = [];
  for (const occurrence of occurrences) {
    const days = coverageDays(occurrence, range.from, range.to);
    for (const day of days) {
      const markers = [];
      if (event.status === 'cancelled') markers.push('cancelled');
      if (occurrence.override) markers.push('occurrence-edited');
      const lastDay = occurrence.endDate || occurrence.date;
      if (compareISO(day, lastDay) < 0) markers.push('continues');
      if (compareISO(day, occurrence.date) > 0) markers.push('started-before');
      candidates.push({
        kind: 'event',
        date: day,
        time: day === occurrence.date && !occurrence.allDay ? occurrence.time : null,
        allDay: Boolean(occurrence.allDay),
        title: event.title,
        meta: text(event.location),
        markers,
        source: { kind: 'event', id: event.id },
        category: event.category || null,
        color: event.color || null,
        priority: event.priority || 'none',
        status: event.status || 'confirmed'
      });
    }
  }
  // A removed occurrence is a deletion the document still records (exdate), so
  // the day says "this occurrence was removed" instead of showing nothing.
  if (event.recurrence && Array.isArray(event.exdates)) {
    const seen = new Set();
    for (const value of event.exdates) {
      const day = text(value).slice(0, 10);
      if (!isValidISO(day) || seen.has(day)) continue;
      if (compareISO(day, range.from) < 0 || compareISO(day, range.to) > 0) continue;
      seen.add(day);
      candidates.push({
        kind: 'event',
        date: day,
        time: null,
        allDay: Boolean(event.allDay),
        title: event.title,
        meta: '',
        markers: ['occurrence-removed'],
        source: { kind: 'event', id: event.id },
        category: event.category || null,
        color: event.color || null,
        priority: event.priority || 'none',
        status: event.status || 'confirmed'
      });
    }
  }
  return candidates;
}

function taskCandidates(task, range, timeZoneId, needle) {
  if (!isObject(task) || !task.id) return [];
  if (isRecordDeleted(task)) return [];
  if (!matches(needle, task.title, task.notes, task.category)) return [];
  const day = task.dueDate && isValidISO(task.dueDate) ? task.dueDate : activityDayFor(task.createdAt, timeZoneId);
  if (!day || compareISO(day, range.from) < 0 || compareISO(day, range.to) > 0) return [];
  const markers = [];
  const undated = !(task.dueDate && isValidISO(task.dueDate));
  if (undated) markers.push('undated');
  if (task.done) markers.push('done');
  // A task completed on a later day is a change after the fact; the record
  // keeps `completedAt`, so the boundary is real data, not a guess.
  const completedDay = task.done ? activityDayFor(task.completedAt, timeZoneId) : null;
  if (completedDay && compareISO(completedDay, day) > 0) markers.push('completed-late');
  return [{
    kind: 'task',
    date: day,
    time: task.dueDate && !undated ? task.dueTime || null : null,
    allDay: false,
    title: task.title,
    meta: '',
    markers,
    source: { kind: 'task', id: task.id },
    category: task.category || null,
    priority: task.priority || 'normal',
    done: Boolean(task.done),
    completedDay
  }];
}

function noteCandidates(notes, range, needle) {
  const candidates = [];
  for (const [key, value] of Object.entries(isObject(notes) ? notes : {})) {
    const body = text(value);
    if (!body.trim()) continue;
    if (!matches(needle, body)) continue;
    const day = noteISO(key);
    if (!day || compareISO(day, range.from) < 0 || compareISO(day, range.to) > 0) continue;
    candidates.push({
      kind: 'note',
      date: day,
      time: null,
      allDay: true,
      title: clip(body.trim().split('\n')[0], ACTIVITY_TITLE_MAX),
      meta: '',
      markers: [],
      preview: clip(body.trim(), ACTIVITY_PREVIEW_MAX),
      source: { kind: 'note', id: key },
      noteKey: key
    });
  }
  return candidates;
}

function inboxCandidates(inbox, range, timeZoneId, includeDeleted, needle) {
  const candidates = [];
  for (const item of Array.isArray(inbox) ? inbox : []) {
    if (!isObject(item) || !item.id) continue;
    if (item.state === 'deleted' && !includeDeleted) continue;
    if (!matches(needle, item.rawText)) continue;
    const day = activityDayFor(item.createdAt, timeZoneId);
    if (!day || compareISO(day, range.from) < 0 || compareISO(day, range.to) > 0) continue;
    const markers = [];
    if (item.state === 'deleted') markers.push('deleted');
    if (item.state === 'draft') markers.push('draft');
    if (item.convertedTo) markers.push('converted');
    const raw = text(item.rawText).trim();
    candidates.push({
      kind: 'inbox',
      date: day,
      time: null,
      allDay: true,
      title: clip(raw.split('\n')[0], ACTIVITY_TITLE_MAX),
      meta: '',
      markers,
      preview: clip(raw, ACTIVITY_PREVIEW_MAX),
      source: { kind: 'inbox', id: item.id },
      state: item.state,
      kindOfItem: item.kind || null,
      convertedTo: item.convertedTo ? { type: item.convertedTo.type, id: item.convertedTo.id } : null,
      deletedDay: item.state === 'deleted' ? activityDayFor(item.deletedAt, timeZoneId) : null
    });
  }
  return candidates;
}

function entryOrder(a, b) {
  return Number(b.allDay) - Number(a.allDay)
    || String(a.time || '').localeCompare(String(b.time || ''))
    || ACTIVITY_KIND_ORDER[a.kind] - ACTIVITY_KIND_ORDER[b.kind]
    || String(a.title || '').localeCompare(String(b.title || ''));
}

function dayOrder(a, b) {
  return compareISO(b, a);
}

function toEntry(candidate) {
  return { ...candidate, id: `${candidate.kind}:${candidate.source.id}:${candidate.date}` };
}

/**
 * Builds the day-by-day activity memory for `[from, to]`.
 *
 * - the range is date-only and inclusive, interpreted in `timeZoneId`;
 * - a record is placed on the day it belongs to (an event on its own wall date,
 *   a task on its due date or, when it has none, the day it was created, a note
 *   on its own date key, a capture on the reference-zone day of `createdAt`);
 * - `query` filters on the record's own text, never on a stored copy;
 * - `includeDeleted` adds the soft-deleted inbox tombstones.
 */
export function buildActivityMemory({
  events = [], tasks = [], notes = {}, inbox = [],
  from, to, timeZoneId = 'UTC', query = '', includeDeleted = false,
  maxEntries = ACTIVITY_MAX_ENTRIES
} = {}) {
  const days = normalizeRange(from, to, timeZoneId);
  const range = { from, to, days, timeZoneId };
  const needle = String(query || '').trim().toLocaleLowerCase();
  const cap = Number.isFinite(maxEntries) && maxEntries > 0 ? Math.round(maxEntries) : ACTIVITY_MAX_ENTRIES;

  let skipped = 0;
  const candidates = [];
  for (const event of Array.isArray(events) ? events : []) {
    try {
      candidates.push(...eventCandidates(event, range, needle));
    } catch {
      skipped += 1;
    }
  }
  for (const task of Array.isArray(tasks) ? tasks : []) candidates.push(...taskCandidates(task, range, timeZoneId, needle));
  candidates.push(...noteCandidates(notes, range, needle));
  candidates.push(...inboxCandidates(inbox, range, timeZoneId, includeDeleted, needle));

  const totals = {
    entries: 0, events: 0, tasks: 0, notes: 0, inbox: 0,
    cancelled: 0, removed: 0, completed: 0, deleted: 0, matched: candidates.length, skipped, truncated: false
  };
  for (const candidate of candidates) {
    totals[candidate.kind === 'inbox' ? 'inbox' : `${candidate.kind}s`] += 1;
    if (candidate.markers.includes('cancelled')) totals.cancelled += 1;
    if (candidate.markers.includes('occurrence-removed')) totals.removed += 1;
    if (candidate.markers.includes('done')) totals.completed += 1;
    if (candidate.markers.includes('deleted')) totals.deleted += 1;
  }

  // Newest first, then the cap keeps the most recent history.
  const ordered = [...candidates].sort((a, b) => dayOrder(a.date, b.date) || entryOrder(a, b));
  if (ordered.length > cap) {
    ordered.length = cap;
    totals.truncated = true;
  }
  totals.entries = ordered.length;

  const buckets = new Map();
  for (const candidate of ordered) {
    if (!buckets.has(candidate.date)) buckets.set(candidate.date, []);
    buckets.get(candidate.date).push(toEntry(candidate));
  }
  const dayList = [...buckets.entries()]
    .sort((a, b) => dayOrder(a[0], b[0]))
    .map(([date, entries]) => ({ date, entries: entries.sort(entryOrder) }));

  return {
    range,
    query: String(query || ''),
    includeDeleted: Boolean(includeDeleted),
    days: dayList,
    totals,
    limitations: [...ACTIVITY_LIMITATIONS]
  };
}

/** The inclusive range that ends on `anchorISO` and covers `days` days. */
export function activityRangeFor(anchorISO, days = ACTIVITY_DEFAULT_DAYS) {
  if (!isValidISO(anchorISO)) throw new RangeError('Activity anchor date is invalid');
  const size = Math.min(ACTIVITY_MAX_DAYS, Math.max(1, Math.round(Number(days) || ACTIVITY_DEFAULT_DAYS)));
  return { from: addDaysToISO(anchorISO, -(size - 1)), to: anchorISO, days: size };
}
