// User-selectable daily storage (P2).  Pure: no DOM, no bridge, no file system.
//
// The daily store is the one authoritative home of the user's daily notes and
// of the files attached to a day: one folder per date, named with the stable
// Gregorian ISO date (`yyyy-MM-dd`), holding `DailyNote.txt`, optional
// `meta.json` and the day's attachments.  The native host owns every write
// (`src/ShavinCalendar.Core/DailyStorageService.cs`); this module owns the
// contract both sides share and the UI state that must be right even when the
// host cannot be reached.
//
// The rules mirrored by the host are compared by `tests-js/daily-storage.test.js`:
// never create a folder for an opened or viewed day, never leave an empty
// folder behind, never overwrite an existing user file, and never report a
// save as successful when it did not happen.
import { isValidISO } from './civil.js';

export const DAILY_NOTE_FILE = 'DailyNote.txt';
export const DAILY_META_FILE = 'meta.json';
export const DAILY_SETTINGS_FILE = 'daily-storage.json';
export const DAILY_DEFAULT_FOLDER = 'Shavin-Daily';
export const DAILY_FOLDER_FORMAT = 'yyyy-MM-dd';
export const DAILY_META_FORMAT = 'shavin-daily-day';
export const DAILY_META_VERSION = 1;
export const DAILY_SETTINGS_VERSION = 1;
// Empty-folder retention policy (documented in docs/DAILY_STORAGE_FA.md):
// deleting the last saved item removes the day's files and the folder itself
// only when nothing else (an attachment) is left in it.
export const DAILY_EMPTY_FOLDER_POLICY = 'delete-when-empty';
export const DAILY_TEMP_SUFFIX = '.tmp';
export const DAILY_LEGACY_IMPORT_MARKER = '.legacy-import';
export const DAILY_ROOT_MAX_LENGTH = 240;
export const DAILY_FILE_NAME_MAX = 120;
export const DAILY_NOTE_MAX_BYTES = 5 * 1024 * 1024;
export const DAILY_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const DAILY_ATTACHMENTS_MAX_PER_DAY = 50;

// One code per refused root or failed save.  The host answers with the same
// codes, so the UI always has a localized explanation for what happened.
export const DAILY_ROOT_ERRORS = Object.freeze([
  'empty', 'too-long', 'invalid-character', 'drive-relative', 'not-absolute', 'traversal',
  'reserved-name', 'install-dir', 'drive-unavailable', 'does-not-exist', 'not-a-directory',
  'create-failed', 'not-writable', 'read-back-failed', 'settings-unreadable', 'empty-root'
]);

export const DAILY_SAVE_ERRORS = Object.freeze([
  'invalid-date', 'root-missing', 'drive-unavailable', 'too-large', 'write-failed',
  'verify-failed', 'delete-failed', 'unsupported'
]);

const ROOT_ERROR_KEYS = Object.freeze({
  empty: 'dailyRootErrorEmpty',
  'too-long': 'dailyRootErrorTooLong',
  'invalid-character': 'dailyRootErrorInvalidCharacter',
  'drive-relative': 'dailyRootErrorDriveRelative',
  'not-absolute': 'dailyRootErrorNotAbsolute',
  traversal: 'dailyRootErrorTraversal',
  'reserved-name': 'dailyRootErrorReservedName',
  'install-dir': 'dailyRootErrorInstallDir',
  'drive-unavailable': 'dailyRootErrorDriveUnavailable',
  'does-not-exist': 'dailyRootErrorDoesNotExist',
  'not-a-directory': 'dailyRootErrorNotADirectory',
  'create-failed': 'dailyRootErrorCreateFailed',
  'not-writable': 'dailyRootErrorNotWritable',
  'read-back-failed': 'dailyRootErrorNotWritable',
  'settings-unreadable': 'dailyRootErrorSettings',
  'empty-root': 'dailyRootErrorSettings'
});

const SAVE_ERROR_KEYS = Object.freeze({
  'invalid-date': 'dailySaveErrorInvalidDate',
  'root-missing': 'dailySaveErrorRootMissing',
  'drive-unavailable': 'dailySaveErrorDriveUnavailable',
  'too-large': 'dailySaveErrorTooLarge',
  'write-failed': 'dailySaveErrorWriteFailed',
  'verify-failed': 'dailySaveErrorWriteFailed',
  'delete-failed': 'dailySaveErrorWriteFailed',
  unsupported: 'dailySaveErrorUnsupported'
});

/** Localized message key for a refused root code, or the settings error. */
export function dailyRootErrorKey(code) {
  return ROOT_ERROR_KEYS[String(code ?? '')] || 'dailyRootErrorSettings';
}

