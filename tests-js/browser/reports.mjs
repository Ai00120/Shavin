// Chromium validation for the personal cross-module report (P7-05 / RPT-01):
// the page is built from the persisted document, every metric shows its value,
// definition, source and sample size, a missing source is reported instead of a
// zero, a small sample is flagged, each metric drills back to its own records,
// the day/week/month boundaries follow the active calendar and a reload keeps
// the result.  Nothing on the page writes.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';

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
const localize = (value) => page.evaluate((v) => window.ShavinApp.localize(v), value);
const openReports = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await page.locator('.tab[data-view="reports"]').click();
  await page.waitForTimeout(250);
};
const metric = (id) => page.locator(`.report-metric[data-metric="${id}"]`);
const metricValue = (id) => metric(id).locator('.report-metric-value').textContent();
const closeModal = async () => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

// ---------- idle page: every source exists, every count is an explicit zero ----------
await openReports();
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'reports');
assert.equal(await page.locator('#periodLabel').textContent(), await t('reports'));
assert.equal((await page.locator('.tab[data-view="reports"]').textContent()).trim(), await t('reports'));
assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl', 'RTL is preserved');
assert.equal(await page.locator('.report-group').count(), 4, 'plan, work, focus and trade');
assert.equal(await page.locator('.report-metric').count(), 12, 'every metric has a card');
assert.equal(await page.locator('.report-metric[data-available="true"]').count(), 12);
assert.equal(await page.locator('.report-metric-warning.state-empty').count(), 10, 'counts show the empty warning');
assert.equal(await page.locator('.report-metric-warning.state-no-data').count(), 2, 'rates with no denominator say no data');
assert.equal(await page.locator('.report-period-btn[data-period="day"]').getAttribute('aria-pressed'), 'true');
assert.equal(await metricValue('events'), await localize(0));
assert.equal(await metric('events').locator('.report-metric-warning').textContent(), await t('reportStateEmpty'));
for (const id of ['events', 'tasksCompleted', 'focusSessions', 'tradePlans']) {
  assert.ok((await metric(id).locator('.report-metric-def').textContent()).length > 0, `${id} states its definition`);
  assert.match(await metric(id).locator('.report-metric-source').textContent(), /منبع:/, `${id} names its source`);
}
assert.equal(await page.locator('#reportLimits li').count() > 0, true, 'limitations are listed');

// ---------- seed a day of real data ----------
const seeded = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const { normalizeEvent, normalizeTask } = window.ShavinCore;
  const iso = new Date().toISOString();
  const today = app.localTodayISO();
  const event = normalizeEvent({
    id: 'evt_report', title: 'جلسه گزارش',
    start: { date: today, time: '09:00' }, durationMinutes: 60, timeZoneId: app.prefs.timeZoneId
  }, { now: iso });
  const done = normalizeTask({
    id: 'task_report_done', title: 'کار انجام‌شده', status: 'done', completedAt: iso, dueDate: today
  }, { now: iso });
  const open = normalizeTask({ id: 'task_report_open', title: 'کار باز', dueDate: today }, { now: iso });
  const overdue = normalizeTask({ id: 'task_report_overdue', title: 'کار عقب‌افتاده', dueDate: '2000-01-01' }, { now: iso });
  app.data.events.push(event);
  app.data.tasks.push(done, open, overdue);
  app.data.focus.sessions.push({
    id: 'focus_report', startedAt: iso, endedAt: iso, elapsedMs: 600_000, endReason: 'ended'
  });
  // A trade record must satisfy the same shape the document validator checks.
  const tradeBase = (id, state, extra = {}) => ({
    id, state, date: today, sessionId: null, setup: '', rationale: '', invalidation: '',
    plannedRisk: { mode: 'percent', value: null }, requiredFields: [], checklist: [],
    planDecidedAt: iso, createdAt: iso, updatedAt: iso, ...extra
  });
  app.data.trades.push(
    tradeBase('trade_report_full', 'approved', {
      postTrade: {
        outcome: null, pnl: { unit: 'percent', value: null }, exitReason: '', lessons: '',
        adherence: 'full', attachments: [], chartAttachmentId: null, closedAt: null, recordedAt: iso
      }
    }),
    tradeBase('trade_report_skipped', 'skipped')
  );
  app.invalidate();
  const saved = await app.persist();
  app.refresh();
  return { today, saved };
});

