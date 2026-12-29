// P1-02: canonical UTF-8 size accounting and the import/export size boundary.
// The caps are shared with the C# host (AppPaths.cs); the last test reads that
// file so a change on one side cannot silently drift from the other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  MAX_CANONICAL_BYTES, MAX_JSON_IMPORT_BYTES, MAX_ICS_IMPORT_BYTES, MAX_EXPORT_BYTES,
  EMERGENCY_MAX_BYTES,
  createDefaultData, utf8ByteLength, measureDocumentBytes, serializeData,
  parseDataJson, importDocument, exportDocument, mergeEvents
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { normalizeEvent } from '../src/ShavinCalendar.App/Web/js/core/model.js';

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const mb = (bytes) => bytes / (1024 * 1024);

function documentWithNote(text) {
  const data = createDefaultData();
  data.notes['1403/01/01'] = text;
  return data;
}

// Legacy exporters wrote pretty JSON with \uXXXX escapes for non-ASCII text.
function legacyEscapedJson(data) {
  return JSON.stringify(data, null, 2)
    .replace(/[^\x00-\x7f]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

test('canonical size is measured in UTF-8 bytes, not UTF-16 code units', () => {
  const text = 'تقویم شاوین ۱۴۰۳ 📅';
  assert.equal(utf8ByteLength(text), Buffer.byteLength(text, 'utf8'));
  assert.notEqual(utf8ByteLength(text), text.length, 'multi-byte text must not be measured by string length');

  const data = documentWithNote(text);
  assert.equal(measureDocumentBytes(data), Buffer.byteLength(serializeData(data), 'utf8'));
});

test('the canonical cap boundary is exact for multi-byte text', () => {
  const data = documentWithNote('');
  const base = measureDocumentBytes(data);
  // Persian characters are two UTF-8 bytes each, so the padding is not a
  // character count: the last bytes are filled with single-byte ASCII.
  data.notes['1403/01/01'] = 'ا'.repeat(Math.floor((MAX_CANONICAL_BYTES - base) / 2));
  const remainder = MAX_CANONICAL_BYTES - measureDocumentBytes(data);
  data.notes['1403/01/01'] += 'a'.repeat(remainder);

  assert.equal(measureDocumentBytes(data), MAX_CANONICAL_BYTES, 'document sits exactly on the cap');
  assert.doesNotThrow(() => serializeData(data));

  data.notes['1403/01/01'] += 'a';
  assert.equal(measureDocumentBytes(data), MAX_CANONICAL_BYTES + 1);
  assert.throws(() => serializeData(data), /5 MB/);
});

test('legacy pretty/escaped input above the canonical cap is parsed and canonical-validated', () => {
  const data = documentWithNote('یادداشت فارسی '.repeat(76000));
  const raw = legacyEscapedJson(data);
  const rawBytes = utf8ByteLength(raw);

  assert.ok(rawBytes > MAX_CANONICAL_BYTES, `raw legacy text (${rawBytes}) must exceed the canonical cap`);
  assert.ok(rawBytes <= MAX_JSON_IMPORT_BYTES, `raw legacy text (${rawBytes}) must fit the raw import cap`);
  assert.ok(measureDocumentBytes(data) <= MAX_CANONICAL_BYTES);

  const parsed = parseDataJson(raw);
  assert.equal(parsed.notes['1403/01/01'], data.notes['1403/01/01']);
  assert.equal(importDocument(raw).data.notes['1403/01/01'], data.notes['1403/01/01']);
});

test('input beyond the raw import cap is rejected before it is parsed', () => {
  const tooBig = 'x'.repeat(MAX_JSON_IMPORT_BYTES + 1);
  const expected = new RegExp(`${mb(MAX_JSON_IMPORT_BYTES)} MB legacy input limit`);
  assert.throws(() => parseDataJson(tooBig), expected);
  assert.throws(() => importDocument(tooBig), expected);
});

test('legacy input whose canonical form exceeds the document cap is rejected', () => {
  // Compact JSON stays under the raw cap, but the normalised document is over
  // the canonical cap, so it must never reach the live document.
  const data = documentWithNote('ی'.repeat(MAX_CANONICAL_BYTES / 2 + 1000));
  const raw = JSON.stringify(data);
  assert.ok(utf8ByteLength(raw) <= MAX_JSON_IMPORT_BYTES);
  assert.ok(utf8ByteLength(raw) > MAX_CANONICAL_BYTES);
  assert.throws(() => parseDataJson(raw), /5 MB/);
  assert.throws(() => importDocument(raw), /5 MB/);
});

test('a failed import leaves the live document byte-identical', () => {
  const live = createDefaultData();
  live.events.push(normalizeEvent({
    uid: 'keep@uid', title: 'Keep', start: { date: '2024-01-01', time: '09:00', tz: 'UTC' }
  }));
  const before = sha256(JSON.stringify(live));

  const invalid = {
    events: [{ ...live.events[0], uid: 'bad@uid', start: { ...live.events[0].start, tz: 'Invalid/Zone' } }],
    tasks: [],
    notes: {}
  };
  assert.throws(() => mergeEvents(live, invalid, 'duplicate'));
  assert.equal(sha256(JSON.stringify(live)), before, 'invalid import must not touch the live document');

  const oversized = { events: [], tasks: [], notes: { big: 'a'.repeat(MAX_CANONICAL_BYTES) } };
  assert.throws(() => mergeEvents(live, oversized, 'skip'), /5 MB/);
  assert.equal(sha256(JSON.stringify(live)), before, 'oversized merge must not touch the live document');
});

test('an export beyond the documented export cap fails with an explicit error', () => {
  const small = createDefaultData();
  assert.match(exportDocument(small), /"format": "shavin-calendar"/);

  const build = (keys) => {
    const data = createDefaultData();
    for (let i = 0; i < keys; i += 1) data.notes[`k${i}`] = '';
    return data;
  };
  // Line-dense documents are the only way an export outgrows its cap: the
  // envelope re-indents every line of the document one level deeper.
  let keys = 285000;
  let data = build(keys);
  while (measureDocumentBytes(data) > MAX_CANONICAL_BYTES) {
    keys -= 1000;
    data = build(keys);
  }
  const canonical = measureDocumentBytes(data);
  assert.ok(canonical <= MAX_CANONICAL_BYTES);
  assert.ok(utf8ByteLength(JSON.stringify({ format: 'shavin-calendar', exportedAt: '', data }, null, 2)) > MAX_EXPORT_BYTES);
  assert.throws(() => exportDocument(data), new RegExp(`${mb(MAX_EXPORT_BYTES)} MB export limit`));
});

test('the C# host and the UI enforce the same size caps', () => {
  const source = readFileSync(new URL('../src/ShavinCalendar.Core/AppPaths.cs', import.meta.url), 'utf8');
  const declared = new Map(
    [...source.matchAll(/public const long (\w+) = ([^;]+);/g)].map((match) => [match[1], match[2].trim()])
  );
  const resolve = (name) => {
    const expression = declared.get(name);
    assert.ok(expression, `AppPaths.${name} must be declared`);
    const substituted = expression.replace(/[A-Za-z_]\w*/g, (identifier) => {
      assert.ok(declared.has(identifier), `AppPaths.${name} references unknown constant ${identifier}`);
      return resolve(identifier);
    });
    assert.match(substituted, /^[\d\s+*\-()]+$/, `unsupported expression in AppPaths.${name}: ${expression}`);
    return String(Function(`"use strict"; return (${substituted});`)());
  };

  assert.equal(Number(resolve('MaxDataBytes')), MAX_CANONICAL_BYTES);
  assert.equal(Number(resolve('MaxJsonImportBytes')), MAX_JSON_IMPORT_BYTES);
  assert.equal(Number(resolve('MaxIcsImportBytes')), MAX_ICS_IMPORT_BYTES);
  assert.equal(Number(resolve('MaxExportBytes')), MAX_EXPORT_BYTES);
  assert.equal(Number(resolve('MaxEmergencyBytes')), EMERGENCY_MAX_BYTES);
});
