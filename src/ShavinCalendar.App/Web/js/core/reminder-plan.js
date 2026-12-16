// The reminder delivery plan (P5-04 / REM-03).
//
// The reminder policy already lives in `reminders.js`; this module only answers
// a second question: which deliveries are still ahead, and which one has just
// become due?  The answer is what the Windows host needs, because a scheduled
// tick can only wake the application — it must not re-implement the policy.
//
// Pure: no clock, no DOM, no storage, no network.  Every instant is absolute, so
// the host compares UTC values and never needs the reference time zone.
import { REMINDER_GRACE_MS, reminderFireKey, reminderFireState } from './reminders.js';

// The sidecar is a bounded snapshot, not a log: only the next deliveries matter.
export const REMINDER_PLAN_VERSION = 1;
export const REMINDER_PLAN_MAX_ITEMS = 64;
const TITLE_MAX = 120;
const RECORD_ID_MAX = 120;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// The host parser only accepts an instant that carries its offset, so the same
// rule applies here: an offset-less value would be read in the local zone.
const OFFSET = /(Z|[+-]\d{2}:\d{2})$/i;

function isoOrNull(value) {
  if (typeof value !== 'string' || !OFFSET.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/**
 * Evaluates every reminder candidate the caller collected.
 *
 * `candidates` are `{ key, kind, recordId, date, time, title, baseFireAt }`,
 * where `baseFireAt` is the unadjusted delivery instant.  The returned
 * `entries` carry the *effective* instant (after a quiet-hours deferral), sorted
 * by it, so the host can compare one value per delivery.
 *
 * A closed instance, a reminder already delivered, an expired one and a broken
 * key are counted and dropped instead of being re-delivered.
 */
export function buildReminderPlan({
  candidates,
  now = Date.now(),
  firedKeys = [],
  state = {},
  quietHours,
  timeZoneId = 'UTC',
  graceMs = REMINDER_GRACE_MS
} = {}) {
  const fired = firedKeys instanceof Set ? firedKeys : new Set(firedKeys || []);
  const entries = [];
  const dueKeys = [];
  const counts = { due: 0, future: 0, deferred: 0, expired: 0, closed: 0, invalid: 0, delivered: 0 };
  const seen = new Set();

  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const key = typeof candidate?.key === 'string' ? candidate.key : null;
    if (!key || seen.has(key) || !Number.isFinite(candidate?.baseFireAt)) {
      counts.invalid += 1;
      continue;
    }
    seen.add(key);
    const entry = isObject(state) && Object.hasOwn(state, key) ? state[key] : null;
    const fireState = reminderFireState({ fireAt: candidate.baseFireAt, entry, now, quietHours, timeZoneId, graceMs });
    if (fireState.reason === 'closed') { counts.closed += 1; continue; }
    if (fireState.reason === 'invalid') { counts.invalid += 1; continue; }
    if (fireState.reason === 'expired') { counts.expired += 1; continue; }
    if (fired.has(reminderFireKey(key, entry))) { counts.delivered += 1; continue; }

    const fireAt = isoOrNull(fireState.deferredUntil || fireState.fireAt);
    if (!fireAt) { counts.invalid += 1; continue; }
    entries.push({
      key,
      kind: candidate.kind === 'task' ? 'task' : 'event',
      recordId: typeof candidate.recordId === 'string' ? candidate.recordId : null,
      date: typeof candidate.date === 'string' ? candidate.date : null,
      time: typeof candidate.time === 'string' ? candidate.time : null,
      title: typeof candidate.title === 'string' ? candidate.title.slice(0, TITLE_MAX) : '',
      fireAt,
      deferredUntil: fireState.deferredUntil || null
    });
    if (fireState.due) { dueKeys.push(key); counts.due += 1; }
    else counts[fireState.reason === 'quiet-hours' ? 'deferred' : 'future'] += 1;
  }

  entries.sort((left, right) => Date.parse(left.fireAt) - Date.parse(right.fireAt));
  const nextFireAt = entries.length ? entries[0].fireAt : null;
  return { entries, dueKeys, nextFireAt, counts };
}

/**
 * The sidecar payload the host persists.  `enabled` is the user's reminder
 * preference, so a disabled schedule also disables the wake-up task.
 */
export function serializeReminderPlan(plan, { enabled = true, generatedAt = new Date().toISOString() } = {}) {
  const items = (Array.isArray(plan?.entries) ? plan.entries : []).slice(0, REMINDER_PLAN_MAX_ITEMS).map((entry) => ({
    key: String(entry.key).slice(0, 240),
    fireAt: entry.fireAt,
    kind: entry.kind === 'task' ? 'task' : 'event',
    recordId: entry.recordId ? String(entry.recordId).slice(0, RECORD_ID_MAX) : null,
    date: entry.date || null,
    time: entry.time || null,
    title: entry.title ? String(entry.title).slice(0, TITLE_MAX) : null
  }));
  // `nextFireAt` is derived from `items` on the host side, so the sidecar keeps
  // one source of truth for the schedule.
  return {
    version: REMINDER_PLAN_VERSION,
    generatedAt,
    enabled: enabled === true,
    items
  };
}

/**
 * Defensive reader for the same payload, mirroring the host validator: a
 * damaged entry is dropped and an unknown version is "no plan".
 */
export function normalizeReminderPlan(raw) {
  if (!isObject(raw) || raw.version !== REMINDER_PLAN_VERSION) return null;
  const generatedAt = isoOrNull(raw.generatedAt);
  if (!generatedAt) return null;
  const items = [];
  for (const item of Array.isArray(raw.items) ? raw.items : []) {
    if (items.length >= REMINDER_PLAN_MAX_ITEMS) break;
    if (!isObject(item)) continue;
    const key = typeof item.key === 'string' ? item.key.trim() : '';
    if (!key || key.length > 240) continue;
    const fireAt = isoOrNull(item.fireAt);
    if (!fireAt) continue;
    items.push({
      key,
      fireAt,
      kind: item.kind === 'task' ? 'task' : 'event',
      recordId: typeof item.recordId === 'string' ? item.recordId : null,
      date: typeof item.date === 'string' ? item.date : null,
      time: typeof item.time === 'string' ? item.time : null,
      title: typeof item.title === 'string' ? item.title : null
    });
  }
  return { version: REMINDER_PLAN_VERSION, generatedAt, enabled: raw.enabled === true, items };
}