// ---------- AC-1: the values are the data, each with its own sample size ----------
assert.equal(await metricValue('events'), await localize(1));
assert.equal(await metricValue('eventMinutes'), `${await localize(60)} ${await t('reportUnitMinutes')}`);
assert.equal(await metricValue('busyDays'), await localize(1));
assert.equal(await metricValue('tasksCompleted'), await localize(1));
assert.equal(await metricValue('tasksOpen'), await localize(2), 'the open task and the overdue one');
assert.equal(await metricValue('tasksOverdue'), await localize(1));
assert.equal(await metricValue('taskCompletionRate'), `${await localize(50)}${await t('reportUnitPercent')}`);
assert.equal(await metric('taskCompletionRate').getAttribute('data-state'), 'low-sample');
assert.equal(await metricValue('focusSessions'), await localize(1));
assert.equal(await metricValue('focusMinutes'), `${await localize(10)} ${await t('reportUnitMinutes')}`);
assert.equal(await metricValue('tradePlans'), await localize(2));
assert.equal(await metricValue('tradeApproved'), await localize(1));
assert.equal(await metricValue('tradeAdherence'), `${await localize(100)}${await t('reportUnitPercent')}`);
assert.equal(await metric('tradeAdherence').getAttribute('data-state'), 'low-sample');
assert.match(await metric('tradeAdherence').locator('.report-metric-warning').textContent(), /نمونه کمتر از/);
await page.screenshot({ path: path.join(OUT, 'reports-daily-fa-dark.png'), fullPage: false });

// ---------- AC-2: a missing source is reported, not drawn as zero ----------
// The document always carries the four arrays, so the missing-source path is
// exercised with the core selector itself and rendered through the page.
const missing = await page.evaluate(() => {
  const app = window.ShavinApp;
  window.__reportModelBackup = app.reportModel;
  const model = window.ShavinCore.buildPersonalReport({
    period: app.reportPeriod,
    anchorISO: app.reportAnchor,
    now: new Date(),
    timeZoneId: app.prefs.timeZoneId,
    weekStartsOn: app.weekStartsOn,
    calendar: app.prefs.primaryCalendar,
    tasks: app.data.tasks,
    focus: app.data.focus,
    trades: app.data.trades
  });
  app.reportModel = () => model;
  app.refresh();
  const card = document.querySelector('.report-metric[data-metric="events"]');
  return {
    available: card.dataset.available,
    value: card.querySelector('.report-metric-value').textContent,
    warning: card.querySelector('.report-metric-warning')?.textContent,
    drill: card.querySelectorAll('.report-drill-row').length
  };
});
assert.equal(missing.available, 'false');
assert.equal(missing.value, '—');
assert.equal(missing.warning, await t('reportSourceMissing'));
assert.equal(missing.drill, 0);
await page.evaluate(() => {
  const app = window.ShavinApp;
  app.reportModel = window.__reportModelBackup;
  app.refresh();
});
assert.equal(await metric('events').getAttribute('data-available'), 'true');

