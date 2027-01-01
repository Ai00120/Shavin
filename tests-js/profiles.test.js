// Profiles and presets (P7-02).  A profile is a snapshot of allow-listed
// appearance preferences: switching one must leave every record byte-for-byte
// intact, a damaged profile must fall back instead of crashing, and an
// imported file may only carry keys the app already validates.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PROFILE_FORMAT, PROFILE_FORMAT_VERSION, PROFILE_MAX_BYTES, PROFILE_MAX_COUNT,
  PROFILE_NAME_MAX, PROFILE_KINDS, PROFILE_PREFERENCE_KEYS, PROFILE_PREFERENCE_RULES,
  PROFILE_RESERVED_PREFIX, DEFAULT_PROFILE_ID, BUILTIN_PROFILES,
  normalizeProfileRef, normalizeProfileId, cleanProfileName, normalizeProfileSnapshot,
  normalizeProfile, normalizeProfileList, findProfile, defaultProfile, isBuiltinProfile,
  createProfile, applyProfile, switchProfile, activeProfile, serializeProfile,
  parseProfileExport, profileFileName, profileErrorKey
} from '../src/ShavinCalendar.App/Web/js/core/profiles.js';
import {
  defaultPreferences, normalizePreferences, describePreferenceIssues, createDefaultData,
  serializeData, parseDataJson, resetPreferences, SCHEMA_VERSION
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  ACCENT_CONTRAST_MIN, THEME_BACKGROUNDS, contrastRatio, TEXT_SIZES, DENSITIES
} from '../src/ShavinCalendar.App/Web/js/core/appearance.js';
import { createTradeEntry } from '../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const source = fs.readFileSync(
  path.join(ROOT, 'src/ShavinCalendar.App/Web/js/core/profiles.js'), 'utf8'
);

const APPEARANCE_KEYS = [
  'accent', 'density', 'dockSize', 'fontFamily', 'popupSize', 'textSize', 'theme', 'weekNumbers', 'windowOpacity'
];

// A document with one record of every kind, so "the switch changed nothing"
// covers more than an empty document would.
function documentWithRecords() {
  const data = createDefaultData();
  data.events = [{
    id: 'evt_p702',
    uid: 'evt_p702@test',
    title: 'جلسه‌ی نمونه',
    allDay: false,
    start: { date: '2026-12-17', time: '09:30', tz: 'UTC' },
    durationMinutes: 45,
    category: 'personal',
    reminders: [{ minutesBefore: 10 }]
  }];
  data.tasks = [{
    id: 'task_p702',
    title: 'کار نمونه',
    dueDate: '2026-12-18',
    status: 'todo',
    priority: 'high'
  }];
  data.notes = { '1405/09/26': 'یادداشت روز' };
  data.inbox = [{
    id: 'inbox_p702',
    rawText: 'ایده‌ی خام',
    suggestedKind: 'idea',
    kind: null,
    state: 'draft',
    createdAt: '2026-12-17T08:00:00.000Z',
    updatedAt: '2026-12-17T08:00:00.000Z'
  }];
  data.trades = [createTradeEntry({ date: '2026-12-17', setup: 'الگوی نمونه', rationale: 'دلیل نمونه' })];
  return data;
}

// What the user actually sees in each record; used where a reload is allowed
// to normalise the stored shape (defaults for absent fields) but not to change
// the content.
const summaryOf = (data) => JSON.stringify({
  events: data.events.map((event) => [event.id, event.title, event.start, event.durationMinutes]),
  tasks: data.tasks.map((task) => [task.id, task.title, task.dueDate, task.status]),
  notes: data.notes,
  inbox: data.inbox.map((item) => [item.id, item.rawText, item.state]),
  trades: data.trades.map((trade) => [trade.id, trade.setup, trade.rationale, trade.state])
});

const recordsOf = (data) => JSON.stringify({
  events: data.events,
  tasks: data.tasks,
  notes: data.notes,
  inbox: data.inbox,
  trades: data.trades,
  focus: data.focus,
  calendars: data.calendars,
  categories: data.categories,
  holidays: data.holidays
});

