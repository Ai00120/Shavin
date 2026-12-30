// Versioned local data contract, validation and v2 -> v3 migration.
// The migration is pure and idempotent; the native host is responsible for
// creating a verified backup before the migrated document is written.
import { APP_VERSION } from './version.generated.js';
import { isValidISO } from './civil.js';
import { isValidTimeZone, systemTimeZone, resolveTimeZoneId, isValidSessionTime } from './timezone.js';
import { SESSION_EXCEPTIONS_MAX, isValidSessionDate } from './trading-sessions.js';
import { jalaliToISO, parseJalaliDateKey } from './jalali.js';
import { normalizeEvent, normalizeTask, generateId } from './model.js';
import { DEFAULT_CATEGORIES, TASK_STATUSES, taskStatus } from './model.js';
import { validateTaskDependencyGraph } from './task-graph.js';
import { normalizeInboxItem, INBOX_MAX_ITEMS, INBOX_RAW_TEXT_MAX } from './inbox.js';
import { attachmentListErrors } from './attachments.js';
import { isDeletionTimestamp } from './record-lifecycle.js';
import { normalizeHotkeyGesture, HOTKEY_DEFAULT_GESTURE } from './hotkey.js';
import { CAPACITY_DEFAULTS, normalizeCapacityParams } from './day-capacity.js';
// Pre-trade plans (P6-02) are an additive, optional document section plus an
// additive preference key, so the document stays schema v3.
import {
  normalizeTradeEntry, normalizeTradeTemplate, defaultTradeTemplate, tradePostTradeErrors,
  tradeRuleErrors, tradeLinkErrors, TRADE_ENTRIES_MAX, TRADE_RISK_MODES, TRADE_STATES
} from './trade-journal.js';
// Reminder policy (P5-03): the repeat stop policy and the quiet hours window
// are additive preference keys, and the per-reminder action state is an
// additive `meta` map, so the document stays schema v3.
import {
  normalizeRepeatPolicy, normalizeQuietHours, normalizeReminderActionState,
  REMINDER_REPEAT_POLICY_DEFAULTS, REMINDER_QUIET_HOURS_DEFAULTS
} from './reminders.js';
// Focus sessions (P5-05) are an additive, optional document section: the
// schema stays v3 and a document written before it existed loads with defaults.
import { createFocusDocument, normalizeFocusDocument } from './focus.js';
import { CALENDAR_IDS, WEEK_START_INDEX } from './calendar-system.js';
import { HIJRI_PROVIDERS } from './hijri.js';
import { HOLIDAY_CATEGORIES } from './holidays.js';
// Appearance tokens (P7-01): accent, font, text size, density, popup size and
// window opacity are additive preference keys with one shared validator set,
// so the document stays schema v3 and a damaged value defaults per key.
// Dock idle dimming (SHV-11) is the same kind of additive key: one switch plus
// its delay and target opacity, each validated on its own.
import {
  ACCENT_THEME, FONT_FAMILY_DEFAULT, TEXT_SIZE_DEFAULT, DENSITY_DEFAULT,
  POPUP_SIZE_DEFAULT, WINDOW_OPACITY_DEFAULT_PERCENT, THEME_IDS,
  DOCK_IDLE_ENABLED_DEFAULT, DOCK_IDLE_DELAY_DEFAULT_MS, DOCK_IDLE_OPACITY_DEFAULT_PERCENT,
  normalizeAccentPreference, normalizeFontFamily, normalizeTextSize,
  normalizeDensity, normalizePopupSize, normalizeWindowOpacity,
  normalizeDockIdleEnabled, normalizeDockIdleDelay, normalizeDockIdleOpacity
} from './appearance.js';
// Profiles (P7-02) are additive preference keys: a saved look plus the id of
// the last applied one.  They carry appearance keys only, so the document
// stays schema v3 and no record can travel inside a profile.
import {
  DEFAULT_PROFILE_ID, normalizeProfileRef, normalizeProfileList
} from './profiles.js';

// Schema v4 (ADR-014) consolidates the sections that P4-P6 added one by one
// (`inbox`, `trades`, `focus`, record-level `attachments`) into one explicit
// contract and adds the migration ledger.  v3 documents migrate forward through
// `migrateV3ToV4`, which is pure, transactional (it only ever returns a new
// candidate document) and idempotent; the native host writes it with a verified
// `pre-migration` backup.
// v5 (SHV-07, ADR-016) does not change the document shape: the host stores the
// `events` and `trades` arrays in Jalali-year shards and the core document keeps
// a `shards` manifest.  The version bump exists so a v4 build opens a sharded
// document read-only instead of loading an empty calendar.  The UI still sees
// one logical document with inline arrays.
export const SCHEMA_VERSION = 5;
// The product version is generated from VERSION.txt (SHV-12); the schema
// version stays an independent data-contract integer.
export { APP_VERSION };

// The host caps one core file and one shard file at 5 MiB and the whole set at
// 20 MiB (AppPaths.MaxDataBytes / MaxJsonImportBytes, mirrored by
// ShardLayout.MaxShardBytes / TotalMaxBytes).  These are per-file and aggregate
// bounds, not one 5 MiB ceiling for every record the user owns.
export const SHARD_MAX_BYTES = 5 * 1024 * 1024;
export const TOTAL_STORAGE_MAX_BYTES = 20 * 1024 * 1024;
// The logical document the bridge carries is bounded by the aggregate budget,
// not by the 5 MiB single-file cap: the host writes the core document and every
// year shard as separate files, each inside its own 5 MiB bound.
export const MAX_LOGICAL_DOCUMENT_BYTES = TOTAL_STORAGE_MAX_BYTES;
export const SHARDS_FOLDER = 'shards';
export const SHARD_MANIFEST_FORMAT = 'shavin-shards';
export const SHARD_MANIFEST_VERSION = 1;
const SHARD_PATH_PATTERN = /^shards\/g\d{6}\/(events|trades)-\d{4}\.json$/;

// The document keys this build understands.  Anything else at the top level is
// carried through the migration verbatim and reported in the ledger, because a
// key this build does not know is still the user's data (ADR-014).
export const DOCUMENT_KEYS = Object.freeze([
  'schemaVersion', 'appVersion', 'preferences', 'calendars', 'categories',
  'events', 'tasks', 'notes', 'inbox', 'trades', 'focus', 'holidays', 'meta'
]);

// Record collections whose unknown field names are reported (never dropped
// silently) when a v3 record passes through the migration.
const MIGRATION_REPORTED_COLLECTIONS = Object.freeze(['events', 'tasks', 'inbox', 'trades']);
// A report is a diagnostic, not a second copy of the document: only the field
// names are kept, capped so a hand-edited file cannot grow the document.
const MIGRATION_REPORT_KEYS_MAX = 40;

export const V2_TO_V3_MIGRATION = 'v2-to-v3';
export const V3_TO_V4_MIGRATION = 'v3-to-v4';
export const MIGRATION_BACKUP_PENDING = 'pending';
export const MIGRATION_BACKUP_VERIFIED = 'verified';

const MIB = 1024 * 1024;
const encoder = new TextEncoder();

