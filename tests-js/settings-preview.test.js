// Settings preview and scoped reset (P7-03): a preview is a temporary draft
// over the stored preferences, Cancel returns the exact prior object, Apply is
// the only persist point, and the appearance reset never reaches a
// non-appearance preference.  The source checks keep the settings surface and
// the controller wired to that contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPreview, previewPatch, previewReset, previewChanges, previewIsDirty,
  previewSnapshot, previewDraft
} from '../src/ShavinCalendar.App/Web/js/core/preview.js';
import { defaultPreferences, normalizePreferences } from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { APPEARANCE_RESET_KEYS } from '../src/ShavinCalendar.App/Web/js/core/appearance.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';
import { discoverSyntaxFiles } from '../scripts/check-syntax.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
// Source assertions must behave the same on a Windows checkout (CRLF) and on
// Linux (LF).
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r\n/g, '\n');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const settingsJs = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const domJs = read('src/ShavinCalendar.App/Web/js/ui/dom.js');
const packageJson = JSON.parse(read('package.json'));
const testAll = read('scripts/test-all.sh');
const nightly = read('.github/workflows/nightly-validation.yml');

const basePreferences = () => normalizePreferences({
  ...defaultPreferences(),
  accent: '#ff8800',
  fontFamily: 'tahoma',
  textSize: 'large',
  density: 'compact',
  popupSize: 'large',
  windowOpacity: 70,
  dockSize: 'small',
  dockIdleDimEnabled: true,
  dockIdleDelayMs: 30000,
  dockIdleOpacity: 40,
  theme: 'light',
  weekNumbers: true,
  dockSnapDistance: 0,
  firstDayOfWeek: 'monday',
  timeZoneId: 'Asia/Tehran',
  uiLocale: 'en',
  tradingSessions: [{
    id: 'nyse', label: 'NYSE', timeZoneId: 'America/New_York',
    weekdays: [1, 2, 3, 4, 5], start: '09:30', end: '16:00', enabled: true
  }]
});

test('a preview snapshot is an independent copy of the stored preferences', () => {
  const stored = basePreferences();
  const before = JSON.parse(JSON.stringify(stored));
  const session = createPreview(stored);
  assert.deepEqual(session.snapshot, stored);
  assert.deepEqual(session.draft, stored);
  assert.notEqual(session.snapshot, stored, 'the snapshot is a copy, not the stored object');
  assert.notEqual(session.draft, session.snapshot, 'the draft is not the snapshot');

  // Mutating the source object after the preview starts must not rewrite the
  // snapshot; Cancel has to return the state the preview began with.
  stored.accent = '#000000';
  stored.tradingSessions[0].label = 'changed outside';
  assert.equal(session.snapshot.accent, before.accent);
  assert.equal(session.snapshot.tradingSessions[0].label, 'NYSE');
});

test('preview patches accumulate and never touch the snapshot or the source', () => {
  const stored = basePreferences();
  const before = JSON.parse(JSON.stringify(stored));
  let session = createPreview(stored);
  session = previewPatch(session, { accent: '#00ff00' });
  session = previewPatch(session, { textSize: 'small' });
  assert.equal(session.draft.accent, '#00ff00');
  assert.equal(session.draft.textSize, 'small', 'two concurrent setting updates both land');
  assert.deepEqual(session.snapshot, before, 'the snapshot is unchanged');
  assert.deepEqual(stored, before, 'the stored object is unchanged');
  assert.deepEqual(previewChanges(session), ['accent', 'textSize']);
  assert.equal(previewIsDirty(session), true);
});

test('Cancel returns exactly the object the preview started from', () => {
  const stored = basePreferences();
  const before = JSON.parse(JSON.stringify(stored));
  let session = createPreview(stored);
  session = previewPatch(session, { theme: 'dark', accent: '', textSize: 'small' });
  session = previewPatch(session, { tradingSessions: [] });
  assert.notDeepEqual(session.draft, before);
  const restored = previewSnapshot(session);
  assert.deepEqual(restored, before, 'the full preferences object is identical after Cancel');
  // The returned object is a copy, so a caller cannot mutate the session.
  restored.accent = '#123456';
  assert.equal(previewSnapshot(session).accent, before.accent);
});

