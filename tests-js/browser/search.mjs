// Chromium validation for the unified exact local search (P4-07 / CAP-07): one
// page queries events, tasks, daily notes, inbox captures and trades, Persian
// and Arabic spellings meet, the kind/date filters and the sort change the
// result list, every row names its kind, date and source, a row opens the stored
// record, a reload rebuilds the index, and searching writes nothing.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

const ready = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};
const t = (key, params = {}) => page.evaluate(([k, p]) => window.ShavinApp.t(k, p), [key, params]);
const rows = () => page.locator('#searchList .search-row');
const rowKeys = () => page.evaluate(() => [...document.querySelectorAll('#searchList .search-row')]
  .map((row) => `${row.dataset.sourceKind}:${row.dataset.sourceId}`));
const countText = () => page.locator('#searchCount').textContent();

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

// ---------- seed one record of every kind ----------
const seeded = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const { normalizeEvent, normalizeTask, createInboxItem } = window.ShavinCore;
  const tz = app.prefs.timeZoneId;
  const today = app.localTodayISO();
  const shift = (days) => {
    const at = new Date(`${today}T00:00:00Z`);
    at.setUTCDate(at.getUTCDate() + days);
    return at.toISOString().slice(0, 10);
  };
  const tomorrow = shift(1);
  const inTwoDays = shift(2);
  const yesterday = shift(-1);

  const meeting = normalizeEvent({
    id: 'evt_meeting',
    title: 'جلسه‌ی هفتگی تیم',
    description: 'بررسی نقشهٔ راه و بودجه',
    location: 'اتاق جلسات ۱۲',
    start: { date: today, time: '09:00', tz },
    durationMinutes: 60,
    category: 'work'
  });
  const dentist = normalizeEvent({
    id: 'evt_dentist',
    title: 'Dentist appointment',
    description: 'Check-up',
    start: { date: inTwoDays, time: '10:00', tz },
    durationMinutes: 30,
    category: 'health'
  });
  const report = normalizeTask({
    id: 'task_report', title: 'ارسال گزارش ماهانه', notes: 'نمودار فروش را بفرست', dueDate: today
  });
  const vendor = normalizeTask({ id: 'task_vendor', title: 'تماس با فروشنده', notes: 'قیمت‌ها را بپرس' });
  const capture = createInboxItem({ rawText: 'ایده: جست‌وجوی معنایی بعداً' }, { now: `${today}T08:30:00.000Z` });

  app.data.events = [meeting, dentist];
  app.data.tasks = [report, vendor];
  app.data.inbox = [capture];
  app.data.trades = [{
    id: 'trade_breakout',
    state: 'draft',
    date: today,
    sessionId: null,
    setup: 'شکست سطح مقاومت',
    rationale: 'حجم بالا در کندل تأیید',
    invalidation: '',
    plannedRisk: { mode: 'percent', value: null },
    requiredFields: [],
    checklist: [],
    planDecidedAt: null,
    createdAt: `${today}T08:00:00.000Z`,
    updatedAt: `${today}T08:00:00.000Z`
  }];
  app.setNote(today, 'یادداشت امروز دربارهٔ جست‌وجوی آفلاین');
  app.setNote(yesterday, 'یادداشت دیروز');
  app.invalidate();
  await app.persist();
  app.refresh();
  return { today, yesterday, tomorrow, inTwoDays, inboxId: capture.id, zone: app.prefs.timeZoneId };
});
assert.equal(seeded.zone, 'Asia/Tehran', 'the app uses the zone of the browser context');

// ---------- reach the page from the full surface ----------
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(250);
assert.equal(await page.locator('#fullSearch').getAttribute('aria-label'), 'جست‌وجو', 'the header control is the search entry');
await openView(page, 'search');
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'search');
assert.equal(await page.locator('#periodLabel').textContent(), await t('search'));
assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl', 'RTL is preserved');
assert.equal(await page.locator('#searchQuery').getAttribute('aria-label'), await t('searchQueryLabel'));
assert.equal(await page.locator('.search-kind-chip').count(), 5, 'one chip per covered kind');
assert.equal(await page.locator('.search-kind-chip[aria-pressed="true"]').count(), 5, 'every kind starts on');

// ---------- AC-1: an empty query lists the records with kind, date and source ----------
assert.equal(await rows().count(), 8, '2 events, 2 tasks, 2 notes, 1 capture, 1 trade');
assert.equal(await countText(), await t('searchTotal', { n: '۸' }));
const firstRow = rows().first();
assert.ok((await firstRow.locator('.search-kind').textContent()).trim().length > 0, 'the row names its kind');
assert.ok((await firstRow.locator('.search-row-date').textContent()).trim().length > 0, 'the row names its date');
assert.match(await firstRow.locator('.search-row-source').textContent(), /منبع:/);
const undatedRow = page.locator('.search-row[data-source-kind="task"][data-source-id="task_vendor"]');
assert.equal((await undatedRow.locator('.search-row-date').textContent()).trim(), await t('searchNoDate'));