test('the allow-list is appearance only and matches the document validators', () => {
  assert.deepEqual([...PROFILE_PREFERENCE_KEYS].sort(), APPEARANCE_KEYS);
  assert.deepEqual(Object.keys(PROFILE_PREFERENCE_RULES).sort(), APPEARANCE_KEYS);

  const defaults = defaultPreferences();
  for (const key of PROFILE_PREFERENCE_KEYS) {
    assert.ok(Object.hasOwn(defaults, key), `${key} is a documented preference key`);
  }
  // A profile can never carry a record, a section or a machine setting.
  for (const forbidden of ['events', 'tasks', 'trades', 'inbox', 'notes', 'focus', 'meta', 'uiLocale', 'timeZoneId']) {
    assert.equal(PROFILE_PREFERENCE_KEYS.includes(forbidden), false, `${forbidden} is not a profile key`);
  }

  // The profile validator and the document validator must agree, otherwise a
  // profile could apply a value the document then refuses.
  const everyKey = {
    theme: 'light', accent: '#1f4fa8', fontFamily: 'tahoma', textSize: 'large',
    density: 'compact', popupSize: 'small', windowOpacity: 70, dockSize: 'small', weekNumbers: true
  };
  assert.deepEqual(normalizeProfileSnapshot(everyKey).preferences, everyKey);
  const stored = normalizePreferences(everyKey);
  for (const [key, value] of Object.entries(everyKey)) assert.deepEqual(stored[key], value, key);
  // The premium identities are part of the same allow-list, so a profile can
  // carry Obsidian, Midnight or Nordic without a second validator.
  for (const theme of ['obsidian', 'midnight', 'nordic']) {
    assert.deepEqual(normalizeProfileSnapshot({ theme }).preferences, { theme });
  }
});

test('a snapshot keeps the allowed keys and reports every refused key by name', () => {
  // `JSON.parse` is how a hostile file produces a real own `__proto__` key.
  const snapshot = normalizeProfileSnapshot(JSON.parse(`{
    "theme": "light",
    "accent": "#AABBCC",
    "textSize": "huge",
    "windowOpacity": 12,
    "uiLocale": "en",
    "tradingSessions": [{ "id": "x" }],
    "events": [{ "id": "evt" }],
    "__proto__": { "polluted": true }
  }`));
  assert.deepEqual(snapshot.preferences, { theme: 'light', accent: '#aabbcc' });
  assert.deepEqual(snapshot.ignored, ['__proto__', 'events', 'textSize', 'tradingSessions', 'uiLocale', 'windowOpacity']);
  assert.equal({}.polluted, undefined, 'a snapshot never pollutes the prototype chain');
});

test('switching a profile never touches a single record', () => {
  const data = documentWithRecords();
  const before = recordsOf(data);
  const preferencesBefore = JSON.parse(JSON.stringify(data.preferences));

  for (const profile of BUILTIN_PROFILES) {
    const result = switchProfile(data.preferences, profile.id);
    const next = normalizePreferences(result.preferences);
    assert.equal(recordsOf(data), before, `${profile.id} left the records alone`);
    assert.deepEqual(data.preferences, preferencesBefore, `${profile.id} did not mutate the input preferences`);
    assert.equal(next.activeProfileId, profile.id);
    assert.equal(result.fellBack, false);
    // Only appearance keys may differ.
    for (const key of Object.keys(next)) {
      if (PROFILE_PREFERENCE_KEYS.includes(key) || key === 'activeProfileId') continue;
      assert.deepEqual(next[key], preferencesBefore[key], `${profile.id} kept ${key}`);
    }
  }
  assert.equal(recordsOf(data), before);
});

test('the preset round-trip personal -> work -> personal restores the shipped look', () => {
  const preferences = defaultPreferences();
  const work = switchProfile(preferences, 'preset-work');
  assert.equal(work.profile.kind, 'work');
  assert.equal(work.fellBack, false);
  const applied = normalizePreferences(work.preferences);
  assert.equal(applied.theme, 'light');
  assert.equal(applied.accent, '#1f4fa8');
  assert.equal(applied.density, DENSITIES.compact > 0 ? 'compact' : 'compact');
  assert.equal(applied.popupSize, 'large');
  assert.deepEqual(work.applied.sort(), APPEARANCE_KEYS);

  const back = normalizePreferences(switchProfile(applied, 'preset-personal').preferences);
  assert.equal(back.theme, 'dark');
  assert.equal(back.accent, '');
  assert.equal(back.fontFamily, 'auto');
  assert.equal(back.textSize, 'medium');
  assert.equal(back.density, 'comfortable');
  assert.equal(back.popupSize, 'medium');
  assert.equal(back.windowOpacity, 100);
  assert.equal(back.dockSize, 'medium');
  assert.equal(back.activeProfileId, 'preset-personal');
  // The language, the zone and the user's own lists were never part of it.
  assert.equal(back.uiLocale, preferences.uiLocale);
  assert.equal(back.timeZoneId, preferences.timeZoneId);
  assert.deepEqual(back.companionZones, preferences.companionZones);
});

