// Profiles and presets (P7-02): a saved *look* for a context (personal, work,
// trading).  A profile is a snapshot of an allow-listed set of appearance
// preferences; it never carries an event, task, note, inbox item or trade, so
// switching one cannot rewrite the user's data (ADR-002).  Pure module: no DOM,
// storage, clock or network, so the settings surface, the document validator
// and the tests share one allow-list and one set of value rules.
import {
  ACCENT_THEME, FONT_FAMILY_DEFAULT, TEXT_SIZE_DEFAULT, DENSITY_DEFAULT,
  POPUP_SIZE_DEFAULT, WINDOW_OPACITY_DEFAULT_PERCENT,
  normalizeAccentPreference, normalizeFontFamily, normalizeTextSize,
  normalizeDensity, normalizePopupSize, normalizeWindowOpacity
} from './appearance.js';

export const PROFILE_FORMAT = 'shavin-profile';
export const PROFILE_FORMAT_VERSION = 1;
// A profile is a dozen short values; 64 KB leaves room for a future key while
// keeping an imported file small enough to validate in one pass.
export const PROFILE_MAX_BYTES = 64 * 1024;
export const PROFILE_MAX_COUNT = 20;
export const PROFILE_NAME_MAX = 60;
export const PROFILE_ID_MAX = 64;
export const PROFILE_KINDS = Object.freeze(['personal', 'work', 'trading']);
export const PROFILE_KIND_DEFAULT = 'personal';
// Built-in presets own their ids, so a saved or imported profile can never
// shadow one (the prefix is reserved).
export const PROFILE_RESERVED_PREFIX = 'preset-';
export const DEFAULT_PROFILE_ID = 'preset-personal';

const THEMES = Object.freeze(['dark', 'light', 'high-contrast']);
const DOCK_SIZES = Object.freeze(['small', 'medium', 'large']);
const PROFILE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Control characters and bidi overrides are stripped from a name: a shared
// preset must not be able to reorder or hide the text around it.
const NAME_FORBIDDEN = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const encoder = new TextEncoder();

const isBoolean = (value) => (typeof value === 'boolean' ? value : undefined);

// The allow-list.  A profile carries the look only: accessibility
// (`reducedMotion`), language and time zone stay with the person, and the
// pointer/timing settings (`hover*`) stay with the machine.  Numeric bounds
// (`dockSnapDistance`) stay declared in `storage.js` so this module never
// declares a second range for the same preference.
export const PROFILE_PREFERENCE_RULES = Object.freeze({
  theme: (value) => (THEMES.includes(value) ? value : undefined),
  accent: normalizeAccentPreference,
  fontFamily: normalizeFontFamily,
  textSize: normalizeTextSize,
  density: normalizeDensity,
  popupSize: normalizePopupSize,
  windowOpacity: normalizeWindowOpacity,
  dockSize: (value) => (DOCK_SIZES.includes(value) ? value : undefined),
  weekNumbers: isBoolean
});

export const PROFILE_PREFERENCE_KEYS = Object.freeze(Object.keys(PROFILE_PREFERENCE_RULES));

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function utf8ByteLength(text) {
  return encoder.encode(String(text)).length;
}

function isoTimestamp(value) {
  if (typeof value !== 'string' || value.length > 40) return undefined;
  return Number.isNaN(Date.parse(value)) ? undefined : value;
}

/**
 * A profile reference: lower-case slug, capped.  Preset ids are references
 * too, so this one accepts the reserved range; a *stored* user id must use
 * {@link normalizeProfileId} instead.
 */
export function normalizeProfileRef(value) {
  if (typeof value !== 'string') return undefined;
  const id = value.trim().toLowerCase();
  if (id.length > PROFILE_ID_MAX || !PROFILE_ID_PATTERN.test(id)) return undefined;
  return id;
}

/** A stored user profile id: a slug that is not in the reserved preset range. */
export function normalizeProfileId(value) {
  const id = normalizeProfileRef(value);
  return id === undefined || id.startsWith(PROFILE_RESERVED_PREFIX) ? undefined : id;
}

