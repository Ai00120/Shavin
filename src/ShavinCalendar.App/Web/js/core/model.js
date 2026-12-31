// Domain model helpers: validation, normalisation and derived occurrence data.
import { isValidISO, compareISO, addDaysToISO, daysBetweenISO } from './civil.js';
import { isValidTimeZone, wallTimeToInstant, systemTimeZone } from './timezone.js';
import { eventDurationMinutes, parseRRule, buildRRule } from './recurrence.js';
// Additive, optional metadata: a record may reference files in the managed
// attachment store or links, and a document without the key loads with `[]`.
import { normalizeAttachments } from './attachments.js';
// The reminder list shape and its bounds live in the reminder policy module, so
// the editor, the schedule and the record normaliser cannot drift apart.
import { reminderOffsets } from './reminders.js';
// Reversible deletion metadata (SHV-04) is one predicate for every consumer;
// `deletedAt` is additive and optional, so a record without it is active and
// schema v4 is unchanged.
import {
  UNDO_WINDOW_MS, normalizeDeletedAt, isRecordDeleted, activeRecords, markRecordDeleted, restoreRecord
} from './record-lifecycle.js';

export { UNDO_WINDOW_MS, normalizeDeletedAt, isRecordDeleted, activeRecords, markRecordDeleted, restoreRecord };

export const PRIORITIES = Object.freeze(['none', 'low', 'normal', 'high', 'urgent']);
export const STATUSES = Object.freeze(['confirmed', 'tentative', 'cancelled']);
// Task lifecycle.  `done` is no longer the whole state: a task moves through
// these statuses, and only the moves listed in the table are allowed.
export const TASK_STATUSES = Object.freeze(['todo', 'in_progress', 'done', 'cancelled']);
export const TASK_STATUS_TRANSITIONS = Object.freeze({
  todo: Object.freeze(['in_progress', 'done', 'cancelled']),
  in_progress: Object.freeze(['todo', 'done', 'cancelled']),
  // A finished or dropped task is reopened first; it never jumps straight back
  // into progress, so the reopening is an explicit user decision.
  done: Object.freeze(['todo']),
  cancelled: Object.freeze(['todo'])
});
export const TASK_LINK_KINDS = Object.freeze(['event', 'note']);
export const TASK_LINK_MAX = 8;
export const TASK_LINK_ID_MAX = 200;
export const TASK_NEXT_ACTION_MAX = 500;
export const TASK_ESTIMATE_MAX_MINUTES = 7 * 24 * 60;
// Dependency edges point at other tasks by id (a reference, never a copy), the
// waiting reason is free text the user writes, and the due history keeps every
// due-date move so a postpone count can be derived instead of guessed.
export const TASK_DEPENDENCY_MAX = 12;
export const TASK_DEPENDENCY_ID_MAX = 200;
export const TASK_WAITING_REASON_MAX = 300;
export const TASK_DUE_HISTORY_MAX = 50;
export const DEFAULT_CATEGORIES = Object.freeze([
  { id: 'work', nameFa: 'کاری', nameEn: 'Work', color: '#4f8cff' },
  { id: 'personal', nameFa: 'شخصی', nameEn: 'Personal', color: '#22c55e' },
  { id: 'family', nameFa: 'خانواده', nameEn: 'Family', color: '#f59e0b' },
  { id: 'health', nameFa: 'سلامت', nameEn: 'Health', color: '#ef4444' },
  { id: 'study', nameFa: 'تحصیل', nameEn: 'Study', color: '#a855f7' }
]);

