// Focus sessions (P5-05 / FOC-01, FOC-02).  Pure: every function takes the
// current instant as an argument, so the timer, the restart recovery and the
// daily target are testable without a real clock.  Nothing here touches the
// DOM, storage or a notification surface; the UI owns the ticker and delivery.
//
// The session is additive data on the existing v3 document: no schema bump and
// no migration.  Only one session can be active at a time, and an ended session
// moves into the bounded history list.
import { generateId } from './model.js';
import { wallParts } from './timezone.js';

export const FOCUS_ID_PREFIX = 'focus';

/** A session is open while it runs or is paused; ending it closes the session. */
export const FOCUS_OPEN_STATES = Object.freeze(['running', 'paused']);
export const FOCUS_END_REASONS = Object.freeze(['ended', 'stale']);

// The daily target is the user's own number, never inferred from history.
export const FOCUS_TARGET_MINUTES_MIN = 5;
export const FOCUS_TARGET_MINUTES_MAX = 720;
export const FOCUS_TARGET_MINUTES_DEFAULT = 120;

// History is capped so a long-lived document stays inside the 5 MB budget.
// The oldest ended sessions are dropped and counted, never dropped silently.
export const FOCUS_HISTORY_MAX = 500;

// Recovery policy (documented in docs/FOCUS_MODE_FA.md): elapsed time only
// counts while the app is running.  A session whose last heartbeat is older
// than this is closed as `stale` instead of being resumed hours later.
export const FOCUS_RECOVERY_MAX_IDLE_MS = 12 * 60 * 60 * 1000;

// The running session writes a heartbeat this often.  A crash can therefore
// lose at most this interval of elapsed time, and never the whole session.
export const FOCUS_HEARTBEAT_MS = 30 * 1000;

