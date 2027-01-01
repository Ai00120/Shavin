// P2: user-selectable daily storage — the page-side contract.
//
// The native host owns every file write (src/ShavinCalendar.Core/DailyStorageService.cs),
// so these tests pin the rules both sides share and the state the two surfaces
// must agree on: one deterministic folder per date, no folder for an opened or
// viewed day, no folder for unsaved text, no silent success, no lost text after
// a failure, and a migration that cannot run twice.  The on-disk behaviour is
// covered by the Core tests (`DailyStorageServiceTests`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  DAILY_NOTE_FILE, DAILY_META_FILE, DAILY_SETTINGS_FILE, DAILY_DEFAULT_FOLDER,
  DAILY_FOLDER_FORMAT, DAILY_EMPTY_FOLDER_POLICY, DAILY_MIGRATION_KEY,
  DAILY_ROOT_ERRORS, DAILY_SAVE_ERRORS, DAILY_ROOT_MAX_LENGTH, DAILY_NOTE_MAX_BYTES,
  DAILY_ATTACHMENT_MAX_BYTES, DAILY_FILE_NAME_MAX,
  createDailyStore, dayFolderName, isPlausibleRoot, shouldSkipDailyWrite,
  dailyRootErrorKey, dailySaveErrorKey, dailyMigrationLedgerEntry, dailyMigrationEntryOf
} from '../src/ShavinCalendar.App/Web/js/core/daily-storage.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

// The daily caps are shared with the C# host the same way the document caps are
// (see size-limits.test.js): read the declarations and resolve them, so a change
// on one side cannot drift from the other.
function resolveConstants(sources, namespace) {
  const declared = new Map();
  for (const source of sources) {
    for (const match of source.matchAll(/public const (?:long|int) (\w+) = ([^;]+);/g)) {
      if (!declared.has(match[1])) declared.set(match[1], match[2].trim());
    }
  }
  const resolve = (name, seen = new Set()) => {
    assert.ok(!seen.has(name), `${namespace}.${name} is defined in terms of itself`);
    const expression = declared.get(name);
    assert.ok(expression, `${namespace}.${name} must be declared`);
    const next = new Set(seen).add(name);
    // A constant may be declared as `AppPaths.MaxDataBytes`: the owning class is
    // a qualifier, not a separate constant.
    const local = expression.replace(/\b[A-Z]\w*\.(?=[A-Za-z_])/g, (prefix) => {
      assert.match(prefix, /^(AppPaths|AttachmentPolicy|DailyStoragePolicy|ShardLayout|DataFileStore)\.$/,
        `unexpected constant owner ${prefix} in ${namespace}.${name}`);
      return '';
    });
    const substituted = local.replace(/[A-Za-z_]\w*/g, (identifier) => {
      assert.ok(declared.has(identifier), `${namespace}.${name} references unknown constant ${identifier}`);
      return resolve(identifier, next);
    });
    assert.match(substituted, /^[\d\s+*\-()]+$/, `unsupported expression in ${namespace}.${name}: ${expression}`);
    return String(Function(`"use strict"; return (${substituted});`)());
  };
  return (name) => Number(resolve(name));
}

const hostAvailable = { hostAvailable: true };
const failingCodec = (code) => ({
  readNote: async () => ({ ok: true, text: '' }),
  saveNote: async () => ({ ok: false, error: code })
});

test('a day folder name is the one stable Gregorian ISO date', () => {
  assert.equal(dayFolderName('2027-01-01'), '2027-01-01');
  assert.equal(dayFolderName('2024-02-29'), '2024-02-29', 'a real leap day is a real day');
  // Anything that is not one real Gregorian date has no folder: no Jalali key,
  // no impossible date, no path-shaped value.
  for (const bad of ['2027-02-30', '2023-02-29', '1405/10/11', '2027-1-1', '2027-01-01/', '../2027-01-01', '', null, undefined, '2027-13-01']) {
    assert.equal(dayFolderName(bad), null, `${bad} is not a day folder`);
  }
});

