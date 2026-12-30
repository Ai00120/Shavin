// SHV-14 — Iran holiday year coverage and redistribution provenance.
//
// The bundled Iran dataset is a rule list, not a per-year official announcement:
// `effectiveYears` is an inclusive range and `verifiedYears` is the subset that
// was actually checked against the cited source.  These tests pin that contract,
// prove that 1404 resolves from the rules without any copied or shifted year,
// and prove that a lunar occasion on the last day of its month is not dropped in
// a 29-day year.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createHolidayService,
  datasetDigest,
  integrityState,
  validateDataset
} from '../src/ShavinCalendar.App/Web/js/core/holidays.js';
import { evaluateReleaseGates } from '../src/ShavinCalendar.App/Web/js/core/release-gate.js';
import { jalaliToISO } from '../src/ShavinCalendar.App/Web/js/core/jalali.js';
import { daysInHijriMonth, toHijri } from '../src/ShavinCalendar.App/Web/js/core/hijri.js';
import { createDefaultData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const DATA = new URL('../src/ShavinCalendar.App/Web/data/holidays/', import.meta.url);
const read = (name) => JSON.parse(fs.readFileSync(new URL(name, DATA), 'utf8'));
const ir = read('ir.json');
const un = read('un-observances.json');
const prefs = createDefaultData().preferences;
const service = createHolidayService([ir, un]);
const ENTRY_KEYS = new Set(['kind', 'month', 'day', 'dayRule', 'titleFa', 'titleEn']);
const HIJRI = { provider: 'umalqura', adjust: 0 };

function synthetic(overrides = {}) {
  const dataset = {
    id: 'tq-national',
    country: 'TQ',
    region: '*',
    version: '2026.1',
    provider: 'Synthetic',
    sourceUrl: 'https://example.invalid/holidays',
    license: 'Synthetic fixture',
    licenseStatus: 'verified',
    retrievedAt: '2026-01-01',
    effectiveYears: [2024, 2026],
    official: [{ kind: 'gregorian', month: 1, day: 2, titleFa: 'روز آزمون', titleEn: 'Synthetic Day' }],
    ...overrides
  };
  dataset.integrity = { algorithm: 'sha256', value: datasetDigest(dataset) };
  return dataset;
}

test('the Iran dataset declares 1404 inside its range without claiming verification', () => {
  assert.equal(ir.version, '2026.2');
  assert.deepEqual(ir.effectiveYears, [1403, 1405], 'effectiveYears is an inclusive range, not a year list');
  assert.deepEqual(ir.verifiedYears, [], 'no year is verified against the cited source');
  assert.equal(ir.licenseStatus, 'unconfirmed', 'the redistribution licence stays unconfirmed');
  assert.equal(integrityState(ir), 'verified');

  const coverage = service.coverage('IR');
  assert.equal(coverage.status, 'partial', 'an unconfirmed licence and unverified years are partial');
  assert.deepEqual(coverage.years, [1403, 1405]);
  assert.deepEqual(coverage.verifiedYears, [], 'coverage never invents a verified year');
  assert.equal(coverage.yearsVerified, false, 'a wide range is not a verification');

  const meta = service.metadata().find((item) => item.id === 'ir-official');
  assert.deepEqual(meta.verifiedYears, []);
  assert.equal(meta.authoritative, false);
  assert.equal(meta.reasons[0], 'license-unconfirmed');
});

test('every fixed Jalali statutory entry resolves on its 1404 date', () => {
  assert.equal(jalaliToISO(1404, 1, 1), '2025-03-21', '1404 starts on 21 March 2025');
  for (const entry of ir.official) {
    const iso = jalaliToISO(1404, entry.month, entry.day);
    const found = service.entriesForISO(iso, { preferences: prefs, locale: 'fa' })
      .filter((item) => item.category === 'official');
    assert.ok(found.some((item) => item.titleFa === entry.titleFa),
      `${entry.titleFa} is missing on ${iso} (1404/${entry.month}/${entry.day})`);
  }
});

test('no statutory or lunar entry is dropped in any year of the declared range', () => {
  for (const year of [1403, 1404, 1405]) {
    for (const entry of ir.official) {
      const iso = jalaliToISO(year, entry.month, entry.day);
      assert.ok(service.entriesForISO(iso, { preferences: prefs }).some((item) => item.titleFa === entry.titleFa),
        `${entry.titleFa} is missing in ${year}`);
    }
  }
  // A lunar occasion recorded as the last day of its month must resolve in a
  // 29-day month and in a 30-day month; the old hardcoded `day: 30` silently
  // dropped the whole 1404 observance because Safar 1447 has 29 days.
  const cases = [
    ['2024-09-03', 1403, 30],
    ['2025-08-23', 1404, 29],
    ['2026-08-13', 1405, 30]
  ];
  for (const [iso, year, length] of cases) {
    const hijri = toHijri(iso, HIJRI);
    assert.equal(hijri.hm, 2, `${iso} is in Safar`);
    assert.equal(hijri.hd, length, `${iso} is Safar ${length}`);
    assert.equal(daysInHijriMonth(hijri.hy, 2, HIJRI), length, `Safar ${hijri.hy} has ${length} days`);
    const found = service.entriesForISO(iso, { preferences: prefs })
      .find((item) => item.titleEn === 'Martyrdom of Imam Reza');
    assert.ok(found, `Martyrdom of Imam Reza is missing on ${iso} (${year}, ${length}-day Safar)`);
    assert.equal(found.category, 'religious');
    assert.equal(found.provenance, 'unofficial', 'a lunar occasion stays unofficial');
  }
});

test('the bundled Iran dataset holds no year-specific or copied records', () => {
  for (const list of ['official', 'religious', 'observances']) {
    for (const entry of ir[list] || []) {
      for (const key of Object.keys(entry)) {
        assert.ok(ENTRY_KEYS.has(key), `unexpected entry key "${key}" in ${list}`);
      }
      assert.equal(entry.kind, list === 'official' ? 'jalali' : entry.kind);
    }
  }
  assert.equal(ir.official.length, 10);
  assert.equal(ir.religious.length, 17);
  assert.equal(ir.integrity.value, datasetDigest(ir), 'the payload and its digest agree');
});

test('`dayRule` replaces `day` only for a Hijri month-length rule', () => {
  const ok = synthetic({
    official: [{ kind: 'hijri', month: 2, dayRule: 'last', titleFa: 'آخر صفر', titleEn: 'Last of Safar' }]
  });
  assert.deepEqual(validateDataset(ok), { ok: true, errors: [] });

  const withDay = synthetic({
    official: [{ kind: 'hijri', month: 2, day: 30, dayRule: 'last', titleFa: 'x', titleEn: 'x' }]
  });
  assert.deepEqual(validateDataset(withDay).errors, ['official[0].day']);

  const jalaliRule = synthetic({
    official: [{ kind: 'jalali', month: 2, dayRule: 'last', titleFa: 'x', titleEn: 'x' }]
  });
  assert.deepEqual(validateDataset(jalaliRule).errors, ['official[0].dayRule']);

  const unknownRule = synthetic({
    official: [{ kind: 'hijri', month: 2, dayRule: 'middle', titleFa: 'x', titleEn: 'x' }]
  });
  assert.deepEqual(validateDataset(unknownRule).errors, ['official[0].dayRule']);
});

test('`verifiedYears` must be a unique integer subset of the declared range', () => {
  assert.deepEqual(validateDataset(synthetic({ verifiedYears: [2024, 2025, 2026] })).errors, []);
  assert.deepEqual(validateDataset(synthetic({ verifiedYears: [] })).errors, []);
  assert.deepEqual(validateDataset(synthetic({ verifiedYears: [2024, 2024] })).errors, ['verifiedYears']);
  assert.deepEqual(validateDataset(synthetic({ verifiedYears: [2023] })).errors, ['verifiedYears']);
  assert.deepEqual(validateDataset(synthetic({ verifiedYears: ['2024'] })).errors, ['verifiedYears']);
  assert.deepEqual(validateDataset(synthetic({ verifiedYears: 2024 })).errors, ['verifiedYears']);
});

test('a dataset that declares every year verified reports complete year coverage', () => {
  const cleared = createHolidayService([synthetic({ verifiedYears: [2024, 2025, 2026] })]);
  const coverage = cleared.coverage('TQ');
  assert.equal(coverage.status, 'complete');
  assert.deepEqual(coverage.verifiedYears, [2024, 2025, 2026]);
  assert.equal(coverage.yearsVerified, true);

  const gap = createHolidayService([synthetic({ verifiedYears: [2024, 2026] })]);
  assert.deepEqual(gap.coverage('TQ').verifiedYears, [2024, 2026]);
  assert.equal(gap.coverage('TQ').yearsVerified, false, 'one missing year keeps the range unverified');

  const undeclared = createHolidayService([synthetic()]);
  assert.deepEqual(undeclared.coverage('TQ').verifiedYears, []);
  assert.equal(undeclared.coverage('TQ').yearsVerified, false);
});

test('the release gate never treats an unverified year or licence as satisfied', () => {
  const report = evaluateReleaseGates({
    holidayDatasets: [{
      id: 'ir-official',
      licenseStatus: 'unconfirmed',
      effectiveYears: [1403, 1405],
      verifiedYears: [],
      integrity: 'verified'
    }]
  });
  const gate = report.gates.find((item) => item.id === 'holiday-licence');
  assert.equal(gate.status, 'partial');
  assert.match(gate.detail, /ir-official=unconfirmed/);
  assert.match(gate.detail, /no source-verified year: ir-official \(1403–1405\)/);
  assert.notEqual(report.status, 'stable');

  const clearedButUnverified = evaluateReleaseGates({
    holidayDatasets: [{ id: 'ir-official', licenseStatus: 'verified', effectiveYears: [1403, 1405], verifiedYears: [], integrity: 'verified' }]
  });
  const clearedGate = clearedButUnverified.gates.find((item) => item.id === 'holiday-licence');
  assert.equal(clearedGate.status, 'partial', 'a cleared licence alone does not verify a year');
  assert.match(clearedGate.detail, /no source-verified year/);

  const fullyVerified = evaluateReleaseGates({
    holidayDatasets: [{ id: 'ir-official', licenseStatus: 'verified', effectiveYears: [1403, 1405], verifiedYears: [1403, 1404, 1405], integrity: 'verified' }]
  });
  assert.equal(fullyVerified.gates.find((item) => item.id === 'holiday-licence').status, 'pass');
});