export function generateId(prefix = 'evt') {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `${prefix}_${uuid}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
}

export function normalizeEvent(input = {}, context = {}) {
  const now = context.now || new Date().toISOString();
  const allDay = Boolean(input.allDay);
  const tz = input.start?.tz || input.timeZoneId || context.defaultTimeZone || systemTimeZone();
  if (!isValidTimeZone(tz)) throw new RangeError(`Invalid time zone: ${tz}`);
  const start = {
    date: input.start?.date || context.defaultDate || now.slice(0, 10),
    time: allDay ? null : (input.start?.time || '09:00'),
    tz
  };
  if (!isValidISO(start.date)) throw new RangeError('Event start date is invalid');
  if (!allDay && !isTime(start.time)) throw new RangeError('Event start time is invalid');

  let duration = Number.isFinite(input.durationMinutes)
    ? Math.max(0, Math.round(input.durationMinutes))
    : null;
  if (duration == null && input.end?.date) {
    if (allDay) {
      duration = Math.max(1, daysBetweenISO(start.date, input.end.date) + 1) * 1440;
    } else {
      const a = new Date(`${start.date}T${start.time}:00Z`);
      const b = new Date(`${input.end.date}T${input.end.time || start.time}:00Z`);
      duration = Math.max(0, Math.round((b - a) / 60000));
    }
  }
  if (duration == null) duration = allDay ? 1440 : 60;
  if (allDay) duration = Math.max(1440, Math.ceil(duration / 1440) * 1440);

  const end = occurrenceEnd(start.date, allDay ? null : start.time, duration, allDay);

  const unsupportedProperties = Array.isArray(input.unsupportedProperties)
    ? input.unsupportedProperties.slice(0, 50).map((value) => String(value).slice(0, 80))
    : [];

  let recurrence = null;
  if (input.recurrence) {
    recurrence = typeof input.recurrence === 'string' ? parseRRule(input.recurrence) : { ...input.recurrence };
    recurrence = parseRRule(buildRRule(recurrence));
  }

  return {
    id: input.id || generateId('evt'),
    uid: input.uid || `${input.id || generateId('uid')}@shavin.calendar`,
    calendarId: input.calendarId || 'personal',
    title: String(input.title ?? '').trim().slice(0, 200) || '(بدون عنوان)',
    description: String(input.description ?? '').slice(0, 20000),
    location: String(input.location ?? '').slice(0, 500),
    url: String(input.url ?? '').slice(0, 2000),
    allDay,
    start,
    end,
    durationMinutes: duration,
    timeZoneId: tz,
    recurrence,
    exdates: Array.isArray(input.exdates) ? input.exdates.filter((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v))) : [],
    rdates: Array.isArray(input.rdates) ? input.rdates.filter((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v))) : [],
    overrides: Array.isArray(input.overrides) ? input.overrides : [],
    recurrenceId: input.recurrenceId || null,
    reminders: normalizeReminders(input.reminders),
    category: input.category || null,
    color: /^#[0-9a-fA-F]{6}$/.test(input.color || '') ? input.color : null,
    priority: PRIORITIES.includes(input.priority) ? input.priority : 'none',
    status: STATUSES.includes(input.status) ? input.status : 'confirmed',
    attendees: Array.isArray(input.attendees) ? input.attendees.slice(0, 50).map(String) : [],
    attachments: normalizeAttachments(input.attachments),
    // A soft-deleted event keeps its whole record (recurrence details,
    // overrides, exdates, attachments) and only carries a deletion timestamp.
    ...(normalizeDeletedAt(input.deletedAt) ? { deletedAt: normalizeDeletedAt(input.deletedAt) } : {}),
    createdAt: input.createdAt || now,
    updatedAt: now,
    ...(unsupportedProperties.length ? { unsupportedProperties } : {})
  };
}

function occurrenceEnd(startDate, startTime, durationMinutes, allDay) {
  if (allDay) {
    const days = Math.max(1, Math.round(durationMinutes / 1440));
    const date = addDaysToISO(startDate, days - 1);
    return { date, time: null, tz: null };
  }
  const base = new Date(`${startDate}T${startTime || '00:00'}:00Z`);
  const end = new Date(base.getTime() + durationMinutes * 60000);
  return {
    date: `${end.getUTCFullYear()}-${String(end.getUTCMonth() + 1).padStart(2, '0')}-${String(end.getUTCDate()).padStart(2, '0')}`,
    time: `${String(end.getUTCHours()).padStart(2, '0')}:${String(end.getUTCMinutes()).padStart(2, '0')}`,
    tz: null
  };
}

export function normalizeReminders(reminders) {
  // A reminder is an offset plus a delivery method; the list is capped,
  // deduplicated by offset+method and keeps the stored order.
  return reminderOffsets(reminders);
}

// All-day values compare dates only. A timed value is compared on its own day,
// so an overnight event (23:00 → 01:00 on the next date) is not a mistake.
export function eventEndBeforeStart(event) {
  const startDate = event?.start?.date;
  const endDate = event?.end?.date;
  if (!isValidISO(startDate) || !isValidISO(endDate)) return false;
  const dateOrder = compareISO(endDate, startDate);
  if (event?.allDay) return dateOrder < 0;
  if (!isTime(event?.start?.time) || !isTime(event?.end?.time)) return false;
  // A timed value that ends on an earlier date is just as reversed as one that
  // ends at an earlier hour on the same day; only a later date is an overnight
  // event and therefore valid.
  if (dateOrder !== 0) return dateOrder < 0;
  return event.end.time <= event.start.time;
}

export function validateEvent(event) {
  const errors = [];
  if (!event || typeof event !== 'object') return { ok: false, errors: ['event'] };
  if (!event.id) errors.push('id');
  if (!event.start?.date || !isValidISO(event.start.date)) errors.push('start.date');
  if (!event.allDay && !isTime(event.start?.time)) errors.push('start.time');
  if (!isValidTimeZone(event.start?.tz || 'UTC')) errors.push('start.tz');
  if (!Number.isFinite(event.durationMinutes) || event.durationMinutes < 0) errors.push('durationMinutes');
  // A value whose end is not after its start used to be flattened to a
  // zero-minute event without a word. `normalizeEvent` still clamps such a
  // record so an older file keeps loading, but a save path must report it.
  if (eventEndBeforeStart(event)) errors.push('event-end-before-start');
  if (event.recurrence && !event.recurrence.freq) errors.push('recurrence');
  if (event.deletedAt != null && !isRecordDeleted(event)) errors.push('deletedAt');
  return { ok: errors.length === 0, errors };
}

// ---------- event editing ----------
// An edit must only change what the editor shows. Everything else is rebuilt
// from the stored event so duration, reminders, recurrence details and series
// semantics survive a round-trip through the form.

function effectiveReminders(event, occurrence) {
  const override = occurrence?.override || null;
  const list = override?.reminders?.length ? override.reminders : event.reminders;
  return Array.isArray(list) ? list : [];
}

export function eventEditInitial(event, occurrence = null) {
  const useOccurrence = Boolean(event?.recurrence && occurrence);
  const override = useOccurrence ? occurrence.override || null : null;
  return {
    ...event,
    start: useOccurrence
      ? { date: occurrence.date, time: event.allDay ? null : (occurrence.time ?? event.start.time), tz: event.start.tz }
      : { ...event.start },
    durationMinutes: override ? eventDurationMinutes(override) : event.durationMinutes,
    reminders: effectiveReminders(event, useOccurrence ? occurrence : null),
    recurrence: event.recurrence || null
  };
}

// The reminder select only represents the first reminder. An untouched select
// keeps every reminder; an edited one rewrites the first entry and leaves the
// remaining ones alone, so no reminder is ever dropped without a user action.
export function mergeReminderEdit(original, change = {}) {
  const list = Array.isArray(original) ? original.map((reminder) => ({ ...reminder })) : [];
  const minutes = change.value === '' || change.value == null ? null : Number(change.value);
  if (change.edited !== true && list.length) return list;
  if (!Number.isFinite(minutes)) return list.slice(1);
  if (!list.length) return [{ minutesBefore: Math.round(minutes), method: 'popup' }];
  list[0] = { ...list[0], minutesBefore: Math.round(minutes) };
  return list;
}

// BYMONTH, BYMONTHDAY, WKST and unknown RRULE parts have no editor control, so
// they are carried over from the stored rule. Only the fields the form owns are
// rewritten.
export function mergeRecurrenceEdit(original, form) {
  if (!form || !form.freq) return null;
  const rule = original && original.freq ? JSON.parse(JSON.stringify(original)) : {};
  const originalByDay = Array.isArray(rule.byDay) ? rule.byDay : [];
  const formByDay = Array.isArray(form.byDay) ? form.byDay.filter((day) => day?.day) : [];
  const sameByDay = formByDay.length === originalByDay.length
    && formByDay.every((day, index) => day.day === originalByDay[index].day
      && (day.ordinal ?? null) === (originalByDay[index].ordinal ?? null));

  let byDay;
  if (form.freq === 'WEEKLY') {
    byDay = sameByDay ? originalByDay : formByDay.map((day) => ({ day: day.day, ordinal: day.ordinal ?? null }));
  } else {
    // The weekday picker is hidden for other frequencies, and an explicit
    // frequency change means the old weekday filter no longer applies.
    byDay = rule.freq && rule.freq !== form.freq ? [] : originalByDay;
  }

  const originalUntil = rule.until || null;
  const originalUntilDate = originalUntil ? (originalUntil.date || String(originalUntil.instant || '').slice(0, 10)) : '';
  const until = form.untilDate
    ? (originalUntil && form.untilDate === originalUntilDate ? originalUntil : { date: form.untilDate })
    : null;

  return {
    ...rule,
    freq: form.freq,
    interval: Math.max(1, Math.round(Number(form.interval) || 1)),
    count: form.count === '' || form.count == null ? null : Math.max(0, Math.round(Number(form.count))),
    until,
    byDay,
    byMonth: Array.isArray(rule.byMonth) ? rule.byMonth : [],
    byMonthDay: Array.isArray(rule.byMonthDay) ? rule.byMonthDay : [],
    wkst: rule.wkst || 'MO',
    unsupported: Array.isArray(rule.unsupported) ? rule.unsupported : []
  };
}

// The reminder list is edited as a whole (P5-03): when the form sends
// `values.reminders`, that list is the new definition.  The single-select
// payload (`values.reminder`) is still honoured, so an older form and the
// capture review keep working without rewriting every reminder.
export function buildEventEditPayload({ source = null, occurrence = null, scope = 'series', values = {} } = {}) {
  const base = source || {};
  const editingOccurrence = Boolean(base.recurrence && occurrence);
  const allDay = Boolean(values.allDay);
  const requested = Number.isFinite(values.durationMinutes) ? values.durationMinutes : (allDay ? 1440 : 60);
  const durationMinutes = allDay
    ? Math.max(1440, Math.ceil(requested / 1440) * 1440)
    : Math.max(0, Math.round(requested));

  let startDate = values.startDate;
  let startTime = allDay ? null : values.startTime;
  if (editingOccurrence && scope === 'series') {
    // Editing the series from one occurrence keeps the series DTSTART unless
    // the user actually changed the date or time field.
    const occurrenceTime = base.allDay ? null : (occurrence.time ?? base.start.time);
    if (values.startDate === occurrence.date) startDate = base.start.date;
    if (!allDay && values.startTime === occurrenceTime) startTime = base.start.time;
  }

  return normalizeEvent({
    ...base,
    id: base.id,
    uid: base.uid,
    title: values.title,
    allDay,
    start: { date: startDate, time: startTime, tz: values.tz },
    durationMinutes,
    recurrence: editingOccurrence && scope === 'occurrence' ? null : mergeRecurrenceEdit(base.recurrence, values.recurrence),
    reminders: Array.isArray(values.reminders)
      ? normalizeReminders(values.reminders)
      : mergeReminderEdit(effectiveReminders(base, editingOccurrence ? occurrence : null), values.reminder),
    category: values.category || null,
    priority: values.priority,
    status: values.status,
    description: values.description,
    location: values.location,
    url: values.url,
    exdates: base.exdates || [],
    rdates: base.rdates || [],
    overrides: base.overrides || [],
    // The editor shows the attachments, so it owns them; a stored record's
    // entries must survive an edit that does not touch them.
    attachments: Array.isArray(values.attachments) ? values.attachments : (base.attachments || [])
  });
}

export function eventInstants(event, timeZoneId = event.timeZoneId) {
  if (event.allDay) {
    return {
      startISO: `${event.start.date}T00:00:00`,
      endISO: `${event.end.date}T00:00:00`,
      allDay: true,
      status: 'ok'
    };
  }
  const tz = event.start.tz || timeZoneId;
  const start = wallTimeToInstant(event.start.date, event.start.time, tz);
  const duration = eventDurationMinutes(event);
  const endInstant = new Date(start.instant.getTime() + duration * 60000);
  return {
    startISO: start.instant.toISOString(),
    endISO: endInstant.toISOString(),
    status: start.status,
    startCandidate: start,
    allDay: false
  };
}

export function normalizeTask(input = {}, context = {}) {
  const now = context.now || new Date().toISOString();
  const status = taskStatus(input);
  const id = input.id || generateId('task');
  return {
    id,
    title: String(input.title ?? '').trim().slice(0, 200) || '(بدون عنوان)',
    notes: String(input.notes ?? '').slice(0, 5000),
    status,
    // `done` mirrors `status` so a build that only knows the v3 boolean still
    // shows the right completion state; `status` is the source of truth.
    done: status === 'done',
    // completedAt is derived from the status, never independent of it.
    completedAt: status === 'done' ? (input.completedAt || now) : null,
    dueDate: input.dueDate && isValidISO(input.dueDate) ? input.dueDate : null,
    dueTime: isTime(input.dueTime) ? input.dueTime : null,
    priority: PRIORITIES.includes(input.priority) ? input.priority : 'normal',
    category: input.category || null,
    estimateMinutes: normalizeTaskEstimate(input.estimateMinutes),
    // The next action is its own field: it must stay free to describe the step
    // without renaming the task.
    nextAction: String(input.nextAction ?? '').trim().slice(0, TASK_NEXT_ACTION_MAX),
    links: normalizeTaskLinks(input.links),
    // `dependsOn` is the dependency edge; `waitingReason` is why the user put
    // the task on hold; `dueHistory` is the recorded due-date moves.
    dependsOn: normalizeTaskDependencies(input.dependsOn, id),
    waitingReason: String(input.waitingReason ?? '').trim().slice(0, TASK_WAITING_REASON_MAX),
    dueHistory: normalizeTaskDueHistory(input.dueHistory),
    attachments: normalizeAttachments(input.attachments),
    // A task carries the same reminder list as an event (REM-01).  The scalar
    // `reminderMinutes` is kept as a mirror of the first entry for older
    // readers, so a document written before the list existed loads unchanged.
    reminders: taskReminders(input.reminders, input.reminderMinutes),
    reminderMinutes: taskReminderMirror(input.reminders, input.reminderMinutes),
    ...(normalizeDeletedAt(input.deletedAt) ? { deletedAt: normalizeDeletedAt(input.deletedAt) } : {}),
    createdAt: input.createdAt || now,
    updatedAt: now
  };
}

function taskReminders(reminders, legacyMinutes) {
  const list = normalizeReminders(reminders);
  if (list.length) return list;
  return Number.isFinite(legacyMinutes) ? normalizeReminders([{ minutesBefore: legacyMinutes }]) : [];
}

function taskReminderMirror(reminders, legacyMinutes) {
  const list = taskReminders(reminders, legacyMinutes);
  return list.length ? list[0].minutesBefore : null;
}

// `status` is canonical.  A task written before the lifecycle existed carries
// only the boolean, so the status is derived from it on load (idempotent, no
// schema bump and no rewrite of the stored record until the user saves).
export function taskStatus(task) {
  if (TASK_STATUSES.includes(task?.status)) return task.status;
  return task?.done ? 'done' : 'todo';
}

export function isTaskOpen(task) {
  // A soft-deleted task is not open work: reminders, Now & Next, the review and
  // every other derived query go through this one check.
  if (isRecordDeleted(task)) return false;
  const status = taskStatus(task);
  return status === 'todo' || status === 'in_progress';
}

export function canTransitionTask(from, to) {
  const allowed = TASK_STATUS_TRANSITIONS[from];
  return Boolean(allowed && allowed.includes(to));
}

// The editor offers the current status plus every status reachable from it, so
// an illegal move is not even selectable and the model still refuses one.
export function allowedTaskTransitions(status) {
  const current = TASK_STATUSES.includes(status) ? status : 'todo';
  return [current, ...TASK_STATUS_TRANSITIONS[current]];
}

export function transitionTask(task, nextStatus, context = {}) {
  const now = context.now || new Date().toISOString();
  const current = taskStatus(task);
  if (!TASK_STATUSES.includes(nextStatus)) {
    throw new RangeError(`Unknown task status: ${nextStatus}`);
  }
  if (nextStatus !== current && !canTransitionTask(current, nextStatus)) {
    throw new RangeError(`Task status cannot move from ${current} to ${nextStatus}`);
  }
  return normalizeTask({
    ...task,
    status: nextStatus,
    // Reopening clears the completion time; completing stamps it once.
    completedAt: nextStatus === 'done' ? (current === 'done' ? task?.completedAt : now) : null
  }, { now });
}

export function filterTasks(tasks, { status = '', priority = '' } = {}) {
  return (Array.isArray(tasks) ? tasks : []).filter((task) => {
    if (status === 'open') {
      if (!isTaskOpen(task)) return false;
    } else if (status && taskStatus(task) !== status) {
      return false;
    }
    return !priority || task?.priority === priority;
  });
}

function normalizeTaskEstimate(value) {
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.round(value), TASK_ESTIMATE_MAX_MINUTES);
}

function normalizeTaskLinks(links) {
  if (!Array.isArray(links)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of links) {
    const kind = raw?.kind;
    const id = String(raw?.id ?? '').trim().slice(0, TASK_LINK_ID_MAX);
    if (!TASK_LINK_KINDS.includes(kind) || !id) continue;
    const key = `${kind}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, id });
    if (out.length >= TASK_LINK_MAX) break;
  }
  return out;
}