test('the host and the page agree on the daily storage layout and policy', () => {
  const policy = read('src/ShavinCalendar.Core/DailyStoragePolicy.cs');
  const declared = (name) => {
    const match = policy.match(new RegExp(`public const (?:string|int|long) ${name} = ([^;]+);`));
    assert.ok(match, `DailyStoragePolicy.${name} must be declared`);
    return match[1].trim();
  };
  assert.equal(declared('NoteFileName'), `"${DAILY_NOTE_FILE}"`);
  assert.equal(declared('MetaFileName'), `"${DAILY_META_FILE}"`);
  assert.equal(declared('SettingsFileName'), `"${DAILY_SETTINGS_FILE}"`);
  assert.equal(declared('DefaultRootFolderName'), `"${DAILY_DEFAULT_FOLDER}"`);
  assert.equal(declared('FolderFormat'), `"${DAILY_FOLDER_FORMAT}"`);
  assert.equal(declared('EmptyFolderPolicy'), `"${DAILY_EMPTY_FOLDER_POLICY}"`);
  const limits = resolveConstants([
    read('src/ShavinCalendar.Core/AppPaths.cs'),
    read('src/ShavinCalendar.Core/AttachmentPolicy.cs'),
    policy
  ], 'DailyStoragePolicy');
  assert.equal(limits('MaxRootLength'), DAILY_ROOT_MAX_LENGTH);
  assert.equal(limits('MaxFileNameLength'), DAILY_FILE_NAME_MAX);
  assert.equal(limits('MaxNoteBytes'), DAILY_NOTE_MAX_BYTES);
  assert.equal(limits('MaxNoteBytes'), limits('MaxDataBytes'), 'one note cap, not a second one');
  assert.equal(limits('MaxAttachmentBytes'), DAILY_ATTACHMENT_MAX_BYTES);
  const attachments = read('src/ShavinCalendar.Core/AttachmentPolicy.cs');
  assert.match(attachments, /public const long MaxAttachmentBytes = 25 \* 1024 \* 1024;/);
  assert.match(policy, /MaxAttachmentBytes = AttachmentPolicy\.MaxAttachmentBytes/,
    'the daily attachment cap is the managed store cap, not a second number');
  // The service, not the policy, is where the one authoritative writer lives.
  const service = read('src/ShavinCalendar.Core/DailyStorageService.cs');
  assert.match(service, /File\.Move\(temporary, notePath, overwrite: true\)/, 'the note commit is one move');
  assert.match(service, /verify-failed/, 'a write that does not read back is a failure');
  assert.match(service, /CollisionSafePath/, 'an existing file is never overwritten');
  assert.match(service, /RecoverTempFiles/, 'an interrupted save is recoverable');
});

test('a plausible root is absolute on any drive and a drive-relative path is not', () => {
  assert.equal(isPlausibleRoot('F:\\Shavin-Daily'), true);
  assert.equal(isPlausibleRoot('C:\\Users\\me\\Documents\\Shavin-Daily'), true);
  assert.equal(isPlausibleRoot('D:/Shavin-Daily'), true);
  assert.equal(isPlausibleRoot('\\\\NAS\\share\\Shavin-Daily'), true);
  assert.equal(isPlausibleRoot('/home/me/Shavin-Daily'), true);
  // Drive-relative resolves against that drive's current directory.
  assert.equal(isPlausibleRoot('F:Shavin-Daily'), false);
  assert.equal(isPlausibleRoot('Shavin-Daily'), false);
  assert.equal(isPlausibleRoot('./relative'), false);
  assert.equal(isPlausibleRoot('F:\\Shavin-Daily\\..\\..\\Windows'), false);
  assert.equal(isPlausibleRoot('/' + 'a'.repeat(DAILY_ROOT_MAX_LENGTH)), false);
  assert.equal(isPlausibleRoot(''), false);
});