test('a saved profile is selectable and only overwrites the keys it carries', () => {
  const preferences = defaultPreferences({ uiLocale: 'en', textSize: 'large' });
  const profile = createProfile({
    id: 'usr_morning01',
    name: '  تمرکز   صبح ',
    kind: 'work',
    preferences: { accent: '#00aa88', density: 'compact' },
    now: '2026-12-17T09:00:00.000Z'
  });
  assert.equal(profile.name, 'تمرکز صبح', 'the name is trimmed and collapsed');
  assert.equal(profile.kind, 'work');
  assert.equal(profile.version, PROFILE_FORMAT_VERSION);
  assert.deepEqual(Object.keys(profile.preferences).sort(), ['accent', 'density']);
  assert.equal(profile.createdAt, '2026-12-17T09:00:00.000Z');

  const withProfile = normalizePreferences({ ...preferences, profiles: [profile] });
  assert.deepEqual(withProfile.profiles, [profile], 'the saved profile survives normalisation');

  const result = switchProfile(withProfile, 'usr_morning01');
  const next = normalizePreferences(result.preferences);
  assert.equal(next.activeProfileId, 'usr_morning01');
  assert.equal(next.accent, '#00aa88');
  assert.equal(next.density, 'compact');
  assert.equal(next.textSize, 'large', 'a key the profile does not carry keeps its value');
  assert.equal(next.uiLocale, 'en');
});

test('a damaged profile is dropped and an unknown active id falls back', () => {
  const valid = createProfile({
    id: 'usr_ok', name: 'سالم', kind: 'personal', preferences: { accent: '#123456' }
  });
  const list = normalizeProfileList([
    valid,
    null,
    'profile',
    { id: 'usr_noname', preferences: { accent: '#123456' } },
    { id: 'BAD ID', name: 'بد', preferences: {} },
    { ...valid },
    { id: `${PROFILE_RESERVED_PREFIX}work`, name: 'جعل', preferences: {} },
    { id: 'usr_future', name: 'آینده', version: PROFILE_FORMAT_VERSION + 1, preferences: {} }
  ]);
  assert.deepEqual(list.map((profile) => profile.id), ['usr_ok'], 'only the one healthy entry survives');

  const unknown = activeProfile({ activeProfileId: 'usr_deleted', profiles: [valid] });
  assert.equal(unknown.fellBack, true, 'a deleted profile is reported, not hidden');
  assert.equal(unknown.profile.id, DEFAULT_PROFILE_ID);

  const switched = switchProfile({ activeProfileId: 'usr_deleted', profiles: [valid] }, 'usr_deleted');
  assert.equal(switched.fellBack, true);
  assert.equal(switched.requestedId, 'usr_deleted');
  assert.equal(switched.profile.id, DEFAULT_PROFILE_ID);
  assert.equal(switched.preferences.activeProfileId, DEFAULT_PROFILE_ID);

  // The document layer keeps the same promise: one bad entry never blocks a
  // startup, and the diagnostics carry key names only.
  const normalized = normalizePreferences({
    profiles: [{ id: 'usr_broken' }, 'nope'],
    activeProfileId: 'not a slug'
  });
  assert.deepEqual(normalized.profiles, []);
  assert.equal(normalized.activeProfileId, DEFAULT_PROFILE_ID);
  const issues = describePreferenceIssues({ profiles: 'nope', activeProfileId: 'not a slug' });
  assert.deepEqual(issues.invalid, ['activeProfileId', 'profiles']);
  assert.equal(JSON.stringify(issues).includes('nope'), false, 'diagnostics never carry values');

  // Nothing throws on any shape of a damaged document.
  for (const shape of [undefined, null, [], 'x', 42, { profiles: 'x' }]) {
    assert.doesNotThrow(() => activeProfile(shape));
    assert.doesNotThrow(() => switchProfile(shape, 'preset-work'));
  }
});

