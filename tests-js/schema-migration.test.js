// Schema v4 (P8-02 / DAT-02, DAT-04, DAT-09, ADR-014): the v3 -> v4 migration
// must be transactional, idempotent, backed up before the write, and it must
// never drop unknown data or an unsupported RRULE part.  Every case here runs
// against the checked-in v3 fixtures in `tests-js/fixtures/schema/`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  SCHEMA_VERSION, DOCUMENT_KEYS, V3_TO_V4_MIGRATION, V2_TO_V3_MIGRATION,
  MIGRATION_BACKUP_PENDING, MIGRATION_BACKUP_VERIFIED,
  createDefaultData, upgradeData, migrateV3ToV4, validateData, serializeData,
  parseDataJson, hasPendingMigrationBackup, confirmMigrationBackup
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { buildRRule } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE_DIR = path.join(import.meta.dirname, 'fixtures', 'schema');
const STORAGE_FILE = path.join(ROOT, 'src/ShavinCalendar.App/Web/js/core/storage.js');
const HOST_STORE_FILE = path.join(ROOT, 'src/ShavinCalendar.Core/DataFileStore.cs');
const HOST_WINDOW_FILE = path.join(ROOT, 'src/ShavinCalendar.App/MainWindow.xaml.cs');
// A fixed clock makes "the second run changed nothing" a byte comparison.
const NOW = '2026-12-17T09:00:00.000Z';

const V3_FIXTURES = [
  'v3-full.json',
  'v3-minimal.json',
  'v3-unknown-keys.json',
  'v3-unsupported-rrule.json',
  'v3-damaged.json',
  'v3-duplicate-ids.json'
];

const readText = (file) => fs.readFileSync(file, 'utf8');
const loadFixture = (name) => JSON.parse(readText(path.join(FIXTURE_DIR, name)));
const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/** Drops the timestamps the normalisers refresh on every load (documented). */
function stripVolatile(document) {
  const copy = JSON.parse(JSON.stringify(document));
  delete copy.meta.updatedAt;
  for (const kind of ['events', 'tasks', 'inbox', 'trades']) {
    for (const record of copy[kind] || []) delete record.updatedAt;
  }
  return copy;
}

test('the contract is schema v4 and it lists every document key it understands', () => {
  assert.equal(SCHEMA_VERSION, 5, 'SHV-07 sharded storage is the only reason this number moved past v4');
  for (const key of ['events', 'tasks', 'notes', 'inbox', 'trades', 'focus', 'meta']) {
    assert.ok(DOCUMENT_KEYS.includes(key), `${key} is part of the v4 contract`);
  }
});

test('every v3 fixture migrates to v4 and passes the writer validator (AC-5)', () => {
  for (const name of V3_FIXTURES) {
    const upgraded = upgradeData(loadFixture(name), { now: NOW });
    assert.equal(upgraded.schemaVersion, SCHEMA_VERSION, `${name}: version`);
    const validation = validateData(upgraded);
    assert.deepEqual(validation.errors, [], `${name}: validates`);
    assert.equal(
      upgraded.meta.schemaMigrations.filter((entry) => entry.key === V3_TO_V4_MIGRATION).length,
      1,
      `${name}: exactly one ledger entry`
    );
    assert.equal(upgraded.meta.schemaMigrations[0].from, 3, `${name}: records the source version`);
    assert.equal(upgraded.meta.schemaMigrations[0].to, 4, `${name}: records the target version`);
  }
});

test('a second run changes no byte, so the migration is idempotent (AC-2)', () => {
  for (const name of V3_FIXTURES) {
    const once = upgradeData(loadFixture(name), { now: NOW });
    const onceJson = serializeData(once);
    const twice = upgradeData(JSON.parse(onceJson), { now: NOW });
    assert.equal(serializeData(twice), onceJson, `${name}: second run is byte-identical`);
    // A later clock still cannot re-date the migration or add a second entry.
    const later = upgradeData(JSON.parse(onceJson), { now: '2027-01-01T00:00:00.000Z' });
    assert.equal(later.meta.schemaMigrations.length, once.meta.schemaMigrations.length, `${name}: no extra entry`);
    assert.equal(later.meta.schemaMigrations[0].at, once.meta.schemaMigrations[0].at, `${name}: the ledger keeps its date`);
    assert.deepEqual(stripVolatile(later), stripVolatile(once), `${name}: only load timestamps differ`);
  }
});