// ---------- Persian/Arabic normalisation and exact matching ----------
const typeQuery = async (value) => {
  await page.locator('#searchQuery').fill(value);
  await page.waitForTimeout(120);
};
await typeQuery('جست وجو');
const zwnjKeys = await rowKeys();
assert.equal(zwnjKeys.length, 2, 'the daily note and the capture both match a space-typed ZWNJ word');
assert.ok(zwnjKeys.includes(`inbox:${seeded.inboxId}`), `the capture matched: ${zwnjKeys.join(', ')}`);
assert.equal(await page.evaluate(() => document.querySelector('#searchQuery').value), 'جست وجو', 'the typed text is kept as written');
assert.equal(await countText(), await t('searchCount', { n: '۲', query: 'جست وجو' }));

await typeQuery('كارت');
assert.equal(await rows().count(), 0, 'an Arabic spelling that matches nothing finds nothing');
await typeQuery('اتاق جلسات 12');
assert.deepEqual(await rowKeys(), ['event:evt_meeting'], 'Latin digits find the Persian-digit location');
await typeQuery('۱۲');
assert.deepEqual(await rowKeys(), ['event:evt_meeting'], 'Persian digits find the same location');
await typeQuery('نقشه راه');
assert.deepEqual(await rowKeys(), ['event:evt_meeting'], 'the diacritic in the stored text does not block the match');
await typeQuery('حجم بالا');
assert.deepEqual(await rowKeys(), ['trade:trade_breakout'], 'a trade rationale is searchable');
await typeQuery('چیزی که نیست');
assert.equal(await rows().count(), 0);
assert.match(await page.locator('.search-empty').textContent(), new RegExp(await t('searchNoMatch')));

// ---------- kind filters ----------
await typeQuery('');
await page.locator('.search-kind-chip[data-kind="event"]').click();
await page.waitForTimeout(150);
assert.equal(await page.locator('#searchList .search-row[data-source-kind="event"]').count(), 0, 'the event kind is filtered out');
assert.equal(await rows().count(), 6);
assert.equal(await page.locator('.search-kind-chip[data-kind="event"]').getAttribute('aria-pressed'), 'false');

for (const kind of ['task', 'note', 'inbox', 'trade']) {
  await page.locator(`.search-kind-chip[data-kind="${kind}"]`).click();
}
await page.waitForTimeout(150);
assert.equal(await page.locator('.search-kind-chip[aria-pressed="true"]').count(), 1, 'the last enabled kind is never turned off');
assert.deepEqual(await rowKeys(), ['trade:trade_breakout'], 'an empty kind selection is refused, not asked');

for (const kind of ['event', 'task', 'note', 'inbox']) {
  await page.locator(`.search-kind-chip[data-kind="${kind}"]`).click();
}
await page.waitForTimeout(150);
assert.equal(await rows().count(), 8, 'all kinds back on');

// ---------- date filter: undated records are reported, not invented ----------
const setDate = async (id, value) => {
  await page.evaluate(([field, next]) => {
    const input = document.getElementById(field);
    input.value = next;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, [id, value]);
  await page.waitForTimeout(150);
};
await setDate('searchFrom', seeded.today);
await setDate('searchTo', seeded.inTwoDays);
assert.equal(await rows().count(), 6, 'the range keeps the records dated today or later');
assert.ok(!(await rowKeys()).includes('task:task_vendor'), 'the undated task is not given a date');
assert.ok((await countText()).includes(await t('searchUndatedExcluded', { n: '۱' })), 'the undated record is counted in the summary');
assert.equal(await page.locator('.search-limits li').count(), 2, 'the page states its scope');

// A range that would be inverted carries its other end instead of failing.
await setDate('searchTo', seeded.yesterday);
assert.equal(await page.evaluate(() => window.ShavinApp.searchFrom), seeded.yesterday);
assert.equal(await page.evaluate(() => window.ShavinApp.searchTo), seeded.yesterday);
await page.locator('#searchClearRange').click();
await page.waitForTimeout(150);
assert.equal(await page.evaluate(() => `${window.ShavinApp.searchFrom}|${window.ShavinApp.searchTo}`), '|');
assert.equal(await rows().count(), 8);

// ---------- sorting ----------
await page.selectOption('#searchSort', 'date-desc');
await page.waitForTimeout(150);
assert.equal(await page.evaluate(() => window.ShavinApp.searchSort), 'date-desc');
assert.equal((await rowKeys())[0], 'event:evt_dentist', 'the newest date comes first');
await page.selectOption('#searchSort', 'date-asc');
await page.waitForTimeout(150);
assert.equal((await rowKeys())[0], 'note:' + await page.evaluate((iso) => window.ShavinApp.noteKey(iso), seeded.yesterday));
await page.selectOption('#searchSort', 'relevance');
await page.waitForTimeout(150);
await typeQuery('گزارش');
assert.deepEqual(await rowKeys(), ['task:task_report']);
await page.screenshot({ path: path.join(OUT, 'search-fa-dark.png'), fullPage: false });
await page.evaluate(() => { window.ShavinApp.prefs.theme = 'light'; window.ShavinApp.refresh(); });
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(OUT, 'search-fa-light.png'), fullPage: false });
await page.evaluate(() => { window.ShavinApp.prefs.theme = 'dark'; window.ShavinApp.refresh(); });
await page.waitForTimeout(200);