// Canonical size: UTF-8 bytes of the document exactly as it is written to disk
// and to backups (two-space indented JSON).  Persian, Arabic and emoji are
// multi-byte, so the UTF-16 string length is never a valid measurement.
export const MAX_CANONICAL_BYTES = 5 * MIB;
// Legacy JSON imports may be pretty-printed and \uXXXX-escaped.  Escaping turns
// one non-ASCII code unit (2-3 UTF-8 bytes) into six ASCII bytes, so a document
// at the canonical cap can occupy up to ~3x as raw text plus indentation.  4x
// keeps every realistic legacy file importable while staying bounded.
export const MAX_JSON_IMPORT_BYTES = 4 * MAX_CANONICAL_BYTES;
// iCalendar files are plain text and documented at the canonical cap.
export const MAX_ICS_IMPORT_BYTES = MAX_CANONICAL_BYTES;
// An export wraps the document in the shavin-calendar envelope and re-indents it
// one level deeper (+2 bytes per line), so its cap is the canonical cap plus a
// fixed envelope allowance.
export const MAX_EXPORT_BYTES = MAX_CANONICAL_BYTES + 512 * 1024;
// The emergency journal (SHV-03) exists to rescue the document that the normal
// save path refuses, so it must not reuse the 5 MB save cap: that would reject
// exactly the over-cap document it is meant to save.  Its bound is the legacy
// import bound (20 MB), which is already the largest document this build
// accepts from disk.  Mirrored by AppPaths.MaxEmergencyBytes; change both
// together (tests-js/size-limits.test.js compares them).
export const EMERGENCY_MAX_BYTES = MAX_JSON_IMPORT_BYTES;
/** @deprecated superseded by {@link MAX_CANONICAL_BYTES}. */
export const MAX_DATA_BYTES = MAX_CANONICAL_BYTES;

// Dock hover-open timing. The bounds are shared with the UI state machine so a
// damaged or hand-edited document cannot produce a 0 ms delay (which would feel
// like focus theft) or a multi-second delay that looks broken.
export const HOVER_OPEN_DELAY_MIN_MS = 100;
export const HOVER_OPEN_DELAY_MAX_MS = 2000;
export const HOVER_OPEN_DELAY_DEFAULT_MS = 300;

export const COMPANION_ZONES_MAX = 8;
export const TRADING_SESSIONS_MAX = 12;
const LABEL_MAX_LENGTH = 40;

// Hover-close timing. The same value bridges the gap between the dock orb and
// the popup (the pointer must arrive before it elapses) and decides how long a
// final pointer leave waits before the popup is dismissed.
export const HOVER_CLOSE_DELAY_MIN_MS = 200;
export const HOVER_CLOSE_DELAY_MAX_MS = 3000;
export const HOVER_CLOSE_DELAY_DEFAULT_MS = 800;

// Dock edge snapping is a host-native geometry policy.  The UI only owns the
// persisted distance; the same bounds and default are declared in
// DockSnap.cs and a Node test keeps both declarations in sync.
export const DOCK_SNAP_DISTANCE_MIN_PX = 0;
export const DOCK_SNAP_DISTANCE_MAX_PX = 64;
export const DOCK_SNAP_DISTANCE_DEFAULT_PX = 24;

const LIMIT_MESSAGE = Object.freeze({
  canonical: `Calendar data exceeds the ${MAX_CANONICAL_BYTES / MIB} MB safety limit`,
  logical: `Calendar data exceeds the ${MAX_LOGICAL_DOCUMENT_BYTES / MIB} MB storage budget`,
  rawImport: `Import file exceeds the ${MAX_JSON_IMPORT_BYTES / MIB} MB legacy input limit`,
  export: `Export exceeds the ${MAX_EXPORT_BYTES / MIB} MB export limit`
});

export function utf8ByteLength(text) {
  return encoder.encode(String(text)).length;
}

/** UTF-8 size of the canonical on-disk form of `data`. */
export function measureDocumentBytes(data) {
  return utf8ByteLength(JSON.stringify(data, null, 2));
}

function assertWithinRawImportLimit(text) {
  if (utf8ByteLength(text) > MAX_JSON_IMPORT_BYTES) throw new Error(LIMIT_MESSAGE.rawImport);
}

function assertWithinCanonicalLimit(data) {
  if (measureDocumentBytes(data) > MAX_CANONICAL_BYTES) throw new Error(LIMIT_MESSAGE.canonical);
}

/**
 * The save-path check (SHV-07).  `serializeData` keeps the 5 MiB single-file
 * cap because it produces one file (export, legacy local storage), while a save
 * carries the logical document that the host splits into year shards, so its
 * bound is the aggregate storage budget.  Validation is the same either way.
 */
export function assertSavableDocument(data) {
  const validation = validateData(data);
  if (!validation.ok) throw new Error(`Refusing to save invalid data: ${validation.errors.join(', ')}`);
  if (measureDocumentBytes(data) > MAX_LOGICAL_DOCUMENT_BYTES) throw new Error(LIMIT_MESSAGE.logical);
}

export function defaultPreferences(overrides = {}) {
  return {
    uiLocale: 'fa',
    primaryCalendar: 'jalali',
    secondaryCalendars: ['gregorian'],
    hijriProvider: 'umalqura',
    hijriAdjust: 0,
    timeZoneId: systemTimeZone(),
    firstDayOfWeek: 'saturday',
    numberingSystem: 'arabext',
    hourCycle: 'h23',
    theme: 'dark',
    density: DENSITY_DEFAULT,
    // Appearance (P7-01).  `accent: ''` means "the theme's own accent", which
    // is exactly what every document rendered before the control existed.
    accent: ACCENT_THEME,
    fontFamily: FONT_FAMILY_DEFAULT,
    textSize: TEXT_SIZE_DEFAULT,
    popupSize: POPUP_SIZE_DEFAULT,
    windowOpacity: WINDOW_OPACITY_DEFAULT_PERCENT,
    // Dock idle dimming (SHV-11).  Independent of `windowOpacity`: the host
    // dims the dock only while it is the visible surface and idle, and the
    // stored transparency is never rewritten.  Off by default.
    dockIdleDimEnabled: DOCK_IDLE_ENABLED_DEFAULT,
    dockIdleDelayMs: DOCK_IDLE_DELAY_DEFAULT_MS,
    dockIdleOpacity: DOCK_IDLE_OPACITY_DEFAULT_PERCENT,
    // Profiles (P7-02).  `profiles` is the user's own list; the default id is
    // the personal preset, whose snapshot is exactly the shipped appearance.
    profiles: [],
    activeProfileId: DEFAULT_PROFILE_ID,
    dockSize: 'medium',
    dockSnapDistance: DOCK_SNAP_DISTANCE_DEFAULT_PX,
    hoverOpenEnabled: true,
    hoverOpenDelayMs: HOVER_OPEN_DELAY_DEFAULT_MS,
    companionZones: [
      { id: 'Europe/Amsterdam', label: '', enabled: true },
      { id: 'America/New_York', label: '', enabled: true }
    ],
    tradingSessions: [],
    // The pre-trade checklist template (P6-02): which fields a plan must
    // fill and which checks it must tick.  It is the user's own list; the
    // default is the documented starting point, not a rule.
    tradeTemplate: defaultTradeTemplate(),
    // Base of the day capacity metric (P3-05): the window, the rest and the
    // per-commitment buffer are the user's own numbers, never inferred.
    capacityParams: { ...CAPACITY_DEFAULTS },
    hoverCloseDelayMs: HOVER_CLOSE_DELAY_DEFAULT_MS,
    popupPinSticky: false,
    weekNumbers: false,
    weekendDays: [5],
    showHolidays: true,
    holidayCountry: 'IR',
    // Empty means every region of the selected country; a dataset whose own
    // region is '*' (national/global) always applies.
    holidayRegion: '',
    holidayCategories: { official: true, observance: true, religious: true },
    // The unsubmitted text of the inbox composer.  It is a buffer, not an
    // inbox item: it keeps a half-typed capture alive across a reload or a
    // window close without turning every keystroke into a document record.
    inboxDraftText: '',
    // Global quick-capture shortcut (P4-02). The default is documented in
    // docs/HOTKEY_FA.md and mirrored in Core HotkeyGesture.cs.
    quickCaptureEnabled: true,
    quickCaptureHotkey: HOTKEY_DEFAULT_GESTURE,
    remindersEnabled: true,
    // The repeat stop policy and the quiet window (P5-03).  The default policy
    // is a single delivery, which is what every reminder did before it existed.
    reminderRepeatPolicy: { ...REMINDER_REPEAT_POLICY_DEFAULTS },
    reminderQuietHours: { ...REMINDER_QUIET_HOURS_DEFAULTS },
    // Focus DND (P5-05): while a session is open, the defined reminder
    // deliveries are deferred instead of shown.  On by default; turning it off
    // keeps every notification exactly as before.
    focusDndEnabled: true,
    // Trash retention (SHV-05).  A soft-deleted record is cleaned up after 30
    // days; the switch is on by default and turning it off keeps every record
    // until the user removes it.  Additive within schema v4 (no migration).
    trashRetentionEnabled: true,
    startupEnabled: false,
    notificationsEnabled: true,
    reducedMotion: false,
    ...overrides
  };
}

