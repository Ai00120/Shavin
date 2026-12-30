// SHV-07: the page still sees one logical document.  These tests prove the
// parts of the sharded contract that live on the JavaScript side: the version
// bump, the version bump's fixed point, the host-owned manifest that must never
// become document data, and the aggregate usage rows the settings surface
// shows.  The physical transaction is covered by the Core tests
// (`ShardedDocumentStoreTests`, `ShardedBackupTests`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SCHEMA_VERSION, MAX_CANONICAL_BYTES, TOTAL_STORAGE_MAX_BYTES, SHARD_MAX_BYTES,
  assertSavableDocument, measureDocumentBytes, serializeData,
  SHARDS_FOLDER, SHARD_MANIFEST_FORMAT, SHARD_MANIFEST_VERSION,
  isShardedDocument, stripShardManifest, migrateV4ToV5, upgradeData, createDefaultData
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  formatBytes, storageUsageRows, STORAGE_USAGE_ROWS, STORAGE_USAGE_MAX_BYTES
} from '../src/ShavinCalendar.App/Web/js/core/storage-health.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r\n/g, '\n');
const MIB = 1024 * 1024;

const manifestFile = (collection, year, generation = 1) => ({
  collection,
  year,
  path: `shards/g${String(generation).padStart(6, '0')}/${collection}-${String(year).padStart(4, '0')}.json`,
  bytes: 120,
  sha256: 'a'.repeat(64),
  records: 1
});

test('the page and the host agree on the sharded schema version', () => {
  assert.equal(SCHEMA_VERSION, 5);
  const layout = read('src/ShavinCalendar.Core/ShardLayout.cs');
  assert.match(layout, /DocumentSchemaVersion = 5;/, 'the host contract is version 5');
  assert.match(layout, /Format = "shavin-shards";/, 'the manifest format is the one the page recognises');
  assert.equal(SHARD_MANIFEST_FORMAT, 'shavin-shards');
  assert.equal(SHARD_MANIFEST_VERSION, 1);
  assert.equal(SHARDS_FOLDER, 'shards');
});

test('one file and the whole set have separate, explicit bounds', () => {
  assert.equal(SHARD_MAX_BYTES, MAX_CANONICAL_BYTES, 'a shard is capped like the core file');
  assert.equal(SHARD_MAX_BYTES, 5 * MIB);
  assert.equal(TOTAL_STORAGE_MAX_BYTES, 20 * MIB);
  assert.equal(STORAGE_USAGE_MAX_BYTES, TOTAL_STORAGE_MAX_BYTES);
  const appPaths = read('src/ShavinCalendar.Core/AppPaths.cs');
  assert.match(appPaths, /MaxShardBytes = MaxDataBytes;/);
  assert.match(appPaths, /StorageTotalMaxBytes = MaxJsonImportBytes;/);
});

test('v4 to v5 is a version bump and a fixed point', () => {
  const v4 = {
    schemaVersion: 4,
    events: [{ id: 'evt-1', title: 'رویداد', start: { date: '2026-12-13' } }],
    trades: [],
    meta: { schemaMigrations: [{ key: 'v3-to-v4', from: 3, to: 4, at: '2026-12-01T00:00:00.000Z' }] }
  };
  const once = migrateV4ToV5(v4);
  assert.equal(once.schemaVersion, 5);
  assert.equal(once.events.length, 1, 'records survive the bump');
  assert.deepEqual(once.meta.schemaMigrations, v4.meta.schemaMigrations, 'no ledger entry is invented');
  const twice = migrateV4ToV5(once);
  assert.deepEqual(twice, once, 'a second run changes nothing');
  assert.equal(v4.schemaVersion, 4, 'the input is never mutated');
});

test('a v4 document upgrades through the whole chain to one logical v5 document', () => {
  const upgraded = upgradeData({
    schemaVersion: 4,
    events: [{ id: 'evt-1', title: 'رویداد', start: { date: '2026-12-13', time: '09:00', tz: 'UTC' }, durationMinutes: 30 }],
    tasks: [],
    notes: {},
    inbox: [],
    trades: [],
    focus: { targetMinutes: 120, sessions: [], active: null },
    meta: {}
  });
  assert.equal(upgraded.schemaVersion, 5);
  assert.deepEqual(upgraded.events.map((event) => event.id), ['evt-1']);
  assert.ok(Array.isArray(upgraded.trades), 'the inline collection stays an array');
  assert.equal(Object.prototype.hasOwnProperty.call(upgraded, 'shards'), false, 'the page never owns the manifest');
});

