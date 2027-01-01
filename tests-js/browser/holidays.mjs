// Chromium validation for versioned, regional holiday datasets (P3-06): the
// settings surface shows the country/region, occasion categories, source,
// licence, version, retrieval date and integrity of every dataset; a dataset
// that is missing, tampered with or unlicensed is reported as unavailable or
// partial and never becomes an official claim; and the app starts offline
// without inventing a date or touching the user document.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { datasetDigest } from '../../src/ShavinCalendar.App/Web/js/core/holidays.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
const DATA = path.resolve('src/ShavinCalendar.App/Web/data/holidays');
fs.mkdirSync(OUT, { recursive: true });
const readDataset = (name) => JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8'));

const browser = await chromium.launch();
const failures = [];

async function openPage(route) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: 'fa-IR' });
  if (route) await route(context);
  const page = await context.newPage();
  const errors = [];
  const pageErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
  await page.waitForTimeout(400);
  return { context, page, errors, pageErrors };
}

async function openSettings(page) {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForFunction(() => document.body.dataset.mode === 'full');
  await page.locator('#fullSettings').click();
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'holidays');
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    const region = document.getElementById('holidayRegionSelect');
    return {
      coverage: document.getElementById('holidayCoverageInfo')?.textContent || '',
      rows: [...document.querySelectorAll('#holidayDatasetList .dataset-row')].map((row) => ({
        id: row.dataset.datasetId || row.dataset.file || '',
        state: row.dataset.state,
        text: row.textContent
      })),
      regions: [...(region?.options || [])].map((option) => ({ value: option.value, label: option.textContent })),
      regionValue: region?.value
    };
  });
}

async function screenshotHolidaySection(page, name) {
  await page.locator('#holidayDatasetList').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, name) });
}

async function scenario(name, run) {
  try {
    await run();
    console.log(`${name}: OK`);
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    console.log(`${name}: FAIL ${error.message}`);
  }
}

await scenario('bundled datasets carry provenance, licence and integrity', async () => {
  const { context, page, errors, pageErrors } = await openPage();
  const snapshot = await page.evaluate(() => {
    const app = window.ShavinApp;
    return {
      coverage: app.holidays.coverage('IR'),
      report: app.holidays.report(),
      loadIssues: app.holidayLoadIssues,
      nowruz: app.holidays.entriesForISO('2025-03-21', { preferences: app.prefs, holidays: app.data.holidays, locale: 'fa' }),
      // 1404: 29 Safar 1447 is the last day of a 29-day month.
      imamReza: app.holidays.entriesForISO('2025-08-23', { preferences: app.prefs, holidays: app.data.holidays, locale: 'fa' }),
      body: document.body.textContent
    };
  });
  assert.equal(snapshot.body.includes('failed to start'), false, 'the calendar starts');
  assert.deepEqual(snapshot.loadIssues, [], 'both bundled files load');
  assert.deepEqual(snapshot.report.rejected, [], 'no bundled dataset is rejected');
  assert.equal(snapshot.coverage.status, 'partial', 'an unconfirmed licence is partial, not complete');
  assert.deepEqual(snapshot.coverage.years, [1403, 1405], 'coverage reports the effective years');
  assert.deepEqual(snapshot.coverage.verifiedYears, [], 'no year is verified against the cited source');
  assert.equal(snapshot.coverage.yearsVerified, false);
  const irMeta = snapshot.report.datasets.find((item) => item.id === 'ir-official');
  assert.equal(irMeta.region, '*');
  assert.equal(irMeta.licenseStatus, 'unconfirmed');
  assert.equal(irMeta.integrity, 'verified');
  assert.equal(irMeta.authoritative, false);
  assert.deepEqual(irMeta.verifiedYears, []);
  const nowruz = snapshot.nowruz.find((entry) => entry.titleFa === 'جشن نوروز');
  assert.equal(nowruz.category, 'official', 'official holidays keep their own category');
  assert.equal(nowruz.provenance, 'unofficial', 'an unconfirmed dataset is labelled unofficial');
  const imamReza = snapshot.imamReza.find((entry) => entry.titleEn === 'Martyrdom of Imam Reza');
  assert.ok(imamReza, 'a last-day lunar occasion resolves inside 1404');
  assert.equal(imamReza.provenance, 'unofficial');

  const settings = await openSettings(page);
  assert.match(settings.coverage, /جزئی/, 'the partial coverage is stated');
  assert.match(settings.coverage, /۱۴۰۳.*۱۴۰۵/, 'the covered years are shown in local digits');
  assert.match(settings.coverage, /سال‌های تأییدشده با منبع: هیچ/, 'the unverified years are stated, not implied');
  const irRow = settings.rows.find((row) => row.id === 'ir-official');
  assert.equal(irRow.state, 'partial');
  assert.match(irRow.text, /https:\/\/www\.time\.ir\//, 'the source is shown');
  assert.match(irRow.text, /2026\.2/, 'the dataset version is shown');
  assert.match(irRow.text, /سال‌های تأییدشده با منبع: هیچ/, 'the row states that no year is verified');
  assert.match(irRow.text, /قواعد تکرارشونده/, 'the row explains why the range is not a verification');
  assert.match(irRow.text, /SHA-256/, 'the integrity check is shown');
  assert.match(irRow.text, /غیررسمی/, 'the unofficial claim is labelled');
  assert.equal(settings.regionValue, '', 'the default region is every region');
  assert.deepEqual(settings.regions.map((option) => option.value), [''], 'no regional dataset is bundled yet');
  await screenshotHolidaySection(page, 'holiday-datasets-fa-dark.png');
  assert.deepEqual(errors, [], 'no console errors');
  assert.deepEqual(pageErrors, [], 'no page errors');
  await context.close();
});

await scenario('a tampered dataset is unavailable and makes no official claim', async () => {
  const { context, page, errors, pageErrors } = await openPage(async (context) => {
    await context.route('**/data/holidays/ir.json', (route) => {
      const dataset = readDataset('ir.json');
      dataset.official[0].titleFa = 'تعطیل ساختگی';
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(dataset) });
    });
  });
  const snapshot = await page.evaluate(() => {
    const app = window.ShavinApp;
    return {
      coverage: app.holidays.coverage('IR'),
      report: app.holidays.report(),
      entries: app.holidays.entriesForISO('2025-03-21', { preferences: app.prefs, holidays: app.data.holidays }),
      holiday: app.holidays.isHoliday('2025-03-21', { preferences: app.prefs })
    };
  });
  assert.equal(snapshot.coverage.status, 'observances-only');
  assert.equal(snapshot.report.rejected[0].id, 'ir-official');
  assert.ok(snapshot.report.rejected[0].reasons.includes('integrity-mismatch'), 'the digest mismatch is the reason');
  assert.equal(snapshot.entries.some((entry) => entry.category === 'official'), false, 'no official claim from a tampered file');
  assert.equal(snapshot.entries.some((entry) => entry.titleFa === 'تعطیل ساختگی'), false, 'the edited title never reaches the UI');
  assert.equal(snapshot.holiday, false);

  const settings = await openSettings(page);
  const row = settings.rows.find((item) => item.id === 'ir-official');
  assert.equal(row.state, 'unavailable', 'the dataset is displayed as unavailable');
  assert.match(row.text, /integrity-mismatch/);
  assert.match(settings.coverage, /بین‌المللی/, 'coverage drops to international observances only');
  await screenshotHolidaySection(page, 'holiday-datasets-unavailable-fa-dark.png');

  const reload = await page.evaluate(async () => {
    const before = JSON.stringify(window.ShavinApp.data);
    await window.ShavinApp.loadHolidayDatasets();
    return { before, after: JSON.stringify(window.ShavinApp.data) };
  });
  assert.equal(reload.after, reload.before, 'reloading datasets never touches the user document');
  assert.deepEqual(errors, [], 'no console errors');
  assert.deepEqual(pageErrors, [], 'no page errors');
  await context.close();
});

