// Reminder policy (P5-03 / REM-01, REM-02).  Pure and read-only: it owns the
// reminder list shape, the user action state machine, the repeat stop policy
// and the quiet hours window.  Nothing here reads the clock, touches the DOM,
// writes storage or shows a notification; the polling scheduler and the
// notification surface stay in the UI, and the native scheduler is P5-04.
//
// An action never rewrites the record.  The event/task keeps the reminder
// definition and the runtime state lives in `meta.reminderActions`, keyed by
// the same reminder instance key `meta.firedReminders` already uses, so an
// older build still reads the record it wrote.
import { addDaysToISO } from './civil.js';
import { isValidTimeZone, wallParts, wallTimeToInstant } from './timezone.js';

// A reminder list is capped at eight entries, each between the event time and
// thirty days before it.  `normalizeReminders` in model.js delegates here, so
// the editor, the schedule and the record normaliser share one definition.
export const REMINDER_MAX_COUNT = 8;
export const REMINDER_MAX_MINUTES = 60 * 24 * 30;
export const REMINDER_METHODS = Object.freeze(['popup', 'notification']);

// The five user actions a fired reminder offers.  `done` and `cancel` close the
// instance for good; `later`, `snooze` and `reschedule` are the only paths that
// can produce a further fire, and each of them obeys the repeat policy.
export const REMINDER_ACTIONS = Object.freeze(['done', 'later', 'snooze', 'reschedule', 'cancel']);
export const REMINDER_TERMINAL_ACTIONS = Object.freeze(['done', 'cancel']);
export const REMINDER_ACTION_LABEL_KEYS = Object.freeze({
  done: 'reminderActionDone',
  later: 'reminderActionLater',
  snooze: 'reminderActionSnooze',
  reschedule: 'reminderActionReschedule',
  cancel: 'reminderActionCancel'
});

// Snooze is an explicit delay the user picks; the options are the documented
// defaults and the stored value is clamped to one minute .. one day.
export const REMINDER_SNOOZE_OPTIONS = Object.freeze([5, 10, 30, 60]);
export const REMINDER_SNOOZE_DEFAULT_MINUTES = 10;
export const REMINDER_SNOOZE_MIN_MINUTES = 1;
export const REMINDER_SNOOZE_MAX_MINUTES = 24 * 60;

// Repeat stop policy.  `mode: 'none'` (the documented default, and the
// behaviour every stored reminder had before P5-03) acknowledges "Later" once
// and stops.  `mode: 'interval'` re-arms the reminder after the interval, at
// most `maxRepeats` times; the counter is stored, so a restart cannot reset it.
export const REMINDER_REPEAT_MODES = Object.freeze(['none', 'interval']);
export const REMINDER_REPEAT_POLICY_DEFAULTS = Object.freeze({
  mode: 'none',
  intervalMinutes: 15,
  maxRepeats: 3
});
export const REMINDER_REPEAT_INTERVAL_MIN_MINUTES = 5;
export const REMINDER_REPEAT_INTERVAL_MAX_MINUTES = 24 * 60;
export const REMINDER_REPEAT_MAX_REPEATS_MIN = 0;
export const REMINDER_REPEAT_MAX_REPEATS_MAX = 10;

// Quiet hours are wall-clock in the reference zone.  A reminder that would fire
// inside the window is deferred to the end of it, never dropped, and a snooze
// that would land inside the window is moved to the same boundary.
export const REMINDER_QUIET_HOURS_DEFAULTS = Object.freeze({ enabled: false, start: '22:00', end: '07:00' });

// The action map is bounded like `firedReminders`, so a long-running document
// cannot grow without limit.
export const REMINDER_STATE_MAX_ENTRIES = 500;

// A reminder that is more than a day late is stale: it is not worth a
// notification after the user has slept through it.
export const REMINDER_GRACE_MS = 24 * 3600000;

const WALL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ACTION_ID_MAX = 120;
const KEY_MAX = 240;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isWallTime(value) {
  return typeof value === 'string' && WALL_TIME.test(value);
}

