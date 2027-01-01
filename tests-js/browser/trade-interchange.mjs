// Chromium validation for the journal interchange and its calendar links
// (P6-06 / TRD-06).  The native picker cannot run here, so the file transfer is
// mocked at the bridge boundary: the test proves the UI contract — a plan links
// to an event, a task and the day's note of its own date, the JSON export
// carries its metadata, format version and schema, the CSV copy is readable,
// importing the same file twice adds nothing, and an over-cap or wrong file is
// reported instead of being half-read.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const STORAGE_KEY = 'shavin.calendar.v3';
const PLAN_DATE = '2026-12-16';
const NOTE_KEY = '1405/09/25';
const EVENT_ID = 'evt_trading_day';
const TASK_ID = 'task_journal';
const TRADE_ID = 'trade_seed';
const MAX_BYTES = 5 * 1024 * 1024;

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1280, height: 960 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
const logs = [];
page.on('console', (msg) => {
  logs.push(msg.text());
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.addInitScript(({ key, date, noteKey, eventId, taskId, tradeId }) => {
  window.__savedFiles = [];
  window.__picked = null;
  const stored = localStorage.getItem(key);
  if (stored) return;
  localStorage.setItem(key, JSON.stringify({
    schemaVersion: 3,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali', timeZoneId: 'Asia/Tehran' },
    notes: { [noteKey]: 'یادداشت همان روز معامله' },
    events: [{
      id: eventId, uid: `${eventId}@shavin.calendar`, title: 'جلسه‌ی معاملاتی لندن',
      allDay: false, start: { date, time: '09:30', tz: 'Asia/Tehran' },
      durationMinutes: 390, reminders: [], recurrence: null, exdates: [], rdates: [], overrides: [],
      category: null, priority: 'normal', status: 'confirmed', description: '', location: '', url: ''
    }],
    tasks: [{
      id: taskId, title: 'بازبینی دفترچه پس از بستن جلسه', status: 'todo', done: false,
      completedAt: null, dueDate: date, dueTime: null, priority: 'normal', category: null,
      estimateMinutes: null, nextAction: '', links: [], reminderMinutes: null,
      createdAt: '2026-12-15T10:00:00.000Z', updatedAt: '2026-12-15T10:00:00.000Z'
    }],
    inbox: [],
    trades: [{
      id: tradeId, state: 'draft', date, sessionId: null,
      setup: 'شکست ساختار در ناحیه‌ی تقاضا',
      rationale: 'دو بار تست شده و بازگشته است.',
      invalidation: 'بسته شدن روزانه زیر کف ناحیه.',
      plannedRisk: { mode: 'percent', value: 1.5 },
      requiredFields: ['setup', 'rationale', 'invalidation', 'plannedRisk'],
      checklist: [
        { id: 'chk_setup_match', label: '', required: true, checked: true },
        { id: 'chk_invalidation', label: '', required: true, checked: true },
        { id: 'chk_risk', label: '', required: true, checked: true },
        { id: 'chk_news', label: '', required: false, checked: false }
      ],
      templateVersion: 1,
      planDecidedAt: null,
      createdAt: '2026-12-16T08:00:00.000Z',
      updatedAt: '2026-12-16T08:00:00.000Z'
    }],
    meta: {}
  }));
}, { key: STORAGE_KEY, date: PLAN_DATE, noteKey: NOTE_KEY, eventId: EVENT_ID, taskId: TASK_ID, tradeId: TRADE_ID });

const ready = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};
const t = (key, params = {}) => page.evaluate(([k, p]) => window.ShavinApp.t(k, p), [key, params]);
const openTrades = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'trades');
  await page.waitForTimeout(250);
};
const trades = () => page.evaluate(() => window.ShavinApp.data.trades.map((entry) => ({ ...entry })));
const toastText = async () => (await page.locator('#toast').textContent()).trim();
const mockSave = () => page.evaluate(() => {
  window.__savedFiles = [];
  window.ShavinBridge.saveFile = async (name, content, options = {}) => {
    window.__savedFiles.push({ name, content, mime: options.mime || '' });
    return { ok: true };
  };
});
const mockPick = (content) => page.evaluate((value) => {
  window.ShavinBridge.pickFile = async () => ({ ok: true, name: 'ShavinTrades.json', content: value });
}, content);

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await openTrades();

