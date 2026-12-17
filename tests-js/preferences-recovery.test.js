// Recovery contract for damaged settings: every preference key is validated and
// defaulted on its own, unknown keys survive, and a broken preferences block
// never replaces the document or its events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  SCHEMA_VERSION, defaultPreferences, normalizePreferences, describePreferenceIssues,
  resetPreferences, createDefaultData, upgradeData, validateData, serializeData,
  parseDataJson, importDocument
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'preferences');
const FIXTURE_NAMES = readdirSync(FIXTURE_DIR).filter((name) => name.endsWith('.json')).sort();
const loadFixture = (name) => JSON.parse(readFileSync(join(FIXTURE_DIR, name), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

test('every unhealthy preferences fixture keeps its events and produces a valid document', () => {
  assert.deepEqual(FIXTURE_NAMES, [
    'future-schema.json', 'missing.json', 'null.json', 'out-of-range.json', 'unknown-keys.json', 'wrong-type.json'
  ]);
  for (const name of FIXTURE_NAMES) {
    const fixture = loadFixture(name);
    const upgraded = upgradeData(fixture);
    assert.equal(upgraded.schemaVersion, SCHEMA_VERSION, `${name}: in-memory document stays v3`);
    assert.equal(upgraded.events.length, 2, `${name}: both events survive`);
    assert.deepEqual(upgraded.events.map((event) => event.title), ['رویداد یک', 'رویداد دو'], `${name}: event content`);
    assert.deepEqual(upgraded.events.map((event) => event.id), ['evt-fixture-1', 'evt-fixture-2'], `${name}: event ids`);
    assert.equal(upgraded.notes['2026-12-13'], 'یادداشت نمونه', `${name}: notes survive`);
    assert.equal(validateData(upgraded).ok, true, `${name}: normalised document validates`);
    assert.doesNotThrow(() => serializeData(upgraded), `${name}: normalised document can be saved`);
  }
});

test('missing, null and wrong-type preferences fall back to the documented defaults', () => {
  const defaults = defaultPreferences();
  for (const name of ['missing.json', 'null.json', 'wrong-type.json']) {
    const { preferences } = upgradeData(loadFixture(name));
    assert.deepEqual(preferences, defaults, `${name}: every key is defaulted`);
  }
});

test('out-of-range values are replaced key by key without touching the valid keys', () => {
  const { preferences } = upgradeData(loadFixture('out-of-range.json'));
  assert.equal(preferences.primaryCalendar, 'jalali', 'unknown calendar id falls back');
  assert.deepEqual(preferences.secondaryCalendars, ['jalali'], 'unknown ids are dropped and duplicates collapse');
  assert.equal(preferences.hijriProvider, 'umalqura');
  assert.equal(preferences.hijriAdjust, 0);
  assert.notEqual(preferences.timeZoneId, 'Mars/Olympus_Mons', 'unknown zone is replaced');
  assert.equal(preferences.firstDayOfWeek, 'saturday');
  assert.equal(preferences.numberingSystem, 'arabext');
  assert.equal(preferences.hourCycle, 'h23');
  assert.equal(preferences.theme, 'dark');
  assert.equal(preferences.density, 'comfortable');
  assert.deepEqual(preferences.weekendDays, [5], 'weekend days outside 0..6 are dropped');
  assert.equal(preferences.holidayCountry, 'IR', 'a country code longer than two letters is rejected');
  assert.deepEqual(preferences.holidayCategories, { official: false, observance: true, religious: true }, 'missing categories default to true');
  // The accent default is now "follow the theme" (''), so a damaged colour
  // cannot repaint the UI and a document keeps the accent its theme ships.
  assert.equal(preferences.accent, '');
  // Valid values in the same block are kept, so one bad key does not reset the rest.
  assert.equal(preferences.weekNumbers, true);
  assert.equal(preferences.showHolidays, false);
  assert.equal(preferences.remindersEnabled, true);
  assert.equal(preferences.startupEnabled, false);
});

test('unknown preference keys are preserved and reported by name', () => {
  const fixture = loadFixture('unknown-keys.json');
  const { preferences, meta } = upgradeData(fixture);
  assert.equal(preferences.futureToggle, true);
  assert.deepEqual(preferences.futureNested, { alpha: 1, beta: [1, 2] });
  assert.equal(preferences.futureLabel, 'نسخه بعدی');
  assert.equal(preferences.theme, 'light', 'known keys keep their stored value');
  assert.deepEqual(meta.preferenceIssues, {
    invalid: [], unknown: ['futureLabel', 'futureNested', 'futureToggle']
  });
  assert.equal(serializeData(upgradeData(fixture)).includes('futureToggle'), true, 'unknown keys survive a save');
});

test('a document from a newer schema opens read-only instead of being downgraded', () => {
  const fixture = loadFixture('future-schema.json');
  const upgraded = upgradeData(fixture);
  assert.equal(upgraded.events.length, 2, 'events are still readable');
  assert.equal(upgraded.meta.readOnlyReason, 'future-schema');
  assert.equal(upgraded.meta.futureSchemaVersion, SCHEMA_VERSION + 1);
  assert.equal(upgraded.preferences.theme, 'high-contrast', 'valid settings are still applied');
  assert.equal(upgraded.preferences.futureToggle, true, 'newer preference keys are preserved');
  assert.equal(upgradeData(createDefaultData()).meta.readOnlyReason, undefined, 'current documents stay writable');
});

test('a v3 shaped document with a missing or unreadable schemaVersion keeps its events', () => {
  const base = createDefaultData();
  base.events = [{ id: 'e1', uid: 'e1@test', title: 'A', start: { date: '2026-12-13', time: '10:00', tz: 'UTC' } }];
  const cases = [
    ['null', (doc) => { doc.schemaVersion = null; }],
    ['absent', (doc) => { delete doc.schemaVersion; }],
    ['not a number', (doc) => { doc.schemaVersion = 'three'; }],
    ['numeric string', (doc) => { doc.schemaVersion = '3'; }]
  ];
  for (const [label, mutate] of cases) {
    const doc = clone(base);
    mutate(doc);
    const upgraded = upgradeData(doc);
    assert.equal(upgraded.schemaVersion, SCHEMA_VERSION, `${label}: treated as v3`);
    assert.equal(upgraded.events.length, 1, `${label}: the v2 migration must not drop array events`);
    assert.equal(upgraded.events[0].title, 'A', `${label}: event content`);
  }
  // A real v2 document still migrates.
  const v2 = upgradeData({ version: 2, prefs: { theme: 'light' }, notes: {}, events: { '1403/01/01': ['قدیمی'] } });
  assert.equal(v2.meta.migratedFrom, 2);
  assert.equal(v2.events.length, 1);
});

test('normalisation is idempotent, so a restart does not drift', () => {
  for (const name of FIXTURE_NAMES) {
    const once = upgradeData(loadFixture(name));
    const twice = upgradeData(clone(once));
    assert.deepEqual(twice.preferences, once.preferences, `${name}: preferences stay stable`);
    assert.deepEqual(twice.events.map((event) => event.id), once.events.map((event) => event.id), `${name}: events stay stable`);
    assert.equal(twice.meta.readOnlyReason, once.meta.readOnlyReason, `${name}: read-only flag stays stable`);
  }
});

test('normalizePreferences validates each key independently', () => {
  const defaults = defaultPreferences();
  const normalized = normalizePreferences({
    theme: 'light',
    hijriAdjust: 5,
    weekNumbers: 'yes',
    weekendDays: [6, 6, 3],
    holidayCategories: { official: false }
  });
  assert.equal(normalized.theme, 'light');
  assert.equal(normalized.hijriAdjust, defaults.hijriAdjust);
  assert.equal(normalized.weekNumbers, defaults.weekNumbers);
  assert.deepEqual(normalized.weekendDays, [6, 3]);
  assert.deepEqual(normalized.holidayCategories, { official: false, observance: true, religious: true });
  assert.equal(defaults.holidayRegion, '', 'the default region is every region');
  assert.equal(normalizePreferences({ holidayRegion: 'ts-01' }).holidayRegion, 'TS-01');
  assert.equal(normalizePreferences({ holidayRegion: 'not a region!' }).holidayRegion, '');
  assert.equal(normalizePreferences({ holidayRegion: 42 }).holidayRegion, '');
  assert.deepEqual(normalizePreferences(undefined), defaults);
  assert.deepEqual(normalizePreferences('not an object'), defaults);
  assert.deepEqual(normalizePreferences([1, 2, 3]), defaults);
  // Prototype names are ordinary unknown keys, not known settings.
  const hostile = normalizePreferences({ toString: 'kept', constructor: 'kept', theme: 'light' });
  assert.equal(hostile.toString, 'kept');
  assert.equal(hostile.constructor, 'kept');
  assert.equal(hostile.theme, 'light');
  assert.deepEqual(describePreferenceIssues({ toString: 'x' }).unknown, ['toString']);
});

test('describePreferenceIssues reports names only, never stored values', () => {
  const issues = describePreferenceIssues({ theme: 'neon', weekNumbers: true, secretNote: 'خصوصی' });
  assert.deepEqual(issues.invalid, ['theme']);
  assert.deepEqual(issues.unknown, ['secretNote']);
  assert.equal(JSON.stringify(issues).includes('خصوصی'), false, 'values must not leak into diagnostics');
  assert.deepEqual(describePreferenceIssues(null), { invalid: ['preferences'], unknown: [] });
  assert.deepEqual(describePreferenceIssues(defaultPreferences()), { invalid: [], unknown: [] });
});

test('resetPreferences replaces settings only and keeps language and time zone', () => {
  const current = normalizePreferences({
    uiLocale: 'en', theme: 'high-contrast', weekNumbers: true, timeZoneId: 'Asia/Tehran', futureToggle: true
  });
  const reset = resetPreferences(current);
  assert.equal(reset.uiLocale, 'en');
  assert.equal(reset.timeZoneId, 'Asia/Tehran');
  assert.equal(reset.theme, 'dark');
  assert.equal(reset.weekNumbers, false);
  assert.equal('futureToggle' in reset, false, 'reset restores the documented key set');
  assert.deepEqual(Object.keys(reset).sort(), Object.keys(defaultPreferences()).sort());
});

test('import and restore paths keep events when the settings block is damaged', () => {
  for (const name of FIXTURE_NAMES) {
    const fixture = loadFixture(name);
    const parsed = parseDataJson(JSON.stringify(fixture));
    assert.equal(parsed.events.length, 2, `${name}: parse keeps events`);
    const imported = importDocument(JSON.stringify({ format: 'shavin-calendar', exportedAt: '2026-12-15T00:00:00.000Z', data: fixture }));
    assert.equal(imported.data.events.length, 2, `${name}: import keeps events`);
    assert.equal(validateData(imported.data).ok, true, `${name}: imported document validates`);
  }
});