test('Apply returns an independent draft that carries every previewed value', () => {
  const stored = basePreferences();
  let session = createPreview(stored);
  session = previewPatch(session, { accent: '#112233', density: 'comfortable' });
  const committed = previewDraft(session);
  assert.equal(committed.accent, '#112233');
  assert.equal(committed.density, 'comfortable');
  committed.accent = '#ffffff';
  assert.equal(session.draft.accent, '#112233', 'a committed copy never mutates the session');
});

test('an invalid preview value is normalised before it can be painted', () => {
  const session = createPreview(basePreferences());
  const patched = previewPatch(session, {
    accent: 'blue', fontFamily: 'comic', textSize: 'huge',
    density: 'ultra', popupSize: 'giant', windowOpacity: 12
  });
  const defaults = defaultPreferences();
  assert.equal(patched.draft.accent, defaults.accent);
  assert.equal(patched.draft.fontFamily, defaults.fontFamily);
  assert.equal(patched.draft.textSize, defaults.textSize);
  assert.equal(patched.draft.density, defaults.density);
  assert.equal(patched.draft.popupSize, defaults.popupSize);
  assert.equal(patched.draft.windowOpacity, defaults.windowOpacity);
  assert.deepEqual(previewChanges(session), [], 'a refused value is not a change');
});

test('an unknown preference key is preserved by the preview', () => {
  const stored = normalizePreferences({ ...defaultPreferences(), futureSetting: { mode: 'x' } });
  const session = previewPatch(createPreview(stored), { accent: '#00ff00' });
  assert.deepEqual(session.draft.futureSetting, { mode: 'x' });
});

test('previewChanges compares nested values regardless of key order', () => {
  const stored = normalizePreferences({
    ...defaultPreferences(),
    reminderQuietHours: { enabled: false, start: '22:00', end: '07:00' }
  });
  const session = createPreview(stored);
  assert.deepEqual(previewChanges(session), []);
  const reordered = previewPatch(session, {
    reminderQuietHours: { end: '07:00', start: '22:00', enabled: false }
  });
  assert.deepEqual(previewChanges(reordered), [], 'equal nested values are not a change');
  const changed = previewPatch(session, {
    reminderQuietHours: { enabled: true, start: '22:00', end: '07:00' }
  });
  assert.deepEqual(previewChanges(changed), ['reminderQuietHours']);
});

test('the scoped appearance reset touches exactly the appearance keys', () => {
  const defaults = defaultPreferences();
  const session = previewReset(createPreview(basePreferences()), APPEARANCE_RESET_KEYS, defaults);
  for (const key of [
    'accent', 'fontFamily', 'textSize', 'density', 'dockSize', 'popupSize', 'windowOpacity',
    'dockIdleDimEnabled', 'dockIdleDelayMs', 'dockIdleOpacity'
  ]) {
    assert.ok(APPEARANCE_RESET_KEYS.includes(key), `${key} is in the appearance reset scope`);
    assert.deepEqual(session.draft[key], defaults[key], `${key} returns to its documented default`);
  }
  // Everything else is untouched: language, theme, week numbers, pointer
  // timing, the time zone and every user-authored list.
  assert.equal(session.draft.theme, 'light');
  assert.equal(session.draft.uiLocale, 'en');
  assert.equal(session.draft.weekNumbers, true);
  assert.equal(session.draft.dockSnapDistance, 0);
  assert.equal(session.draft.firstDayOfWeek, 'monday');
  assert.equal(session.draft.timeZoneId, 'Asia/Tehran');
  assert.equal(session.draft.tradingSessions.length, 1);
  assert.deepEqual(previewChanges(session).sort(),
    [...APPEARANCE_RESET_KEYS].sort(), 'only the appearance keys changed');
});

