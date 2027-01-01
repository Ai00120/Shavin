// Chromium validation for the post-trade record (P6-03 / TRD-03).
//
// The native picker cannot run here, so the host is mocked: the test proves the
// UI contract around it — the outcome, the profit/loss with its unit, the exit
// reason, the adherence, the lessons and the chart image are written on the
// approved record; the chart is a reference to a managed local copy (a store id
// and a digest, never a path); a missing copy is reported and can be re-picked;
// and the pre-trade plan and its checklist are never rewritten.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const MISSING_ID = `att_${'0'.repeat(32)}`;
const CHART_ID = `att_${'a'.repeat(32)}`;
const SHA = 'b'.repeat(64);
const SETUP = 'شکست ساختار در ناحیه‌ی تقاضا';
const EXIT_REASON = 'به مقاومت روزانه رسید و حجم فروکش کرد؛ پیش از بازگشت خارج شدم.';
const MOCK_KEY = 'shavin.test.host-document';
const LESSONS = 'حد ضرر را دیر جابه‌جا کردم؛ دفعه‌ی بعد از همان ابتدا ثابت می‌ماند.';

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

await page.addInitScript(({ missingId, chartId, sha, setup, key }) => {
  window.__saved = [];
  window.__attachCalls = 0;
  const trade = (id, extra = {}) => ({
    id,
    state: 'approved',
    date: '2026-12-16',
    sessionId: null,
    setup,
    rationale: 'دو بار ناحیه را تست کرده و بازگشته است.',
    invalidation: 'بسته شدن روزانه زیر کف ناحیه.',
    plannedRisk: { mode: 'percent', value: 1.5 },
    requiredFields: ['setup', 'rationale', 'invalidation', 'plannedRisk'],
    checklist: [
      { id: 'chk_setup_match', label: '', required: true, checked: true },
      { id: 'chk_invalidation', label: '', required: true, checked: true },
      { id: 'chk_risk', label: '', required: true, checked: true },
      { id: 'chk_news', label: '', required: false, checked: false }
    ],
    planDecidedAt: '2026-12-16T08:30:00.000Z',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:30:00.000Z',
    ...extra
  });
  const seedDocument = () => ({
    schemaVersion: 3,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali', timeZoneId: 'Asia/Tehran' },
    notes: {},
    events: [],
    tasks: [],
    inbox: [],
    trades: [
      trade('trade_seed'),
      trade('trade_missing', {
        updatedAt: '2026-12-16T09:30:00.000Z',
        postTrade: {
          outcome: 'loss',
          pnl: { unit: 'percent', value: -1.2 },
          exitReason: 'حد ضرر فعال شد.',
          adherence: 'partial',
          lessons: '',
          chartAttachmentId: 'att_missing_chart',
          attachments: [{
            id: 'att_missing_chart', type: 'image', name: 'چارت-گم‌شده.png', storedId: missingId,
            extension: '.png', mime: 'image/png', sizeBytes: 4096, sha256: sha, url: null,
            addedAt: '2026-12-16T09:10:00.000Z'
          }],
          closedAt: '2026-12-16T09:30:00.000Z',
          recordedAt: '2026-12-16T09:30:00.000Z'
        }
      })
    ],
    meta: {}
  });
  // The saved document survives a reload through localStorage, so the test can
  // prove the outcome really round-trips instead of only living in memory.
  const stored = localStorage.getItem(key);
  window.__mockData = stored ? JSON.parse(stored) : seedDocument();
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(window.__mockData, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'save':
            window.__saved.push(JSON.parse(JSON.stringify(message.data)));
            window.__mockData = JSON.parse(JSON.stringify(message.data));
            localStorage.setItem(key, JSON.stringify(message.data));
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true, info: 'mock-saved' });
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'attachFile':
            // The counter lives in localStorage because the init script runs
            // again after a reload.
            window.__attachCalls = Number(localStorage.getItem(`${key}.calls`) || '0') + 1;
            localStorage.setItem(`${key}.calls`, String(window.__attachCalls));
            host.hostEvent({
              requestId: message.requestId,
              ok: true,
              attachment: {
                storedId: chartId,
                name: window.__attachCalls === 1 ? 'نمودار-ورود.png' : 'نمودار-دوم.png',
                extension: '.png',
                mime: 'image/png',
                sizeBytes: 2048,
                sha256: sha
              }
            });
            break;
          case 'attachmentStatus':
            host.hostEvent({
              requestId: message.requestId,
              ok: true,
              statuses: (message.items || []).map((item) => ({
                storedId: item.storedId,
                state: item.storedId === missingId ? 'missing' : 'ok'
              }))
            });
            break;
          case 'openAttachment':
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'uiState':
          case 'theme':
          case 'dockSize':
          case 'dockSnap':
            break;
          default:
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
}, { missingId: MISSING_ID, chartId: CHART_ID, sha: SHA, setup: SETUP, key: MOCK_KEY });

