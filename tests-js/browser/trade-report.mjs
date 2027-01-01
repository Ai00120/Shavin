// Chromium validation for the behaviour and adherence report (P6-05 / TRD-05):
// the page counts the records it is given, shows every rate with its
// numerator/denominator, sample size and unknown count, says "no data" for a
// period without a decided plan instead of drawing 0 %, keeps the period as
// session state (never a stored preference) and never suggests a time or a
// direction.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addDaysToISO } from '../../src/ShavinCalendar.App/Web/js/core/civil.js';
import { weekdayIndexForISO } from '../../src/ShavinCalendar.App/Web/js/core/timezone.js';
import { createDefaultData, serializeData, SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  TRADE_FIELDS, createTradeEntry, updateTradeEntry, approveTradePlan, skipTradePlan, recordTradeOutcome
} from '../../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
const STORAGE_KEY = 'shavin.calendar.v3';
const NOW = '2026-01-01T08:00:00.000Z';
fs.mkdirSync(OUT, { recursive: true });

const R1 = { id: 'rule_trend', text: 'فقط با روند روزانه هم‌جهت می‌شوم' };
const R2 = { id: 'rule_risk', text: 'ریسک هر معامله بیش از یک درصد نباشد' };
const SESSION = {
  id: 'nyse',
  label: 'بورس نیویورک',
  timeZoneId: 'America/New_York',
  weekdays: [1, 2, 3, 4, 5],
  start: '09:30',
  end: '16:00',
  enabled: true
};

function template(rules = []) {
  return { requiredFields: [...TRADE_FIELDS], checklist: [], rules };
}

function planned(date, sessionId, rules) {
  const entry = createTradeEntry({ date, sessionId, template: template(rules) }, { now: NOW });
  return updateTradeEntry(entry, {
    setup: `ستاپ ${date}`,
    rationale: `دلیل-محرمانه ${date}`,
    invalidation: `ابطال ${date}`,
    plannedRisk: { mode: 'percent', value: 1 },
    checklist: []
  }, { now: NOW });
}

function approved(date, { sessionId = null, rules = [], patch = null } = {}) {
  const entry = approveTradePlan(planned(date, sessionId, rules), { now: NOW });
  return patch ? recordTradeOutcome(entry, patch, { now: NOW }) : entry;
}

/** Dates are relative to the page's own today, so the period filters hold on any run date. */
function fixture(todayISO) {
  const day = (back) => addDaysToISO(todayISO, -back);
  return {
    todayISO,
    trades: [
      approved(day(0), {
        sessionId: 'nyse',
        rules: [R1, R2],
        patch: {
          adherence: 'full',
          outcome: 'win',
          pnl: { unit: 'percent', value: 2 },
          ruleReview: [
            { ruleId: 'rule_trend', status: 'followed', reason: '' },
            { ruleId: 'rule_risk', status: 'violated', reason: 'ریسک بیشتر شد' }
          ]
        }
      }),
      approved(day(1), {
        sessionId: 'nyse',
        rules: [R1],
        patch: {
          adherence: 'full',
          outcome: 'loss',
          pnl: { unit: 'r', value: -1 },
          ruleReview: [{ ruleId: 'rule_trend', status: 'violated', reason: '' }]
        }
      }),
      approved(day(2), {
        sessionId: 'lse',
        rules: [R1],
        patch: {
          adherence: 'partial',
          outcome: 'breakeven',
          ruleReview: [{ ruleId: 'rule_trend', status: 'not-completed', reason: '' }]
        }
      }),
      approved(day(3), {
        rules: [R2],
        patch: { adherence: 'none', outcome: 'loss', pnl: { unit: 'amount', value: -50 } }
      }),
      approved(day(4), {
        sessionId: 'nyse',
        rules: [R1],
        patch: { ruleReview: [{ ruleId: 'rule_trend', status: 'violated', reason: '' }] }
      }),
      approved(day(5), { sessionId: 'lse' }),
      approved(day(8), {
        sessionId: 'nyse',
        patch: { adherence: 'none', outcome: 'loss', pnl: { unit: 'percent', value: -3 } }
      }),
      approved(day(9), {
        sessionId: 'nyse',
        patch: { adherence: 'none', outcome: 'win', pnl: { unit: 'pip', value: 12 } }
      }),
      skipTradePlan(planned(day(7), 'nyse', []), { now: NOW }),
      skipTradePlan(planned(day(6), null, []), { now: NOW }),
      createTradeEntry({ date: day(0), template: template() }, { now: NOW }),
      // Older than a year: inside "all", outside "365 days" and "30 days".
      approved(day(400), {
        sessionId: 'nyse',
        patch: { adherence: 'full', outcome: 'win' }
      })
    ]
  };
}