/** Localized message key for a failed daily save code. */
export function dailySaveErrorKey(code) {
  return SAVE_ERROR_KEYS[String(code ?? '')] || 'dailySaveErrorWriteFailed';
}

/**
 * The one deterministic folder name of an ISO date, or `null` when the value is
 * not a real Gregorian date.  Nothing else is ever used as a folder name, so
 * one day can never produce two folders and two days can never share one.
 */
export function dayFolderName(iso) {
  const value = String(iso ?? '');
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return null;
  if (!isValidISO(value)) return null;
  return value;
}

/**
 * True when a selected root is plausible on any platform.  The host repeats
 * these checks before it accepts a path and then checks the volume and the
 * folder itself; the page only refuses what is obviously not a storage root so
 * the user gets an immediate answer.
 */
export function isPlausibleRoot(value) {
  const path = String(value ?? '').trim();
  if (!path) return false;
  if (path.length > DAILY_ROOT_MAX_LENGTH) return false;
  if (/[\u0000-\u001f]/.test(path)) return false;
  // Windows drive-relative (`F:Shavin-Daily`) resolves against that drive's
  // current directory, so it is never accepted as an absolute root.
  if (/^[A-Za-z]:(?![\\/])/.test(path)) return false;
  const windows = /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\/]+\\[^\\/]+/.test(path);
  const posix = path.startsWith('/') && !path.startsWith('//');
  if (!windows && !posix) return false;
  const segments = path.split(/[\\/]+/).slice(1);
  return !segments.some((segment) => segment === '..' || segment === '.');
}

/**
 * The daily-store state the two surfaces must agree on.
 *
 * Both the popup editor and the full-surface editor read and write one store,
 * so the visible note and the visible save state are derived from one place:
 * `note(iso)` returns the text that is authoritative for that day (unsaved
 * in-memory text first, then what the host confirmed), `saveState(iso)` reports
 * the last outcome of that day's own write, and `statusText()` describes the
 * store itself (location, problem, migration).
 *
 * Nothing here writes, creates a folder or schedules work: a folder only
 * appears when the host performs a real save of non-empty content.
 */