/** A display name: one line, trimmed, capped, control and bidi marks removed. */
export function cleanProfileName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(NAME_FORBIDDEN, ' ').replace(/\s+/g, ' ').trim().slice(0, PROFILE_NAME_MAX);
}

/**
 * The allow-listed part of a preferences block.
 *
 * Returns the accepted values plus the keys that were present but refused, so
 * an import can report exactly what it dropped instead of dropping it silently.
 */
export function normalizeProfileSnapshot(value) {
  const source = isObject(value) ? value : {};
  const preferences = {};
  const ignored = [];
  for (const [key, validate] of Object.entries(PROFILE_PREFERENCE_RULES)) {
    if (!Object.hasOwn(source, key)) continue;
    const normalized = validate(source[key]);
    if (normalized === undefined) ignored.push(key);
    else preferences[key] = normalized;
  }
  for (const key of Object.keys(source)) {
    if (!Object.hasOwn(PROFILE_PREFERENCE_RULES, key) && !ignored.includes(key)) ignored.push(key);
  }
  return { preferences, ignored: ignored.sort() };
}

/**
 * One profile, rebuilt from its declared keys only.  An unusable id or name,
 * or a snapshot written by a newer format, makes the whole entry unusable:
 * the caller drops it instead of guessing (a damaged profile must never be
 * applied half-way).
 */
export function normalizeProfile(raw, { now = null } = {}) {
  if (!isObject(raw)) return undefined;
  const id = normalizeProfileId(raw.id);
  const name = cleanProfileName(raw.name);
  if (!id || !name) return undefined;
  const version = raw.version === undefined ? PROFILE_FORMAT_VERSION : raw.version;
  if (!Number.isInteger(version) || version < 1 || version > PROFILE_FORMAT_VERSION) return undefined;
  const { preferences } = normalizeProfileSnapshot(raw.preferences);
  const createdAt = isoTimestamp(raw.createdAt) ?? now ?? '';
  const updatedAt = isoTimestamp(raw.updatedAt) ?? isoTimestamp(raw.createdAt) ?? now ?? '';
  return {
    id,
    name,
    kind: PROFILE_KINDS.includes(raw.kind) ? raw.kind : PROFILE_KIND_DEFAULT,
    version,
    preferences,
    createdAt,
    updatedAt
  };
}

/**
 * The stored profile list: damaged entries and duplicate ids are dropped, the
 * reserved preset ids are refused and the list is capped.  A non-array is
 * `undefined` so the preference layer falls back to the documented default.
 */
export function normalizeProfileList(value) {
  if (!Array.isArray(value)) return undefined;
  const profiles = [];
  const seen = new Set();
  for (const raw of value) {
    const profile = normalizeProfile(raw);
    if (!profile || seen.has(profile.id)) continue;
    seen.add(profile.id);
    profiles.push(profile);
    if (profiles.length >= PROFILE_MAX_COUNT) break;
  }
  return profiles;
}

function deepFreeze(profile) {
  return Object.freeze({
    ...profile,
    preferences: Object.freeze({ ...profile.preferences })
  });
}