// ---------- searching writes nothing ----------
const before = await page.evaluate(() => JSON.stringify(window.ShavinApp.data));
await typeQuery('اتاق');
await typeQuery('');
await page.locator('.search-kind-chip[data-kind="event"]').click();
await page.locator('.search-kind-chip[data-kind="event"]').click();
await page.selectOption('#searchSort', 'title');
await page.waitForTimeout(150);
const after = await page.evaluate(() => JSON.stringify(window.ShavinApp.data));
assert.equal(after, before, 'no query, filter or sort touches the document');
assert.equal(await page.evaluate(() => window.ShavinApp._readOnlyReason), null);

// ---------- AC-1: a row opens the stored record, no copy is made ----------
await page.selectOption('#searchSort', 'relevance');
await typeQuery('اتاق');
await page.locator('#searchList .search-row[data-source-kind="event"] .search-row-open').first().click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.modal-backdrop').count(), 1, 'the event editor opened');
assert.equal(await page.locator('.modal-card input').first().inputValue(), 'جلسه‌ی هفتگی تیم');
await page.locator('.modal-card .modal-actions button.subtle-btn').click();
await page.waitForTimeout(200);
assert.equal(await page.locator('.modal-backdrop').count(), 0);

await typeQuery('نمودار');
await page.locator('#searchList .search-row[data-source-kind="task"] .search-row-open').first().click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.modal-backdrop').count(), 1, 'the task editor opened');
assert.equal(await page.locator('.modal-card input').first().inputValue(), 'ارسال گزارش ماهانه');
await page.locator('.modal-card .modal-actions button.subtle-btn').click();
await page.waitForTimeout(200);
assert.equal(await page.locator('.modal-backdrop').count(), 0);

await page.evaluate(() => window.ShavinApp.setView('search'));
await page.waitForTimeout(150);
await typeQuery('شکست سطح');
await page.locator('#searchList .search-row[data-source-kind="trade"] .search-row-open').first().click();
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'trades', 'the trade page opened its draft');
assert.equal(await page.locator('#tradeSetup').inputValue(), 'شکست سطح مقاومت');

await page.evaluate(() => window.ShavinApp.setView('search'));
await page.waitForTimeout(150);
await typeQuery('معنایی');
await page.locator('#searchList .search-row[data-source-kind="inbox"] .search-row-open').first().click();
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'inbox', 'the inbox row opened the inbox');

// ---------- keyboard entry and index rebuild after a reload ----------
await page.evaluate(() => window.ShavinApp.setView('search'));
await page.waitForTimeout(150);
await page.locator('#searchQuery').blur();
await page.locator('#calendarStage').click({ position: { x: 5, y: 5 } });
await page.keyboard.press('0');
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'search', '0 opens the search page');

// `normalizeEvent`/`normalizeTask` refresh `updatedAt` on every load, so the
// comparison covers the content, not that derived stamp.
const projection = () => page.evaluate(() => {
  const data = window.ShavinApp.data;
  const strip = (list) => list.map(({ updatedAt, ...rest }) => rest);
  return JSON.stringify({
    events: strip(data.events), tasks: strip(data.tasks),
    notes: data.notes, inbox: data.inbox, trades: data.trades
  });
});
const persisted = await projection();
await page.reload({ waitUntil: 'networkidle' });
await ready();
assert.equal(await projection(), persisted, 'the reload kept the same document');
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(200);
await openView(page, 'search');
await page.waitForTimeout(200);
await page.locator('#searchQuery').fill('گزارش');
await page.waitForTimeout(200);
assert.deepEqual(await rowKeys(), ['task:task_report'], 'the rebuilt index finds the same record');

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);
await browser.close();
console.log('search browser OK; screenshots: 2');