function documentWith(trades) {
  const document_ = createDefaultData();
  // The fixture dates are the page's today, so the seeded document must use the
  // same reference zone as the browser context; createDefaultData() would take
  // the Node zone (UTC here) and the report would then read a different day.
  document_.preferences.timeZoneId = 'Asia/Tehran';
  document_.preferences.tradingSessions = [SESSION];
  document_.trades = trades;
  return document_;
}

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1280, height: 950 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
const logs = [];
page.on('console', (msg) => {
  logs.push(msg.text());
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

const ready = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};
const openTrades = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'trades');
  await page.waitForTimeout(250);
};
const loc = (value) => page.evaluate((n) => window.ShavinApp.localize(n), value);
const seed = async (trades) => {
  const json = serializeData(documentWith(trades));
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [STORAGE_KEY, json]);
  await page.reload({ waitUntil: 'networkidle' });
  await ready();
};
const metric = (key) => page.locator(`.trade-report-metric[data-metric="${key}"]`);
const reportText = () => page.locator('#tradeReport').innerText();

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();
const todayISO = await page.evaluate(() => window.ShavinApp.todayISO);
const { trades } = fixture(todayISO);

// ---------- an empty document: no misleading 0 % ----------
await openTrades();
assert.equal(await page.locator('#tradeReport').count(), 1, 'the report is part of the trades page');
assert.equal(await page.locator('#tradeReportMetrics').count(), 0, 'no metric card is drawn without a record');
assert.equal(await page.locator('#tradeReportEmpty').count(), 1);
assert.equal((await reportText()).includes('٪'), false, 'an empty report shows no percentage');

// ---------- the seeded report ----------
await seed(trades);
await openTrades();
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'trades');
assert.equal(await page.evaluate(() => window.ShavinApp.tradeReportPeriod), 'all');
assert.equal(await page.locator('#tradeReport').getAttribute('aria-labelledby'), 'tradeReportTitle');
assert.equal(await page.locator('.trade-report-period-btn[data-period="all"]').getAttribute('aria-pressed'), 'true');
assert.equal(await page.locator('.trade-report-period-btn').count(), 4);

// AC-2: the sample size is on the page, next to the numbers.
const sampleCount = await page.locator('#tradeReportSampleCount').innerText();
assert.ok(sampleCount.includes(await loc(12)), `the sample line counts 12 plans: ${sampleCount}`);
const sampleDetail = await page.locator('#tradeReportSampleDetail').innerText();
assert.ok(sampleDetail.includes(await loc(11)), 'eleven decided plans');
assert.ok(sampleDetail.includes(await loc(9)), 'nine approved trades');
assert.ok(sampleDetail.includes(await loc(2)), 'two abandoned plans');

// AC-1: every rate carries its numerator, denominator and unknown count.
const adherence = metric('adherence');
assert.equal(await adherence.getAttribute('data-numerator'), '3');
assert.equal(await adherence.getAttribute('data-denominator'), '7');
assert.equal(await adherence.getAttribute('data-state'), 'ok');
assert.ok((await adherence.innerText()).includes('۴۲.۹'), 'three of seven is 42.9 %');
assert.equal(await adherence.locator('.trade-report-metric-unknown').count(), 1,
  'the two unrecorded trades are shown as unknown');
assert.ok((await adherence.locator('.trade-report-metric-unknown').innerText()).includes(await loc(2)));
assert.equal(await adherence.locator('.trade-report-def').count(), 1, 'the definition is printed under the card');

const offPlan = metric('offPlan');
assert.equal(await offPlan.getAttribute('data-numerator'), '3');
assert.equal(await offPlan.getAttribute('data-denominator'), '7');
assert.ok((await offPlan.innerText()).includes('۴۲.۹'));

const rules = metric('ruleAdherence');
assert.equal(await rules.getAttribute('data-numerator'), '1');
assert.equal(await rules.getAttribute('data-denominator'), '5');
assert.equal(await rules.getAttribute('data-state'), 'ok');
assert.ok((await rules.innerText()).includes('۲۰'), 'one followed rule of five reviews');

// AC-1: the time and session distributions are explicit.
assert.equal(await page.locator('#tradeReportWeekday .trade-report-row').count(), 7, 'all seven weekdays are listed');
const weekdayCounts = await page.evaluate(() => [...document.querySelectorAll('#tradeReportWeekday .trade-report-row')]
  .reduce((sum, row) => sum + Number(row.dataset.count), 0));
assert.equal(weekdayCounts, 11, 'the weekday denominator is every decided plan');
const expectedWeekday = weekdayIndexForISO(addDaysToISO(todayISO, -4));
const bucketCount = await page.locator(`#tradeReportWeekday .trade-report-row[data-weekday="${expectedWeekday}"]`)
  .getAttribute('data-count');
assert.equal(bucketCount, '1');

const sessionRows = await page.locator('#tradeReportSession .trade-report-row').count();
assert.equal(sessionRows, 3, 'nyse, lse and the plans without a session');
const firstSession = page.locator('#tradeReportSession .trade-report-row').first();
assert.equal(await firstSession.locator('.trade-report-row-label').innerText(), 'بورس نیویورک');
assert.ok((await firstSession.locator('.trade-report-row-detail').innerText()).includes(await loc(7)));

