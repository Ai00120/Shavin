// SHV-06 fixed the storage-growth decision and SHV-07 implements it.  The
// executable half proves that the rules the ADR fixes are the rules the
// repository's own calendar engine produces (the Jalali year key and the shard
// file name).  The static half proves that the ADR and the contract document
// exist, keep the sections the implementation needs, and that the shipped
// runtime now follows the decision: schema 5, the 5 MiB per-file cap, the
// 20 MiB aggregate budget and the transactional shard store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isoToJalali } from '../src/ShavinCalendar.App/Web/js/core/jalali.js';
import { isValidISO } from '../src/ShavinCalendar.App/Web/js/core/civil.js';
import {
  SCHEMA_VERSION, MAX_CANONICAL_BYTES, MAX_JSON_IMPORT_BYTES, EMERGENCY_MAX_BYTES,
  MAX_EXPORT_BYTES, measureDocumentBytes, createDefaultData
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  STORAGE_WARN_RATIO, STORAGE_HIGH_RATIO, STORAGE_CRITICAL_RATIO, storageCapacity
} from '../src/ShavinCalendar.App/Web/js/core/storage-health.js';
import { normalizeEvent } from '../src/ShavinCalendar.App/Web/js/core/model.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r\n/g, '\n');

const ARCHITECTURE = 'docs/ARCHITECTURE_FA.md';
const CONTRACT = 'docs/STORAGE_GROWTH_FA.md';
const SCHEMA_DOC = 'docs/DATA_SCHEMA_FA.md';
const BACKUP_DOC = 'docs/DATA_AND_BACKUP_FA.md';
const MIGRATION_DOC = 'docs/MIGRATION_GUIDE_FA.md';
const STORAGE_JS = 'src/ShavinCalendar.App/Web/js/core/storage.js';
const APP_PATHS = 'src/ShavinCalendar.Core/AppPaths.cs';
const BRIDGE = 'src/ShavinCalendar.Core/BridgeMessageValidator.cs';
const DATA_STORE = 'src/ShavinCalendar.Core/DataFileStore.cs';

const MIB = 1024 * 1024;
// The planned aggregate budget is tied to the existing import bound so the
// 21 MiB bridge envelope keeps carrying one logical document.
const PLANNED_TOTAL_BYTES = 20 * MIB;
const SHARD_FILE_PATTERN = /^shards\/g\d{6}\/(events|trades)-\d{4}\.json$/;

/** The documented write-side key: Jalali year of the record's own wall date. */
function shardYearOfISO(iso) {
  return isoToJalali(iso).jy;
}

/** The documented shard path: generation first, then collection and year. */
function shardPath(collection, year, generation) {
  const gen = `g${String(generation).padStart(6, '0')}`;
  return `shards/${gen}/${collection}-${String(year).padStart(4, '0')}.json`;
}

function docLineContaining(doc, needle) {
  const line = doc.split('\n').find((candidate) => candidate.includes(needle));
  assert.ok(line, `expected a line containing ${needle}`);
  return line;
}

test('the Jalali year key is what the repository engine produces, not the machine culture', () => {
  // The ADR fixes Nowruz as the year boundary and forbids Intl/Date/culture.
  assert.equal(shardYearOfISO('2026-03-20'), 1404, 'the last day of 1404');
  assert.equal(shardYearOfISO('2026-03-21'), 1405, 'Nowruz 1405');
  assert.equal(shardYearOfISO('2027-03-20'), 1405, 'the last day of 1405');
  assert.equal(shardYearOfISO('2027-03-21'), 1406, 'Nowruz 1406');
  // One Jalali year spans two Gregorian years, so a Gregorian key would split it.
  assert.equal(shardYearOfISO('2026-12-30'), shardYearOfISO('2027-01-02'));
  // A leap Jalali year keeps its 30th day of Esfand.
  assert.equal(shardYearOfISO('2025-03-20'), 1403);
  assert.equal(isoToJalali('2025-03-20').jm, 12);
  assert.equal(isoToJalali('2025-03-20').jd, 30);
  // Only ISO wall dates are valid keys; a Jalali key string is not one.
  assert.equal(isValidISO('2026-03-21'), true);
  assert.equal(isValidISO('1405/01/01'), false);
});

