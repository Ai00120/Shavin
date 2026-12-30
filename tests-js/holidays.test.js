import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHolidayService, validateDataset, evaluateDataset, integrityState, datasetDigest, planDatasetUpdate, rollbackDatasetUpdate, normalizeRegion, HOLIDAY_CATEGORIES, HOLIDAY_LICENSE_STATUSES } from '../src/ShavinCalendar.App/Web/js/core/holidays.js';
import { createDefaultData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ir = JSON.parse(fs.readFileSync(new URL('../src/ShavinCalendar.App/Web/data/holidays/ir.json', import.meta.url)));
const un = JSON.parse(fs.readFileSync(new URL('../src/ShavinCalendar.App/Web/data/holidays/un-observances.json', import.meta.url)));
const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/holidays/${name}`, import.meta.url)));
const clone = (value) => JSON.parse(JSON.stringify(value));
const service = createHolidayService([ir, un]);
const prefs = createDefaultData().preferences;

test('datasets expose complete source and licence metadata', () => {
  assert.equal(validateDataset(ir).ok, true);
  assert.equal(validateDataset(un).ok, true);
  assert.equal(validateDataset({ id: 'x' }).ok, false);
  const meta = service.metadata();
  assert.equal(meta.length, 2);
  for (const item of meta) {
    assert.ok(item.sourceUrl.startsWith('https://'));
    assert.ok(item.version);
    assert.ok(item.license);
    assert.equal(item.effectiveYears.length, 2);
  }
  assert.deepEqual(HOLIDAY_CATEGORIES, ['official', 'observance', 'religious']);
});

test('Nowruz and fixed official holidays resolve by Jalali date', () => {
  const entries = service.entriesForISO('2025-03-21', { preferences: prefs, locale: 'fa' });
  assert.ok(entries.some((e) => e.titleFa === 'جشن نوروز' && e.category === 'official'));
  const republic = service.entriesForISO('2025-04-01', { preferences: prefs, locale: 'en' });
  assert.ok(republic.some((e) => e.titleEn === 'Islamic Republic Day'));
  assert.equal(service.isHoliday('2025-03-21', { preferences: prefs }), true);
});

test('lunar religious dates are computed with the selected provider and labelled', () => {
  const entries = service.entriesForISO('2024-07-16', { preferences: prefs, locale: 'fa' });
  const ashura = entries.find((e) => e.titleFa === 'عاشورای حسینی');
  assert.ok(ashura);
  assert.equal(ashura.category, 'religious');
  assert.match(ashura.method, /umalqura/);
  const eid = service.entriesForISO('2024-04-10', { preferences: prefs, locale: 'en' });
  assert.ok(eid.some((e) => e.titleEn === 'Eid al-Fitr'));
});

test('category toggles and country selection are respected', () => {
  const noOfficial = { ...prefs, holidayCategories: { official: false, observance: true, religious: true } };
  const entries = service.entriesForISO('2025-03-21', { preferences: noOfficial });
  assert.equal(entries.some((e) => e.category === 'official'), false);
  assert.equal(entries.some((e) => e.category === 'observance'), true);
  const otherCountry = { ...prefs, holidayCountry: 'NL' };
  const dutch = service.entriesForISO('2025-03-21', { preferences: otherCountry });
  assert.equal(dutch.some((e) => e.datasetId === 'ir-official'), false);
  assert.ok(dutch.some((e) => e.datasetId === 'un-observances'));
});

test('user overrides can add and remove entries without touching datasets', () => {
  const data = createDefaultData();
  data.holidays.userOverrides['2025-03-21'] = {
    remove: ['ir-official:official:0'],
    add: [{ titleFa: 'مناسبت خانوادگی', titleEn: 'Family day' }]
  };
  const entries = service.entriesForISO('2025-03-21', { preferences: data.preferences, holidays: data.holidays, locale: 'fa' });
  assert.equal(entries.some((e) => e.titleFa === 'جشن نوروز'), false);
  assert.ok(entries.some((e) => e.titleFa === 'مناسبت خانوادگی'));
  assert.ok(service.entriesForISO('2025-03-21', { preferences: data.preferences }).some((e) => e.titleFa === 'جشن نوروز'));
});

test('coverage is reported honestly for countries without a dataset', () => {
  assert.equal(service.coverage('IR').status, 'partial');
  assert.equal(service.coverage('NL').status, 'observances-only');
  assert.equal(createHolidayService([ir]).coverage('NL').status, 'unavailable');
});

test('bundled datasets expose region, licence status, integrity and coverage', () => {
  const { datasets, rejected } = service.report();
  assert.deepEqual(rejected, []);
  const irMeta = datasets.find((item) => item.id === 'ir-official');
  assert.equal(irMeta.region, '*');
  assert.equal(irMeta.licenseStatus, 'unconfirmed');
  assert.equal(irMeta.integrity, 'verified');
  assert.equal(irMeta.authoritative, false);
  assert.equal(irMeta.status, 'partial');
  assert.deepEqual(irMeta.effectiveYears, [1403, 1405]);
  assert.deepEqual(irMeta.verifiedYears, [], 'no year is verified against the cited source');
  assert.equal(irMeta.sourceUrl, 'https://www.time.ir/');
  assert.equal(irMeta.retrievedAt, '2026-12-13');
  assert.equal(irMeta.version, '2026.2');
  assert.ok(irMeta.license);
  assert.equal(irMeta.counts.official, 10);
  assert.equal(irMeta.counts.religious, 17);

  const coverage = service.coverage('IR');
  assert.equal(coverage.status, 'partial', 'an unconfirmed licence is partial, never complete');
  assert.deepEqual(coverage.years, [1403, 1405], 'coverage years come from the country dataset');
  assert.deepEqual(coverage.verifiedYears, [], 'no year was checked against the source');
  assert.equal(coverage.yearsVerified, false);
  assert.deepEqual(coverage.regions, ['*']);
  assert.equal(coverage.authoritative, false);

  const nowruz = service.entriesForISO('2025-03-21', { preferences: prefs }).find((entry) => entry.titleFa === 'جشن نوروز');
  assert.equal(nowruz.category, 'official');
  assert.equal(nowruz.provenance, 'unofficial');
  assert.equal(nowruz.licenseStatus, 'unconfirmed');
  assert.equal(nowruz.region, '*');
  assert.equal(nowruz.sourceUrl, 'https://www.time.ir/');
  assert.equal(nowruz.retrievedAt, '2026-12-13');
  assert.equal(nowruz.version, '2026.2');
});

test('a dataset whose payload no longer matches its digest is unavailable', () => {
  const tampered = clone(ir);
  tampered.official[0].titleFa = 'جشن نوروز تغییر‌یافته';
  assert.equal(integrityState(tampered), 'mismatch');
  const tamperedService = createHolidayService([tampered]);
  assert.deepEqual(tamperedService.metadata(), []);
  const report = tamperedService.report();
  assert.equal(report.rejected.length, 1);
  assert.equal(report.rejected[0].id, 'ir-official');
  assert.ok(report.rejected[0].reasons.includes('integrity-mismatch'));
  assert.equal(tamperedService.coverage('IR').status, 'unavailable');
  assert.deepEqual(tamperedService.entriesForISO('2025-03-21', { preferences: prefs }), []);
  assert.equal(tamperedService.isHoliday('2025-03-21', { preferences: prefs }), false);
  assert.equal(tamperedService.coverage('IR').rejected[0].id, 'ir-official');

  const unsupported = clone(ir);
  unsupported.integrity = { algorithm: 'md5', value: ir.integrity.value };
  assert.deepEqual(validateDataset(unsupported).errors, ['integrity-algorithm']);
  const missing = clone(ir);
  delete missing.integrity;
  assert.deepEqual(validateDataset(missing).errors, ['integrity']);
});

test('a dataset without licence metadata is unavailable and says why', () => {
  const dataset = fixture('synthetic-missing-license.json');
  assert.deepEqual(validateDataset(dataset).errors, ['license', 'licenseStatus']);
  assert.equal(evaluateDataset(dataset).status, 'rejected');
  const missing = createHolidayService([dataset]);
  assert.equal(missing.coverage('TQ').status, 'unavailable');
  assert.deepEqual(missing.entriesForISO('2026-01-06', { preferences: { ...prefs, holidayCountry: 'TQ' } }), []);
  assert.equal(missing.report().rejected[0].licenseStatus, '');
});

test('an unconfirmed licence stays visible but is partial and unofficial', () => {
  const dataset = fixture('synthetic-unconfirmed.json');
  const partial = createHolidayService([dataset]);
  const coverage = partial.coverage('TP');
  assert.equal(coverage.status, 'partial');
  assert.equal(coverage.authoritative, false);
  assert.deepEqual(coverage.datasets, ['tp-unconfirmed']);
  const entry = partial.entriesForISO('2026-01-05', { preferences: { ...prefs, holidayCountry: 'TP' } })
    .find((item) => item.titleEn === 'Synthetic Unofficial Day');
  assert.ok(entry);
  assert.equal(entry.provenance, 'unofficial');
  assert.equal(entry.category, 'official');
  assert.equal(entry.official, true);
  assert.equal(entry.licenseStatus, 'unconfirmed');
  assert.equal(partial.metadata()[0].reasons[0], 'license-unconfirmed');
});

test('a cleared dataset is complete, authoritative and scoped by region', () => {
  const cleared = createHolidayService([fixture('synthetic-national.json'), fixture('synthetic-region.json')]);
  const coverage = cleared.coverage('TS');
  assert.equal(coverage.status, 'complete');
  assert.equal(coverage.authoritative, true);
  assert.deepEqual(coverage.years, [2024, 2026]);
  assert.deepEqual(coverage.regions, ['*', 'TS-01']);

  const ts = { ...prefs, holidayCountry: 'TS' };
  const all = cleared.entriesForISO('2026-01-04', { preferences: ts });
  assert.equal(all.find((entry) => entry.titleEn === 'Synthetic Regional Day').provenance, 'authoritative');
  const elsewhere = cleared.entriesForISO('2026-01-04', { preferences: { ...ts, holidayRegion: 'TS-02' } });
  assert.equal(elsewhere.some((entry) => entry.titleEn === 'Synthetic Regional Day'), false);
  const matching = cleared.entriesForISO('2026-01-04', { preferences: { ...ts, holidayRegion: 'ts-01' } });
  assert.ok(matching.some((entry) => entry.titleEn === 'Synthetic Regional Day'), 'region ids are case-insensitive');
  const national = cleared.entriesForISO('2026-01-02', { preferences: { ...ts, holidayRegion: 'TS-02' } });
  assert.ok(national.some((entry) => entry.titleEn === 'Synthetic National Day'), 'national entries apply everywhere');
  assert.equal(cleared.coverage('TS', { region: 'TS-02' }).status, 'complete');
  assert.deepEqual(cleared.coverage('TS', { region: 'TS-02' }).regions, ['*']);

  const observance = cleared.entriesForISO('2026-01-03', { preferences: ts })
    .find((entry) => entry.titleEn === 'Synthetic Observance');
  assert.equal(observance.category, 'observance', 'observances stay separate from official holidays');
  assert.equal(observance.official, false);
  assert.equal(normalizeRegion('ts-01'), 'TS-01');
  assert.equal(normalizeRegion('not a region'), '*');
  assert.deepEqual(HOLIDAY_LICENSE_STATUSES, ['verified', 'public-domain', 'unconfirmed', 'unknown']);
});

test('offline dataset updates are validated, versioned and reversible', () => {
  const current = [fixture('synthetic-national.json')];
  const tampered = clone(current[0]);
  tampered.official.push({ kind: 'gregorian', month: 2, day: 1, titleFa: 'روز جعلی', titleEn: 'Invented Day' });
  const refused = planDatasetUpdate(current, tampered);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'invalid-dataset');
  assert.ok(refused.errors.includes('integrity-mismatch'));
  assert.deepEqual(refused.datasets, current, 'a refused update writes nothing');
  assert.equal(refused.change, null);

  const next = clone(current[0]);
  next.version = '2026.2';
  next.official[0].titleEn = 'Synthetic National Day (renamed)';
  next.integrity = { algorithm: 'sha256', value: datasetDigest(next) };
  const applied = planDatasetUpdate(current, next);
  assert.equal(applied.ok, true);
  assert.equal(applied.reason, 'applied');
  assert.deepEqual(applied.change.previous, current[0]);
  assert.equal(applied.datasets[0].version, '2026.2');
  assert.equal(
    createHolidayService(applied.datasets).entriesForISO('2026-01-02', { preferences: { ...prefs, holidayCountry: 'TS' } })
      .some((entry) => entry.titleEn === 'Synthetic National Day (renamed)'),
    true
  );

  const restored = rollbackDatasetUpdate(applied.datasets, applied.change);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.datasets, current, 'rollback restores the previous version');

  const older = { ...clone(next), version: '2026.0' };
  older.integrity = { algorithm: 'sha256', value: datasetDigest(older) };
  assert.equal(planDatasetUpdate(current, older).reason, 'older-version');
  assert.equal(planDatasetUpdate(current, current[0]).reason, 'unchanged');

  const added = planDatasetUpdate(current, fixture('synthetic-region.json'));
  assert.equal(added.ok, true);
  assert.equal(added.change.previous, null);
  assert.equal(added.datasets.length, 2);
  assert.deepEqual(rollbackDatasetUpdate(added.datasets, added.change).datasets, current, 'rolling back an addition removes it');
  assert.equal(rollbackDatasetUpdate(current, null).ok, false);
});

test('dataset evaluation never mutates the document or the datasets', () => {
  const data = createDefaultData();
  data.holidays.userOverrides['2026-01-02'] = {
    remove: ['ts-national:official:0'],
    add: [{ titleFa: 'یادآوری خانوادگی', titleEn: 'Family note' }]
  };
  const documentSnapshot = clone(data);
  const national = fixture('synthetic-national.json');
  const datasetSnapshot = clone(national);
  const tampered = { ...clone(national), version: '2026.9' };
  const mixed = createHolidayService([national, tampered]);
  const options = { preferences: { ...data.preferences, holidayCountry: 'TS' }, holidays: data.holidays };
  const entries = mixed.entriesForISO('2026-01-02', options);
  assert.equal(entries.some((entry) => entry.titleEn === 'Synthetic National Day'), false);
  assert.ok(entries.some((entry) => entry.titleEn === 'Family note'));
  assert.deepEqual(data, documentSnapshot, 'the user document is untouched');
  assert.deepEqual(national, datasetSnapshot, 'the dataset object is untouched');
  const rejectedOnly = createHolidayService([tampered]);
  assert.ok(rejectedOnly.entriesForISO('2026-01-02', options).some((entry) => entry.titleEn === 'Family note'),
    'user overrides survive an unavailable dataset');
  assert.equal(rejectedOnly.coverage('TS').status, 'unavailable');
});

test('offline startup without datasets reports unavailable and invents nothing', () => {
  const empty = createHolidayService([]);
  assert.deepEqual(empty.metadata(), []);
  assert.deepEqual(empty.report(), { datasets: [], rejected: [] });
  assert.equal(empty.coverage('IR').status, 'unavailable');
  assert.equal(empty.coverage('IR').years, null);
  assert.deepEqual(empty.entriesForISO('2025-03-21', { preferences: prefs }), []);
  assert.equal(empty.isHoliday('2025-03-21', { preferences: prefs }), false);
  const garbage = createHolidayService([null, 'x', 42]);
  assert.equal(garbage.coverage('IR').status, 'unavailable');
  assert.deepEqual(garbage.report().rejected, []);
});

test('the bundled datasets carry a matching integrity digest', () => {
  for (const dataset of [ir, un]) {
    assert.equal(dataset.integrity.algorithm, 'sha256');
    assert.equal(dataset.integrity.value, datasetDigest(dataset));
    assert.equal(integrityState(dataset), 'verified');
    assert.equal(validateDataset(dataset).ok, true);
  }
  const edited = { ...clone(ir), notesFa: `${ir.notesFa} ` };
  assert.equal(integrityState(edited), 'mismatch', 'any edit without a new digest is detected');
});