test('the controller routes every edit to the draft and only Apply persists', () => {
  assert.match(appJs, /get previewActive\(\)/, 'the surface can ask whether a preview is open');
  assert.match(appJs, /get prefs\(\) \{ return this\._preview \? this\._preview\.draft : this\.data\.preferences; \}/,
    'the UI reads the draft while previewing');
  const updatePrefs = appJs.slice(appJs.indexOf('updatePrefs(patch) {'), appJs.indexOf('applyPreferenceSideEffects(patch) {'));
  assert.match(updatePrefs, /if \(this\._preview\)/, 'updatePrefs has a preview branch');
  assert.match(updatePrefs, /previewPatch\(this\._preview, patch\)/);
  assert.equal(/scheduleSave\(\)/.test(updatePrefs.split('return;')[0]), false,
    'the preview branch never schedules a save');
  assert.match(updatePrefs, /this\.scheduleSave\(\);/, 'the stored path still persists');

  const commit = appJs.slice(appJs.indexOf('async commitSettingsPreview()'), appJs.indexOf('resetAppearance() {'));
  assert.match(commit, /this\.data\.preferences = normalizePreferences\(draft\)/, 'Apply writes the stored document');
  assert.match(commit, /this\.scheduleSave\(\)/, 'Apply is the persist point');
  assert.match(commit, /changed\.includes\('startupEnabled'\)/, 'the OS startup entry is deferred to Apply');
  assert.match(commit, /syncHotkeyToHost\(\)/, 'the hotkey registration is deferred to Apply');

  const cancel = appJs.slice(appJs.indexOf('cancelSettingsPreview()'), appJs.indexOf('async commitSettingsPreview()'));
  assert.equal(/scheduleSave/.test(cancel), false, 'Cancel never writes');
  assert.match(cancel, /this\._preview = null/, 'Cancel drops the draft');
  assert.match(cancel, /this\.i18n\.setLocale\(this\.data\.preferences\.uiLocale\)/,
    'a previewed language is restored');

  assert.match(appJs, /this\._preview = null;\n    this\.data = upgradeData\(data\);/,
    'a replaced document can never receive a stale draft');
  assert.match(appJs, /this\.data\.preferences\.inboxDraftText = next;/,
    'the inbox buffer stays on the stored document');
});

test('the settings surface exposes preview, cancel, apply and the scoped reset', () => {
  assert.match(settingsJs, /state\.previewActive/, 'the surface reads the preview state');
  assert.match(settingsJs, /data: \{ settingsPreview: '' \}|settingsPreview: ''/, 'a Preview action exists');
  assert.match(settingsJs, /settingsApply: ''/, 'an Apply action exists');
  assert.match(settingsJs, /settingsCancel: ''/, 'a Cancel action exists');
  assert.match(settingsJs, /settingsPreviewBanner/, 'the preview is visible');
  assert.match(settingsJs, /resetAppearance: ''/, 'the scoped reset is a separate control');
  assert.match(settingsJs, /t\('confirmResetAppearance'\)/, 'the scoped reset asks first');
  assert.match(settingsJs, /title: t\('resetAppearance'\)/, 'the scoped reset names itself in the confirm');
  assert.match(settingsJs, /t\('confirmResetSettings'\)/, 'reset all keeps its own confirmation');
  assert.match(settingsJs, /title: t\('resetSettings'\)/, 'reset all names itself in the confirm');
  assert.match(settingsJs, /event\.key !== 'Enter'/, 'Enter applies a preview');
  assert.match(settingsJs, /state\.cancelSettingsPreview\(\)/, 'closing restores the snapshot');
  assert.match(domJs, /if \(!backdrop\.isConnected\) return;/, 'only the top dialog answers keys');
  assert.match(domJs, /event\.key === 'Escape'/, 'Escape closes the top dialog');
});

test('the preview strings exist in both locales', () => {
  for (const key of [
    'settingsPreview', 'applySettings', 'settingsPreviewHint', 'settingsApplied',
    'settingsPreviewCancelled', 'resetAppearance', 'confirmResetAppearance'
  ]) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
  assert.notEqual(STRINGS.fa.confirmResetAppearance, STRINGS.fa.confirmResetSettings,
    'the scoped reset and reset all say different things');
  assert.notEqual(STRINGS.en.confirmResetAppearance, STRINGS.en.confirmResetSettings);
});

test('the new check and browser suite are wired into the repository commands', () => {
  assert.equal(packageJson.scripts.check, 'node scripts/check-syntax.mjs');
  assert.ok(discoverSyntaxFiles().includes('src/ShavinCalendar.App/Web/js/core/preview.js'),
    'the discovered syntax check covers the preview core');
  assert.equal(packageJson.scripts['test:browser:settingspreview'],
    'node tests-js/browser/settings-preview.mjs');
  assert.match(testAll, /node tests-js\/browser\/settings-preview\.mjs/);
  assert.match(testAll, /SETTINGSPREVIEW/);
  assert.equal(packageJson.scripts['test:browser:all'], 'node scripts/run-browser-suites.mjs');
  assert.match(nightly, /node scripts\/run-browser-suites\.mjs/,
    'the heavy tier runs the suite runner instead of a hand-written list');
});