test('the documented boundary table matches the engine', () => {
  const contract = read(CONTRACT);
  for (const [iso, year] of [
    ['2026-03-20', 1404],
    ['2026-03-21', 1405],
    ['2027-03-20', 1405],
    ['2027-03-21', 1406]
  ]) {
    const line = docLineContaining(contract, `\`${iso}\``);
    assert.ok(
      line.includes(`\`events-${year}.json\``),
      `the contract must key ${iso} to events-${year}.json (line: ${line})`
    );
    assert.equal(shardYearOfISO(iso), year, `the engine must agree with the documented key for ${iso}`);
  }
});

test('the shard path builder matches the documented pattern and examples', () => {
  assert.equal(shardPath('events', 1405, 7), 'shards/g000007/events-1405.json');
  assert.equal(shardPath('trades', 1405, 7), 'shards/g000007/trades-1405.json');
  assert.equal(shardPath('trades', 950, 1), 'shards/g000001/trades-0950.json', 'years are zero-padded to four digits');
  for (const example of ['shards/g000007/events-1405.json', 'shards/g000007/trades-1405.json']) {
    assert.match(example, SHARD_FILE_PATTERN);
  }
  assert.doesNotMatch('shards/events-1405.json', SHARD_FILE_PATTERN, 'a shard never sits outside a generation folder');
  assert.doesNotMatch('shards/g000007/tasks-1405.json', SHARD_FILE_PATTERN, 'only events and trades are sharded');
  const contract = read(CONTRACT);
  for (const example of ['shards/g000007/events-1405.json', 'shards/g000007/trades-1405.json']) {
    assert.ok(contract.includes(example), `the contract must show the real path ${example}`);
  }
  assert.ok(
    contract.includes('`shards/g<NNNNNN>\\<collection>-<JYYYY>.json`'),
    'the naming rule is stated once with the Windows folder separator the host uses'
  );
});