// ---------- AC-3: every metric drills back to its own records ----------
await metric('tasksCompleted').locator('.report-drill-toggle').click();
await page.waitForTimeout(200);
assert.equal(await metric('tasksCompleted').locator('.report-drill-row').count(), 1);
assert.equal(await metric('tasksCompleted').locator('.report-drill-toggle').getAttribute('aria-expanded'), 'true');
await metric('tasksCompleted').locator('.report-drill-open').first().click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.modal-backdrop').count(), 1, 'the task editor opened');
assert.equal(await page.locator('.modal-card input').first().inputValue(), 'کار انجام‌شده');
assert.equal(await page.locator('#taskStatusInput').inputValue(), 'done');
await closeModal();
assert.equal(await page.locator('.modal-backdrop').count(), 0);

await metric('events').locator('.report-drill-toggle').click();
await page.waitForTimeout(200);
await metric('events').locator('.report-drill-open').first().click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.modal-backdrop').count(), 1, 'the event editor opened');
assert.equal(await page.locator('.modal-card input').first().inputValue(), 'جلسه گزارش');
await closeModal();

await metric('focusSessions').locator('.report-drill-toggle').click();
await page.waitForTimeout(200);
await metric('focusSessions').locator('.report-drill-open').first().click();
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'focus', 'a focus drill opens the focus page');
assert.equal(await page.evaluate(() => window.ShavinApp.data.focus.sessions.length), 1, 'nothing was written');

await page.locator('.tab[data-view="reports"]').click();
await page.waitForTimeout(250);
await metric('tradePlans').locator('.report-drill-toggle').click();
await page.waitForTimeout(200);
assert.equal(await metric('tradePlans').locator('.report-drill-row').count(), 2);
assert.match(await metric('tradePlans').locator('.report-drill-row').first().textContent(), /طرح/);
assert.equal(await page.evaluate(() => window.ShavinApp.data.trades.length), 2, 'opening a trade drill did not duplicate a record');

// ---------- AC-4: the period boundaries follow the active calendar ----------
await page.locator('.report-period-btn[data-period="week"]').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.report-period-btn[data-period="week"]').getAttribute('aria-pressed'), 'true');
assert.equal(await page.evaluate(() => window.ShavinApp.reportModel().range.days), 7);
assert.match(await page.locator('#reportRangeLabel').textContent(), /—/);

await page.locator('.report-period-btn[data-period="month"]').click();
await page.waitForTimeout(250);
const monthRange = await page.evaluate(() => window.ShavinApp.reportModel().range);
assert.equal(monthRange.calendar, await page.evaluate(() => window.ShavinApp.prefs.primaryCalendar));
assert.ok(monthRange.days >= 29 && monthRange.days <= 31, `a calendar month, got ${monthRange.days}`);

const beforeStep = await page.evaluate(() => window.ShavinApp.reportAnchor);
await page.locator('#reportPrev').click();
await page.waitForTimeout(200);
assert.notEqual(await page.evaluate(() => window.ShavinApp.reportAnchor), beforeStep, 'the month stepped back');
await page.locator('#reportToday').click();
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.reportAnchor), await page.evaluate(() => window.ShavinApp.localTodayISO()));

// ---------- reload: the report is rebuilt from the stored document ----------
await page.evaluate(() => window.ShavinApp.persist());
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openReports();
assert.equal(seeded.saved.ok, true, `the seed persisted: ${JSON.stringify(seeded.saved)}`);
assert.equal(await metricValue('events'), await localize(1));
assert.equal(await metricValue('tasksCompleted'), await localize(1));
assert.equal(await metricValue('focusSessions'), await localize(1));
assert.equal(await metricValue('tradePlans'), await localize(2));
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')));
assert.equal(stored.schemaVersion, SCHEMA_VERSION, 'the document stays on the current schema');
assert.equal('reports' in stored, false, 'the report adds no document key');
assert.equal(stored.trades.filter((entry) => entry.id === 'trade_report_full').length, 1, 'no duplicate trade');
assert.equal(stored.trades.find((entry) => entry.id === 'trade_report_full').state, 'approved');

assert.deepEqual(errors, [], `no console errors: ${errors.join(' | ')}`);
await browser.close();
console.log('reports browser OK; screenshots: 1');