// ---------- AC-1: the transfer controls and the links exist ----------
assert.equal(await page.locator('#tradeExportJson').count(), 1);
assert.equal(await page.locator('#tradeExportCsv').count(), 1);
assert.equal(await page.locator('#tradeImportJson').count(), 1);
assert.equal(await page.locator('#tradeExportJson').isDisabled(), false);
assert.equal(await page.locator(`#tradeLinkPick-${TRADE_ID}`).count(), 1, 'the plan offers links for its own day');
const options = await page.locator(`#tradeLinkPick-${TRADE_ID} option`).evaluateAll((nodes) => nodes.map((node) => node.value));
assert.deepEqual(options, ['', `event:${EVENT_ID}`, `task:${TASK_ID}`, `note:${NOTE_KEY}`],
  'the candidates are the event, task and note of the plan date, never a copy');

// ---------- AC-1: a link is stored as a reference and survives a reload ----------
await page.selectOption(`#tradeLinkPick-${TRADE_ID}`, `event:${EVENT_ID}`);
await page.waitForTimeout(600);
let stored = (await trades())[0];
assert.deepEqual(stored.links, [{ kind: 'event', id: EVENT_ID }]);
assert.equal(await page.locator(`.trade-row[data-trade-id="${TRADE_ID}"] .trade-link-item[data-kind="event"]`).count(), 1);
assert.equal(await page.locator(`.trade-row[data-trade-id="${TRADE_ID}"] .trade-link-item`).count(), 1);

await page.selectOption(`#tradeLinkPick-${TRADE_ID}`, `task:${TASK_ID}`);
await page.waitForTimeout(600);
stored = (await trades())[0];
assert.deepEqual(stored.links, [{ kind: 'event', id: EVENT_ID }, { kind: 'task', id: TASK_ID }]);
assert.equal(await page.locator(`.trade-row[data-trade-id="${TRADE_ID}"] .trade-row-session`).textContent(),
  await t('tradeSessionNone'), 'the row names the session the plan was written for');

await page.waitForTimeout(600);
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openTrades();
assert.deepEqual((await trades())[0].links, [{ kind: 'event', id: EVENT_ID }, { kind: 'task', id: TASK_ID }],
  'the references survived the reload');

// ---------- AC-1: opening a link hands the record to its own editor ----------
await page.locator(`.trade-row[data-trade-id="${TRADE_ID}"] .trade-link-item[data-kind="event"] .trade-link-open`).click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#modalRoot .modal-backdrop').count(), 1, 'the event editor owns the record');
assert.equal(await page.locator('#modalRoot input[type="text"]').first().inputValue(), 'جلسه‌ی معاملاتی لندن',
  'the editor shows the linked event, not a copy of it');
// The scrim is pointer-transparent so the surface exit controls stay hittable;
// openModal owns the outside press, so the corner click still closes the dialog.
await page.mouse.click(4, 4);
await page.waitForTimeout(300);
assert.equal(await page.locator('#modalRoot .modal-backdrop').count(), 0);

// ---------- AC-1: a link can be removed again ----------
await page.locator(`.trade-row[data-trade-id="${TRADE_ID}"] .trade-link-item[data-kind="event"] .trade-link-remove`).click();
await page.waitForTimeout(600);
assert.deepEqual((await trades())[0].links, [{ kind: 'task', id: TASK_ID }]);

// ---------- AC-2: the JSON export carries metadata, schema and version ----------
await mockSave();
await page.locator('#tradeExportJson').click();
await page.waitForTimeout(400);
let files = await page.evaluate(() => window.__savedFiles);
assert.equal(files.length, 1);
assert.equal(files[0].name, 'ShavinTrades.json');
assert.match(files[0].mime, /application\/json/);
const exported = JSON.parse(files[0].content);
assert.equal(exported.format, 'shavin-trade-journal');
assert.equal(exported.version, 1);
assert.equal(exported.schemaVersion, SCHEMA_VERSION, 'the document schema is named in the file');
assert.equal(typeof exported.appVersion, 'string');
assert.match(exported.exportedAt, /^\d{4}-\d{2}-\d{2}T/);
assert.equal(exported.count, 1);
assert.deepEqual(exported.trades[0].links, [{ kind: 'task', id: TASK_ID }], 'the references travel with the record');
assert.equal(await toastText(), await t('tradeExportSaved'));