await scenario('a dataset without licence metadata is unavailable', async () => {
  const { context, page, errors, pageErrors } = await openPage(async (context) => {
    await context.route('**/data/holidays/ir.json', (route) => {
      const dataset = readDataset('ir.json');
      delete dataset.license;
      delete dataset.licenseStatus;
      // A correctly packaged file that simply has no licence metadata: the
      // digest matches, so the only reasons reported are the missing fields.
      dataset.integrity = { algorithm: 'sha256', value: datasetDigest(dataset) };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(dataset) });
    });
  });
  const report = await page.evaluate(() => window.ShavinApp.holidays.report());
  const rejected = report.rejected.find((item) => item.id === 'ir-official');
  assert.ok(rejected);
  assert.deepEqual(rejected.reasons, ['license', 'licenseStatus']);
  const settings = await openSettings(page);
  const row = settings.rows.find((item) => item.id === 'ir-official');
  assert.equal(row.state, 'unavailable');
  assert.match(row.text, /licenseStatus/, 'the missing field is named');
  assert.deepEqual(errors, []);
  assert.deepEqual(pageErrors, []);
  await context.close();
});

await scenario('offline startup keeps running and reports unavailable', async () => {
  const { context, page, errors, pageErrors } = await openPage(async (context) => {
    await context.route('**/data/holidays/*.json', (route) => route.abort());
  });
  const snapshot = await page.evaluate(() => {
    const app = window.ShavinApp;
    return {
      issues: app.holidayLoadIssues,
      datasets: app.holidayDatasets.length,
      coverage: app.holidays.coverage('IR'),
      entries: app.holidays.entriesForISO('2025-03-21', { preferences: app.prefs }),
      holiday: app.holidays.isHoliday('2025-03-21', { preferences: app.prefs }),
      body: document.body.textContent
    };
  });
  assert.equal(snapshot.body.includes('failed to start'), false, 'the calendar starts without the files');
  assert.equal(snapshot.datasets, 0);
  assert.deepEqual(snapshot.issues.map((item) => item.reason), ['unreadable', 'unreadable'], 'both failures are recorded');
  assert.equal(snapshot.coverage.status, 'unavailable');
  assert.deepEqual(snapshot.entries, [], 'nothing is invented offline');
  assert.equal(snapshot.holiday, false);

  const settings = await openSettings(page);
  assert.match(settings.coverage, /در دسترس نیست/, 'the gap is visible in settings');
  assert.equal(settings.rows.length, 2, 'each failed file is listed');
  assert.ok(settings.rows.every((row) => row.state === 'unavailable'));
  assert.ok(settings.rows.every((row) => /unreadable/.test(row.text)));
  await screenshotHolidaySection(page, 'holiday-datasets-offline-fa-dark.png');
  const networkOnly = errors.filter((text) => !/Failed to load resource|ERR_FAILED|ERR_ABORTED/.test(text));
  assert.deepEqual(networkOnly, [], 'no application error besides the blocked files');
  assert.deepEqual(pageErrors, [], 'no page errors');
  await context.close();
});

await browser.close();

if (failures.length) {
  console.log(`\n${failures.length} holiday dataset scenario(s) failed`);
  process.exit(1);
}
console.log('\nAll holiday dataset scenarios passed');