export function createDailyStore({ hostAvailable = false, root = '', codec = null } = {}) {
  // `hostAvailable` may be a function: the host's support for the folder store
  // is a capability that is discovered asynchronously after the page starts, so
  // the store has to be able to become available later without being rebuilt.
  const supported = typeof hostAvailable === 'function' ? () => hostAvailable() === true : () => hostAvailable === true;
  const confirmed = new Map();
  const drafts = new Map();
  const states = new Map();
  let state = {
    root: String(root ?? ''),
    isCustom: false,
    volumeAvailable: true,
    rootExists: false,
    writable: false,
    problem: null,
    checked: false
  };
  let migration = null;
  let lastError = null;
  const listeners = new Set();

  const notify = () => {
    for (const listener of listeners) {
      try { listener(); } catch { /* a listener must never break a save */ }
    }
  };

  const folder = (iso) => dayFolderName(iso);

  /** One day's authoritative note text.  Unconfirmed edits win over the store. */
  const note = (iso) => {
    const key = folder(iso);
    if (!key) return '';
    if (drafts.has(key)) return drafts.get(key);
    return confirmed.get(key) ?? '';
  };

  /**
   * Records the text the host confirmed for one day (a load, a successful save
   * or a migration).  A pending draft for the same day is kept: it is newer than
   * what came back, so it must not be silently replaced.
   */
  const setConfirmed = (iso, text) => {
    const key = folder(iso);
    if (!key) return;
    const value = String(text ?? '');
    if (value.length === 0) confirmed.delete(key);
    else confirmed.set(key, value);
    notify();
  };

  /** Seeds the store from the document's own notes map (before migration). */
  const setConfirmedMany = (entries) => {
    for (const [key, text] of Object.entries(entries || {})) setConfirmed(key, text);
  };

  /** A keystroke: memory only.  Nothing is written and no folder is created. */
  const draft = (iso, text) => {
    const key = folder(iso);
    if (!key) return;
    const value = String(text ?? '');
    if (value.length === 0) drafts.delete(key);
    else drafts.set(key, value);
    notify();
  };

  const discardDraft = (iso) => {
    const key = folder(iso);
    if (key) drafts.delete(key);
    notify();
  };

  /** Text waiting to be saved for a day, or `null` when nothing is pending. */
  const pendingText = (iso) => {
    const key = folder(iso);
    if (!key || !drafts.has(key)) return null;
    return drafts.get(key);
  };

  const pendingDays = () => [...drafts.keys()].sort();

  const setSaveState = (iso, outcome) => {
    const key = folder(iso);
    if (!key) return;
    states.set(key, { ...outcome, at: Date.now() });
    if (outcome?.ok === false) lastError = { iso: key, code: outcome.code || 'write-failed' };
    else if (outcome?.ok === true && lastError?.iso === key) lastError = null;
    notify();
  };

  /** The last outcome of this day's own write, or `idle`. */
  const saveState = (iso) => {
    const key = folder(iso);
    return (key && states.get(key)) || { phase: 'idle', ok: null, code: null };
  };

  /**
   * Saves one day's note through the host.  Blank text deletes the note and the
   * host applies the documented empty-folder policy.  A failure keeps the draft
   * in memory, records the code and returns `{ ok: false }`; it never clears
   * the draft and never reports success.
   */
  const flush = async (iso, { text = null } = {}) => {
    const key = folder(iso);
    if (!key) return { ok: false, code: 'invalid-date' };
    const value = text === null ? (drafts.get(key) ?? confirmed.get(key) ?? '') : String(text);
    if (!supported() || !codec?.saveNote) {
      setSaveState(key, { phase: 'failed', ok: false, code: 'unsupported' });
      return { ok: false, code: 'unsupported' };
    }
    setSaveState(key, { phase: 'saving', ok: null, code: null });
    let result;
    try {
      result = await codec.saveNote(key, value);
    } catch (error) {
      result = { ok: false, error: String(error?.message || error) };
    }
    if (result?.ok) {
      // The host read the file back and verified it, so the draft may go and
      // the confirmed text is whatever was actually written.
      if (drafts.get(key) === value) drafts.delete(key);
      if (String(value).trim().length === 0) confirmed.delete(key);
      else confirmed.set(key, value);
      setSaveState(key, { phase: 'saved', ok: true, code: null, createdFolder: result.createdFolder === true });
      return { ok: true, createdFolder: result.createdFolder === true };
    }
    const code = result?.error || result?.code || 'write-failed';
    setSaveState(key, { phase: 'failed', ok: false, code });
    return { ok: false, code };
  };

  /** Loads one day from the host; a missing file is an empty note, not an error. */
  const load = async (iso) => {
    const key = folder(iso);
    if (!key) return { ok: false, text: '', code: 'invalid-date' };
    if (!supported() || !codec?.readNote) return { ok: true, text: confirmed.get(key) ?? '', unsupported: true };
    try {
      const result = await codec.readNote(key);
      if (result?.ok === false) {
        setSaveState(key, { phase: 'failed', ok: false, code: result.error || 'write-failed' });
        return { ok: false, text: note(key), code: result.error || 'write-failed' };
      }
      const text = typeof result?.text === 'string' ? result.text : '';
      if (!drafts.has(key)) {
        if (text.length === 0) confirmed.delete(key);
        else confirmed.set(key, text);
      }
      notify();
      return { ok: true, text: note(key) };
    } catch (error) {
      return { ok: false, text: note(key), code: String(error?.message || error) };
    }
  };

  /** Refreshes the store snapshot (location, availability) from the host. */
  const refreshStatus = async () => {
    if (!supported() || !codec?.dailyStatus) return state;
    try {
      const result = await codec.dailyStatus();
      if (result?.ok === false && result.unsupported) return state;
      applyStatus(result);
    } catch { /* the last known state stays */ }
    return state;
  };

  const applyStatus = (payload) => {
    if (!payload || typeof payload !== 'object') return state;
    const nextRoot = typeof payload.root === 'string' ? payload.root : state.root;
    state = {
      root: nextRoot,
      isCustom: payload.isCustom === true,
      volumeAvailable: payload.volumeAvailable !== false,
      rootExists: payload.rootExists === true,
      writable: payload.writable === true,
      problem: typeof payload.problem === 'string' && payload.problem ? payload.problem : null,
      checked: true
    };
    notify();
    return state;
  };

  const setMigration = (result) => {
    migration = result && typeof result === 'object'
      ? {
        done: result.done === true,
        migrated: Array.isArray(result.migrated) ? result.migrated.length : 0,
        alreadyPresent: Array.isArray(result.alreadyPresent) ? result.alreadyPresent.length : 0,
        conflicts: Array.isArray(result.conflicts) ? result.conflicts.length : 0,
        failed: Array.isArray(result.failed) ? result.failed.length : 0
      }
      : null;
    notify();
    return migration;
  };

  /** True when a blocked store means the text must stay in memory. */
  const blocked = () => state.checked && (!state.volumeAvailable || (!state.rootExists && state.isCustom) || state.problem !== null);

  /** The one-line store description both surfaces show. */
  const statusKind = () => {
    if (lastError) return 'error';
    if (!state.checked) return 'unknown';
    if (state.problem) return 'error';
    if (!state.volumeAvailable) return 'drive-missing';
    if (!state.rootExists) return 'root-missing';
    return 'ok';
  };

  return {
    get state() { return state; },
    get migration() { return migration; },
    get lastError() { return lastError; },
    /**
     * True when this store is the home of the note text.  False means the
     * document's own `notes` map is still that home and nothing here may touch
     * a note: a browser build, or a host that predates the folder store.
     */
    available: () => supported(),
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    folder,
    note,
    /**
     * Every day this store currently holds text for, oldest first, with the
     * authoritative text.  The page uses it to build the note index its derived
     * views read (search, review, activity, the day dot, the note counter)
     * without writing a second copy of the text anywhere.
     */
    noteEntries: () => [...new Set([...confirmed.keys(), ...drafts.keys()])]
      .sort()
      .map((iso) => ({ iso, text: drafts.has(iso) ? drafts.get(iso) : confirmed.get(iso) }))
      .filter((entry) => String(entry.text ?? '').trim().length > 0),
    draft,
    discardDraft,
    pendingText,
    pendingDays,
    setConfirmed,
    setConfirmedMany,
    setSaveState,
    saveState,
    flush,
    load,
    refreshStatus,
    applyStatus,
    setMigration,
    statusKind,
    blocked
  };
}