test('the ADR records the decision, alternatives, risks, migration, rollback and non-goals', () => {
  const architecture = read(ARCHITECTURE);
  assert.match(architecture, /### ADR-016:/, 'the growth decision needs its own ADR entry');
  const adr = architecture.slice(architecture.indexOf('### ADR-016:'));
  assert.ok(adr.includes('STORAGE_TOTAL_MAX_BYTES'), 'the aggregate budget is part of the decision');
  assert.match(adr, /sharding/);
  // The three remediation options must stay comparable.
  for (const option of ['A)', 'B)', 'C)']) {
    assert.ok(adr.includes(option), `the alternatives table must keep option ${option}`);
  }
  assert.ok(adr.includes('SQLite'), 'option C is named');
  for (const dimension of ['هزینه‌ی مهاجرت', 'نوشتن (write amplification)', 'پشتیبان/بازیابی', 'سازگاری خرابی', 'سازگاری نسخه‌ها', 'ریسک نگه‌داری']) {
    assert.ok(adr.includes(dimension), `the comparison must cover ${dimension}`);
  }
  for (const required of ['rollback', 'non-goals', 'قواعد کلید سال', 'نام‌گذاری و قرارداد فایل‌ها', 'docs/STORAGE_GROWTH_FA.md']) {
    assert.ok(adr.includes(required), `the ADR must contain ${required}`);
  }
  assert.ok(adr.includes('**۵**'), 'the decision names the schema version it needs');
  assert.ok(adr.includes('بالا نمی‌رود'), 'the 5 MiB cap is explicitly not raised');
});

test('the contract document keeps every section SHV-07 needs', () => {
  assert.ok(existsSync(path.join(ROOT, CONTRACT)), 'the contract document exists');
  const contract = read(CONTRACT);
  for (const heading of [
    '## ۴. تصمیم',
    '## ۵. قاعده‌ی کلید سال',
    '## ۶. نام‌گذاری و قرارداد فایل‌ها',
    '## ۷. سند منطقی واحد',
    '## ۸. تراکنش امن',
    '## ۹. مهاجرت v4 → v5',
    '## ۱۰. پشتیبان و بازیابی',
    '## ۱۱. ظرفیت، سنجه و سطل بازیافت',
    '## ۱۲. rollback و downgrade',
    '## ۱۴. non-goals',
    '## ۱۵. آزمون‌هایی که SHV-07 باید بیاورد'
  ]) {
    assert.ok(contract.includes(heading), `the contract must keep the section "${heading}"`);
  }
  for (const rule of [
    'shardYearOfISO',
    'isoToJalali',
    'start.date',
    'recurrenceId',
    'shard-orphan-override',
    'shard-key-drift',
    '`date` (تاریخ طرح)',
    'deletedAt',
    'shard-missing',
    'shard-damaged',
    'shard-format-newer',
    'encrypted-backup-unsupported-layout',
    '`save`'
  ]) {
    assert.ok(contract.includes(rule), `the contract must fix the "${rule}" rule`);
  }
  // The unified document contract must be explicit in both directions.
  assert.ok(contract.includes('سند **inline**'), 'export stays one inline document');
  assert.ok(contract.includes('manifest از نو ساخته می‌شود'), 'the client manifest is never trusted');
});

test('the shipped runtime follows the decision (schema 5, per-file caps, shards present)', () => {
  assert.equal(SCHEMA_VERSION, 5, 'SHV-07 bumped the document to the sharded contract');
  assert.equal(MAX_CANONICAL_BYTES, 5 * MIB, 'the per-file cap is unchanged');
  assert.equal(EMERGENCY_MAX_BYTES, 20 * MIB, 'the emergency journal bound is unchanged');
  assert.equal(MAX_EXPORT_BYTES, MAX_CANONICAL_BYTES + 512 * 1024, 'the export cap is unchanged');

  const appPaths = read(APP_PATHS);
  assert.match(appPaths, /MaxDataBytes = 5 \* 1024 \* 1024;/, 'the host mirrors the 5 MiB core cap');
  assert.match(appPaths, /MaxShardBytes = MaxDataBytes;/, 'the host ties the shard cap to the 5 MiB core cap');
  assert.match(appPaths, /StorageTotalMaxBytes = MaxJsonImportBytes;/, 'the host ties the aggregate budget to the 20 MiB import bound');

  const storage = read(STORAGE_JS);
  assert.match(storage, /SHARD_MAX_BYTES = 5 \* 1024 \* 1024/, 'the page mirrors the shard cap');
  assert.match(storage, /TOTAL_STORAGE_MAX_BYTES = 20 \* 1024 \* 1024/, 'the page mirrors the aggregate budget');

  assert.ok(existsSync(path.join(ROOT, 'src/ShavinCalendar.Core/ShardedDocumentStore.cs')), 'the transactional store exists');
  assert.ok(existsSync(path.join(ROOT, 'src/ShavinCalendar.Core/ShardLayout.cs')), 'the shard layout exists');
});

test('the aggregate budget fits the existing bridge envelope', () => {
  assert.equal(PLANNED_TOTAL_BYTES, MAX_JSON_IMPORT_BYTES, 'the aggregate reuses the documented import bound');
  const bridge = read(BRIDGE);
  assert.match(
    bridge,
    /MaxMessageBytes = \(int\)AppPaths\.MaxEmergencyBytes \+ 1024 \* 1024;/,
    'the bridge envelope is the emergency cap plus one megabyte'
  );
  const messageCap = EMERGENCY_MAX_BYTES + MIB;
  assert.equal(messageCap, 21 * MIB);
  assert.ok(PLANNED_TOTAL_BYTES <= messageCap, 'a save carrying the whole logical document still fits one message');
  const contract = read(CONTRACT);
  assert.ok(contract.includes('۲۰ مگابایت'), 'the contract states the aggregate budget');
  assert.ok(contract.includes('۲۱ مگابایت'), 'the contract states the bridge envelope');
});

test('the capacity meter keeps its thresholds and the documented trash semantics', () => {
  assert.equal(STORAGE_WARN_RATIO, 0.70);
  assert.equal(STORAGE_HIGH_RATIO, 0.85);
  assert.equal(STORAGE_CRITICAL_RATIO, 0.95);
  const limit = 20 * MIB;
  assert.equal(storageCapacity(limit * 0.70, limit).level, 'warn');
  assert.equal(storageCapacity(limit * 0.85, limit).level, 'high');
  assert.equal(storageCapacity(limit * 0.95, limit).level, 'critical');
  assert.equal(storageCapacity(limit + 1, limit).overLimit, true, 'an over-budget set is never clamped');
  assert.ok(storageCapacity(limit * 2, limit).percent > 100, 'an over-budget set reports past 100 percent');

  const contract = read(CONTRACT);
  assert.ok(contract.includes('trashBytes'), 'the meter reports reclaimable trash bytes');
  assert.match(
    contract,
    /در ظرفیت\s+همان shard و در مجموع شمرده می‌شود/,
    'a soft-deleted record counts toward capacity, so Trash is never invisible'
  );
  assert.ok(contract.includes('از مجموع کم نمی‌شود'), 'the trash estimate never rewrites the real total');
});

test('the measured trigger is real, so the decision is not hypothetical', () => {
  const data = createDefaultData();
  const empty = measureDocumentBytes(data);
  const count = 200;
  for (let index = 0; index < count; index += 1) {
    data.events.push(normalizeEvent({
      title: 'جلسه تیم محصول',
      start: { date: '2026-12-13', time: '09:00', tz: 'Asia/Tehran' },
      end: { date: '2026-12-13', time: '10:00' },
      durationMinutes: 60,
      description: 'بررسی وضعیت'
    }));
  }
  const perEvent = (measureDocumentBytes(data) - empty) / count;
  assert.ok(perEvent > 700 && perEvent < 1400, `a Persian event is roughly 1 KB canonical (measured ${perEvent})`);
  const eventsToCap = Math.floor(MAX_CANONICAL_BYTES / perEvent);
  assert.ok(eventsToCap > 3000 && eventsToCap < 8000, `the cap lands in the low thousands of events (${eventsToCap})`);
  assert.ok(read(ARCHITECTURE).includes('۵٬۰۰۰ رویداد'), 'the ADR records the measured trigger');
});

test('the implementation and its documentation agree', () => {
  assert.ok(read(ARCHITECTURE).includes('ShardedDocumentStore'), 'the architecture note names the store');
  assert.ok(read(CONTRACT).includes('schemaVersion: 5'), 'the contract states the shipped version');
  assert.ok(read(CONTRACT).includes('NOT RUN'), 'the Windows status is still explicit');
  assert.ok(read(SCHEMA_DOC).includes('ShardedDocumentStore'), 'the schema document describes the layout');
  assert.ok(read(BACKUP_DOC).includes('shards'), 'the backup document describes the set backup');
  assert.ok(read(MIGRATION_DOC).includes('v4 → v5'), 'the migration guide names the step');
  for (const file of [ARCHITECTURE, CONTRACT, SCHEMA_DOC, BACKUP_DOC, MIGRATION_DOC]) {
    assert.ok(read(file).includes('ADR-016'), `${file} points at the decision`);
  }
});

test('the decision names the documents it is consistent with', () => {
  const contract = read(CONTRACT);
  for (const reference of [
    'docs/DATA_SCHEMA_FA.md',
    'docs/DATA_AND_BACKUP_FA.md',
    'docs/MIGRATION_GUIDE_FA.md',
    'docs/SOFT_DELETE_FA.md',
    'tests-js/storage-growth-adr.test.js'
  ]) {
    assert.ok(contract.includes(reference), `the contract references ${reference}`);
    assert.ok(existsSync(path.join(ROOT, reference)), `${reference} exists`);
  }
});
