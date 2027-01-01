// Chromium validation for the focus session (P5-05 / FOC-01, FOC-02):
// the timer is driven by the injected `focusNow()` seam, pause/resume keep the
// real elapsed time, an idea is captured inside the page without a modal and
// without ending the session, DND defers only the reminder delivery, and a
// reload restores the session through the documented recovery policy.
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
const localize = (value) => page.evaluate((v) => window.ShavinApp.localize(v), value);
const openFocus = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'focus');
  await page.waitForTimeout(250);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

// ---------- idle page ----------
await openFocus();
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'focus');
assert.equal(await page.locator('#periodLabel').textContent(), await t('focus'));
assert.equal(await activeViewName(page), await t('focus'), 'the twin button names the open view');
assert.equal(await page.locator('#focusStart').count(), 1);
assert.equal(await page.locator('#focusStateLabel').textContent(), await t('focusStateIdle'));
assert.equal(await page.locator('#focusHistory .focus-empty').textContent(), await t('focusHistoryEmpty'));
assert.equal(await page.locator('#focusTimer').textContent(), await localize('00:00:00'));
assert.equal(await page.evaluate(() => document.body.dataset.focus), 'idle');
assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl', 'RTL is preserved');
assert.equal(await page.locator('#focusProgressBar').getAttribute('role'), 'progressbar');
assert.equal(await page.locator('#focusTargetInput').inputValue(), '120', 'the documented default target');

// ---------- start, run, pause, resume (injected clock) ----------
await page.evaluate(() => {
  window.__t = Date.now();
  window.ShavinApp.focusNow = () => window.__t;
});
await page.locator('#focusStart').click();
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.focusActive.state), 'running');
assert.equal(await page.locator('#focusStateLabel').textContent(), await t('focusStateRunning'));
assert.equal(await page.evaluate(() => document.body.dataset.focus), 'running', 'the dock ring follows the session');
assert.match(await page.locator('#dockBtn').getAttribute('aria-label'), /در جریان/, 'the dock accessible name carries the state');

await page.evaluate(() => { window.__t += 65_000; window.ShavinApp.focusTick(); });
assert.equal(await page.locator('#focusTimer').textContent(), await localize('00:01:05'), 'elapsed is real');

await page.locator('#focusPause').click();
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.focusActive.state), 'paused');
assert.equal(await page.evaluate(() => document.body.dataset.focus), 'paused');
const pausedElapsed = await page.locator('#focusTimer').textContent();
await page.evaluate(() => { window.__t += 10 * 60_000; window.ShavinApp.focusTick(); });
assert.equal(await page.locator('#focusTimer').textContent(), pausedElapsed, 'paused time is not elapsed time');

await page.locator('#focusResume').click();
await page.waitForTimeout(200);
await page.evaluate(() => { window.__t += 60_000; window.ShavinApp.focusTick(); });
assert.equal(await page.locator('#focusTimer').textContent(), await localize('00:02:05'));

// ---------- idea capture without leaving focus (AC-3) ----------
const idea = 'ایده‌ی خام در تمرکز: بازطراحی داک 🥖';
await page.fill('#focusIdeaText', idea);
await page.press('#focusIdeaText', 'Control+Enter');
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'focus', 'the page did not change');
assert.equal(await page.evaluate(() => window.ShavinApp.focusActive.state), 'running', 'the session is still active');
assert.equal(await page.evaluate(() => document.querySelectorAll('.modal-backdrop').length), 0, 'no modal was opened');
const inbox = await page.evaluate(() => window.ShavinApp.data.inbox.map((item) => ({
  kind: item.kind, suggestedKind: item.suggestedKind, state: item.state, rawText: item.rawText
})));
assert.equal(inbox.length, 1);
assert.equal(inbox[0].suggestedKind, 'idea', 'the capture is suggested as an idea');
assert.equal(inbox[0].kind, null, 'the kind is not confirmed silently (ADR-007)');
assert.equal(inbox[0].state, 'draft');
assert.equal(inbox[0].rawText, idea, 'the raw text is stored verbatim');
assert.equal(await page.locator('#focusIdeaText').inputValue(), '', 'the field is cleared for the next idea');
assert.equal(await page.evaluate(() => document.activeElement?.id), 'focusIdeaText', 'the caret stays in the capture field');
assert.equal(await page.locator('#focusIdeaCount').textContent(), await t('focusIdeaCount', { n: await localize(1) }));
assert.equal(await page.locator('#focusIdeaState').textContent(), await t('focusIdeaSaved'));
assert.equal(await page.locator('#toast').textContent(), await t('focusIdeaSaved'), 'save feedback is not silenced');

// ---------- DND mutes only the reminder delivery (AC-4) ----------
await page.evaluate(() => {
  window.__notified = [];
  const original = window.ShavinBridge.notify.bind(window.ShavinBridge);
  window.ShavinBridge.notify = (...args) => { window.__notified.push(args); return original(...args); };
});
const muted = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const delivered = await app.deliverReminder({
    key: 'focus-reminder-1', baseFireAt: Date.now() - 60_000, title: 'Reminder A', body: 'body',
    date: app.todayISO, time: '09:00', kind: 'event', recordId: 'evt_focus', quietHours: app.prefs.reminderQuietHours
  });
  return { delivered, cards: document.querySelectorAll('.reminder-card').length, notified: window.__notified.length };
});
assert.equal(muted.delivered, false, 'the reminder was not delivered during the session');
assert.equal(muted.cards, 0, 'no in-app reminder card was shown');
assert.equal(muted.notified, 0, 'no Windows notification was requested');
assert.equal(await page.locator('#focusDndState').textContent(), await t('focusDndActive', { n: await localize(1) }));
// An unrelated surface still works while DND is on.
await page.locator('#focusTargetInput').fill('45');
await page.locator('#focusTargetInput').press('Enter');
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => window.ShavinApp.data.focus.targetMinutes), 45);
assert.equal(await page.locator('#focusProgressBar').getAttribute('aria-valuemax'), '45');