const waitForApp = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};
const t = (key, params = {}) => page.evaluate(([k, p]) => window.ShavinApp.t(k, p), [key, params]);
const savedCount = () => page.evaluate(() => window.__saved.length);
const waitForNewSave = async (count) => {
  await page.waitForFunction((previous) => window.__saved.length > previous, count);
  return page.evaluate(() => {
    const documents = window.__saved;
    return documents[documents.length - 1];
  });
};
const openTrades = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'trades');
  await page.waitForTimeout(250);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await waitForApp();
await openTrades();

// ---------- the approved record offers a post-trade action ----------
assert.equal(await page.locator('.trade-row[data-state="approved"]').count(), 2);
assert.equal(await page.locator('.trade-row[data-trade-id="trade_seed"] .trade-row-outcome').count(), 0,
  'a plan without an outcome shows no post-trade summary');
assert.equal(await page.locator('.trade-row[data-trade-id="trade_seed"] .trade-row-outcome-open').count(), 1);
assert.equal(await page.locator('.trade-row[data-trade-id="trade_seed"] .trade-row-outcome-open').textContent(),
  await t('tradeOutcomeOpen'));
assert.equal(await page.locator('.trade-row[data-trade-id="trade_missing"] .trade-row-outcome-open').textContent(),
  await t('tradeOutcomeEdit'), 'a recorded outcome offers an edit');

// ---------- AC-1/AC-4: the pre-trade plan is shown read-only ----------
await page.locator('.trade-row[data-trade-id="trade_seed"] .trade-row-outcome-open').click();
await page.waitForSelector('.trade-outcome-dialog');
assert.equal(await page.locator('#tradeOutcomePlan .trade-outcome-setup').textContent(), SETUP);
assert.equal(await page.locator('.trade-outcome-dialog #tradeSetup').count(), 0,
  'the dialog cannot edit the pre-trade fields');
assert.equal(await page.locator('.trade-outcome-dialog input[type="checkbox"]').count(), 0,
  'the pre-trade checklist is not editable here');
assert.match(await page.locator('#tradeOutcomePlan').innerText(), /[۴4]/,
  'the plan checklist total is shown');

// ---------- AC-3: result, profit/loss with its unit, exit reason, adherence, lessons ----------
await page.selectOption('#tradeOutcomeSelect', 'win');
await page.fill('#tradePnlValue', '2.5');
await page.selectOption('#tradePnlUnit', 'r');
await page.selectOption('#tradeAdherence', 'full');
await page.fill('#tradeExitReason', EXIT_REASON);
await page.fill('#tradeLessons', LESSONS);
assert.equal(await page.locator('#tradePnlUnit').inputValue(), 'r', 'the unit is explicit in the form');
assert.equal(await page.locator('#tradePnlUnit option:checked').textContent(), await t('tradePnlR'));

// ---------- AC-2: the chart becomes a managed local copy ----------
assert.equal(await page.locator('.trade-chart-empty').isVisible(), true, 'no chart before the pick');
await page.locator('.trade-chart-pick').click();
await page.waitForFunction(() => {
  const chip = document.getElementById('tradeChartChip');
  return chip && chip.dataset.chartId;
});
assert.equal(await page.locator('#tradeChartChip .attachment-chip-name').textContent(), 'نمودار-ورود.png');
assert.equal(await page.locator('#tradeChartChip').getAttribute('data-state'), 'ok');
assert.equal(await page.locator('.trade-outcome-dialog .attachment-item.kind-image').count(), 1,
  'the chart is also one attachment of the record');
await page.screenshot({ path: path.join(OUT, 'trade-posttrade-form-fa-dark.png') });

// ---------- saving writes the outcome on the same record ----------
const beforeSave = await savedCount();
await page.locator('.trade-outcome-save').click();
const document_ = await waitForNewSave(beforeSave);
assert.equal(document_.schemaVersion, SCHEMA_VERSION, 'the outcome never changes the schema version');
const seed = document_.trades.find((entry) => entry.id === 'trade_seed');
assert.equal(document_.trades.length, 2, 'no new record was created');
assert.equal(seed.state, 'approved', 'the plan decision is untouched');
assert.equal(seed.setup, SETUP, 'the setup is unchanged');
assert.equal(seed.rationale, 'دو بار ناحیه را تست کرده و بازگشته است.');
assert.equal(seed.invalidation, 'بسته شدن روزانه زیر کف ناحیه.');
assert.deepEqual(seed.plannedRisk, { mode: 'percent', value: 1.5 });
assert.equal(seed.checklist.length, 4, 'the original checklist is not dropped');
assert.deepEqual(seed.checklist.map((item) => item.checked), [true, true, true, false],
  'the original ticks are not rewritten');
assert.equal(seed.planDecidedAt, '2026-12-16T08:30:00.000Z');

