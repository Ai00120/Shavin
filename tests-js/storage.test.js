import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, createDefaultData, migrateV2ToV3, upgradeData, validateData,
  serializeData, parseDataJson, exportDocument, importDocument, mergeEvents, MAX_DATA_BYTES
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { normalizeEvent } from '../src/ShavinCalendar.App/Web/js/core/model.js';

const legacy = {
  version: 2,
  updated: '2024-05-01T10:00:00Z',
  prefs: { theme: 'light', fa_digits: false },
  notes: {
    '1403/01/01': 'یادداشت نوروز',
    '1403/01/02': 'یادداشت دوم'
  },
  events: {
    '1403/01/03': ['رویداد قدیمی', { t: 'رویداد دوم' }],
    '1403/01/04': [{ t: 'رویداد سوم' }]
  }
};

test('v2 data migrates to v3 without losing notes or events', () => {
  // The step itself emits a v3 document; `upgradeData` chains v3 -> v4 after it.
  const step = migrateV2ToV3(legacy);
  assert.equal(step.schemaVersion, 3);
  const migrated = upgradeData(legacy);
  assert.equal(migrated.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(
    migrated.meta.schemaMigrations.map((entry) => entry.key),
    ['v2-to-v3', 'v3-to-v4'],
    'the chain records both executed steps in order'
  );
  assert.equal(migrated.notes['1403/01/01'], 'یادداشت نوروز');
  assert.equal(migrated.notes['1403/01/02'], 'یادداشت دوم');
  assert.equal(migrated.events.length, 3);
  assert.deepEqual(migrated.events.map((e) => e.title).sort(), ['رویداد دوم', 'رویداد سوم', 'رویداد قدیمی'].sort());
  assert.equal(migrated.events[0].allDay, true);
  assert.equal(migrated.events[0].start.date, '2024-03-22');
  assert.equal(migrated.preferences.theme, 'light');
  assert.equal(migrated.preferences.numberingSystem, 'latn');
  assert.equal(migrated.meta.migratedFrom, 2);
  assert.equal(validateData(migrated).ok, true);
});

test('migration is idempotent and stable across repeated upgrades', () => {
  const once = migrateV2ToV3(legacy);
  const twice = upgradeData(once);
  const thrice = upgradeData(JSON.parse(JSON.stringify(twice)));
  assert.equal(twice.schemaVersion, SCHEMA_VERSION);
  assert.equal(twice.events.length, 3);
  assert.equal(twice.notes['1403/01/01'], 'یادداشت نوروز');
  assert.deepEqual(twice.events.map((e) => e.id).sort(), thrice.events.map((e) => e.id).sort());
  assert.equal(twice.meta.migratedFrom, 2);
});

test('malformed legacy entries are preserved as diagnostics, not silently lost', () => {
  const migrated = migrateV2ToV3({
    version: 2,
    notes: {},
    events: { 'bad-key': ['x'], '1403/01/01': ['ok', { t: '' }] }
  });
  assert.equal(migrated.events.length, 1);
  assert.equal(migrated.meta.legacyCounts.skipped, 2);
  assert.ok(migrated.meta.unparsedLegacyEvents.length >= 2);
});

test('duplicate ids are reported and replaced during normalisation', () => {
  const base = normalizeEvent({ id: 'dup', title: 'A', start: { date: '2024-01-01', time: '09:00', tz: 'UTC' } });
  const data = createDefaultData();
  data.events = [base, { ...base }];
  const upgraded = upgradeData(JSON.parse(JSON.stringify(data)));
  const ids = upgraded.events.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('invalid events are quarantined instead of disappearing', () => {
  const data = createDefaultData();
  data.events = [{ id: 'broken', start: { date: 'not-a-date' } }];
  const upgraded = upgradeData(data);
  assert.equal(upgraded.events.length, 0);
  assert.equal(upgraded.meta.invalidEvents.length, 1);
});

test('validation catches schema, date, time and time-zone errors', () => {
  const data = createDefaultData();
  data.events = [normalizeEvent({ title: 'ok', start: { date: '2024-01-01', time: '09:00', tz: 'UTC' } })];
  assert.equal(validateData(data).ok, true);
  const broken = JSON.parse(JSON.stringify(data));
  broken.events[0].start.date = '2024-02-30';
  broken.events[0].start.time = '25:00';
  broken.events[0].start.tz = 'Not/AZone';
  const result = validateData(broken);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('start.date')));
  assert.ok(result.errors.some((e) => e.includes('start.time')));
  assert.ok(result.errors.some((e) => e.includes('start.tz')));
});

test('serialisation refuses invalid data and oversized documents', () => {
  const data = createDefaultData();
  assert.ok(serializeData(data).includes(`"schemaVersion": ${SCHEMA_VERSION}`));
  const broken = { ...data, schemaVersion: 2 };
  assert.throws(() => serializeData(broken));
  const huge = createDefaultData();
  huge.notes.big = 'x'.repeat(MAX_DATA_BYTES);
  assert.throws(() => serializeData(huge), /5 MB/);
});

test('JSON export/import round-trips and merges with conflict strategies', () => {
  const data = createDefaultData();
  const event = normalizeEvent({ uid: 'same@uid', title: 'A', start: { date: '2024-01-01', time: '09:00', tz: 'UTC' } });
  data.events.push(event);
  const document = exportDocument(data);
  const imported = importDocument(document).data;
  assert.equal(imported.events.length, 1);
  const result = mergeEvents(data, imported, 'skip');
  assert.equal(result.skipped, 1);
  const replaced = mergeEvents(data, imported, 'replace');
  assert.equal(replaced.replaced, 1);
  const duplicated = mergeEvents(data, imported, 'duplicate');
  assert.equal(duplicated.added, 1);
  assert.equal(data.events.length, 2);
});


test('merge is transactional when a later incoming event fails normalization', () => {
  const target = createDefaultData();
  const existing = normalizeEvent({ uid: 'shared@uid', title: 'Existing', start: { date: '2024-01-01', time: '09:00', tz: 'UTC' } });
  target.events.push(existing);
  const incoming = {
    events: [
      normalizeEvent({ uid: 'new@uid', title: 'New event', start: { date: '2024-01-02', time: '10:00', tz: 'UTC' } }),
      { ...existing, start: { ...existing.start, tz: 'Invalid/Time_Zone' } }
    ],
    tasks: [],
    notes: {}
  };
  const before = JSON.stringify(target);
  assert.throws(() => mergeEvents(target, incoming, 'duplicate'));
  assert.equal(JSON.stringify(target), before);
});