test('every refused root and failed save has a localized message in both locales', () => {
  for (const code of DAILY_ROOT_ERRORS) {
    const key = dailyRootErrorKey(code);
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
    assert.ok(STRINGS.fa[key].length > 0 && STRINGS.en[key].length > 0);
  }
  for (const code of DAILY_SAVE_ERRORS) {
    const key = dailySaveErrorKey(code);
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
  // An unknown code still resolves to a real message instead of a raw code.
  assert.equal(dailyRootErrorKey('nonsense'), 'dailyRootErrorSettings');
  assert.equal(dailySaveErrorKey('nonsense'), 'dailySaveErrorWriteFailed');
});

test('a keystroke stays in memory and creates nothing; a save creates exactly one day', async () => {
  const writes = [];
  const store = createDailyStore({
    ...hostAvailable,
    codec: {
      readNote: async () => ({ ok: true, text: '' }),
      saveNote: async (iso, text) => {
        // The host reports whether this save created the day folder: the first
        // save for a day does, every later save into the same day does not.
        const createdFolder = !writes.some((entry) => entry.iso === iso);
        writes.push({ iso, text });
        return { ok: true, createdFolder };
      }
    }
  });

  store.draft('2027-01-01', 'در حال نوشتن');
  assert.equal(store.note('2027-01-01'), 'در حال نوشتن');
  assert.equal(store.pendingText('2027-01-01'), 'در حال نوشتن');
  assert.deepEqual(writes, [], 'typing writes nothing');

  const first = await store.flush('2027-01-01');
  assert.deepEqual(first, { ok: true, createdFolder: true });
  assert.equal(writes.length, 1);
  assert.equal(store.pendingText('2027-01-01'), null, 'a verified save clears the draft');
  assert.equal(store.note('2027-01-01'), 'در حال نوشتن');
  assert.equal(store.saveState('2027-01-01').phase, 'saved');

  // A second save on the same day reuses the folder; another day is its own.
  const second = await store.flush('2027-01-01', { text: 'ویرایش دوم' });
  assert.equal(second.createdFolder, false);
  const other = await store.flush('2027-01-02', { text: 'روز دیگر' });
  assert.equal(other.createdFolder, true);
  assert.deepEqual(writes.map((entry) => entry.iso), ['2027-01-01', '2027-01-01', '2027-01-02']);
});

test('a failed save never claims success and keeps the text in memory', async () => {
  const store = createDailyStore({ ...hostAvailable, codec: failingCodec('drive-unavailable') });

  store.draft('2027-01-01', 'متن گم نشود');
  const result = await store.flush('2027-01-01');

  assert.deepEqual(result, { ok: false, code: 'drive-unavailable' });
  assert.equal(store.note('2027-01-01'), 'متن گم نشود', 'the unsaved text is still there');
  assert.equal(store.pendingText('2027-01-01'), 'متن گم نشود');
  assert.equal(store.saveState('2027-01-01').phase, 'failed');
  assert.equal(store.saveState('2027-01-01').ok, false);
  assert.deepEqual(store.lastError, { iso: '2027-01-01', code: 'drive-unavailable' });
  assert.equal(store.statusKind(), 'error');
  assert.deepEqual(store.pendingDays(), ['2027-01-01']);
});

test('a browser build with no host never pretends the note was written', async () => {
  const store = createDailyStore({ hostAvailable: false });

  store.draft('2027-01-01', 'فقط در حافظه');
  const result = await store.flush('2027-01-01');

  assert.equal(result.ok, false);
  assert.equal(result.code, 'unsupported');
  assert.equal(store.note('2027-01-01'), 'فقط در حافظه');
  assert.equal(store.saveState('2027-01-01').phase, 'failed');
});

test('a read that returns nothing keeps an unsaved draft instead of replacing it', async () => {
  const store = createDailyStore({
    ...hostAvailable,
    codec: { readNote: async () => ({ ok: true, text: 'نسخه ذخیره‌شده' }), saveNote: async () => ({ ok: true }) }
  });

  await store.load('2027-01-01');
  assert.equal(store.note('2027-01-01'), 'نسخه ذخیره‌شده');
  store.draft('2027-01-01', 'ویرایش تازه‌تر');
  await store.load('2027-01-01');
  assert.equal(store.note('2027-01-01'), 'ویرایش تازه‌تر', 'the newer draft wins over what came back');
});

test('the store reports its location and availability without inventing either', async () => {
  const store = createDailyStore({
    ...hostAvailable,
    codec: {
      readNote: async () => ({ ok: true, text: '' }),
      saveNote: async () => ({ ok: true }),
      dailyStatus: async () => ({
        ok: true, root: 'F:\\Shavin-Daily', isCustom: true,
        volumeAvailable: true, rootExists: false, writable: false, problem: 'does-not-exist'
      })
    }
  });
  assert.equal(store.statusKind(), 'unknown', 'nothing is claimed before the host answers');

  await store.refreshStatus();

  assert.equal(store.state.root, 'F:\\Shavin-Daily');
  assert.equal(store.state.isCustom, true);
  assert.equal(store.state.rootExists, false);
  assert.equal(store.statusKind(), 'error', 'a reported problem outranks the rest');
  store.applyStatus({ root: 'F:\\Shavin-Daily', isCustom: true, volumeAvailable: true, rootExists: false, writable: false, problem: null });
  assert.equal(store.statusKind(), 'root-missing');
  assert.equal(store.blocked(), true);
  // A day that is still missing its folder is not a reason to skip a first save:
  // the save itself is what creates the folder.
  assert.equal(shouldSkipDailyWrite({ readOnly: false, blocked: false }), false);
  assert.equal(shouldSkipDailyWrite({ readOnly: true }), true);
  assert.equal(shouldSkipDailyWrite({ blocked: true }), true);
});

test('one store holds the text either surface edited, so both agree', () => {
  const store = createDailyStore(hostAvailable);
  // The popup edits today, the full surface shows the same day.
  store.draft('2027-01-01', 'نوشته در پاپ‌آپ');
  assert.equal(store.note('2027-01-01'), 'نوشته در پاپ‌آپ');
  // The full surface edits another day; the popup day is untouched.
  store.draft('2027-01-02', 'نوشته در نمای کامل');
  assert.equal(store.note('2027-01-01'), 'نوشته در پاپ‌آپ');
  assert.equal(store.note('2027-01-02'), 'نوشته در نمای کامل');
  assert.deepEqual(store.pendingDays(), ['2027-01-01', '2027-01-02']);
  // Clearing the editor is a draft of the empty text: the day will be deleted
  // by the host when it is flushed, not before.
  store.draft('2027-01-01', '');
  assert.equal(store.pendingText('2027-01-01'), null);
  assert.equal(store.note('2027-01-01'), '');
});

test('the migration ledger entry is the one record of the controlled import', () => {
  const entry = dailyMigrationLedgerEntry({ total: 3, migrated: 2, preserved: 1, failed: 0, at: '2027-01-01T00:00:00.000Z' });
  assert.equal(entry.key, DAILY_MIGRATION_KEY);
  assert.equal(entry.complete, true);
  assert.equal(entry.total, 3);
  assert.equal(entry.migrated, 2);
  // A run with a failure stays incomplete, so a later launch may retry it.
  const partial = dailyMigrationLedgerEntry({ total: 3, migrated: 1, preserved: 0, failed: 2 });
  assert.equal(partial.complete, false);

  const data = { meta: { schemaMigrations: [{ key: 'v3-to-v4', from: 3, to: 4 }] } };
  assert.equal(dailyMigrationEntryOf(data), null);
  data.meta.schemaMigrations.push(entry);
  assert.equal(dailyMigrationEntryOf(data), entry);
  assert.equal(dailyMigrationEntryOf({ meta: {} }), null);
});

test('the document schema version is unchanged: the daily folders are a location, not a migration', () => {
  const storage = read('src/ShavinCalendar.App/Web/js/core/storage.js');
  assert.match(storage, /export const SCHEMA_VERSION = 5;/);
  const daily = read('src/ShavinCalendar.App/Web/js/core/daily-storage.js');
  assert.doesNotMatch(daily, /SCHEMA_VERSION\s*=/, 'the daily store never redefines the schema version');
  // The one ledger entry the migration writes carries no version bump.
  const entry = dailyMigrationLedgerEntry({ total: 1, migrated: 1 });
  assert.equal(entry.from, 0);
  assert.equal(entry.to, 0);
});

test('the bridge action names the host and the page agree on', () => {
  const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
  const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
  const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');
  const actions = ['dailyStatus', 'dailyPickRoot', 'dailySetRoot', 'dailyResetRoot',
    'dailyReadNote', 'dailySaveNote', 'dailyAttachFile', 'dailyListDays', 'dailyMigrateNotes'];
  for (const action of actions) {
    assert.match(bridgeJs, new RegExp(`request\\('${action}'`), `bridge.js must post ${action}`);
    assert.match(validator, new RegExp(`"${action}"`), `the validator must allow ${action}`);
    assert.match(mainWindow, new RegExp(`case "${action}":`), `the host must handle ${action}`);
  }
  // The picker is the only route to a new folder, and it is a real folder dialog.
  assert.match(mainWindow, /new Forms\.FolderBrowserDialog/, 'the platform folder picker is used');
  assert.match(mainWindow, /ShowNewFolderButton = true/, 'the dialog can create a new folder');
  assert.doesNotMatch(mainWindow, /runas|Verb\s*=\s*"runas"|requireAdministrator/, 'no elevation is requested');
  const manifest = read('src/ShavinCalendar.App/app.manifest');
  assert.match(manifest, /requestedExecutionLevel level="asInvoker"/, 'the app stays a normal-privilege process');
});

test('the two note editors use the one daily store and keep their save state visible', () => {
  const app = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  const html = read('src/ShavinCalendar.App/Web/index.html');
  // Both editors write through the same controller path.
  // The editor drafts the text and saves it through the one store.
  assert.match(app, /this\.daily\.draft\(day, value\)/);
  assert.match(app, /saveDailyNote\(iso, text = null\)/);
  assert.match(app, /paintDailyNoteState\(day\)/);
  assert.match(app, /this\.daily\?\.available\?\.\(\) && day/ ,
    'the folder store owns the note text only when the host proved it has it');
  // Both surfaces show the note's save state and the store location.
  for (const id of ['popupSaveState', 'fullSaveState', 'popupDailyStore', 'fullDailyStore',
    'popupDailyNoteState', 'fullDailyNoteState', 'popupDailyRetry', 'fullDailyRetry',
    'popupAttachFile', 'fullAttachFile']) {
    assert.match(html, new RegExp(`id="${id}"`), `#${id} exists in the markup`);
  }
  // Reading a day never writes: the load path only reads.
  assert.match(app, /async loadDailyNote\(iso\) \{/);
  assert.match(app, /void this\.loadDailyNote\(popupIso\)/);
  // The daily note is written on the debounce, never on a keystroke.
  assert.match(app, /this\._noteDebounced = debounce\(\(iso, text\) => \{ void this\.saveDailyNote\(iso, text\); \}, 500\)/);
  // A failed save offers retry and a location change, and keeps the text.
  assert.match(app, /async retryDailyNote\(\) \{/);
  // The daily note's state never writes the document's own autosave indicator:
  // the two messages belong to two different writes.
  const paint = app.match(/paintDailyNoteState\(iso\) \{[\s\S]*?\n  }/)[0];
  assert.doesNotMatch(paint, /'popupSaveState'|'fullSaveState'/,
    'a note state must not overwrite the document autosave indicator');
  assert.match(paint, /popupDailyNoteState/);
  assert.match(app, /dailySaveFailed/);
});

test('changing the location re-reads the days shown and never writes one', () => {
  const app = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  assert.match(app, /async reloadDailyNotes\(\) \{/);
  assert.match(app, /for \(const day of this\._dailyLoaded\) \{[\s\S]*?await this\.daily\.load\(day\);/,
    'the days already shown are read again from the new location');
  // Re-reading is the only thing a root change does to a day: nothing is saved,
  // nothing is created.
  const reload = app.match(/async reloadDailyNotes\(\) \{[\s\S]*?\n  }/)[0];
  assert.doesNotMatch(reload, /saveNote|flush\(|draft\(/, 'a location change never writes a note');
  // Each of the three ways to change the location refreshes what the editors show.
  for (const method of ['pickDailyRoot', 'setDailyRoot', 'resetDailyRoot']) {
    const body = app.match(new RegExp(`async ${method}\\([^)]*\\) \\{[\\s\\S]*?\\n  }`));
    assert.ok(body, `${method} not found`);
    assert.match(body[0], /await this\.reloadDailyNotes\(\)/, `${method} does not re-read the shown days`);
  }
  // A read that fails leaves the editor untouched: the failure is painted, not
  // the text.
  assert.match(app, /if \(result\.ok && result\.text\) \{/, 'only a successful read repaints the editor');
});

test('the settings surface exposes the storage location with a picker, a change and a reset', () => {
  const settings = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
  assert.match(settings, /'storage\.dailyRoot': \{/, 'the row is registered in the searchable table');
  assert.match(settings, /row\('storage\.dailyRoot', formRow\(/);
  assert.match(settings, /dataset: \{ dailyPickRoot: '' \}/, 'the native picker is one action');
  assert.match(settings, /dataset: \{ dailySetRoot: '' \}/, 'the location can be changed later');
  assert.match(settings, /dataset: \{ dailyResetRoot: '' \}/, 'the default location can be restored');
  assert.match(settings, /id: 'dailyRootPath'/, 'the selected path is displayed');
  assert.match(settings, /DAILY_EMPTY_FOLDER_POLICY/, 'the retention policy is stated where the root is set');
  // The settings dialog never writes a folder itself: the host does.
  assert.doesNotMatch(settings, /mkdir|createDirectory|writeFile/i);
});

test('the default location is a user Documents folder, never the installation directory', () => {
  const policy = read('src/ShavinCalendar.Core/DailyStoragePolicy.cs');
  assert.match(policy, /Environment\.SpecialFolder\.MyDocuments/);
  assert.match(policy, /IsInsideInstallDirectory/);
  assert.match(policy, /AppContext\.BaseDirectory/);
  // The root folder is created only by an explicit selection or a real save.
  const service = read('src/ShavinCalendar.Core/DailyStorageService.cs');
  assert.match(service, /createIfMissing/);
  assert.match(service, /Directory\.CreateDirectory\(dayFolder\)/);
});