// AC-1: repeated patterns carry their threshold and their denominator.
const trend = page.locator('#tradeReportPatterns .trade-report-row[data-rule-id="rule_trend"]');
assert.equal(await trend.getAttribute('data-repeated'), 'true');
assert.equal(await trend.getAttribute('data-violated'), '2');
assert.equal(await trend.getAttribute('data-reviewed'), '4');
assert.ok((await trend.innerText()).includes(await page.evaluate(() => window.ShavinApp.t('tradeReportPatternRepeat'))));
const threshold = await page.locator('#tradeReportThreshold').innerText();
assert.ok(threshold.includes(await loc(2)), 'the repeat threshold is printed');

// The outcome and P/L units are counts, never a sum.
const outcomes = await page.locator('#tradeReportOutcomes .trade-report-chip').allInnerTexts();
assert.equal(outcomes.length, 4, 'win, loss, breakeven and "not recorded"');
const pnl = await page.locator('#tradeReportPnlUnits .trade-report-chip').allInnerTexts();
assert.equal(pnl.length, 5, 'four units plus the records without a figure');
assert.equal(await page.evaluate(() => Object.keys(window.ShavinApp.tradeReportModel().pnlUnits).includes('total')), false,
  'no total is summed across units');

// AC-1/AC-2: the definitions and the limits are on the page.
assert.equal(await page.locator('#tradeReportDefinitions li').count(), 6);
assert.equal(await page.locator('#tradeReportLimits li').count(), 6);

// AC-4: no direction, no timing and no advice anywhere on the page.
const visible = await page.locator('.trade-view').innerText();
for (const term of ['خرید', 'فروش', 'بخر', 'بفروش', 'بهترین زمان', 'buy', 'sell', 'best time']) {
  assert.equal(visible.toLowerCase().includes(term.toLowerCase()), false, `the page does not say "${term}"`);
}

// ---------- AC-3: a period without a trade ----------
await page.locator('.trade-report-period-btn[data-period="30d"]').click();
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => window.ShavinApp.tradeReportPeriod), '30d');
assert.equal(await page.locator('.trade-report-period-btn[data-period="30d"]').getAttribute('aria-pressed'), 'true');
assert.ok((await page.locator('#tradeReportSampleCount').innerText()).includes(await loc(11)),
  'the year-old plan left the 30 day sample');
assert.equal(await adherence.getAttribute('data-numerator'), '2');
assert.equal(await adherence.getAttribute('data-denominator'), '6');
assert.ok((await adherence.innerText()).includes('۳۳.۳'));

// The period is session state: it is never written to the document.
await page.waitForTimeout(700);
const stored = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY);
assert.equal(stored.includes('tradeReportPeriod'), false, 'the period never reaches the document');
const document_ = JSON.parse(stored);
assert.equal(document_.schemaVersion, SCHEMA_VERSION);
assert.equal(document_.trades.length, 12);
for (const entry of document_.trades) {
  assert.equal(Object.hasOwn(entry, 'tradeReportPeriod'), false);
}

// ---------- a period that only holds the old plan ----------
await seed([trades[trades.length - 1]]);
await openTrades();
await page.locator('.trade-report-period-btn[data-period="30d"]').click();
await page.waitForTimeout(400);
assert.equal(await page.locator('#tradeReportEmpty').count(), 1, 'the empty state is explicit');
assert.equal(await page.locator('#tradeReportMetrics').count(), 0, 'no rate is drawn for an empty period');
assert.equal((await reportText()).includes('٪'), false, 'no percentage is shown for an empty period');
assert.equal(await page.evaluate(() => window.ShavinApp.data.trades.length), 1, 'the record is still there');

// Switching back to "all" brings the plan into the report.
await page.locator('.trade-report-period-btn[data-period="all"]').click();
await page.waitForTimeout(400);
assert.equal(await page.locator('#tradeReportEmpty').count(), 0);
assert.equal(await metric('adherence').getAttribute('data-denominator'), '1');
assert.equal(await metric('adherence').getAttribute('data-state'), 'low-sample');
assert.ok((await metric('adherence').innerText()).includes(await page.evaluate(
  () => window.ShavinApp.t('tradeReportLowSample'))), 'one record is flagged as a small sample');
assert.ok((await metric('adherence').innerText()).includes('۱۰۰'), 'the rate is shown with its sample');

// ---------- screenshot + reload behaviour ----------
await seed(trades);
await openTrades();
await page.screenshot({ path: path.join(OUT, 'trade-report-fa-dark.png'), fullPage: false });
await page.locator('#tradeReport').screenshot({ path: path.join(OUT, 'trade-report-section-fa-dark.png') });

await page.reload({ waitUntil: 'networkidle' });
await ready();
assert.equal(await page.evaluate(() => window.ShavinApp.tradeReportPeriod), 'all',
  'a reload starts from the default period, because the period is not stored');

// ---------- privacy: the plan text never reaches a log line ----------
for (const line of logs) {
  assert.equal(line.includes('دلیل-محرمانه'), false, 'the rationale text is never logged');
  assert.equal(line.includes('ابطال'), false, 'the invalidation text is never logged');
}

assert.deepEqual(errors, [], `no console errors: ${errors.join(' | ')}`);
await browser.close();
console.log('trade report browser OK; screenshots: 2');