/**
 * The one index of daily notes the derived views read.
 *
 * Search, the weekly review, the activity view, the note dot in the month grid
 * and the note counter all read the document's `notes` map (a Jalali key to the
 * note text).  When the day folder is the home of the text, that map must still
 * hold the note so those views keep working — but it is an **index**, not a
 * second home: the text's one home is `DailyNote.txt`, and the index entry is
 * rebuilt from the folder store and is never written to the document's file.
 *
 * `dailyNoteIndexEntry(iso, text, home)` builds one entry.  `home` is `'folder'`
 * when the day folder owns the text and `'document'` when the document does;
 * the page uses the distinction when it decides what to persist.
 */
export function dailyNoteIndexEntry(iso, text, home = 'folder') {
  const day = dayFolderName(iso);
  const value = String(text ?? '');
  if (!day || !value.trim()) return null;
  return { iso: day, text: value, home: home === 'document' ? 'document' : 'folder' };
}

/**
 * Rebuilds the note index from the day list the host reported.
 *
 * `days` is what `dailyListDays` answered: one entry per folder that holds a
 * note or an attachment.  Only days that carry note text are indexed; a day
 * that holds only attachments has no note to show.  The answer is a plain
 * object the page merges into its in-memory index, so a folder-backed note is
 * visible to search and the review exactly like a document-backed one.
 */
export function dailyNoteIndexFromDays(days) {
  const index = {};
  for (const day of Array.isArray(days) ? days : []) {
    const iso = typeof day?.date === 'string' ? day.date : '';
    const folder = dayFolderName(iso);
    if (!folder) continue;
    const text = typeof day?.text === 'string' ? day.text : '';
    if (!text.trim()) continue;
    index[folder] = text;
  }
  return index;
}

/**
 * True when the daily store must not be written for a day: the editor is
 * read-only, the text is blank (a blank note deletes and creates nothing) or the
 * store reported a hard failure that has not been resolved yet.  The caller
 * keeps the text in memory and offers retry or a new location instead.
 */
export function shouldSkipDailyWrite({ readOnly = false, blocked = false } = {}) {
  return readOnly === true || blocked === true;
}

/**
 * The migration ledger entry the document keeps for the daily store.
 *
 * The daily folders are a storage location, not a document schema change, so
 * the document stays at its current schema version; the ledger records the one
 * controlled import so a later launch cannot repeat it.  An entry is only
 * marked `complete` after every migrated key was verified by the host.
 */
export const DAILY_MIGRATION_KEY = 'daily-folders-v1';

export function dailyMigrationLedgerEntry({ total = 0, migrated = 0, preserved = 0, failed = 0, at = null } = {}) {
  const counts = [total, migrated, preserved, failed].map((value) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0));
  const [all, moved, kept, broken] = counts;
  return {
    key: DAILY_MIGRATION_KEY,
    from: 0,
    to: 0,
    // Only a run without a single failure may be marked complete: a partial
    // import stays retryable instead of pretending the notes are all in place.
    complete: broken === 0,
    total: all,
    migrated: moved,
    preserved: kept,
    failed: broken,
    at: at || new Date().toISOString()
  };
}

/** Reads the daily-store entry out of a document's migration ledger. */
export function dailyMigrationEntryOf(data) {
  const ledger = data?.meta?.schemaMigrations;
  if (!Array.isArray(ledger)) return null;
  const entry = ledger.find((item) => item && item.key === DAILY_MIGRATION_KEY);
  return entry && typeof entry === 'object' ? entry : null;
}