// The ready presets.  Personal mirrors the shipped appearance defaults, so
// applying it is exactly "back to how Shavin ships".  Work is a light, denser
// desk look; trading is a compact, slightly transparent dark look.  Every
// explicit accent meets the P7-01 contrast floor on its own theme background
// (guarded by tests-js/profiles.test.js).
export const BUILTIN_PROFILES = Object.freeze([
  deepFreeze({
    id: 'preset-personal',
    kind: 'personal',
    name: 'شخصی',
    nameEn: 'Personal',
    version: PROFILE_FORMAT_VERSION,
    builtin: true,
    preferences: {
      theme: 'dark',
      accent: ACCENT_THEME,
      fontFamily: FONT_FAMILY_DEFAULT,
      textSize: TEXT_SIZE_DEFAULT,
      density: DENSITY_DEFAULT,
      popupSize: POPUP_SIZE_DEFAULT,
      windowOpacity: WINDOW_OPACITY_DEFAULT_PERCENT,
      dockSize: 'medium',
      weekNumbers: false
    }
  }),
  deepFreeze({
    id: 'preset-work',
    kind: 'work',
    name: 'کار',
    nameEn: 'Work',
    version: PROFILE_FORMAT_VERSION,
    builtin: true,
    preferences: {
      theme: 'light',
      accent: '#1f4fa8',
      fontFamily: 'vazirmatn',
      textSize: 'medium',
      density: 'compact',
      popupSize: 'large',
      windowOpacity: 100,
      dockSize: 'medium',
      weekNumbers: true
    }
  }),
  deepFreeze({
    id: 'preset-trading',
    kind: 'trading',
    name: 'معامله',
    nameEn: 'Trading',
    version: PROFILE_FORMAT_VERSION,
    builtin: true,
    preferences: {
      theme: 'dark',
      accent: '#ffb74d',
      fontFamily: 'auto',
      textSize: 'medium',
      density: 'compact',
      popupSize: 'large',
      windowOpacity: 90,
      dockSize: 'small',
      weekNumbers: false
    }
  })
]);

/** The preset used when nothing else resolves (the shipped appearance). */
export function defaultProfile() {
  return BUILTIN_PROFILES.find((profile) => profile.id === DEFAULT_PROFILE_ID);
}

export function isBuiltinProfile(profile) {
  const id = typeof profile?.id === 'string' ? profile.id : '';
  return BUILTIN_PROFILES.some((preset) => preset.id === id);
}

/**
 * Resolve an id against the saved profiles first and the built-in presets
 * second.  Returns `undefined` when nothing matches, so the caller decides
 * whether to fall back.
 */
export function findProfile(profiles, profileId) {
  const id = normalizeProfileRef(profileId);
  if (!id) return undefined;
  if (Array.isArray(profiles)) {
    for (const raw of profiles) {
      if (!isObject(raw) || normalizeProfileId(raw.id) !== id) continue;
      const profile = normalizeProfile(raw);
      if (profile) return { ...profile, builtin: false };
    }
  }
  return BUILTIN_PROFILES.find((preset) => preset.id === id);
}

/**
 * A profile from the current preferences: only allow-listed keys are copied,
 * and a value the preference layer would refuse is left out rather than
 * stored as-is.
 */
export function createProfile({ id, name, kind, preferences, now = null } = {}) {
  const { preferences: snapshot } = normalizeProfileSnapshot(preferences);
  return normalizeProfile({
    id,
    name,
    kind,
    version: PROFILE_FORMAT_VERSION,
    preferences: snapshot,
    createdAt: now,
    updatedAt: now
  }, { now });
}

/**
 * The preferences a profile produces: the stored look is overwritten only for
 * the keys the snapshot carries, everything else (language, time zone, data
 * pointers) is kept as it is.  The input object is never mutated.
 */
export function applyProfile(preferences, profile) {
  const base = isObject(preferences) ? preferences : {};
  const snapshot = normalizeProfileSnapshot(isObject(profile) ? profile.preferences : undefined);
  return {
    preferences: { ...base, ...snapshot.preferences },
    applied: Object.keys(snapshot.preferences),
    ignored: snapshot.ignored
  };
}

/**
 * Switch to a profile by id.
 *
 * The result is the complete next preferences block plus what was applied, so
 * the caller writes it through the one validated preference path.  An id that
 * no longer resolves falls back to the default preset and says so
 * (`fellBack`), which is the corrupted/deleted-profile recovery.
 */
export function switchProfile(preferences, profileId) {
  const requestedId = normalizeProfileRef(profileId) ?? DEFAULT_PROFILE_ID;
  const found = findProfile(isObject(preferences) ? preferences.profiles : undefined, requestedId);
  const profile = found ?? defaultProfile();
  const applied = applyProfile(preferences, profile);
  return {
    preferences: { ...applied.preferences, activeProfileId: profile.id },
    profile,
    applied: applied.applied,
    ignored: applied.ignored,
    requestedId,
    fellBack: !found
  };
}