const outcome = seed.postTrade;
assert.equal(outcome.outcome, 'win');
assert.deepEqual(outcome.pnl, { unit: 'r', value: 2.5 }, 'the figure keeps the unit the user picked');
assert.equal(outcome.exitReason, EXIT_REASON, 'Persian text is stored verbatim');
assert.equal(outcome.adherence, 'full');
assert.equal(outcome.lessons, LESSONS);
assert.match(outcome.closedAt, /^\d{4}-\d{2}-\d{2}T/, 'the outcome carries its moment');
assert.equal(outcome.chartAttachmentId, outcome.attachments[0].id, 'the chart is one attachment of the record');
assert.equal(outcome.attachments[0].storedId, CHART_ID, 'the chart is a store reference');
assert.equal(outcome.attachments[0].sha256, SHA, 'the integrity digest is recorded');
assert.equal(outcome.attachments[0].sizeBytes, 2048);
assert.equal(outcome.attachments[0].name, 'نمودار-ورود.png', 'a Unicode name is kept');
assert.equal(JSON.stringify(document_).includes('/index.html'), false, 'no path is stored in the document');
assert.equal(await page.locator('#toast').textContent(), await t('tradeOutcomeSaved'));

// ---------- the row shows what was recorded, and a reload keeps it ----------
const rowMeta = page.locator('.trade-row[data-trade-id="trade_seed"] .trade-row-outcome');
assert.equal(await rowMeta.count(), 1);
assert.match(await rowMeta.innerText(), new RegExp(await t('tradeOutcomeWin')));
assert.match(await rowMeta.innerText(), /برابر ریسک/);
await page.screenshot({ path: path.join(OUT, 'trade-posttrade-row-fa-dark.png') });

await page.reload({ waitUntil: 'networkidle' });
await waitForApp();
await openTrades();
assert.equal(await page.locator('.trade-row[data-trade-id="trade_seed"] .trade-row-outcome').count(), 1,
  'the outcome survives the reload');

await page.locator('.trade-row[data-trade-id="trade_seed"] .trade-row-outcome-open').click();
await page.waitForSelector('.trade-outcome-dialog');
assert.equal(await page.locator('#tradeOutcomeSelect').inputValue(), 'win');
assert.equal(await page.locator('#tradePnlValue').inputValue(), '2.5');
assert.equal(await page.locator('#tradePnlUnit').inputValue(), 'r');
assert.equal(await page.locator('#tradeExitReason').inputValue(), EXIT_REASON);
assert.equal(await page.locator('#tradeLessons').inputValue(), LESSONS);
assert.equal(await page.locator('#tradeChartChip .attachment-chip-name').textContent(), 'نمودار-ورود.png');
assert.equal(await page.locator('#tradeOutcomePlan .trade-outcome-setup').textContent(), SETUP);
await page.locator('.trade-outcome-cancel').click();
await page.waitForTimeout(200);

// ---------- a missing copy is reported and can be re-picked ----------
const beforeMissing = await savedCount();
await page.locator('.trade-row[data-trade-id="trade_missing"] .trade-row-outcome-open').click();
await page.waitForSelector('.trade-outcome-dialog');
await page.waitForFunction(() => document.getElementById('tradeChartChip')?.dataset.state === 'missing');
assert.equal(await page.locator('#tradeChartChip .attachment-status').textContent(), await t('attachmentMissing'));
assert.equal(await page.locator('.trade-outcome-dialog .attachment-item.state-missing').count(), 1,
  'the stored reference is listed as missing, not hidden');
assert.equal(await page.locator('.trade-outcome-dialog .attachment-reattach').count(), 1,
  'a missing copy offers a re-pick');
await page.screenshot({ path: path.join(OUT, 'trade-posttrade-missing-chart-fa-dark.png') });

// Re-picking the chart replaces the reference with the new local copy.
await page.locator('.trade-chart-pick').click();
await page.waitForFunction(() => document.getElementById('tradeChartChip')?.dataset.state === 'ok');
assert.equal(await page.locator('#tradeChartChip .attachment-chip-name').textContent(), 'نمودار-دوم.png');
assert.equal(await page.locator('.trade-outcome-dialog .attachment-item').count(), 1,
  'the chart is replaced, not duplicated');

// Cancel writes nothing.
await page.locator('.trade-outcome-cancel').click();
await page.waitForTimeout(300);
assert.equal(await savedCount(), beforeMissing, 'cancel writes nothing');

// ---------- privacy: typed text never reaches a log line ----------
for (const line of logs) {
  assert.equal(line.includes(EXIT_REASON), false, 'the exit reason is never logged');
  assert.equal(line.includes(LESSONS), false, 'the lessons are never logged');
}

// ---------- ADR-010: nothing on the page recommends a direction ----------
const visibleText = await page.locator('.trade-view').innerText();
for (const term of ['خرید', 'فروش', 'buy', 'sell']) {
  assert.equal(visibleText.toLowerCase().includes(term.toLowerCase()), false, `the page does not say "${term}"`);
}

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);
await browser.close();
console.log('trade outcome browser OK; screenshots: 3');