// The only notification category a focus session may silence is the reminder
// delivery (in-app card + Windows notification).  Everything else the app
// shows - errors, save feedback, settings status - keeps working.
export const FOCUS_MUTED_NOTIFICATION_CATEGORIES = Object.freeze(['reminder']);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTimestamp(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function toIso(now) {
  return new Date(now).toISOString();
}

export function normalizeTargetMinutes(value) {
  if (!Number.isFinite(value)) return undefined;
  const minutes = Math.round(value);
  if (minutes < FOCUS_TARGET_MINUTES_MIN || minutes > FOCUS_TARGET_MINUTES_MAX) return undefined;
  return minutes;
}

export function createFocusDocument() {
  return {
    targetMinutes: FOCUS_TARGET_MINUTES_DEFAULT,
    sessions: [],
    active: null,
    truncatedSessions: 0
  };
}

/** A fresh running session.  The id is stable so a reload keeps its history entry. */
export function startFocusSession({ now = Date.now(), targetMinutes, id } = {}) {
  const iso = toIso(now);
  return {
    id: typeof id === 'string' && id.trim() ? id.trim().slice(0, 120) : generateId(FOCUS_ID_PREFIX),
    state: 'running',
    startedAt: iso,
    accumulatedMs: 0,
    lastResumedAt: iso,
    lastSeenAt: iso,
    pauses: 0,
    targetMinutes: normalizeTargetMinutes(targetMinutes) ?? FOCUS_TARGET_MINUTES_DEFAULT
  };
}

/**
 * Real elapsed time of a session.  A paused session keeps what it accumulated;
 * a running one adds the time since it was resumed.  The result never depends
 * on wall-clock jumps in the other direction: a clock that moved backwards
 * cannot subtract time from the session.
 */
export function focusElapsedMs(session, now = Date.now()) {
  if (!isObject(session)) return 0;
  // A closed history record carries its frozen elapsed time and no live state.
  if (!FOCUS_OPEN_STATES.includes(session.state) && Number.isFinite(session.elapsedMs)) {
    return Math.round(session.elapsedMs);
  }
  const accumulated = Number.isFinite(session.accumulatedMs) && session.accumulatedMs > 0
    ? session.accumulatedMs
    : 0;
  if (session.state !== 'running') return Math.round(accumulated);
  const resumedAt = Date.parse(session.lastResumedAt || session.startedAt);
  if (!Number.isFinite(resumedAt)) return Math.round(accumulated);
  return Math.round(accumulated + Math.max(0, now - resumedAt));
}

export function pauseFocusSession(session, now = Date.now()) {
  if (!isObject(session) || session.state !== 'running') return session;
  return {
    ...session,
    state: 'paused',
    accumulatedMs: focusElapsedMs(session, now),
    lastResumedAt: null,
    lastSeenAt: toIso(now)
  };
}

export function resumeFocusSession(session, now = Date.now()) {
  if (!isObject(session) || session.state !== 'paused') return session;
  const iso = toIso(now);
  return {
    ...session,
    state: 'running',
    lastResumedAt: iso,
    lastSeenAt: iso,
    pauses: (Number.isInteger(session.pauses) ? session.pauses : 0) + 1
  };
}

/** Heartbeat: only the "last seen" marker moves, never the elapsed time. */
export function touchFocusSession(session, now = Date.now()) {
  if (!isObject(session) || session.state !== 'running') return session;
  return { ...session, lastSeenAt: toIso(now) };
}

/** Closes a session into its history record.  Elapsed is the real elapsed time. */
export function endFocusSession(session, { now = Date.now(), reason = 'ended' } = {}) {
  if (!isObject(session)) return null;
  return {
    id: session.id,
    startedAt: session.startedAt,
    endedAt: toIso(now),
    elapsedMs: focusElapsedMs(session, now),
    targetMinutes: normalizeTargetMinutes(session.targetMinutes) ?? FOCUS_TARGET_MINUTES_DEFAULT,
    pauses: Number.isInteger(session.pauses) && session.pauses > 0 ? session.pauses : 0,
    endReason: FOCUS_END_REASONS.includes(reason) ? reason : 'ended'
  };
}

/**
 * Restart/crash recovery.
 *
 * - No stored session: nothing to do.
 * - Last heartbeat older than `maxIdleMs`: the session is closed as `stale` at
 *   its last known instant, so the history keeps what really happened and the
 *   idle hours are never invented as focus time.
 * - Otherwise the session is restored.  A running session comes back **paused**
 *   at its last heartbeat: the app was closed, so the downtime is not elapsed
 *   time.  A paused session stays paused.  Both are flagged `recovered` so the
 *   UI can say what happened.
 */
export function recoverFocusSession(session, { now = Date.now(), maxIdleMs = FOCUS_RECOVERY_MAX_IDLE_MS } = {}) {
  if (!isObject(session)) return { active: null, ended: null, reason: 'none' };
  const lastSeen = Date.parse(session.lastSeenAt || session.startedAt);
  if (!Number.isFinite(lastSeen) || now - lastSeen > maxIdleMs) {
    return {
      active: null,
      ended: endFocusSession(session, { now: Number.isFinite(lastSeen) ? lastSeen : now, reason: 'stale' }),
      reason: 'stale'
    };
  }
  const recoveredAt = toIso(now);
  const restored = session.state === 'running'
    ? pauseFocusSession({ ...session, lastSeenAt: toIso(lastSeen) }, lastSeen)
    : { ...session, accumulatedMs: focusElapsedMs(session, lastSeen) };
  return {
    active: { ...restored, recovered: true, recoveredAt },
    ended: null,
    reason: session.state === 'running' ? 'recovered-running' : 'recovered-paused'
  };
}

/** Appends a closed session, keeping the newest entries inside the cap. */
export function appendFocusSession(focus, session) {
  const current = isObject(focus) ? focus : createFocusDocument();
  const sessions = [...(Array.isArray(current.sessions) ? current.sessions : []), session];
  const dropped = Math.max(0, sessions.length - FOCUS_HISTORY_MAX);
  return {
    ...current,
    sessions: dropped ? sessions.slice(dropped) : sessions,
    truncatedSessions: (Number.isInteger(current.truncatedSessions) ? current.truncatedSessions : 0) + dropped
  };
}

/** Local wall date of a session start in the reference zone. */
export function focusDayKey(iso, timeZoneId) {
  if (!isTimestamp(iso)) return null;
  try {
    return wallParts(new Date(iso), timeZoneId).date;
  } catch {
    return null;
  }
}

/**
 * Per-day totals.  Ended sessions count on the day they started; an open
 * session counts its live elapsed time so the target moves while the user works.
 */
export function focusDayProgress(focus, { date, timeZoneId, now = Date.now() } = {}) {
  const sessions = isObject(focus) && Array.isArray(focus.sessions) ? focus.sessions : [];
  const targetMinutes = normalizeTargetMinutes(focus?.targetMinutes) ?? FOCUS_TARGET_MINUTES_DEFAULT;
  let totalMs = 0;
  let count = 0;
  for (const session of sessions) {
    if (focusDayKey(session.startedAt, timeZoneId) !== date) continue;
    totalMs += Number.isFinite(session.elapsedMs) ? session.elapsedMs : 0;
    count += 1;
  }
  const active = focus?.active;
  if (isObject(active) && focusDayKey(active.startedAt, timeZoneId) === date) {
    totalMs += focusElapsedMs(active, now);
    count += 1;
  }
  return {
    date,
    totalMs: Math.round(totalMs),
    count,
    targetMinutes,
    targetMs: targetMinutes * 60000,
    ratio: targetMinutes > 0 ? totalMs / (targetMinutes * 60000) : 0
  };
}

/** Newest-first history grouped by the session's own start day. */
export function focusHistory(focus, { timeZoneId, maxDays = 30 } = {}) {
  const sessions = isObject(focus) && Array.isArray(focus.sessions) ? focus.sessions : [];
  const byDay = new Map();
  for (const session of sessions) {
    const date = focusDayKey(session.startedAt, timeZoneId);
    if (!date) continue;
    if (!byDay.has(date)) byDay.set(date, []);
    byDay.get(date).push(session);
  }
  const days = [...byDay.entries()]
    .map(([date, entries]) => ({
      date,
      totalMs: entries.reduce((sum, entry) => sum + (Number.isFinite(entry.elapsedMs) ? entry.elapsedMs : 0), 0),
      sessions: [...entries].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, Math.max(1, maxDays));
  return {
    days,
    totalMs: sessions.reduce((sum, entry) => sum + (Number.isFinite(entry.elapsedMs) ? entry.elapsedMs : 0), 0),
    truncatedSessions: Number.isInteger(focus?.truncatedSessions) ? focus.truncatedSessions : 0
  };
}

/**
 * The documented DND gate.  Only the categories listed in
 * `FOCUS_MUTED_NOTIFICATION_CATEGORIES` are silenced, and only while a session
 * is open and the user left the preference on.  Everything else returns false.
 */
export function shouldMuteNotification(category, { session = null, dndEnabled = true } = {}) {
  if (!dndEnabled) return false;
  if (!isObject(session) || !FOCUS_OPEN_STATES.includes(session.state)) return false;
  return FOCUS_MUTED_NOTIFICATION_CATEGORIES.includes(category);
}

/** ASCII clock parts; the UI localises the digits and keeps its own markup. */
export function focusClockParts(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  return {
    hours: Math.floor(totalSeconds / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60
  };
}

function normalizeSessionRecord(raw) {
  if (!isObject(raw)) return null;
  if (!isTimestamp(raw.startedAt) || !isTimestamp(raw.endedAt)) return null;
  const elapsedMs = raw.elapsedMs;
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 120) : generateId(FOCUS_ID_PREFIX);
  return {
    id,
    startedAt: raw.startedAt,
    endedAt: raw.endedAt,
    elapsedMs: Math.round(elapsedMs),
    targetMinutes: normalizeTargetMinutes(raw.targetMinutes) ?? FOCUS_TARGET_MINUTES_DEFAULT,
    pauses: Number.isInteger(raw.pauses) && raw.pauses > 0 ? raw.pauses : 0,
    endReason: FOCUS_END_REASONS.includes(raw.endReason) ? raw.endReason : 'ended'
  };
}

function normalizeActiveRecord(raw) {
  if (!isObject(raw)) return null;
  if (!FOCUS_OPEN_STATES.includes(raw.state)) return null;
  if (!isTimestamp(raw.startedAt)) return null;
  const accumulatedMs = Number.isFinite(raw.accumulatedMs) && raw.accumulatedMs > 0 ? Math.round(raw.accumulatedMs) : 0;
  const lastResumedAt = raw.state === 'running' && isTimestamp(raw.lastResumedAt) ? raw.lastResumedAt : null;
  if (raw.state === 'running' && !lastResumedAt) return null;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 120) : generateId(FOCUS_ID_PREFIX),
    state: raw.state,
    startedAt: raw.startedAt,
    accumulatedMs,
    lastResumedAt,
    lastSeenAt: isTimestamp(raw.lastSeenAt) ? raw.lastSeenAt : (lastResumedAt || raw.startedAt),
    pauses: Number.isInteger(raw.pauses) && raw.pauses > 0 ? raw.pauses : 0,
    targetMinutes: normalizeTargetMinutes(raw.targetMinutes) ?? FOCUS_TARGET_MINUTES_DEFAULT
  };
}

/**
 * Validates the stored focus section entry by entry.  A damaged session is
 * quarantined (returned in `invalid`) instead of blocking startup, and an
 * unreadable active session never becomes a phantom timer.
 */
export function normalizeFocusDocument(raw) {
  const focus = createFocusDocument();
  const invalid = [];
  if (!isObject(raw)) return { focus, invalid };
  focus.targetMinutes = normalizeTargetMinutes(raw.targetMinutes) ?? FOCUS_TARGET_MINUTES_DEFAULT;
  if (Number.isInteger(raw.truncatedSessions) && raw.truncatedSessions > 0) {
    focus.truncatedSessions = Math.min(raw.truncatedSessions, 1000000);
  }
  if (Array.isArray(raw.sessions)) {
    for (const entry of raw.sessions) {
      const session = normalizeSessionRecord(entry);
      if (!session) {
        invalid.push({ raw: entry, reason: 'invalid-session' });
        continue;
      }
      focus.sessions.push(session);
    }
  }
  if (focus.sessions.length > FOCUS_HISTORY_MAX) {
    const dropped = focus.sessions.length - FOCUS_HISTORY_MAX;
    focus.sessions = focus.sessions.slice(dropped);
    focus.truncatedSessions += dropped;
  }
  focus.active = normalizeActiveRecord(raw.active);
  if (raw.active != null && !focus.active) invalid.push({ raw: raw.active, reason: 'invalid-active-session' });
  return { focus, invalid };
}