test('an export carries the look only and an import accepts the allow-list only', () => {
  const profile = createProfile({
    id: 'usr_export1', name: 'کار اداری', kind: 'work',
    preferences: { theme: 'light', accent: '#1f4fa8', density: 'compact' }
  });
  const text = serializeProfile(profile, { exportedAt: '2026-12-17T10:00:00.000Z', appVersion: '4.0.0-preview.1' });
  const envelope = JSON.parse(text);
  assert.equal(envelope.format, PROFILE_FORMAT);
  assert.equal(envelope.version, PROFILE_FORMAT_VERSION);
  assert.equal(envelope.profile.name, 'کار اداری');
  assert.equal(envelope.profile.kind, 'work');
  assert.deepEqual(envelope.profile.preferences, { theme: 'light', accent: '#1f4fa8', density: 'compact' });
  assert.equal('id' in envelope.profile, false, 'a shared file carries no local id');

  const parsed = parseProfileExport(text);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.draft, {
    name: 'کار اداری', kind: 'work',
    preferences: { theme: 'light', accent: '#1f4fa8', density: 'compact' }
  });
  assert.deepEqual(parsed.ignored, []);

  // Unknown and unusable keys are refused and reported, never applied.
  const hostile = JSON.stringify({
    format: PROFILE_FORMAT,
    version: PROFILE_FORMAT_VERSION,
    profile: {
      name: 'مشکوک',
      kind: 'work',
      preferences: { theme: 'light', accent: 'javascript:alert(1)', uiLocale: 'en', events: [{ id: 'evt' }] }
    }
  });
  const refused = parseProfileExport(hostile);
  assert.equal(refused.ok, true);
  assert.deepEqual(refused.draft.preferences, { theme: 'light' });
  assert.deepEqual(refused.ignored, ['accent', 'events', 'uiLocale']);

  const polluted = parseProfileExport('{"format":"shavin-profile","version":1,"profile":{"name":"x","preferences":{"__proto__":{"isAdmin":true}}}}');
  assert.equal(polluted.ok, true);
  assert.deepEqual(polluted.draft.preferences, {});
  assert.deepEqual(polluted.ignored, ['__proto__']);
  assert.equal({}.isAdmin, undefined);

  const cases = [
    ['{', 'invalid-json'],
    ['[]', 'bad-format'],
    [JSON.stringify({ format: 'shavin-calendar', version: 1, profile: { name: 'x' } }), 'bad-format'],
    [JSON.stringify({ format: PROFILE_FORMAT, version: '1', profile: { name: 'x' } }), 'bad-format'],
    [JSON.stringify({ format: PROFILE_FORMAT, version: PROFILE_FORMAT_VERSION + 1, profile: { name: 'x' } }), 'newer-version'],
    [JSON.stringify({ format: PROFILE_FORMAT, version: 1, profile: { name: '   ' } }), 'invalid-profile'],
    [JSON.stringify({ format: PROFILE_FORMAT, version: 1, profile: 'x' }), 'invalid-profile'],
    ['x'.repeat(PROFILE_MAX_BYTES + 1), 'too-large']
  ];
  for (const [input, code] of cases) {
    const result = parseProfileExport(input);
    assert.equal(result.ok, false, `${code}: ${String(input).slice(0, 40)}`);
    assert.equal(result.code, code);
    assert.ok(STRINGS.fa[profileErrorKey(result.code)], `every code has a Persian message (${code})`);
    assert.ok(STRINGS.en[profileErrorKey(result.code)], `every code has an English message (${code})`);
  }
  assert.equal(parseProfileExport(undefined).ok, false);

  // A name that would reorder or hide text is cleaned, and so is a file name.
  const bidi = createProfile({ id: 'usr_bidi', name: 'a\u202Eb\u0000c', preferences: {} });
  assert.equal(bidi.name, 'a b c');
  assert.equal(profileFileName({ name: '../../etc/passwd' }), '..-..-etc-passwd.profile.json');
  assert.equal(profileFileName({ name: '' }), 'profile.profile.json');
  assert.equal(cleanProfileName('x'.repeat(PROFILE_NAME_MAX + 20)).length, PROFILE_NAME_MAX);
});

