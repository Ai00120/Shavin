import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHolidayService, validateDataset, HOLIDAY_CATEGORIES } from '../src/ShavinCalendar.App/Web/js/core/holidays.js';
import { createDefaultData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ir = JSON.parse(fs.readFileSync(new URL('../src/ShavinCalendar.App/Web/data/holidays/ir.json', import.meta.url)));
const un = JSON.parse(fs.readFileSync(new URL('../src/ShavinCalendar.App/Web/data/holidays/un-observances.json', import.meta.url)));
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