// A task cannot depend on itself and the same dependency is kept once.
function normalizeTaskDependencies(dependsOn, selfId) {
  if (!Array.isArray(dependsOn)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of dependsOn) {
    const id = String(raw ?? '').trim().slice(0, TASK_DEPENDENCY_ID_MAX);
    if (!id || id === selfId || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= TASK_DEPENDENCY_MAX) break;
  }
  return out;
}

// One entry per due-date move the user made: where it came from, where it went
// and when.  A cleared due date keeps `to: null`, so the record stays honest
// instead of pretending the task never had a date.
function normalizeTaskDueHistory(history) {
  if (!Array.isArray(history)) return [];
  const out = [];
  for (const raw of history) {
    const from = raw?.from && isValidISO(raw.from) ? raw.from : null;
    const to = raw?.to && isValidISO(raw.to) ? raw.to : null;
    if (!from && !to) continue;
    const at = typeof raw?.at === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(raw.at) ? raw.at : null;
    out.push({ from, to, at });
  }
  return out.slice(-TASK_DUE_HISTORY_MAX);
}

export function validateTask(task) {
  const errors = [];
  if (!task?.title) errors.push('title');
  if (task?.dueDate && !isValidISO(task.dueDate)) errors.push('dueDate');
  if (task?.dueTime && !isTime(task.dueTime)) errors.push('dueTime');
  const status = taskStatus(task);
  if (task?.status != null && !TASK_STATUSES.includes(task.status)) errors.push('status');
  if (task?.done != null && Boolean(task.done) !== (status === 'done')) errors.push('done');
  if ((status === 'done') !== Boolean(task?.completedAt)) errors.push('completedAt');
  if (task?.estimateMinutes != null && !(Number.isFinite(task.estimateMinutes) && task.estimateMinutes >= 0)) {
    errors.push('estimateMinutes');
  }
  if (task?.nextAction != null && typeof task.nextAction !== 'string') errors.push('nextAction');
  if (task?.links != null && !Array.isArray(task.links)) errors.push('links');
  if (task?.dependsOn != null && (!Array.isArray(task.dependsOn) || task.dependsOn.some((id) => typeof id !== 'string' || !id))) {
    errors.push('dependsOn');
  }
  if (task?.waitingReason != null && typeof task.waitingReason !== 'string') errors.push('waitingReason');
  if (task?.dueHistory != null && !Array.isArray(task.dueHistory)) errors.push('dueHistory');
  if (task?.deletedAt != null && !isRecordDeleted(task)) errors.push('deletedAt');
  return { ok: errors.length === 0, errors };
}