test('the built-in presets are valid, distinct and readable', () => {
  assert.equal(BUILTIN_PROFILES.length, 3);
  assert.equal(BUILTIN_PROFILES[0].id, DEFAULT_PROFILE_ID);
  assert.deepEqual(BUILTIN_PROFILES.map((profile) => profile.kind), PROFILE_KINDS);
  assert.equal(new Set(BUILTIN_PROFILES.map((profile) => profile.id)).size, 3);
  assert.equal(defaultProfile().id, DEFAULT_PROFILE_ID);

  const defaults = defaultPreferences();
  for (const preset of BUILTIN_PROFILES) {
    assert.equal(Object.isFrozen(preset), true);
    assert.equal(Object.isFrozen(preset.preferences), true);
    assert.equal(isBuiltinProfile(preset), true);
    assert.equal(isBuiltinProfile({ id: 'usr_x' }), false);
    assert.ok(preset.name && preset.nameEn, 'a preset is named in both locales');
    // Every declared value is one the document accepts unchanged.
    const stored = normalizePreferences(preset.preferences);
    for (const [key, value] of Object.entries(preset.preferences)) {
      assert.deepEqual(stored[key], value, `${preset.id}.${key}`);
    }
    // An explicit accent must already meet the P7-01 floor on its own theme.
    if (preset.preferences.accent) {
      const ratio = contrastRatio(preset.preferences.accent, THEME_BACKGROUNDS[preset.preferences.theme]);
      assert.ok(ratio >= ACCENT_CONTRAST_MIN, `${preset.id} accent contrast ${ratio.toFixed(2)}`);
    }
  }

  const personal = normalizePreferences(BUILTIN_PROFILES[0].preferences);
  for (const key of APPEARANCE_KEYS) {
    assert.deepEqual(personal[key], defaults[key], `the personal preset is the shipped ${key}`);
  }
  // The two other presets must actually look different from the default.
  assert.notEqual(BUILTIN_PROFILES[1].preferences.theme, defaults.theme);
  assert.notEqual(BUILTIN_PROFILES[2].preferences.density, defaults.density);
  assert.equal(TEXT_SIZES[BUILTIN_PROFILES[2].preferences.textSize], TEXT_SIZES.medium);
});

test('the document stays on the current schema and the profiles survive a save and reload', () => {
  const data = documentWithRecords();
  const profile = createProfile({
    id: 'usr_reload', name: 'ذخیره‌شده', kind: 'trading',
    preferences: { accent: '#ffb74d', density: 'compact' }
  });
  data.preferences = normalizePreferences({
    ...data.preferences, profiles: [profile], activeProfileId: profile.id
  });
  assert.equal(data.schemaVersion, SCHEMA_VERSION);

  const reloaded = parseDataJson(serializeData(data));
  assert.equal(reloaded.schemaVersion, SCHEMA_VERSION, 'the current contract is claimed, not an invented version');
  assert.deepEqual(reloaded.preferences.profiles, [profile]);
  assert.equal(reloaded.preferences.activeProfileId, 'usr_reload');
  assert.equal(summaryOf(reloaded), summaryOf(data), 'a reload changes no record');
  assert.equal(activeProfile(reloaded.preferences).profile.id, 'usr_reload');

  // A document written before profiles existed opens with the documented
  // defaults and no migration.
  const legacy = documentWithRecords();
  delete legacy.preferences.profiles;
  delete legacy.preferences.activeProfileId;
  const upgraded = parseDataJson(serializeData(legacy));
  assert.deepEqual(upgraded.preferences.profiles, []);
  assert.equal(upgraded.preferences.activeProfileId, DEFAULT_PROFILE_ID);
  assert.equal(activeProfile(upgraded.preferences).fellBack, false);
  assert.equal(summaryOf(upgraded), summaryOf(legacy));

  // A settings reset restores the look but never deletes the user's list.
  const reset = resetPreferences(data.preferences);
  assert.deepEqual(reset.profiles, [profile], 'a saved profile is authored content');
  assert.equal(reset.activeProfileId, DEFAULT_PROFILE_ID);
  assert.equal(reset.theme, 'dark');
});

