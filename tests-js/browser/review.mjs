// Chromium validation for the daily review and weekly planning (P5-06): the
// page is built from the persisted document, a missing source is shown as not
// available instead of an empty list, every row opens its own record, a move
// happens only after the user confirms it, and a reload keeps the result.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';
import { openView, activeViewName } from './support/open-view.mjs';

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
const openReview = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'review');
  await page.waitForTimeout(250);
};
const sectionRows = (name) => page.locator(`.review-section[data-section="${name}"] .review-list .review-row`).count();
const sectionText = (name) => page.locator(`.review-section[data-section="${name}"]`).textContent();

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

// ---------- idle page: five available, empty sections ----------
await openReview();
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'review');
assert.equal(await page.locator('#periodLabel').textContent(), await t('review'));
assert.equal(await activeViewName(page), await t('review'));
assert.equal(await page.locator('.review-section').count(), 5, 'five sections');
assert.equal(await page.locator('.review-empty').count(), 5, 'each section shows its own empty state');
assert.equal(await page.locator('.review-unavailable').count(), 0, 'a supplied source is not reported missing');
assert.equal(await page.locator('.review-period-btn[data-period="day"]').getAttribute('aria-pressed'), 'true');
assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl', 'RTL is preserved');

// ---------- AC-4: a missing source is reported, not faked as empty ----------
const missing = await page.evaluate(() => {
  const app = window.ShavinApp;
  window.__focusBackup = app.data.focus;
  app.data.focus = null;
  app.refresh();
  const node = document.querySelector('.review-section[data-section="focus"] .review-unavailable');
  return node ? node.textContent : null;
});
assert.equal(missing, await t('reviewUnavailableNoSource'), 'the focus section says its source is missing');
await page.evaluate(() => { window.ShavinApp.data.focus = window.__focusBackup; window.ShavinApp.refresh(); });
assert.equal(await page.locator('.review-unavailable').count(), 0, 'restoring the source restores the section');