// ---------- AC-2: the CSV copy is readable and carries the same metadata ----------
await page.locator('#tradeExportCsv').click();
await page.waitForTimeout(400);
files = await page.evaluate(() => window.__savedFiles);
assert.equal(files.length, 2);
assert.equal(files[1].name, 'ShavinTrades.csv');
assert.match(files[1].mime, /text\/csv/);
assert.match(files[1].content, /^# format=shavin-trade-journal\r\n/);
assert.match(files[1].content, new RegExp(`^# schemaVersion=${SCHEMA_VERSION}$`, 'm'));
assert.match(files[1].content, /^id,state,date,sessionId,setup,/m);
assert.equal(files[1].content.includes(`task:${TASK_ID}`), true, 'the CSV names the reference too');
assert.equal(files[1].content.includes('path'), false, 'no filesystem path is written');
assert.equal(await toastText(), await t('tradeCsvSaved'));

// ---------- AC-3: importing the same file twice creates no duplicate ----------
const exportedContent = files[0].content;
await mockPick(exportedContent);
await page.locator('#tradeImportJson').click();
await page.waitForTimeout(500);
assert.equal((await trades()).length, 1, 'a second import of the same file adds nothing');
assert.equal(await toastText(), await t('tradeImportNothing'));

// A file with one new record is merged by its stable id.
const payload = JSON.parse(exportedContent);
payload.trades.push({ ...payload.trades[0], id: 'trade_imported', setup: 'طرح بازگردانی‌شده' });
payload.count = payload.trades.length;
await mockPick(JSON.stringify(payload));
await page.locator('#tradeImportJson').click();
await page.waitForTimeout(600);
assert.equal((await trades()).length, 2, 'the new record was added');
assert.equal((await trades()).some((entry) => entry.id === 'trade_imported'), true);
assert.match(await toastText(), /۱|1/, 'the added count is reported');
await page.locator('#tradeImportJson').click();
await page.waitForTimeout(600);
assert.equal((await trades()).length, 2, 'importing the same file again still adds nothing');
assert.equal(await toastText(), await t('tradeImportNothing'));

// ---------- AC-4: a wrong or over-cap file is refused with an explicit error ----------
await mockPick(JSON.stringify({ format: 'other-app', version: 1, schemaVersion: 3, trades: [] }));
await page.locator('#tradeImportJson').click();
await page.waitForTimeout(400);
assert.equal(await toastText(), await t('tradeImportWrongFormat'));
assert.equal((await trades()).length, 2, 'a refused file changes nothing');

const tooLarge = await page.evaluate(() => 'x'.repeat(5 * 1024 * 1024 + 16));
await mockPick(tooLarge);
await page.locator('#tradeImportJson').click();
await page.waitForTimeout(600);
assert.equal(await toastText(), await t('fileTooLarge', { limit: '5' }));
assert.equal((await trades()).length, 2, 'the over-cap file changes nothing');
assert.equal(MAX_BYTES, 5 * 1024 * 1024);

// ---------- the document shape stays v3 and nothing recommends a direction ----------
const document_ = await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')));
assert.equal(document_.schemaVersion, SCHEMA_VERSION, 'the document stays on the current schema');
assert.deepEqual(document_.trades.find((entry) => entry.id === TRADE_ID).links, [{ kind: 'task', id: TASK_ID }]);
assert.deepEqual(document_.trades.find((entry) => entry.id === 'trade_imported').links,
  [{ kind: 'task', id: TASK_ID }], 'the imported references were preserved');
const visibleText = await page.locator('.trade-view').innerText();
for (const term of ['خرید', 'فروش', 'بخر', 'بفروش', 'buy', 'sell']) {
  assert.equal(visibleText.toLowerCase().includes(term.toLowerCase()), false, `the page does not say "${term}"`);
}

await page.screenshot({ path: path.join(OUT, 'trades-journal-interchange-fa-dark.png'), fullPage: false });
assert.deepEqual(errors, [], 'no console or page error');
await browser.close();
console.log('trade interchange browser checks passed');