test('the host manifest is recognised and never treated as document data', () => {
  const core = {
    schemaVersion: 5,
    events: [],
    trades: [],
    shards: { format: SHARD_MANIFEST_FORMAT, version: 1, layout: 'year', files: [manifestFile('events', 1403), manifestFile('trades', 1404, 2)] }
  };
  assert.equal(isShardedDocument(core), true);
  assert.equal(isShardedDocument({ ...core, shards: { ...core.shards, format: 'other' } }), false);
  assert.equal(isShardedDocument({ ...core, shards: { ...core.shards, files: [{ ...manifestFile('events', 1403), path: '../escape/events-1403.json' }] } }), false);
  assert.equal(isShardedDocument({ ...core, shards: { ...core.shards, files: [{ ...manifestFile('notes', 1403) }] } }), false);

  const logical = stripShardManifest(core);
  assert.equal(Object.prototype.hasOwnProperty.call(logical, 'shards'), false);
  assert.deepEqual(logical.events, core.events);

  // A stray manifest in a bridge payload is dropped before the document is
  // normalised, so a host key can never be written back as a document section.
  const upgraded = upgradeData({ ...core, preferences: {} });
  assert.equal(Object.prototype.hasOwnProperty.call(upgraded, 'shards'), false);
});

test('an empty document is not a sharded one', () => {
  assert.equal(isShardedDocument(createDefaultData()), false);
  assert.equal(isShardedDocument(null), false);
  assert.equal(stripShardManifest(createDefaultData()).schemaVersion, SCHEMA_VERSION);
});

test('byte formatting stays short and stable', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(999), '999 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(512 * 1024), '512 KB');
  assert.equal(formatBytes(5 * MIB), '5.0 MB');
  assert.equal(formatBytes(-10), '0 B');
  assert.equal(formatBytes('nope'), '0 B');
});

test('the save path is bounded by the aggregate budget, not one file', () => {
  // A logical document between the 5 MiB single-file cap and the 20 MiB
  // aggregate budget is savable: the host splits it into year shards, each
  // inside its own per-file bound.  Above the budget it is refused with the
  // documented code, and the emergency journal is the rescue path.
  const between = createDefaultData();
  between.notes['1403/01/01'] = 'ی'.repeat(Math.floor((6 * MIB) / 2));
  assert.ok(measureDocumentBytes(between) > SHARD_MAX_BYTES, 'the fixture is over the single-file cap');
  assert.ok(measureDocumentBytes(between) < TOTAL_STORAGE_MAX_BYTES);
  assert.doesNotThrow(() => assertSavableDocument(between));
  assert.throws(() => serializeData(between), /5 MB/, 'one file still obeys the per-file cap');

  const over = createDefaultData();
  over.notes['1403/01/01'] = 'ی'.repeat(Math.floor(TOTAL_STORAGE_MAX_BYTES / 2) + 4096);
  assert.ok(measureDocumentBytes(over) > TOTAL_STORAGE_MAX_BYTES);
  assert.throws(() => assertSavableDocument(over), /20 MB storage budget/);
  assert.throws(() => serializeData(over), /5 MB/);
});

test('aggregate usage reports every bucket separately', () => {
  const rows = storageUsageRows({
    coreBytes: 4096, shardBytes: 8192, trashBytes: 512, attachmentBytes: 2048
  });
  assert.deepEqual(rows.map((row) => row.kind), [...STORAGE_USAGE_ROWS]);
  assert.deepEqual(rows.map((row) => row.key), [
    'storageUsageCore', 'storageUsageShards', 'storageUsageTrash', 'storageUsageAttachments'
  ]);
  assert.deepEqual(rows.map((row) => row.bytes), [4096, 8192, 512, 2048]);
  assert.deepEqual(storageUsageRows({ unsupported: true }), []);
  assert.deepEqual(storageUsageRows(null), []);
  assert.deepEqual(storageUsageRows({ coreBytes: -5, shardBytes: 'x' }).map((row) => row.bytes), [0, 0, 0, 0]);
});