export function duplicateEvent(event, { date, time } = {}) {
  const copy = JSON.parse(JSON.stringify(event));
  delete copy.overrides;
  copy.id = generateId('evt');
  copy.uid = `${copy.id}@shavin.calendar`;
  copy.recurrenceId = null;
  // A copy of a deleted record is a new, active record.
  delete copy.deletedAt;
  if (date) copy.start.date = date;
  if (time !== undefined) copy.start.time = time;
  copy.createdAt = new Date().toISOString();
  copy.updatedAt = copy.createdAt;
  return copy;
}

export function searchEvents(events, query, filters = {}) {
  const q = String(query || '').trim().toLocaleLowerCase();
  return events.filter((event) => {
    if (isRecordDeleted(event)) return false;
    if (filters.calendarId && event.calendarId !== filters.calendarId) return false;
    if (filters.category && event.category !== filters.category) return false;
    if (filters.priority && event.priority !== filters.priority) return false;
    if (filters.status && event.status !== filters.status) return false;
    if (filters.from && compareISO(event.start.date, filters.from) < 0) return false;
    if (filters.to && compareISO(event.start.date, filters.to) > 0) return false;
    if (!q) return true;
    return [event.title, event.description, event.location, event.url]
      .filter(Boolean)
      .some((value) => String(value).toLocaleLowerCase().includes(q));
  });
}