test('a v2 document records both executed steps in order', () => {
  const upgraded = upgradeData({
    version: 2,
    updated: '2024-05-01T10:00:00Z',
    prefs: { theme: 'light' },
    notes: { '1403/01/01': 'یادداشت نوروز' },
    events: { '1403/01/03': ['رویداد قدیمی'] }
  }, { now: NOW });
  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(upgraded.meta.schemaMigrations.map((entry) => entry.key), [V2_TO_V3_MIGRATION, V3_TO_V4_MIGRATION]);
  assert.equal(upgraded.meta.schemaMigrations[0].from, 2);
  assert.equal(upgraded.events.length, 1, 'the legacy event survived the whole chain');
});

test('the minimal v3 document gains the explicit v4 sections', () => {
  const upgraded = upgradeData(loadFixture('v3-minimal.json'), { now: NOW });
  assert.deepEqual(upgraded.inbox, []);
  assert.deepEqual(upgraded.trades, []);
  assert.equal(upgraded.focus.targetMinutes, 120);
  assert.deepEqual(upgraded.focus.sessions, []);
});

test('the ADR and the schema documents declare the same next version (AC-1)', () => {
  const architecture = readText(path.join(ROOT, 'docs/ARCHITECTURE_FA.md'));
  assert.match(architecture, /### ADR-014/, 'the version needs a recorded decision');
  assert.match(architecture, /schemaVersion: 5/);
  const schemaDoc = readText(path.join(ROOT, 'docs/DATA_SCHEMA_FA.md'));
  assert.match(schemaDoc, /"schemaVersion": 4/);
  assert.match(schemaDoc, /schemaMigrations/, 'the ledger is documented, not invented at runtime');
  const migrationDoc = readText(path.join(ROOT, 'docs/MIGRATION_GUIDE_FA.md'));
  assert.match(migrationDoc, /نسخه ۳ به ۴/);
  assert.match(migrationDoc, /idempotent/);
});

test('the host verifies an independent pre-migration backup before it replaces the file (AC-1, DAT-04)', () => {
  const store = readText(HOST_STORE_FILE);
  assert.match(store, /CreateTimestampedBackupCoreAsync\("pre-migration"/);
  assert.match(store, /ComputeSha256Async\(_dataPath/);
  assert.match(store, /ComputeSha256Async\(destination/);
  assert.match(store, /string\.Equals\(sourceHash, destinationHash/);
  // The backup must happen before the staged write, never after the replace.
  assert.ok(
    store.indexOf('"pre-migration"') < store.indexOf('temporaryPath = _dataPath + ".tmp"'),
    'the verified backup is taken before the staged write'
  );
  const window = readText(HOST_WINDOW_FILE);
  // The reason reaches the host as a bounded code, never as free text: the
  // validator normalizes it and the host logs only that code (P8-04 / SEC-02).
  assert.match(window, /BridgeMessageValidator\.ReadSaveReason\(message\.Root\)/);
  assert.match(window, /var migration = reason == "migration";/);
  assert.match(window, /_shards\.SaveAsync\(message\.Data\.Value, migration\)/);
});

test('unknown top-level keys are carried verbatim and only their names are reported (AC-3)', () => {
  const fixture = loadFixture('v3-unknown-keys.json');
  const upgraded = upgradeData(fixture, { now: NOW });
  assert.deepEqual(upgraded['x-legacyWidget'], fixture['x-legacyWidget'], 'the value is untouched');
  assert.deepEqual(upgraded['x-legacyCounters'], fixture['x-legacyCounters']);
  const json = serializeData(upgraded);
  assert.ok(json.includes('"x-legacyWidget"'), 'the key reaches the file');
  assert.ok(json.includes('"savedAt"'), 'so does its content');
  assert.deepEqual(
    upgraded.meta.schemaMigrations[0].unknownTopLevelKeys,
    ['x-legacyCounters', 'x-legacyWidget'],
    'the ledger names what it preserved'
  );
});

test('an unknown field inside a record is reported by name, never silently dropped (AC-3)', () => {
  const upgraded = upgradeData(loadFixture('v3-unknown-keys.json'), { now: NOW });
  assert.deepEqual(upgraded.meta.schemaMigrations[0].unknownRecordKeys.events, ['x-legacyColor', 'x-legacyWidget']);
  assert.deepEqual(upgraded.meta.schemaMigrations[0].unknownRecordKeys.tasks, ['x-legacyFlag']);
  // The report is a diagnostic: it holds names only, never the user's values.
  const json = JSON.stringify(upgraded.meta.schemaMigrations[0].unknownRecordKeys);
  assert.ok(!json.includes('#ff00ff'), 'no field value is copied into the report');
});

test('an unsupported RRULE part survives the migration and is re-emitted (AC-3, ADR-006)', () => {
  const upgraded = upgradeData(loadFixture('v3-unsupported-rrule.json'), { now: NOW });
  const event = upgraded.events[0];
  assert.deepEqual(event.recurrence.unsupported, ['BYSETPOS=1', 'X-SHAVIN-EXTRA=keep-me']);
  const rule = buildRRule(event.recurrence);
  assert.ok(rule.includes('BYSETPOS=1'), 'the part is written back');
  assert.ok(rule.includes('X-SHAVIN-EXTRA=keep-me'));
  assert.deepEqual(event.unsupportedProperties, ['ATTENDEE', 'SEQUENCE'], 'the ICS report survives too');
  assert.ok(serializeData(upgraded).includes('BYSETPOS=1'));
});

test('a damaged record is quarantined with its raw form instead of being deleted', () => {
  const upgraded = upgradeData(loadFixture('v3-damaged.json'), { now: NOW });
  assert.equal(upgraded.events.length, 1, 'only the healthy event is displayed');
  assert.equal(upgraded.meta.invalidEvents.length, 2, 'both damaged events are kept for diagnostics');
  assert.ok(upgraded.meta.invalidEvents.every((entry) => entry.raw && entry.reason));
  assert.equal(upgraded.meta.invalidInboxItems.length, 1, 'the non-object capture is quarantined');
  assert.equal(upgraded.meta.invalidTradeEntries.length, 1, 'the non-object plan is quarantined');
  assert.equal(upgraded.inbox.length, 1);
  assert.equal(upgraded.trades.length, 1);
  assert.equal(upgraded.meta.invalidFocusSessions.length, 1, 'the broken session never becomes a fake timer');
  assert.equal(upgraded.focus.sessions.length, 1);
  assert.deepEqual(validateData(upgraded).errors, []);
});

test('duplicate ids are re-keyed and no record is lost', () => {
  const upgraded = upgradeData(loadFixture('v3-duplicate-ids.json'), { now: NOW });
  assert.equal(upgraded.events.length, 2);
  assert.equal(new Set(upgraded.events.map((event) => event.id)).size, 2);
  assert.equal(upgraded.tasks.length, 2);
  assert.equal(upgraded.inbox.length, 2);
  assert.equal(new Set(upgraded.inbox.map((item) => item.id)).size, 2);
});

test('the migration never mutates the document it was given (AC-4)', () => {
  for (const name of V3_FIXTURES) {
    const fixture = loadFixture(name);
    const snapshot = JSON.stringify(fixture);
    const frozen = JSON.parse(snapshot);
    const deepFreeze = (value) => {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
      }
      return value;
    };
    deepFreeze(frozen);
    const upgraded = migrateV3ToV4(frozen, { now: NOW });
    assert.notEqual(upgraded, frozen, `${name}: a new candidate is returned`);
    assert.equal(JSON.stringify(fixture), snapshot, `${name}: the source object is untouched`);
  }
});

test('a truncated file is refused and the source file stays byte-identical (AC-4)', () => {
  const file = path.join(FIXTURE_DIR, 'v3-truncated.txt');
  const before = sha256(readText(file));
  assert.throws(() => parseDataJson(readText(file)), SyntaxError, 'the parser refuses a half-written file');
  assert.equal(sha256(readText(file)), before, 'nothing rewrote the source');
  assert.throws(() => parseDataJson('[]'), /JSON object|object/);
});

test('a candidate that fails validation can never be written back (AC-4)', () => {
  const upgraded = upgradeData(loadFixture('v3-full.json'), { now: NOW });
  const broken = JSON.parse(JSON.stringify(upgraded));
  broken.meta.schemaMigrations = [{ key: '', from: 'three', to: null }];
  const validation = validateData(broken);
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.includes('meta.schemaMigrations[0]'));
  assert.throws(() => serializeData(broken), /Refusing to serialise invalid data/);
  // The valid candidate is unaffected by the failed attempt.
  assert.deepEqual(validateData(upgraded).errors, []);
});

test('the backup stays pending until the host confirms the migration write (AC-1)', () => {
  const upgraded = upgradeData(loadFixture('v3-full.json'), { now: NOW });
  assert.equal(upgraded.meta.schemaMigrations[0].backup, MIGRATION_BACKUP_PENDING);
  assert.equal(hasPendingMigrationBackup(upgraded), true, 'the first write must be a migration save');

  const confirmed = confirmMigrationBackup(upgraded);
  assert.equal(confirmed.meta.schemaMigrations[0].backup, MIGRATION_BACKUP_VERIFIED);
  assert.equal(confirmed.meta.migrationBackedUp, true);
  assert.equal(hasPendingMigrationBackup(confirmed), false);
  assert.equal(confirmMigrationBackup(confirmed), confirmed, 'a duplicate confirmation is a no-op');

  // A reload keeps the confirmed state and does not schedule another backup.
  const reloaded = upgradeData(JSON.parse(serializeData(confirmed)), { now: NOW });
  assert.equal(hasPendingMigrationBackup(reloaded), false);
  assert.equal(reloaded.meta.schemaMigrations.length, 1);
});

test('a v4 document without a ledger entry records the step and waits for its backup', () => {
  const steady = createDefaultData({ now: NOW });
  const bare = JSON.parse(serializeData(steady));
  delete bare.meta.schemaMigrations;
  const upgraded = upgradeData(bare, { now: NOW });
  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION);
  assert.equal(upgraded.meta.schemaMigrations.length, 1, 'the missing step is recorded, not assumed');
  assert.equal(upgraded.meta.schemaMigrations[0].backup, MIGRATION_BACKUP_PENDING);
  assert.equal(hasPendingMigrationBackup(upgraded), true, 'an unproven backup means a migration write');
  // A document this build wrote keeps its verified entry and asks for nothing.
  assert.equal(hasPendingMigrationBackup(confirmMigrationBackup(upgraded)), false);
});

test('a document from a newer schema is never migrated or claimed', () => {
  const future = upgradeData({ ...createDefaultData(), schemaVersion: SCHEMA_VERSION + 1 }, { now: NOW });
  assert.equal(future.meta.readOnlyReason, 'future-schema');
  assert.equal(future.meta.schemaMigrations, undefined, 'no ledger entry is invented');
  assert.equal(hasPendingMigrationBackup(future), false, 'a read-only document is never written');
});

test('storage.js stays pure: no storage, network or logging path', () => {
  const source = readText(STORAGE_FILE);
  assert.doesNotMatch(source, /\blocalStorage\b/);
  assert.doesNotMatch(source, /\bsessionStorage\b/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /\bconsole\./);
  assert.doesNotMatch(source, /\bXMLHttpRequest\b/);
});