/** The profile the document says is active, with an explicit fallback flag. */
export function activeProfile(preferences) {
  const requestedId = isObject(preferences)
    ? normalizeProfileRef(preferences.activeProfileId) ?? DEFAULT_PROFILE_ID
    : DEFAULT_PROFILE_ID;
  const profile = findProfile(isObject(preferences) ? preferences.profiles : undefined, requestedId);
  return profile
    ? { profile, requestedId, fellBack: false }
    : { profile: defaultProfile(), requestedId, fellBack: true };
}

/** A safe file name for an export: no path separators, no control characters. */
export function profileFileName(profile) {
  const name = cleanProfileName(profile?.name).replace(/[\\/:*?"<>|]/g, '-').replace(/-+/g, '-');
  return `${name || 'profile'}.profile.json`;
}

/**
 * The portable copy of one profile.  The envelope carries the format version
 * and the app version; the profile carries its name, kind and allow-listed
 * snapshot only, so an exported file can never carry a record or a local id.
 */
export function serializeProfile(profile, { exportedAt = null, appVersion = null } = {}) {
  if (!isObject(profile)) throw new TypeError('A profile is required');
  const name = cleanProfileName(profile.name);
  if (!name) throw new TypeError('A profile needs a name');
  const payload = {
    format: PROFILE_FORMAT,
    version: PROFILE_FORMAT_VERSION,
    exportedAt: isoTimestamp(exportedAt) ?? '',
    appVersion: typeof appVersion === 'string' ? appVersion.slice(0, 32) : '',
    profile: {
      name,
      kind: PROFILE_KINDS.includes(profile.kind) ? profile.kind : PROFILE_KIND_DEFAULT,
      preferences: normalizeProfileSnapshot(profile.preferences).preferences
    }
  };
  const text = JSON.stringify(payload, null, 2);
  if (utf8ByteLength(text) > PROFILE_MAX_BYTES) {
    throw new Error(`Profile export exceeds the ${PROFILE_MAX_BYTES} byte limit`);
  }
  return text;
}

/**
 * Read a portable profile.  Every failure is a code the UI can name; an
 * unknown or unusable preference key is reported in `ignored` instead of being
 * applied, and a newer format version is refused whole rather than guessed.
 */
export function parseProfileExport(text) {
  if (typeof text !== 'string') return { ok: false, code: 'invalid-json' };
  if (utf8ByteLength(text) > PROFILE_MAX_BYTES) {
    return { ok: false, code: 'too-large', limit: PROFILE_MAX_BYTES };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, code: 'invalid-json' };
  }
  if (!isObject(raw) || raw.format !== PROFILE_FORMAT) return { ok: false, code: 'bad-format' };
  if (!Number.isInteger(raw.version) || raw.version < 1) return { ok: false, code: 'bad-format' };
  if (raw.version > PROFILE_FORMAT_VERSION) return { ok: false, code: 'newer-version' };
  if (!isObject(raw.profile)) return { ok: false, code: 'invalid-profile' };
  const name = cleanProfileName(raw.profile.name);
  if (!name) return { ok: false, code: 'invalid-profile' };
  const snapshot = normalizeProfileSnapshot(raw.profile.preferences);
  return {
    ok: true,
    draft: {
      name,
      kind: PROFILE_KINDS.includes(raw.profile.kind) ? raw.profile.kind : PROFILE_KIND_DEFAULT,
      preferences: snapshot.preferences
    },
    ignored: snapshot.ignored
  };
}

/** The i18n key for a refused import, so the UI never shows a raw code. */
export function profileErrorKey(code) {
  switch (code) {
    case 'too-large': return 'profileTooLarge';
    case 'invalid-json': return 'profileInvalidJson';
    case 'bad-format': return 'profileBadFormat';
    case 'newer-version': return 'profileNewerVersion';
    default: return 'profileInvalid';
  }
}