test('the profile caps are enforced', () => {
  const many = Array.from({ length: PROFILE_MAX_COUNT + 5 }, (_, index) => createProfile({
    id: `usr_cap${index}`, name: `پروفایل ${index}`, preferences: { accent: '#123456' }
  }));
  assert.equal(normalizeProfileList(many).length, PROFILE_MAX_COUNT);
  assert.equal(normalizeProfileList(many)[PROFILE_MAX_COUNT - 1].id, `usr_cap${PROFILE_MAX_COUNT - 1}`);
  assert.equal(normalizeProfileList('nope'), undefined, 'a damaged list falls back to the default');
});

test('the module stays pure and does not import the document layer', () => {
  for (const forbidden of ['document.', 'window.', 'localStorage', 'sessionStorage', 'fetch(', 'console.', 'XMLHttpRequest']) {
    assert.equal(source.includes(forbidden), false, `profiles.js must not use ${forbidden}`);
  }
  assert.equal(/from '\.\/storage\.js'/.test(source), false, 'profiles.js must not import storage.js');
  assert.match(source, /from '\.\/appearance\.js'/, 'the appearance module is the one shared value source');
});

test('every profile string exists in both locales', () => {
  const keys = [
    'profiles', 'profilesHint', 'profilePresets', 'profileSavedList', 'profileActive',
    'profileApply', 'profileApplied', 'profileFallback', 'profileSaveCurrent', 'profileName',
    'profileNamePlaceholder', 'profileKind', 'profileKindPersonal', 'profileKindWork',
    'profileKindTrading', 'profileSave', 'profileSavedToast', 'profileNameRequired',
    'profileLimit', 'profileInvalid', 'profileMissing', 'profileDelete', 'profileDeleteConfirm',
    'profileDeleted', 'profileExport', 'profileExportSaved', 'profileImport', 'profileImported',
    'profileImportedIgnored', 'profileTooLarge', 'profileInvalidJson', 'profileBadFormat',
    'profileNewerVersion', 'profileEmpty', 'profileBuiltinBadge'
  ];
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
    assert.ok(STRINGS.fa[key].length > 0 && STRINGS.en[key].length > 0, `${key} is not empty`);
  }
  // The preset names are the only strings that come from the profile itself.
  for (const preset of BUILTIN_PROFILES) {
    assert.equal(typeof preset.name, 'string');
    assert.equal(typeof preset.nameEn, 'string');
  }
});

test('the settings surface wires every profile action to the controller', () => {
  const settings = fs.readFileSync(
    path.join(ROOT, 'src/ShavinCalendar.App/Web/js/ui/settings.js'), 'utf8'
  );
  const app = fs.readFileSync(
    path.join(ROOT, 'src/ShavinCalendar.App/Web/js/ui/app.js'), 'utf8'
  );
  // The dialog builds one panel per section id, so the profiles panel is
  // `#profilesSection` and it exists exactly once.
  assert.match(settings, /\{ id: 'profiles', titleKey: 'profiles'/, 'the settings surface has one profiles section');
  assert.match(settings, /id: `\$\{section\.id\}Section`/, 'every section panel id derives from its section id');
  assert.match(settings, /dataset: \{ profileApply:/, 'every row can be applied');
  assert.match(settings, /dataset: \{ profileExport:/, 'every row can be exported');
  assert.match(settings, /dataset: \{ profileDelete:/, 'a saved row can be deleted');
  assert.match(settings, /id: 'profileSaveBtn'/, 'the current look can be saved');
  assert.match(settings, /id: 'profileImportBtn'/, 'a profile file can be imported');
  assert.match(app, /applyProfileById\(id\)/, 'the controller applies a profile');
  assert.match(app, /saveCurrentAsProfile\(\{ name, kind \} = \{\}\)/, 'the controller saves the look');
  assert.match(app, /async importProfile\(\)/, 'the controller imports a file');
  assert.match(app, /async exportProfileById\(id\)/, 'the controller exports a file');
  // The write path is the one validated preference update, never a record edit.
  // `\s+` keeps the assertion valid when the checkout uses CRLF.
  assert.match(app, /const result = switchProfile\(this\.data\.preferences, id\);\s+this\.updatePrefs\(result\.preferences\);/);
});