// ---------- seed a day of real data ----------
const seeded = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const { normalizeTask } = window.ShavinCore;
  const now = new Date();
  const iso = now.toISOString();
  const shift = (days) => {
    const d = new Date(`${app.localTodayISO()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const today = app.localTodayISO();
  const twoDaysAgo = shift(-2);
  const done = normalizeTask({ id: 'task_done', title: 'گزارش تمام شد', status: 'done', completedAt: iso, dueDate: today }, { now: iso });
  const late = normalizeTask({ id: 'task_late', title: 'تماس عقب‌افتاده', dueDate: twoDaysAgo, priority: 'high' }, { now: iso });
  const wait = normalizeTask({ id: 'task_wait', title: 'تأیید مشتری', waitingReason: 'منتظر پاسخ مشتری' }, { now: iso });
  app.data.tasks.push(done, late, wait);
  app.data.notes[app.noteKey(today)] = 'یادداشت امروز برای مرور';
  app.data.focus.sessions.push({
    id: 'focus_review',
    startedAt: iso,
    endedAt: iso,
    elapsedMs: 1_800_000,
    targetMinutes: 120,
    pauses: 0,
    endReason: 'ended'
  });
  app.invalidate();
  await app.persist();
  app.refresh();
  return { today, twoDaysAgo };
});

assert.equal(await sectionRows('completed'), 1);
assert.match(await sectionText('completed'), /گزارش تمام شد/);
assert.equal(await sectionRows('overdue'), 1);
assert.match(await sectionText('overdue'), /تماس عقب‌افتاده/);
assert.equal(await sectionRows('waiting'), 1);
assert.match(await sectionText('waiting'), /تأیید مشتری/);
assert.match(await sectionText('waiting'), /منتظر پاسخ مشتری/);
assert.equal(await sectionRows('notes'), 1);
assert.match(await sectionText('notes'), /یادداشت امروز برای مرور/);
assert.equal(await sectionRows('focus'), 1);
assert.match(await sectionText('focus'), /۰۰:۳۰:۰۰/, 'the focus duration is shown');
const summary = await page.locator('#reviewSummary').textContent();
for (const key of ['reviewSectionCompleted', 'reviewSectionOverdue', 'reviewSectionWaiting', 'reviewSectionNotes', 'reviewSectionFocus']) {
  assert.ok(summary.includes(await t(key)), `the summary names ${key}`);
}
await page.screenshot({ path: path.join(OUT, 'review-daily-fa-dark.png'), fullPage: false });

// ---------- AC-2: a row opens the stored record, no copy is made ----------
await page.locator('.review-section[data-section="completed"] .review-row-open').first().click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.modal-backdrop').count(), 1, 'the task editor opened');
assert.equal(await page.locator('#taskStatusInput').inputValue(), 'done');
await page.locator('.modal-card .modal-actions button.subtle-btn').click();
await page.waitForTimeout(200);
assert.equal(await page.locator('.modal-backdrop').count(), 0);

// ---------- AC-3: a move needs an explicit confirmation ----------
const before = await page.evaluate(() => window.ShavinApp.data.tasks.find((task) => task.id === 'task_late').dueDate);
assert.equal(before, seeded.twoDaysAgo);

// Cancel the date picker: nothing changes.
await page.locator('.review-section[data-section="overdue"] .review-move').first().click();
await page.waitForTimeout(200);
assert.equal(await page.locator('.modal-card input[type="date"]').inputValue(), seeded.twoDaysAgo);
await page.locator('.modal-card .modal-actions button.subtle-btn').click();
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.find((task) => task.id === 'task_late').dueDate), seeded.twoDaysAgo);

// Pick a date but cancel the confirmation: still nothing changes.
await page.locator('.review-section[data-section="overdue"] .review-move').first().click();
await page.waitForTimeout(200);
await page.locator('.modal-card input[type="date"]').fill(seeded.today);
await page.locator('.modal-card button.primary-btn').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.modal-card h3').textContent(), await t('reviewMove'), 'the confirmation names the action');
assert.match(await page.locator('.modal-card p').textContent(), /تماس عقب‌افتاده/);
await page.locator('.modal-card button.subtle-btn').click();
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.find((task) => task.id === 'task_late').dueDate), seeded.twoDaysAgo, 'cancel writes nothing');
assert.equal(await sectionRows('overdue'), 1);

// Confirm the move: one write to the same record.
await page.locator('.review-section[data-section="overdue"] .review-move').first().click();
await page.waitForTimeout(200);
await page.locator('.modal-card input[type="date"]').fill(seeded.today);
await page.locator('.modal-card button.primary-btn').click();
await page.waitForTimeout(250);
await page.locator('.modal-card button.primary-btn').click();
await page.waitForTimeout(400);
const moved = await page.evaluate(() => {
  const task = window.ShavinApp.data.tasks.find((entry) => entry.id === 'task_late');
  return { dueDate: task.dueDate, id: task.id, history: task.dueHistory };
});
assert.equal(moved.dueDate, seeded.today, 'the due date moved');
assert.equal(moved.id, 'task_late', 'the same record was written, not a copy');
assert.equal(moved.history.length, 1, 'the move is recorded in due history');
assert.equal(moved.history[0].from, seeded.twoDaysAgo);
assert.equal(moved.history[0].to, seeded.today);
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.filter((task) => task.id === 'task_late').length), 1, 'no duplicate record');
assert.equal(await sectionRows('overdue'), 0, 'the moved task leaves the overdue section');
assert.equal(await page.locator('#toast').textContent(), await t('reviewMoved'));

// ---------- weekly period ----------
await page.locator('.review-period-btn[data-period="week"]').click();
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'review');
assert.equal(await page.locator('.review-period-btn[data-period="week"]').getAttribute('aria-pressed'), 'true');
const weekRange = await page.evaluate(() => window.ShavinApp.reviewModel().range);
assert.equal(weekRange.days, 7);
assert.match(await page.locator('#reviewRangeLabel').textContent(), /—/);

// ---------- reload: the review is rebuilt from the stored document ----------
await page.evaluate(() => window.ShavinApp.persist());
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openReview();
assert.equal(await sectionRows('completed'), 1, 'the completed task survived the reload');
assert.equal(await sectionRows('overdue'), 0, 'the moved task is no longer overdue after the reload');
assert.equal(await sectionRows('waiting'), 1);
assert.equal(await sectionRows('notes'), 1);
assert.equal(await sectionRows('focus'), 1);
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')));
assert.equal(stored.schemaVersion, SCHEMA_VERSION, 'the document stays on the current schema');
assert.equal('review' in stored, false, 'the review adds no document key');
assert.equal(stored.tasks.find((task) => task.id === 'task_late').dueHistory.length, 1);

assert.deepEqual(errors, [], `no console errors: ${errors.join(' | ')}`);
await browser.close();
console.log('review browser OK; screenshots: 1');
