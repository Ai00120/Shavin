// Settings preview (P7-03): a temporary draft over the stored preferences.
// The document stays the only source of truth — a preview never writes and
// never schedules a save — so Cancel can return the exact object the session
// started from and Apply is the single persist point.  Pure module: no DOM,
// storage, clock or network, so the settings surface and the tests share the
// same rules.
import { normalizePreferences } from './storage.js';

// Preferences are JSON values (strings, numbers, booleans, arrays and plain
// objects); this is the same shape the document serializer writes.
function clonePreferences(preferences) {
  return JSON.parse(JSON.stringify(preferences));
}

// A key order must never make two equal preference blocks look different, so
// object keys are sorted before the comparison.
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Start a preview: the snapshot is the exact prior state and the draft starts
 * as an independent copy, so a later patch can never rewrite the snapshot.
 */
export function createPreview(preferences) {
  const snapshot = clonePreferences(normalizePreferences(preferences));
  return Object.freeze({
    snapshot: Object.freeze(snapshot),
    draft: Object.freeze(clonePreferences(snapshot))
  });
}

/**
 * Apply one patch to the draft only.  The patch goes through the same
 * `normalizePreferences` validation as a stored write, so a preview can never
 * paint a value the document would refuse.
 */
export function previewPatch(session, patch) {
  const draft = normalizePreferences({ ...session.draft, ...patch });
  return Object.freeze({ snapshot: session.snapshot, draft: Object.freeze(draft) });
}

/** Reset an explicit key list to the supplied documented defaults. */
export function previewReset(session, keys, defaults) {
  const patch = {};
  for (const key of keys) {
    if (Object.hasOwn(defaults, key)) patch[key] = defaults[key];
  }
  return previewPatch(session, patch);
}

/** The preference keys whose value differs from the snapshot, sorted. */
export function previewChanges(session) {
  const keys = new Set([...Object.keys(session.snapshot), ...Object.keys(session.draft)]);
  const changed = [];
  for (const key of keys) {
    if (stableStringify(session.snapshot[key]) !== stableStringify(session.draft[key])) changed.push(key);
  }
  return changed.sort();
}

export function previewIsDirty(session) {
  return previewChanges(session).length > 0;
}

/** The exact prior object; Cancel is a read, never a repair. */
export function previewSnapshot(session) {
  return clonePreferences(session.snapshot);
}

/** The draft to persist on Apply, as an independent object. */
export function previewDraft(session) {
  return clonePreferences(session.draft);
}