// Each preference is validated on its own so one damaged key cannot poison the
// rest of the settings block (or the document) during startup.  A validator
// returns the normalised value, or `undefined` when the stored value is
// unusable and the documented default must be used instead.
const isBoolean = (value) => (typeof value === 'boolean' ? value : undefined);

function cleanLabel(value) {
  return typeof value === 'string' ? value.trim().slice(0, LABEL_MAX_LENGTH) : '';
}

function normalizeCompanionZones(value) {
  if (!Array.isArray(value)) return undefined;
  const zones = [];
  const seen = new Set();
  for (const item of value) {
    if (!isObject(item)) continue;
    const id = resolveTimeZoneId(item.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    zones.push({ id, label: cleanLabel(item.label), enabled: typeof item.enabled === 'boolean' ? item.enabled : true });
    if (zones.length >= COMPANION_ZONES_MAX) break;
  }
  if (zones.length || value.length === 0) return zones;
  return undefined;
}

function normalizeTradingSessions(value) {
  if (!Array.isArray(value)) return undefined;
  const sessions = [];
  const seen = new Set();
  for (const item of value) {
    if (!isObject(item)) continue;
    const timeZoneId = resolveTimeZoneId(item.timeZoneId);
    if (!timeZoneId || !isValidSessionTime(item.start) || !isValidSessionTime(item.end) || item.start === item.end) continue;
    const weekdays = Array.isArray(item.weekdays)
      ? [...new Set(item.weekdays.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
      : [];
    if (!weekdays.length) continue;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `session_${sessions.length + 1}`;
    if (seen.has(id)) id = `${id}_${sessions.length + 1}`;
    seen.add(id);
    // Non-trading dates are an optional, additive part of the existing session
    // shape: invalid values are dropped, duplicates collapse and the list is
    // capped, so a damaged entry never blocks the whole preference block.  An
    // empty list is omitted, so a session with no exceptions keeps the exact
    // shape it had before this key existed.
    const exceptions = Array.isArray(item.exceptions)
      ? [...new Set(item.exceptions.filter(isValidSessionDate))].sort().slice(0, SESSION_EXCEPTIONS_MAX)
      : [];
    const session = {
      id,
      label: cleanLabel(item.label),
      timeZoneId,
      weekdays,
      start: item.start,
      end: item.end,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true
    };
    if (exceptions.length) session.exceptions = exceptions;
    sessions.push(session);
    if (sessions.length >= TRADING_SESSIONS_MAX) break;
  }
  if (sessions.length || value.length === 0) return sessions;
  return undefined;
}


const PREFERENCE_RULES = Object.freeze({
  uiLocale: (value) => (value === 'fa' || value === 'en' ? value : undefined),
  primaryCalendar: (value) => (CALENDAR_IDS.includes(value) ? value : undefined),
  secondaryCalendars: (value) => {
    if (!Array.isArray(value)) return undefined;
    return [...new Set(value.filter((id) => CALENDAR_IDS.includes(id)))];
  },
  hijriProvider: (value) => (Object.hasOwn(HIJRI_PROVIDERS, value) ? value : undefined),
  hijriAdjust: (value) => (Number.isInteger(value) && value >= -2 && value <= 2 ? value : undefined),
  timeZoneId: (value) => (typeof value === 'string' && isValidTimeZone(value) ? value : undefined),
  firstDayOfWeek: (value) => (Object.hasOwn(WEEK_START_INDEX, value) ? value : undefined),
  numberingSystem: (value) => (value === 'arabext' || value === 'latn' ? value : undefined),
  hourCycle: (value) => (value === 'h23' || value === 'h12' ? value : undefined),
  theme: (value) => (THEME_IDS.includes(value) ? value : undefined),
  density: normalizeDensity,
  // Appearance (P7-01).  A stored accent that is not `#rrggbb` is reported as
  // an invalid key and falls back to the theme accent; the legacy shipped
  // default is accepted and folded back to "theme".
  accent: normalizeAccentPreference,
  fontFamily: normalizeFontFamily,
  textSize: normalizeTextSize,
  popupSize: normalizePopupSize,
  windowOpacity: normalizeWindowOpacity,
  dockIdleDimEnabled: normalizeDockIdleEnabled,
  dockIdleDelayMs: normalizeDockIdleDelay,
  dockIdleOpacity: normalizeDockIdleOpacity,
  // A damaged profile is dropped by `normalizeProfileList` (never applied
  // half-way) and an unknown active id is kept so the UI can report the
  // fallback instead of silently rewriting the user's choice.
  profiles: normalizeProfileList,
  activeProfileId: normalizeProfileRef,
  dockSize: (value) => (value === 'small' || value === 'medium' || value === 'large' ? value : undefined),
  dockSnapDistance: (value) => (Number.isInteger(value) &&
    value >= DOCK_SNAP_DISTANCE_MIN_PX && value <= DOCK_SNAP_DISTANCE_MAX_PX ? value : undefined),
  hoverOpenEnabled: isBoolean,
  hoverOpenDelayMs: (value) => (Number.isInteger(value) &&
    value >= HOVER_OPEN_DELAY_MIN_MS && value <= HOVER_OPEN_DELAY_MAX_MS ? value : undefined),
  companionZones: normalizeCompanionZones,
  tradingSessions: normalizeTradingSessions,
  tradeTemplate: normalizeTradeTemplate,
  capacityParams: normalizeCapacityParams,
  hoverCloseDelayMs: (value) => (Number.isInteger(value) &&
    value >= HOVER_CLOSE_DELAY_MIN_MS && value <= HOVER_CLOSE_DELAY_MAX_MS ? value : undefined),
  popupPinSticky: isBoolean,
  weekNumbers: isBoolean,
  weekendDays: (value) => {
    if (!Array.isArray(value)) return undefined;
    const days = [...new Set(value.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))];
    return days.length ? days : undefined;
  },
  showHolidays: isBoolean,
  holidayCountry: (value) => (typeof value === 'string' && /^[A-Za-z]{2}$/.test(value) ? value.toUpperCase() : undefined),
  holidayRegion: (value) => (typeof value === 'string' &&
    (value === '' || /^(\*|[A-Za-z]{2}(-[A-Za-z0-9]{1,3})?)$/.test(value)) ? value.toUpperCase() : undefined),
  holidayCategories: (value) => {
    if (!isObject(value)) return undefined;
    const categories = { ...value };
    for (const category of HOLIDAY_CATEGORIES) {
      if (typeof categories[category] !== 'boolean') categories[category] = true;
    }
    return categories;
  },
  inboxDraftText: (value) => (typeof value === 'string' && value.length <= INBOX_RAW_TEXT_MAX ? value : undefined),
  quickCaptureEnabled: isBoolean,
  // A stored gesture is normalised to the canonical text the host logs; an
  // unusable one falls back to the documented default instead of being kept.
  quickCaptureHotkey: (value) => (typeof value === 'string' ? normalizeHotkeyGesture(value) ?? undefined : undefined),
  remindersEnabled: isBoolean,
  reminderRepeatPolicy: normalizeRepeatPolicy,
  reminderQuietHours: normalizeQuietHours,
  focusDndEnabled: isBoolean,
  trashRetentionEnabled: isBoolean,
  startupEnabled: isBoolean,
  notificationsEnabled: isBoolean,
  reducedMotion: isBoolean
});

/**
 * Per-key validation of the stored preferences.  Every documented key is
 * present in the result: valid stored values are kept, unusable ones fall back
 * to the default for that key, and unknown keys are carried through untouched
 * so a newer build's settings are not destroyed by an older one.
 */
export function normalizePreferences(raw) {
  const source = isObject(raw) ? raw : {};
  const preferences = defaultPreferences();
  for (const [key, validate] of Object.entries(PREFERENCE_RULES)) {
    const value = validate(source[key]);
    if (value !== undefined) preferences[key] = value;
  }
  for (const [key, value] of Object.entries(source)) {
    if (!Object.hasOwn(PREFERENCE_RULES, key)) preferences[key] = value;
  }
  return preferences;
}

/**
 * Diagnostics for a stored preferences block.  Only key names are reported;
 * values are never copied into logs or metadata because settings can carry
 * personal choices.
 */
export function describePreferenceIssues(raw) {
  if (!isObject(raw)) return { invalid: ['preferences'], unknown: [] };
  const invalid = [];
  for (const [key, validate] of Object.entries(PREFERENCE_RULES)) {
    if (Object.hasOwn(raw, key) && validate(raw[key]) === undefined) invalid.push(key);
  }
  const unknown = Object.keys(raw).filter((key) => !Object.hasOwn(PREFERENCE_RULES, key)).sort();
  return { invalid: invalid.sort(), unknown };
}

/**
 * Reset scope for the settings surface: only preferences are replaced, and the
 * language plus the machine time zone are kept so the app stays readable and
 * events keep resolving in the same zone.
 */
export function resetPreferences(current = {}) {
  const normalized = normalizePreferences(current);
  return defaultPreferences({
    uiLocale: normalized.uiLocale,
    timeZoneId: normalized.timeZoneId,
    // A saved profile is authored content, not a toggle: a settings reset
    // restores the look but never deletes the user's own list.  The applied
    // profile id returns to the documented default with the rest of the look.
    profiles: normalized.profiles
  });
}

export function createDefaultData(overrides = {}) {
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    preferences: defaultPreferences(overrides.preferences),
    calendars: [
      { id: 'personal', nameFa: 'تقویم من', nameEn: 'My calendar', color: '#5b8cff', visible: true, readonly: false }
    ],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    events: [],
    tasks: [],
    // Additive, optional section of the v3 document (see docs/INBOX_FA.md):
    // a document without it normalises to an empty list, so no migration and
    // no schema version bump is needed.
    inbox: [],
    // Pre-trade plans (P6-02): additive and optional like the inbox, so a
    // document written before it existed loads with an empty list.
    trades: [],
    // Focus sessions (P5-05): the daily target, the closed sessions and the one
    // open session.  Additive and optional like the inbox, so v3 stays v3.
    focus: createFocusDocument(),
    notes: {},
    holidays: { userOverrides: {}, disabledDatasets: [] },
    meta: { createdAt: now, updatedAt: now }
  };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// A reminder list is optional on older records, so an absent key is valid; a
// present one must be an array of offsets the editor and the schedule can read.
function isReminderList(value) {
  if (value == null) return true;
  if (!Array.isArray(value)) return false;
  return value.every((reminder) => reminder && Number.isFinite(reminder.minutesBefore));
}

function legacyEventId(key, index) {
  return `legacy_${key.replace(/\//g, '-')}_${index}`;
}

function legacyTitle(item) {
  if (typeof item === 'string') return item;
  if (isObject(item)) return String(item.t ?? item.title ?? '').trim();
  return '';
}

export function migrateV2ToV3(input, context = {}) {
  if (!isObject(input)) throw new TypeError('Legacy data root must be an object');
  const now = context.now || new Date().toISOString();
  const prefs = isObject(input.prefs) ? input.prefs : {};
  const base = createDefaultData({
    preferences: {
      theme: prefs.theme === 'light' ? 'light' : 'dark',
      numberingSystem: prefs.fa_digits === false ? 'latn' : 'arabext',
      ...(isValidTimeZone(prefs.timeZoneId) ? { timeZoneId: prefs.timeZoneId } : {})
    }
  });
  // This step produces a v3 document by definition; `upgradeData` chains the
  // v3-to-v4 step after it, so the chain stays auditable one version at a time.
  base.schemaVersion = 3;
  base.meta = {
    ...base.meta,
    createdAt: input.updated || now,
    updatedAt: now,
    migratedFrom: 2,
    migratedAt: now
  };

  const notes = {};
  if (isObject(input.notes)) {
    for (const [key, value] of Object.entries(input.notes)) {
      if (typeof value === 'string') notes[key] = value;
      else if (value != null) notes[key] = String(value);
    }
  }
  base.notes = notes;

  const events = [];
  const unparsed = [];
  if (isObject(input.events)) {
    for (const [key, list] of Object.entries(input.events)) {
      let date;
      try {
        const parts = parseJalaliDateKey(key);
        date = jalaliToISO(parts.jy, parts.jm, parts.jd);
      } catch {
        unparsed.push({ key, reason: 'invalid-date' });
        continue;
      }
      const items = Array.isArray(list) ? list : [list];
      items.forEach((item, index) => {
        const title = legacyTitle(item);
        if (!title) {
          unparsed.push({ key, index, reason: 'empty-title' });
          return;
        }
        try {
          const event = normalizeEvent({
            id: legacyEventId(key, index),
            uid: `${legacyEventId(key, index)}@shavin.legacy`,
            title,
            allDay: true,
            start: { date, tz: base.preferences.timeZoneId },
            durationMinutes: 1440,
            category: 'personal',
            createdAt: input.updated || now
          });
          events.push(event);
        } catch (error) {
          unparsed.push({ key, index, reason: String(error.message || error) });
        }
      });
    }
  }
  base.events = events;
  if (unparsed.length) base.meta.unparsedLegacyEvents = unparsed;
  base.meta.legacyCounts = { notes: Object.keys(notes).length, events: events.length, skipped: unparsed.length };
  return base;
}

/**
 * The one entry point for every document this build reads.  It detects the
 * stored version, refuses to rewrite a newer one (read-only), and then runs the
 * ordered migration chain one version at a time.  Each step is pure: the caller
 * still holds the untouched source object, so a failed or interrupted step can
 * never leave the document half-migrated.
 */
export function upgradeData(input, context = {}) {
  if (!isObject(input)) throw new TypeError('Calendar data must be a JSON object');
  // The host merges the shard set before it sends the payload, so a `shards`
  // key here is stray; it is host metadata, never a document section.
  if (Object.prototype.hasOwnProperty.call(input, 'shards')) input = stripShardManifest(input);
  const version = detectSchemaVersion(input);
  if (version > SCHEMA_VERSION) return normalizeFutureSchema(input, version, context);
  // One report is shared by the normaliser and the step: a field name that the
  // normaliser does not keep has to be observed on the raw record, which only
  // the first pass still sees.
  const report = createMigrationReport();
  const base = version >= 3
    ? normalizeV3(input, { ...context, report })
    : migrateV2ToV3(input, context);
  return migrateV4ToV5(migrateV3ToV4(base, { ...context, report }));
}

/**
 * v4 -> v5 (SHV-07, ADR-016).  The document shape does not change: `events`
 * and `trades` stay inline arrays in the logical document and the host owns the
 * physical shard set.  The step is a version bump only, so it adds no ledger
 * entry (nothing in the document moved) and a second run changes no byte.
 */
export function migrateV4ToV5(input) {
  if (!isObject(input)) throw new TypeError('Calendar data must be a JSON object');
  if (detectSchemaVersion(input) > SCHEMA_VERSION) return input;
  const data = { ...input, schemaVersion: SCHEMA_VERSION };
  if (!Array.isArray(data.events)) data.events = [];
  if (!Array.isArray(data.trades)) data.trades = [];
  return data;
}

/**
 * A sharded document is the host's core document: a `shards` manifest that
 * points every event/trade record at one year shard.  The page never receives
 * one (the host merges the set before the bridge), but the shape is recognised
 * so a stray payload is stripped instead of being written back as data.
 */
export function isShardedDocument(data) {
  if (!isObject(data)) return false;
  const manifest = data.shards;
  if (!isObject(manifest)) return false;
  if (manifest.format !== SHARD_MANIFEST_FORMAT || manifest.version !== SHARD_MANIFEST_VERSION) return false;
  if (!Array.isArray(manifest.files)) return false;
  return manifest.files.every((file) => isObject(file) &&
    (file.collection === 'events' || file.collection === 'trades') &&
    Number.isInteger(file.year) && file.year >= 1 && file.year <= 9999 &&
    typeof file.path === 'string' && SHARD_PATH_PATTERN.test(file.path));
}

/** A logical copy of a core document: the host-owned `shards` key is removed. */
export function stripShardManifest(data) {
  if (!isObject(data) || !Object.prototype.hasOwnProperty.call(data, 'shards')) return data;
  const { shards, ...rest } = data;
  return rest;
}

/**
 * v3 -> v4 (ADR-014).  The step is a fixed point: a document that already
 * carries the `v3-to-v4` ledger entry is returned with the same records, the
 * same ledger entry (same `at`, never re-dated) and the same preserved unknown
 * keys, so a second run cannot change the document.  It never mutates `input`.
 */
export function migrateV3ToV4(input, context = {}) {
  if (!isObject(input)) throw new TypeError('Calendar data must be a JSON object');
  const now = context.now || new Date().toISOString();
  const report = context.report || createMigrationReport();
  const data = normalizeV3(input, { ...context, report });
  data.schemaVersion = 4;

  const ledger = normalizeMigrationLedger(data.meta?.schemaMigrations);
  // A document that arrived through the v2 migration keeps that history in the
  // same ledger, so the chain is readable from the document alone.
  const migratedFrom = Number(data.meta?.migratedFrom);
  if (Number.isFinite(migratedFrom) && migratedFrom < 3 && !ledger.some((entry) => entry.key === V2_TO_V3_MIGRATION)) {
    ledger.push({
      key: V2_TO_V3_MIGRATION,
      from: migratedFrom,
      to: 3,
      at: now,
      backup: data.meta?.migrationBackedUp === true ? MIGRATION_BACKUP_VERIFIED : MIGRATION_BACKUP_PENDING,
      unknownTopLevelKeys: [],
      unknownRecordKeys: emptyRecordKeyReport()
    });
  }
  const existing = ledger.find((entry) => entry.key === V3_TO_V4_MIGRATION);
  const entry = existing ?? {
    key: V3_TO_V4_MIGRATION,
    from: 3,
    to: 4,
    at: now,
    backup: MIGRATION_BACKUP_PENDING,
    unknownTopLevelKeys: [],
    unknownRecordKeys: emptyRecordKeyReport()
  };
  // The report is a union, so a key added to the file after the migration is
  // still reported; an unchanged document produces the identical entry.
  entry.unknownTopLevelKeys = mergeReportedKeys(entry.unknownTopLevelKeys, report.unknownTopLevelKeys);
  entry.unknownRecordKeys = mergeRecordKeyReport(entry.unknownRecordKeys, report.unknownRecordKeys);
  if (!existing) ledger.push(entry);

  data.meta = { ...data.meta, schemaMigrations: ledger };
  return data;
}

function emptyRecordKeyReport() {
  return Object.fromEntries(MIGRATION_REPORTED_COLLECTIONS.map((kind) => [kind, []]));
}

function createMigrationReport() {
  return {
    unknownTopLevelKeys: new Set(),
    unknownRecordKeys: Object.fromEntries(MIGRATION_REPORTED_COLLECTIONS.map((kind) => [kind, new Set()]))
  };
}

function mergeReportedKeys(existing, incoming) {
  const merged = new Set(Array.isArray(existing) ? existing.map(String) : []);
  for (const key of incoming) merged.add(String(key));
  return [...merged].sort().slice(0, MIGRATION_REPORT_KEYS_MAX);
}

function mergeRecordKeyReport(existing, incoming) {
  const base = isObject(existing) ? existing : {};
  const result = {};
  for (const kind of MIGRATION_REPORTED_COLLECTIONS) {
    result[kind] = mergeReportedKeys(base[kind], incoming[kind] ?? []);
  }
  return result;
}

/** Field names a record carries that the normaliser does not keep (names only). */
function collectUnknownRecordKeys(raw, normalized, kind, report) {
  if (!report || !isObject(raw) || !isObject(normalized)) return;
  for (const key of Object.keys(raw)) {
    if (!Object.hasOwn(normalized, key)) report.unknownRecordKeys[kind]?.add(key);
  }
}

function normalizeMigrationLedger(raw) {
  if (!Array.isArray(raw)) return [];
  const ledger = [];
  const seen = new Set();
  for (const entry of raw) {
    if (!isObject(entry) || typeof entry.key !== 'string' || !entry.key) continue;
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    ledger.push({
      key: entry.key,
      from: Number.isFinite(entry.from) ? entry.from : null,
      to: Number.isFinite(entry.to) ? entry.to : null,
      at: typeof entry.at === 'string' ? entry.at : null,
      backup: entry.backup === MIGRATION_BACKUP_VERIFIED ? MIGRATION_BACKUP_VERIFIED : MIGRATION_BACKUP_PENDING,
      unknownTopLevelKeys: mergeReportedKeys(entry.unknownTopLevelKeys, []),
      unknownRecordKeys: mergeRecordKeyReport(entry.unknownRecordKeys, emptyRecordKeyReport())
    });
  }
  return ledger;
}

/**
 * True while a migration of this document has no verified backup yet.  The UI
 * sends that first write with `reason='migration'`, which makes the host create
 * the `pre-migration` copy and compare its SHA-256 with the source before the
 * document is replaced (ADR-003, DAT-04).
 */
export function hasPendingMigrationBackup(data) {
  const ledger = normalizeMigrationLedger(data?.meta?.schemaMigrations);
  if (ledger.some((entry) => entry.backup !== MIGRATION_BACKUP_VERIFIED)) return true;
  // A document migrated from v2 by an older build carries only the boolean.
  return Boolean(data?.meta?.migratedFrom && data?.meta?.migrationBackedUp !== true);
}

/**
 * Marks every ledger entry as backed up once the host confirmed the migration
 * save.  Idempotent: an already confirmed document is returned unchanged (the
 * same object), so a duplicate confirmation cannot schedule another write.
 */
export function confirmMigrationBackup(data) {
  if (!isObject(data)) return data;
  const meta = isObject(data.meta) ? data.meta : {};
  const ledger = normalizeMigrationLedger(meta.schemaMigrations);
  const confirmed = ledger.every((entry) => entry.backup === MIGRATION_BACKUP_VERIFIED);
  if (confirmed && meta.migrationBackedUp === true) return data;
  return {
    ...data,
    meta: {
      ...meta,
      migrationBackedUp: true,
      ...(ledger.length
        ? { schemaMigrations: ledger.map((entry) => ({ ...entry, backup: MIGRATION_BACKUP_VERIFIED })) }
        : {})
    }
  };
}

// A v3 document whose schemaVersion is missing or unreadable must not be sent
// through the v2 migration: that path only understands date-keyed event maps
// and would drop every event.  The v3 field names decide.
function looksLikeV3(input) {
  return isObject(input.preferences) ||
    Array.isArray(input.events) ||
    Array.isArray(input.calendars) ||
    Array.isArray(input.tasks);
}

function detectSchemaVersion(input) {
  const raw = input.schemaVersion ?? input.version;
  if (raw === undefined || raw === null) return looksLikeV3(input) ? SCHEMA_VERSION : 2;
  const version = Number(raw);
  if (!Number.isFinite(version)) return looksLikeV3(input) ? SCHEMA_VERSION : 2;
  return version;
}

function normalizeV3(input, context = {}) {
  const now = context.now || new Date().toISOString();
  const report = context.report || null;
  const data = createDefaultData();
  data.schemaVersion = SCHEMA_VERSION;
  data.appVersion = input.appVersion || APP_VERSION;
  data.preferences = normalizePreferences(input.preferences);
  if (Array.isArray(input.calendars) && input.calendars.length) data.calendars = input.calendars.slice(0, 20);
  if (Array.isArray(input.categories) && input.categories.length) data.categories = input.categories.slice(0, 50);
  data.notes = isObject(input.notes) ? { ...input.notes } : {};
  data.events = [];
  const invalidEvents = [];
  if (Array.isArray(input.events)) {
    const ids = new Set();
    for (const raw of input.events) {
      try {
        const event = normalizeEvent(raw, { defaultTimeZone: data.preferences.timeZoneId, now });
        if (ids.has(event.id)) event.id = generateId('evt');
        ids.add(event.id);
        collectUnknownRecordKeys(raw, event, 'events', report);
        data.events.push(event);
      } catch (error) {
        // Keep the raw record for diagnostics instead of deleting user data.
        invalidEvents.push({ raw, reason: String(error?.message || error) });
      }
    }
  }
  data.tasks = [];
  const invalidTasks = [];
  if (Array.isArray(input.tasks)) {
    for (const raw of input.tasks) {
      try {
        const task = normalizeTask(raw, { now });
        collectUnknownRecordKeys(raw, task, 'tasks', report);
        data.tasks.push(task);
      } catch (error) {
        // A record the model cannot read is quarantined with its raw form, so
        // it is never dropped without a trace.
        invalidTasks.push({ raw, reason: String(error?.message || error) });
      }
    }
  }
  // Inbox items are validated one by one, like events: a damaged item is moved
  // to `meta.invalidInboxItems` with its raw record instead of being deleted,
  // and the cap keeps the document inside its size budget.
  data.inbox = [];
  const invalidInbox = [];
  if (Array.isArray(input.inbox)) {
    const ids = new Set();
    for (const raw of input.inbox) {
      if (data.inbox.length >= INBOX_MAX_ITEMS) {
        invalidInbox.push({ raw, reason: 'inbox-over-limit' });
        continue;
      }
      try {
        const item = normalizeInboxItem(raw);
        if (ids.has(item.id)) item.id = generateId('inbox');
        ids.add(item.id);
        collectUnknownRecordKeys(raw, item, 'inbox', report);
        data.inbox.push(item);
      } catch (error) {
        invalidInbox.push({ raw, reason: String(error?.message || error) });
      }
    }
  }
  // Pre-trade plans follow the same rule: one damaged entry is quarantined in
  // `meta.invalidTradeEntries` and the rest of the list still opens.
  data.trades = [];
  const invalidTrades = [];
  if (Array.isArray(input.trades)) {
    const ids = new Set();
    for (const raw of input.trades) {
      if (data.trades.length >= TRADE_ENTRIES_MAX) {
        invalidTrades.push({ raw, reason: 'trade-over-limit' });
        continue;
      }
      try {
        const entry = normalizeTradeEntry(raw);
        if (ids.has(entry.id)) entry.id = generateId('trade');
        ids.add(entry.id);
        collectUnknownRecordKeys(raw, entry, 'trades', report);
        data.trades.push(entry);
      } catch (error) {
        invalidTrades.push({ raw, reason: String(error?.message || error) });
      }
    }
  }
  data.holidays = isObject(input.holidays) ? { ...input.holidays } : { userOverrides: {}, disabledDatasets: [] };
  // Focus sessions are normalised entry by entry; a damaged session is kept in
  // `meta.invalidFocusSessions` for diagnostics instead of blocking startup.
  const focusResult = normalizeFocusDocument(input.focus);
  data.focus = focusResult.focus;
  data.meta = { ...createDefaultData().meta, ...(isObject(input.meta) ? input.meta : {}), updatedAt: now };
  // Reminder action state is runtime state, not a record field: a damaged map
  // is repaired entry by entry instead of blocking startup, and the reminder
  // simply fires from its own schedule again.
  if (isObject(input.meta) && Object.hasOwn(input.meta, 'reminderActions')) {
    data.meta.reminderActions = normalizeReminderActionState(input.meta.reminderActions);
  }
  if (invalidEvents.length) data.meta.invalidEvents = invalidEvents;
  if (invalidTasks.length) data.meta.invalidTasks = invalidTasks;
  if (invalidInbox.length) data.meta.invalidInboxItems = invalidInbox;
  if (invalidTrades.length) data.meta.invalidTradeEntries = invalidTrades;
  if (focusResult.invalid.length) data.meta.invalidFocusSessions = focusResult.invalid;
  const issues = describePreferenceIssues(input.preferences);
  if (issues.invalid.length || issues.unknown.length) data.meta.preferenceIssues = issues;
  // A top-level key this build does not recognise is still the user's data:
  // it is carried through verbatim and its name is reported in the migration
  // ledger instead of being dropped by the normaliser (ADR-014).
  for (const [key, value] of Object.entries(input)) {
    if (DOCUMENT_KEYS.includes(key) || Object.hasOwn(data, key)) continue;
    data[key] = value;
    if (report) report.unknownTopLevelKeys.add(key);
  }
  return data;
}

// A document written by a newer build is rendered read-only: its preferences
// are normalised for display, but nothing is written back, because rewriting it
// as v3 would drop fields this build does not know about.  Preserving the file
// needs a real forward migration, which is out of scope here.
function normalizeFutureSchema(input, version, context = {}) {
  const data = normalizeV3(input, context);
  data.meta = { ...data.meta, futureSchemaVersion: version, readOnlyReason: 'future-schema' };
  return data;
}

// A shared reference resolves inside the same document: an event or task id, or
// the Jalali day key of a note.  A day exists even when its note is still empty,
// so a valid day key is a resolvable note target.
function tradeLinkTargetExists(data, link) {
  if (link?.kind === 'event') return data.events.some((event) => event?.id === link.id);
  if (link?.kind === 'task') return data.tasks.some((task) => task?.id === link.id);
  if (link?.kind === 'note') {
    try {
      const { jy, jm, jd } = parseJalaliDateKey(link.id);
      return isValidISO(jalaliToISO(jy, jm, jd));
    } catch {
      return false;
    }
  }
  return false;
}

export function validateData(data) {
  const errors = [];
  const warnings = [];
  if (!isObject(data)) return { ok: false, errors: ['root'], warnings };
  if (data.schemaVersion !== SCHEMA_VERSION) errors.push(`schemaVersion:${data.schemaVersion}`);
  if (!isObject(data.preferences)) errors.push('preferences');
  else {
    if (!isValidTimeZone(data.preferences.timeZoneId)) errors.push('preferences.timeZoneId');
    if (!['jalali', 'gregorian', 'hijri'].includes(data.preferences.primaryCalendar)) errors.push('preferences.primaryCalendar');
    if (!['fa', 'en'].includes(data.preferences.uiLocale)) warnings.push('preferences.uiLocale');
  }
  if (!Array.isArray(data.events)) errors.push('events');
  if (!Array.isArray(data.tasks)) errors.push('tasks');
  if (!Array.isArray(data.inbox)) errors.push('inbox');
  // Focus is optional and repaired on load; only a structurally broken section
  // is an error, so an older document without the key stays valid.
  if (data.focus !== undefined) {
    if (!isObject(data.focus)) errors.push('focus');
    else {
      if (!Array.isArray(data.focus.sessions)) errors.push('focus.sessions');
      if (data.focus.active != null && !isObject(data.focus.active)) errors.push('focus.active');
    }
  }
  if (!isObject(data.notes)) errors.push('notes');
  // The reminder action map is repaired on load; a damaged one is reported and
  // never blocks the document from opening.
  if (data.meta?.reminderActions != null && !isObject(data.meta.reminderActions)) warnings.push('meta.reminderActions');
  // The migration ledger is history, not user content: an entry the page cannot
  // read is repaired on load, but a writer must never persist one.
  if (data.meta?.schemaMigrations != null) {
    if (!Array.isArray(data.meta.schemaMigrations)) errors.push('meta.schemaMigrations');
    else {
      data.meta.schemaMigrations.forEach((entry, index) => {
        if (!isObject(entry) || typeof entry.key !== 'string' || !entry.key ||
            !Number.isFinite(entry.from) || !Number.isFinite(entry.to)) {
          errors.push(`meta.schemaMigrations[${index}]`);
        }
      });
    }
  }
  if (Array.isArray(data.events)) {
    const ids = new Set();
    data.events.forEach((event, index) => {
      if (!event?.id) errors.push(`events[${index}].id`);
      else if (ids.has(event.id)) warnings.push(`duplicate-id:${event.id}`);
      else ids.add(event.id);
      if (!event?.start?.date || !isValidISO(event.start.date)) errors.push(`events[${index}].start.date`);
      if (!event?.allDay && !/^([01]\d|2[0-3]):[0-5]\d$/.test(event?.start?.time || '')) errors.push(`events[${index}].start.time`);
      if (!isValidTimeZone(event?.start?.tz || 'UTC')) errors.push(`events[${index}].start.tz`);
      errors.push(...attachmentListErrors(event?.attachments, `events[${index}].attachments`));
      if (!isReminderList(event?.reminders)) errors.push(`events[${index}].reminders`);
      // Reversible deletion is one optional timestamp; a stored record that
      // carries another value is a writer bug, not a state the page can render.
      if (event?.deletedAt != null && !isDeletionTimestamp(event.deletedAt)) errors.push(`events[${index}].deletedAt`);
    });
  }
  // A stored task must keep its lifecycle consistent: an unknown status or a
  // completion timestamp that disagrees with the status is a document error,
  // not something the writer may persist and fix up later.
  if (Array.isArray(data.tasks)) {
    data.tasks.forEach((task, index) => {
      if (!task?.id) errors.push(`tasks[${index}].id`);
      if (task?.status != null && !TASK_STATUSES.includes(task.status)) errors.push(`tasks[${index}].status`);
      const status = taskStatus(task);
      if ((status === 'done') !== Boolean(task?.completedAt)) errors.push(`tasks[${index}].completedAt`);
      if (task?.done != null && Boolean(task.done) !== (status === 'done')) errors.push(`tasks[${index}].done`);
      if (task?.dependsOn != null && (!Array.isArray(task.dependsOn) || task.dependsOn.some((id) => typeof id !== 'string' || !id))) {
        errors.push(`tasks[${index}].dependsOn`);
      }
      if (task?.waitingReason != null && typeof task.waitingReason !== 'string') errors.push(`tasks[${index}].waitingReason`);
      if (task?.dueHistory != null && !Array.isArray(task.dueHistory)) errors.push(`tasks[${index}].dueHistory`);
      if (!isReminderList(task?.reminders)) errors.push(`tasks[${index}].reminders`);
      errors.push(...attachmentListErrors(task?.attachments, `tasks[${index}].attachments`));
      if (task?.deletedAt != null && !isDeletionTimestamp(task.deletedAt)) errors.push(`tasks[${index}].deletedAt`);
    });
    // A cycle or a reference to a task that is not in the document is a fact
    // about the stored data, not a reason to refuse the document: it is
    // reported as a warning so the user can fix the edge, and the task list
    // still opens.  Only malformed fields are errors (they cannot be rendered).
    const graph = validateTaskDependencyGraph(data.tasks);
    for (const cycle of graph.cycles) warnings.push(`task-cycle:${cycle.join('>')}`);
    for (const missing of graph.missing) warnings.push(`task-dependency-missing:${missing.taskId}:${missing.dependencyId}`);
    for (const id of graph.selfReferences) warnings.push(`task-dependency-self:${id}`);
  }
  // Inbox items carry the same optional attachment list; the container itself
  // is already checked above.
  if (Array.isArray(data.inbox)) {
    data.inbox.forEach((item, index) => {
      errors.push(...attachmentListErrors(item?.attachments, `inbox[${index}].attachments`));
    });
  }
  // A trade entry is optional as a section but strict as a record: the writer
  // must never persist a plan the page cannot render.  A damaged stored entry
  // was already quarantined on load, so anything left here is a writer bug.
  if (data.trades !== undefined) {
    if (!Array.isArray(data.trades)) errors.push('trades');
    else {
      data.trades.forEach((entry, index) => {
        if (!entry?.id) errors.push(`trades[${index}].id`);
        if (!TRADE_STATES.includes(entry?.state)) errors.push(`trades[${index}].state`);
        if (!isValidISO(entry?.date)) errors.push(`trades[${index}].date`);
        if (!Array.isArray(entry?.requiredFields)) errors.push(`trades[${index}].requiredFields`);
        if (!Array.isArray(entry?.checklist)) errors.push(`trades[${index}].checklist`);
        if (!isObject(entry?.plannedRisk) || !TRADE_RISK_MODES.includes(entry.plannedRisk.mode)) {
          errors.push(`trades[${index}].plannedRisk`);
        }
        if (entry?.deletedAt != null && !isDeletionTimestamp(entry.deletedAt)) errors.push(`trades[${index}].deletedAt`);
        if ((entry?.state === 'approved' || entry?.state === 'skipped') && typeof entry?.planDecidedAt !== 'string') {
          errors.push(`trades[${index}].planDecidedAt`);
        }
        // The post-trade part is additive and optional; when present it must be
        // one the page can render, including its attachment references.
        errors.push(...tradePostTradeErrors(entry?.postTrade, `trades[${index}].postTrade`));
        // The template snapshot and its rule review are part of the record's
        // history: an unreadable snapshot or a review of an unknown rule is a
        // writer bug, not something the page can display.
        errors.push(...tradeRuleErrors(entry, `trades[${index}]`));
        // A shared reference is structural only; whether the target still
        // exists is reported below as a warning, so a deleted event never
        // blocks the document from opening.
        errors.push(...tradeLinkErrors(entry, `trades[${index}]`));
      });
      for (const entry of data.trades) {
        for (const link of Array.isArray(entry?.links) ? entry.links : []) {
          if (!tradeLinkTargetExists(data, link)) {
            warnings.push(`trade-link-missing:${entry?.id}:${link.kind}:${link.id}`);
          }
        }
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function serializeData(data) {
  const validation = validateData(data);
  if (!validation.ok) throw new Error(`Refusing to serialise invalid data: ${validation.errors.join(', ')}`);
  const json = JSON.stringify(data, null, 2);
  if (utf8ByteLength(json) > MAX_CANONICAL_BYTES) throw new Error(LIMIT_MESSAGE.canonical);
  return json;
}

export function parseDataJson(text) {
  if (typeof text !== 'string') throw new TypeError('Data must be text');
  // Raw legacy text is allowed to be larger than the canonical cap; the
  // normalised document must still fit the canonical cap.
  assertWithinRawImportLimit(text);
  const parsed = JSON.parse(text);
  const upgraded = upgradeData(parsed);
  assertWithinCanonicalLimit(upgraded);
  return upgraded;
}

export function exportDocument(data) {
  assertWithinCanonicalLimit(data);
  const json = JSON.stringify({ format: 'shavin-calendar', exportedAt: new Date().toISOString(), data }, null, 2);
  if (utf8ByteLength(json) > MAX_EXPORT_BYTES) throw new Error(LIMIT_MESSAGE.export);
  return json;
}

// An imported file is untrusted input, so its core containers must already
// have their documented type before `upgradeData` normalizes records.  Without
// this check a file whose `events` is a string would be silently accepted as an
// empty calendar, and confirming the import would replace the live document
// with nothing (P8-04 / AC-3).  Mirrors DataShapeValidator on the host.
function assertImportableShape(input) {
  if (!isObject(input)) throw new TypeError('Calendar data must be a JSON object');
  if (input.schemaVersion !== undefined && typeof input.schemaVersion !== 'number')
    throw new TypeError('Calendar schemaVersion must be a number');
  if (input.notes !== undefined && !isObject(input.notes)) throw new TypeError('Calendar data notes must be an object');
  if (input.events !== undefined && !isObject(input.events) && !Array.isArray(input.events))
    throw new TypeError('Calendar data events must be an object or array');
  if (input.tasks !== undefined && !Array.isArray(input.tasks)) throw new TypeError('Calendar tasks must be an array');
  if (input.inbox !== undefined && !Array.isArray(input.inbox)) throw new TypeError('Calendar inbox must be an array');
  if (input.trades !== undefined && !Array.isArray(input.trades)) throw new TypeError('Calendar trades must be an array');
  if (input.focus !== undefined && !isObject(input.focus)) throw new TypeError('Calendar focus must be an object');
}

export function importDocument(text, strategy = 'skip') {
  if (typeof text !== 'string') throw new TypeError('Data must be text');
  assertWithinRawImportLimit(text);
  const parsed = JSON.parse(text);
  const incoming = parsed.data || parsed;
  assertImportableShape(incoming);
  const upgraded = upgradeData(incoming);
  assertWithinCanonicalLimit(upgraded);
  return { data: upgraded, strategy };
}

export function mergeEvents(target, incoming, strategy = 'skip') {
  // Import is a transaction: all mutations happen on a detached candidate.
  // If normalization or any later step throws, the caller's live state is untouched.
  const candidate = JSON.parse(JSON.stringify(target));
  const byUid = new Map(candidate.events.map((event) => [event.uid, event]));
  let added = 0;
  let skipped = 0;
  let replaced = 0;
  for (const event of incoming.events || []) {
    const existing = byUid.get(event.uid);
    if (!existing) {
      const importedEvent = JSON.parse(JSON.stringify(event));
      candidate.events.push(importedEvent);
      byUid.set(importedEvent.uid, importedEvent);
      added += 1;
    } else if (strategy === 'replace') {
      Object.assign(existing, event);
      replaced += 1;
    } else if (strategy === 'duplicate') {
      const copy = normalizeEvent({ ...event, id: generateId('evt'), uid: `${generateId('uid')}@shavin.import` });
      candidate.events.push(copy);
      added += 1;
    } else {
      skipped += 1;
    }
  }
  for (const task of incoming.tasks || []) {
    if (!candidate.tasks.some((t) => t.id === task.id)) candidate.tasks.push(task);
  }
  for (const [key, value] of Object.entries(incoming.notes || {})) {
    if (!(key in candidate.notes)) candidate.notes[key] = value;
  }
  // Inbox items are merged by their stable id, so importing the same export
  // twice cannot duplicate a capture, and an existing item is never rewritten.
  if (!Array.isArray(candidate.inbox)) candidate.inbox = [];
  const rejectedInbox = [];
  for (const raw of incoming.inbox || []) {
    if (candidate.inbox.length >= INBOX_MAX_ITEMS) {
      rejectedInbox.push({ raw, reason: 'inbox-over-limit' });
      continue;
    }
    let item;
    try {
      item = normalizeInboxItem(raw);
    } catch (error) {
      rejectedInbox.push({ raw, reason: String(error?.message || error) });
      continue;
    }
    if (!candidate.inbox.some((existing) => existing.id === item.id)) candidate.inbox.push(item);
  }
  if (rejectedInbox.length) {
    candidate.meta = {
      ...(candidate.meta || {}),
      invalidInboxItems: [...(candidate.meta?.invalidInboxItems || []), ...rejectedInbox]
    };
  }
  // A pre-trade plan is merged by its stable id, so importing the same export
  // twice cannot duplicate a plan and an existing plan is never rewritten.
  if (!Array.isArray(candidate.trades)) candidate.trades = [];
  const rejectedTrades = [];
  for (const raw of incoming.trades || []) {
    if (candidate.trades.length >= TRADE_ENTRIES_MAX) {
      rejectedTrades.push({ raw, reason: 'trade-over-limit' });
      continue;
    }
    let entry;
    try {
      entry = normalizeTradeEntry(raw);
    } catch (error) {
      rejectedTrades.push({ raw, reason: String(error?.message || error) });
      continue;
    }
    if (!candidate.trades.some((existing) => existing.id === entry.id)) candidate.trades.push(entry);
  }
  if (rejectedTrades.length) {
    candidate.meta = {
      ...(candidate.meta || {}),
      invalidTradeEntries: [...(candidate.meta?.invalidTradeEntries || []), ...rejectedTrades]
    };
  }
  candidate.meta = { ...(candidate.meta || {}), updatedAt: new Date().toISOString() };
  const validation = validateData(candidate);
  if (!validation.ok) throw new Error(`Imported calendar data is invalid: ${validation.errors.join(', ')}`);
  // A merge that pushes the document past the canonical cap would leave the UI
  // with data that can never be saved, so it fails before publishing.
  assertWithinCanonicalLimit(candidate);

  // Publish the fully validated candidate in one synchronous commit step.
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, candidate);
  return { added, skipped, replaced };
}