// ---------- end: history + the deferred reminder is delivered ----------
await page.evaluate(() => { window.__t += 60_000; });
await page.locator('#focusEnd').click();
await page.waitForTimeout(500);
assert.equal(await page.evaluate(() => window.ShavinApp.focusActive), null);
assert.equal(await page.evaluate(() => document.body.dataset.focus), 'idle');
assert.equal(await page.locator('.focus-history-item').count(), 1, 'the ended session is in the history');
assert.equal(await page.locator('.focus-history-duration').textContent(), await localize('00:03:05'));
assert.equal(await page.locator('#focusStart').count(), 1);

const delivered = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const ok = await app.deliverReminder({
    key: 'focus-reminder-1', baseFireAt: Date.now() - 60_000, title: 'Reminder A', body: 'body',
    date: app.todayISO, time: '09:00', kind: 'event', recordId: 'evt_focus', quietHours: app.prefs.reminderQuietHours
  });
  return { ok, cards: document.querySelectorAll('.reminder-card').length, notified: window.__notified.length };
});
assert.equal(delivered.ok, true, 'the deferred reminder is delivered after the session');
assert.equal(delivered.cards, 1);
assert.equal(delivered.notified, 1);
await page.evaluate(() => window.ShavinApp.applyReminderAction({ key: 'focus-reminder-1', action: 'done' }));
await page.waitForTimeout(200);

// ---------- screenshot ----------
await page.evaluate(() => window.ShavinApp.focusStart());
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(OUT, 'focus-mode-fa-dark.png'), fullPage: false });
await page.evaluate(() => window.ShavinApp.focusEnd());
await page.waitForTimeout(300);

// ---------- restart recovery: running -> paused, downtime never counted ----------
await page.evaluate(() => {
  window.__t = Date.now();
  window.ShavinApp.focusStart();
  window.__t += 30_000;
  window.ShavinApp.focusTick();
  window.ShavinApp.persist();
});
const beforeReload = await page.evaluate(() => ({
  elapsed: window.ShavinApp.focusElapsed(),
  id: window.ShavinApp.focusActive.id
}));
assert.equal(beforeReload.elapsed, 30_000);
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openFocus();
const recovered = await page.evaluate(() => ({
  state: window.ShavinApp.focusActive?.state,
  recovered: window.ShavinApp.focusActive?.recovered,
  elapsed: window.ShavinApp.focusElapsed(),
  id: window.ShavinApp.focusActive?.id
}));
assert.equal(recovered.id, beforeReload.id, 'the same session was restored');
assert.equal(recovered.state, 'paused', 'a restart never keeps the timer running');
assert.equal(recovered.recovered, true);
assert.equal(recovered.elapsed, 30_000, 'the closed time is not counted as focus time');
assert.equal(await page.locator('#focusRecovery').count(), 1, 'the recovery is visible');
assert.equal(await page.locator('#focusStateLabel').textContent(), await t('focusStatePaused'));
await page.locator('#focusResume').click();
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.focusActive.state), 'running');
await page.locator('#focusEnd').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('.focus-history-item').count(), 3, 'two finished sessions plus the recovered one');

// ---------- a session idle past the recovery window is closed as stale ----------
await page.evaluate(() => {
  const now = Date.now();
  const app = window.ShavinApp;
  app.data.focus.active = {
    id: 'focus_stale',
    state: 'running',
    startedAt: new Date(now - 14 * 3600_000).toISOString(),
    accumulatedMs: 5 * 60_000,
    lastResumedAt: new Date(now - 14 * 3600_000).toISOString(),
    lastSeenAt: new Date(now - 13 * 3600_000).toISOString(),
    pauses: 0,
    targetMinutes: 30
  };
  app.persist();
});
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openFocus();
assert.equal(await page.evaluate(() => window.ShavinApp.focusActive), null, 'the idle session is not resumed');
const stale = await page.evaluate(() => {
  const sessions = window.ShavinApp.data.focus.sessions;
  const last = sessions[sessions.length - 1];
  return { id: last.id, reason: last.endReason, elapsedMs: last.elapsedMs };
});
assert.equal(stale.id, 'focus_stale');
assert.equal(stale.reason, 'stale');
assert.equal(stale.elapsedMs, 65 * 60_000, 'only the recorded alive time is kept');
assert.equal(await page.locator('#focusRecovery').count(), 1, 'the stale closure is visible');
assert.equal(await page.locator('.focus-history-item[data-reason="stale"]').count(), 1);

// ---------- shutdown flush writes a final heartbeat ----------
const flush = await page.evaluate(async () => {
  const app = window.ShavinApp;
  app.focusStart();
  const before = app.focusActive.lastSeenAt;
  await new Promise((resolve) => setTimeout(resolve, 30));
  await app.flushForShutdown();
  const after = app.focusActive.lastSeenAt;
  app.focusEnd();
  return { before, after };
});
assert.notEqual(flush.before, flush.after, 'the exit path flushes the session heartbeat');

// ---------- the document stays schema v3 ----------
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')));
assert.equal(stored.schemaVersion, SCHEMA_VERSION);
assert.equal(stored.focus.sessions.length, 5);
assert.equal(stored.focus.active, null);
assert.equal(stored.preferences.focusDndEnabled, true);

assert.deepEqual(errors, [], `no console errors: ${errors.join(' | ')}`);
await browser.close();
console.log('focus browser OK; screenshots: 1');