// The scheduler works in epoch milliseconds, a stored entry in ISO text; both
// are accepted wherever an instant is read.
function toMsOrNull(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function toIsoOrNull(value) {
  if (typeof value !== 'string' || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function minutesOfDay(timeHHMM) {
  const [hour, minute] = timeHHMM.split(':').map(Number);
  return hour * 60 + minute;
}

/**
 * The reminder instance key.  It matches the string `meta.firedReminders`
 * already stores for an event or task reminder, so the fired history written by
 * an older build keeps suppressing the reminders it already showed.
 */
export function reminderKey({ eventId = null, taskId = null, date, time, minutesBefore } = {}) {
  if (!date || !time || !Number.isFinite(minutesBefore)) return null;
  if (eventId) return `${eventId}|${date}|${time}|${minutesBefore}`;
  if (taskId) return `task|${taskId}|${date}|${time}|${minutesBefore}`;
  return null;
}

/** Per-key validation of the stored repeat policy. */
export function normalizeRepeatPolicy(value) {
  if (!isObject(value)) return undefined;
  const mode = REMINDER_REPEAT_MODES.includes(value.mode) ? value.mode : REMINDER_REPEAT_POLICY_DEFAULTS.mode;
  const intervalMinutes = Number.isInteger(value.intervalMinutes)
    && value.intervalMinutes >= REMINDER_REPEAT_INTERVAL_MIN_MINUTES
    && value.intervalMinutes <= REMINDER_REPEAT_INTERVAL_MAX_MINUTES
    ? value.intervalMinutes
    : REMINDER_REPEAT_POLICY_DEFAULTS.intervalMinutes;
  const maxRepeats = Number.isInteger(value.maxRepeats)
    && value.maxRepeats >= REMINDER_REPEAT_MAX_REPEATS_MIN
    && value.maxRepeats <= REMINDER_REPEAT_MAX_REPEATS_MAX
    ? value.maxRepeats
    : REMINDER_REPEAT_POLICY_DEFAULTS.maxRepeats;
  return { mode, intervalMinutes, maxRepeats };
}

/**
 * Per-key validation of the stored quiet hours window.  A window whose start
 * equals its end is not a window (it would silence every hour), so it falls
 * back to the documented default instead of being honoured.
 */
export function normalizeQuietHours(value) {
  if (!isObject(value)) return undefined;
  const start = isWallTime(value.start) ? value.start : REMINDER_QUIET_HOURS_DEFAULTS.start;
  const end = isWallTime(value.end) ? value.end : REMINDER_QUIET_HOURS_DEFAULTS.end;
  if (start === end) return { ...REMINDER_QUIET_HOURS_DEFAULTS };
  return { enabled: value.enabled === true, start, end };
}

/** True when the instant falls inside the enabled quiet window. */
export function isQuietHour(instant, quietHours = REMINDER_QUIET_HOURS_DEFAULTS, timeZoneId = 'UTC') {
  const window = normalizeQuietHours(quietHours) || REMINDER_QUIET_HOURS_DEFAULTS;
  if (!window.enabled || !isValidTimeZone(timeZoneId)) return false;
  const date = instant instanceof Date ? instant : new Date(instant);
  if (!Number.isFinite(date.getTime())) return false;
  const parts = wallParts(date, timeZoneId);
  const minutes = parts.hour * 60 + parts.minute;
  const start = minutesOfDay(window.start);
  const end = minutesOfDay(window.end);
  // An overnight window (22:00-07:00) wraps around midnight.
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/**
 * Moves an instant that falls inside the quiet window to the end of that
 * window.  The reminder is deferred, never dropped, and the returned instant is
 * the wall-clock end in the reference zone, so a DST change is handled by the
 * same conversion the rest of the app uses.
 */
export function shiftOutOfQuietHours(instant, quietHours = REMINDER_QUIET_HOURS_DEFAULTS, timeZoneId = 'UTC') {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (!Number.isFinite(date.getTime())) return { instant: date, shifted: false, until: null };
  if (!isQuietHour(date, quietHours, timeZoneId)) return { instant: date, shifted: false, until: null };
  const window = normalizeQuietHours(quietHours) || REMINDER_QUIET_HOURS_DEFAULTS;
  const parts = wallParts(date, timeZoneId);
  const start = minutesOfDay(window.start);
  const end = minutesOfDay(window.end);
  const minutes = parts.hour * 60 + parts.minute;
  // An overnight window that has already passed its end belongs to tomorrow.
  const targetDate = start > end && minutes >= end ? addDaysToISO(parts.date, 1) : parts.date;
  const target = wallTimeToInstant(targetDate, window.end, timeZoneId).instant;
  return { instant: target, shifted: true, until: target.toISOString() };
}

function normalizeActionEntry(value) {
  if (!isObject(value)) return null;
  if (!REMINDER_ACTIONS.includes(value.action)) return null;
  const actionAt = toIsoOrNull(value.actionAt);
  if (!actionAt) return null;
  const repeats = Number.isInteger(value.repeats) && value.repeats >= 0 && value.repeats <= 100 ? value.repeats : 0;
  return {
    action: value.action,
    actionAt,
    actionId: typeof value.actionId === 'string' && value.actionId ? value.actionId.slice(0, ACTION_ID_MAX) : null,
    repeats,
    snoozeUntil: toIsoOrNull(value.snoozeUntil),
    rescheduledTo: toIsoOrNull(value.rescheduledTo),
    // The next fire the policy computed.  It is stored, so a restart in the
    // middle of a snooze resumes the same schedule instead of firing again.
    nextFireAt: toIsoOrNull(value.nextFireAt),
    stopped: value.stopped === true
  };
}

/**
 * Per-entry validation of `meta.reminderActions`.  A damaged entry is dropped
 * (and the reminder simply fires from its own schedule again) instead of
 * blocking startup; the map itself is capped.
 */
export function normalizeReminderActionState(value) {
  if (!isObject(value)) return {};
  const state = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof key !== 'string' || !key || key.length > KEY_MAX) continue;
    const entry = normalizeActionEntry(raw);
    if (!entry) continue;
    state[key] = entry;
    if (Object.keys(state).length >= REMINDER_STATE_MAX_ENTRIES) break;
  }
  return state;
}

/** The stored entry for one reminder instance, or null. */
export function reminderEntry(state, key) {
  const normalized = normalizeReminderActionState(state);
  return Object.hasOwn(normalized, key) ? normalized[key] : null;
}

/** True when the instance is closed and no action may change it again. */
export function reminderClosed(entry) {
  return Boolean(entry && (REMINDER_TERMINAL_ACTIONS.includes(entry.action) || entry.stopped === true));
}

/**
 * Applies one user action to one reminder instance.
 *
 * Idempotent by construction: the same `actionId` applied twice returns
 * `changed: false`, and an instance that is already closed (`done`, `cancel`,
 * `reschedule`, or a `later` the policy stopped) refuses every later action.
 * A `snooze`/`later` beyond the policy cap is refused as `policy-stop`, so the
 * reminder stops asking instead of repeating for ever.
 *
 * Returns `{ state, changed, reason, entry, nextFireAt }`.  `state` is a new
 * object; the input is never mutated.
 */
export function applyReminderAction(state, {
  key,
  action,
  now = new Date().toISOString(),
  actionId = null,
  minutes = null,
  rescheduleTo = null,
  policy = REMINDER_REPEAT_POLICY_DEFAULTS,
  quietHours = REMINDER_QUIET_HOURS_DEFAULTS,
  timeZoneId = 'UTC'
} = {}) {
  const current = normalizeReminderActionState(state);
  if (typeof key !== 'string' || !key || key.length > KEY_MAX) {
    return { state: current, changed: false, reason: 'missing-key', entry: null, nextFireAt: null };
  }
  if (!REMINDER_ACTIONS.includes(action)) {
    return { state: current, changed: false, reason: 'unknown-action', entry: current[key] || null, nextFireAt: null };
  }
  const at = toIsoOrNull(now) || new Date().toISOString();
  const token = typeof actionId === 'string' && actionId ? actionId.slice(0, ACTION_ID_MAX) : null;
  const existing = Object.hasOwn(current, key) ? current[key] : null;

  // A repeated delivery of the same gesture must not count twice.
  if (existing && token && existing.actionId === token) {
    return { state: current, changed: false, reason: 'duplicate', entry: existing, nextFireAt: existing.nextFireAt };
  }
  if (existing && reminderClosed(existing)) {
    return { state: current, changed: false, reason: 'terminal', entry: existing, nextFireAt: null };
  }

  const repeats = existing ? existing.repeats : 0;
  const policyValue = normalizeRepeatPolicy(policy) || REMINDER_REPEAT_POLICY_DEFAULTS;
  const nowMs = Date.parse(at);
  const base = {
    action,
    actionAt: at,
    actionId: token,
    repeats,
    snoozeUntil: null,
    rescheduledTo: null,
    nextFireAt: null,
    stopped: false
  };

  const commit = (entry, reason = 'applied') => ({
    state: { ...current, [key]: entry },
    changed: true,
    reason,
    entry,
    nextFireAt: entry.nextFireAt
  });

  if (action === 'done' || action === 'cancel') {
    return commit({ ...base, stopped: true });
  }

  if (action === 'reschedule') {
    // The instance is superseded: the user moves the record, and its new start
    // produces a new reminder instance with its own key.
    return commit({ ...base, rescheduledTo: toIsoOrNull(rescheduleTo), stopped: true });
  }

  if (repeats >= policyValue.maxRepeats) {
    return { state: current, changed: false, reason: 'policy-stop', entry: existing, nextFireAt: null };
  }

  if (action === 'snooze') {
    const delay = Number.isFinite(minutes) ? Math.round(minutes) : REMINDER_SNOOZE_DEFAULT_MINUTES;
    if (delay < REMINDER_SNOOZE_MIN_MINUTES || delay > REMINDER_SNOOZE_MAX_MINUTES) {
      return { state: current, changed: false, reason: 'snooze-out-of-range', entry: existing, nextFireAt: null };
    }
    const target = shiftOutOfQuietHours(new Date(nowMs + delay * 60000), quietHours, timeZoneId);
    return commit({
      ...base,
      repeats: repeats + 1,
      snoozeUntil: target.instant.toISOString(),
      nextFireAt: target.instant.toISOString()
    });
  }

  // `later`: acknowledge now.  With the default policy (`mode: 'none'`) it is a
  // one-shot acknowledgement; with `mode: 'interval'` it re-arms once per
  // allowed repeat and stops when the counter reaches the cap.
  if (policyValue.mode !== 'interval') {
    return commit({ ...base, stopped: true });
  }
  const target = shiftOutOfQuietHours(new Date(nowMs + policyValue.intervalMinutes * 60000), quietHours, timeZoneId);
  return commit({ ...base, repeats: repeats + 1, nextFireAt: target.instant.toISOString() });
}

/**
 * The state of one reminder instance at `now`, without side effects.
 *
 * The scheduled instant is the base fire time, or the re-armed one a previous
 * action stored.  A quiet-hours hit is moved to the end of the window and the
 * result is compared as that deferred delivery, so a reminder deferred at 23:50
 * still fires at 07:00 instead of being swallowed by its own quiet window.
 *
 * `reason` is one of `closed`, `invalid`, `future`, `quiet-hours`, `expired` or
 * `due`; a quiet-hours hit reports `deferredUntil` so the caller can show when
 * it will fire instead of hiding it.
 */
export function reminderFireState({
  fireAt,
  entry = null,
  now = Date.now(),
  quietHours = REMINDER_QUIET_HOURS_DEFAULTS,
  timeZoneId = 'UTC',
  graceMs = REMINDER_GRACE_MS
} = {}) {
  const normalized = normalizeActionEntry(entry);
  if (normalized && reminderClosed(normalized)) {
    return { due: false, reason: 'closed', fireAt: null, deferredUntil: null };
  }
  const baseMs = normalized?.nextFireAt ? toMsOrNull(normalized.nextFireAt) : toMsOrNull(fireAt);
  if (!Number.isFinite(baseMs)) {
    return { due: false, reason: 'invalid', fireAt: null, deferredUntil: null };
  }
  const base = new Date(baseMs);
  const shifted = shiftOutOfQuietHours(base, quietHours, timeZoneId);
  const effectiveMs = shifted.instant.getTime();
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const deferredUntil = shifted.shifted ? shifted.until : null;
  if (nowMs < effectiveMs) {
    return { due: false, reason: shifted.shifted ? 'quiet-hours' : 'future', fireAt: base.toISOString(), deferredUntil };
  }
  if (nowMs - effectiveMs > graceMs) {
    return { due: false, reason: 'expired', fireAt: base.toISOString(), deferredUntil };
  }
  return { due: true, reason: 'due', fireAt: new Date(effectiveMs).toISOString(), deferredUntil };
}

/**
 * The fire key of one delivery.  The base delivery keeps the historical key, so
 * `firedReminders` written by an older build still suppresses it; a re-armed
 * delivery (snooze or interval repeat) is a distinct key, so it can fire again.
 */
export function reminderFireKey(key, entry = null) {
  const normalized = normalizeActionEntry(entry);
  return normalized?.nextFireAt ? `${key}@${normalized.nextFireAt}` : key;
}

/**
 * The idempotency token of one gesture.  It is derived from the delivery and
 * the action, so a double click, a re-render or a retried call carries the same
 * token and the second application is a no-op.
 */
export function reminderActionToken(key, action, fireAt = null) {
  return `${key}@${fireAt || 'base'}#${action}`;
}

/** Sorted reminder offsets of a record, deduplicated, for the editor and the schedule. */
export function reminderOffsets(reminders) {
  if (!Array.isArray(reminders)) return [];
  const seen = new Set();
  const list = [];
  for (const reminder of reminders) {
    // A bare number is the oldest stored shape (`reminders: [15, 30]`); it is
    // still read as an offset with the default method.
    const source = Number.isFinite(reminder) ? { minutesBefore: reminder } : reminder;
    const minutes = Number.isFinite(source?.minutesBefore) ? Math.round(source.minutesBefore) : null;
    if (minutes == null || minutes < 0 || minutes > REMINDER_MAX_MINUTES) continue;
    const method = REMINDER_METHODS.includes(source.method) ? source.method : 'popup';
    const id = `${minutes}|${method}`;
    if (seen.has(id)) continue;
    seen.add(id);
    list.push({ minutesBefore: minutes, method });
    if (list.length >= REMINDER_MAX_COUNT) break;
  }
  return list;
}
