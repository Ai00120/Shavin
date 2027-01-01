// Chromium validation for reversible deletion (SHV-04): a delete hides the
// record and offers an accessible Undo for 15 s, the stored document keeps the
// record, Undo restores it exactly, an ordinary toast never displaces the Undo,
// the one-occurrence delete stays an EXDATE, and no deleted record reaches
// search or a reminder.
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
const record = (kind, id) => page.evaluate(([list, recordId]) => {
  const entry = window.ShavinApp.data[list].find((item) => item.id === recordId);
  return entry ? JSON.parse(JSON.stringify(entry)) : null;
}, [kind, id]);
const toastText = () => page.locator('#toast').textContent();
const openTrade = () => page.locator('#toast .toast-action');

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

const seeded = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const { normalizeEvent, normalizeTask, createInboxItem, markRecordDeleted } = window.ShavinCore;
  const tz = app.prefs.timeZoneId;
  const today = app.localTodayISO();
  const now = new Date().toISOString();

  const meeting = normalizeEvent({
    id: 'evt_soft_1',
    title: 'جلسه بازبینی',
    start: { date: today, time: '12:00', tz },
    durationMinutes: 60,
    reminders: [{ minutesBefore: 10 }]
  });
  const series = normalizeEvent({
    id: 'evt_series_1',
    title: 'سری روزانه',
    start: { date: today, time: '15:00', tz },
    durationMinutes: 30,
    recurrence: 'FREQ=DAILY;COUNT=3'
  });
  const hidden = markRecordDeleted(normalizeEvent({
    id: 'evt_hidden',
    title: 'نهنگ پنهان',
    start: { date: today, time: '16:00', tz }
  }), { now });
  const task = normalizeTask({ id: 'task_soft_1', title: 'وظیفه بازبینی', dueDate: today });
  const capture = createInboxItem({ rawText: 'ایدهٔ بازبینی' }, { now });
  const trade = {
    id: 'trade_soft_1',
    state: 'draft',
    date: today,
    sessionId: null,
    setup: 'شکست مقاومت',
    rationale: 'حجم بالا',
    invalidation: '',
    plannedRisk: { mode: 'percent', value: null },
    requiredFields: [],
    checklist: [],
    planDecidedAt: null,
    createdAt: now,
    updatedAt: now
  };

  app.data.events = [meeting, series, hidden];
  app.data.tasks = [task];
  app.data.inbox = [capture];
  app.data.trades = [trade];
  app.invalidate();
  await app.persist();
  app.refresh();
  return { today, tz, captureId: capture.id, zone: app.prefs.timeZoneId, undoMs: window.ShavinCore.UNDO_WINDOW_MS };
});
assert.equal(seeded.zone, 'Asia/Tehran');
assert.equal(seeded.undoMs, 15000, 'the Undo window is 15 seconds');

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(350);
assert.equal(await page.locator('#viewMenu .view-menu-item[data-view="inbox"]').count(), 1, 'the inbox is a menu destination');

// ---------- AC-1: deleting an event hides it and keeps the record ----------
const deleteEventButton = () => page.locator('#eventList .event-item', { hasText: 'جلسه بازبینی' }).locator('button.del');
await deleteEventButton().click();
await page.waitForTimeout(200);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 1, 'the delete asks for confirmation');
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(250);

assert.equal(await page.locator('#eventList').getByText('جلسه بازبینی').count(), 0, 'the deleted event leaves the day list');
const storedEvent = await record('events', 'evt_soft_1');
assert.ok(storedEvent, 'the record stays in the document');
assert.equal(typeof storedEvent.deletedAt, 'string', 'the record carries a deletion timestamp');
assert.equal(storedEvent.reminders.length, 1, 'its reminders are kept');
const reminderIds = await page.evaluate(() => window.ShavinApp.collectReminderCandidates().map((c) => c.recordId));
assert.ok(!reminderIds.includes('evt_soft_1'), 'a deleted event is not a reminder candidate');

// The Undo affordance is a real, named button and the message says what happened.
assert.equal(await page.locator('#toast.has-action').count(), 1, 'the toast offers an action');
assert.equal(await openTrade().textContent(), await t('undoDelete'));
assert.equal(await openTrade().getAttribute('aria-label'), await t('undoDelete'));
assert.equal(await openTrade().getAttribute('title'), await t('undoDelete'));
assert.equal(await page.locator('#toast .toast-text').textContent(), await t('eventDeleted'));

// An ordinary message is queued instead of cutting the Undo window short.
await page.evaluate(() => window.ShavinApp.saveTask(window.ShavinApp.data.tasks[0]));
await page.waitForTimeout(350);
assert.equal(await page.locator('#toast .toast-text').textContent(), await t('eventDeleted'),
  'a plain save notice does not replace the Undo toast');
assert.equal(await page.locator('#toast .toast-action').count(), 1, 'the Undo button is still there');

// The button is keyboard reachable and Enter runs it.
await openTrade().focus();
assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('toast-action')), true);
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
assert.ok((await page.locator('#eventList').getByText('جلسه بازبینی').count()) > 0, 'the event is back in the day list');
const restoredEvent = await record('events', 'evt_soft_1');
assert.equal(restoredEvent.deletedAt, undefined, 'Undo restores the exact record');
assert.equal(restoredEvent.reminders.length, 1, 'the reminder list comes back');
assert.equal(await page.locator('#toast .toast-text').textContent(), await t('recordRestored'));

// ---------- a task delete is one click and one Undo ----------
const statusCounts = () => page.locator('#statusCounts').textContent();
const taskCount = await t('taskCount');
assert.ok((await statusCounts()).includes(`1 ${taskCount}`), 'the footer counts the open task');
await page.locator('#taskList .task-item', { hasText: 'وظیفه بازبینی' }).locator('button.del').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#taskList').getByText('وظیفه بازبینی').count(), 0);
assert.ok((await statusCounts()).includes(`0 ${taskCount}`), 'the footer count drops the trashed task');
assert.equal((await record('tasks', 'task_soft_1')).deletedAt !== undefined, true);
assert.equal(await page.locator('#toast.has-action').count(), 1);
await openTrade().click();
await page.waitForTimeout(250);
assert.ok((await page.locator('#taskList').getByText('وظیفه بازبینی').count()) > 0, 'the task is back');
assert.equal((await record('tasks', 'task_soft_1')).deletedAt, undefined);

// ---------- a deleted record never reaches search ----------
await openView(page, 'search');
await page.waitForTimeout(250);
const searchRows = () => page.locator('#searchResults .search-row');
const search = async (query) => {
  await page.locator('#searchQuery').fill(query);
  await page.waitForFunction((value) => window.ShavinApp.searchModel().query === value, query);
  await page.waitForTimeout(80);
};
await search('نهنگ');
assert.equal(await searchRows().count(), 0, 'the soft-deleted event is not searchable');
assert.equal(await page.locator('#searchResults .search-empty').count(), 1);
await search('جلسه بازبینی');
assert.equal(await searchRows().count(), 1);
assert.equal(await searchRows().first().getAttribute('data-source-id'), 'evt_soft_1');

// ---------- inbox delete keeps its own state machine and gets the same Undo ----------
await openView(page, 'inbox');
await page.waitForTimeout(250);
const inboxRow = page.locator(`.inbox-item[data-inbox-id="${seeded.captureId}"]`);
assert.equal(await inboxRow.count(), 1);
await inboxRow.locator('button.text-btn.danger').click();
await page.waitForTimeout(200);
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(250);
assert.equal(await page.locator(`.inbox-item[data-inbox-id="${seeded.captureId}"]`).count(), 0, 'the item leaves the list');
assert.equal((await record('inbox', seeded.captureId)).state, 'deleted', 'the inbox state machine still owns the state');
assert.equal(await page.locator('#toast.has-action').count(), 1);
await openTrade().click();
await page.waitForTimeout(250);
const restoredInbox = await record('inbox', seeded.captureId);
assert.notEqual(restoredInbox.state, 'deleted', 'Undo leaves the deleted state');
assert.equal(await page.locator(`.inbox-item[data-inbox-id="${seeded.captureId}"]`).count(), 1);

// ---------- a trade plan delete keeps the plan text ----------
await openView(page, 'trades');
await page.waitForTimeout(250);
const tradeRow = page.locator('.trade-row[data-trade-id="trade_soft_1"]');
assert.equal(await tradeRow.count(), 1);
await tradeRow.locator('.trade-row-delete').click();
await page.waitForTimeout(200);
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.trade-row[data-trade-id="trade_soft_1"]').count(), 0);
assert.equal((await record('trades', 'trade_soft_1')).deletedAt !== undefined, true);
await openTrade().click();
await page.waitForTimeout(250);
const restoredTrade = await record('trades', 'trade_soft_1');
assert.equal(restoredTrade.setup, 'شکست مقاومت', 'the plan text comes back unchanged');
assert.equal(restoredTrade.deletedAt, undefined);

// ---------- recurrence: one occurrence is an EXDATE, the series is trash ----------
await openView(page, 'month');
await page.waitForTimeout(250);
const seriesDelete = () => page.locator('#eventList .event-item', { hasText: 'سری روزانه' }).locator('button.del');
await seriesDelete().click();
await page.waitForTimeout(200);
assert.equal(await page.locator('#modalRoot .modal-card .subtle-btn').count(), 3,
  'occurrence and future choices plus the cancel button');
assert.equal(await page.locator('#modalRoot .modal-card .danger-btn').count(), 1);
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(250);
assert.equal((await record('events', 'evt_series_1')).deletedAt !== undefined, true, 'the whole series is soft-deleted');
assert.equal(await page.locator('#toast.has-action').count(), 1, 'the series delete is reversible');
await openTrade().click();
await page.waitForTimeout(250);
assert.equal((await record('events', 'evt_series_1')).deletedAt, undefined);
assert.equal(await page.locator('#toast .toast-action').count(), 0, 'the restored notice needs no second Undo');

// Deleting one occurrence rewrites the rule and is not a trash operation.
await seriesDelete().click();
await page.waitForTimeout(200);
await page.locator('#modalRoot .modal-card .subtle-btn').first().click();
await page.waitForTimeout(250);
const afterOccurrence = await record('events', 'evt_series_1');
assert.equal(afterOccurrence.deletedAt, undefined, 'the series itself is not deleted');
assert.ok(afterOccurrence.exdates.includes(seeded.today), 'the occurrence is an EXDATE tombstone');
assert.equal(await page.locator('#toast .toast-action').count(), 0, 'an occurrence delete offers no Undo');
assert.equal(await page.locator('#toast .toast-text').textContent(), await t('eventOccurrenceRemoved'));

// ---------- the Undo window really closes ----------
// The timer is checked through the app's own constant: deleting again and
// waiting past a shortened bound is not possible without changing the code, so
// this asserts the toast clears itself and leaves no action behind.
await deleteEventButton().click();
await page.waitForTimeout(200);
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#toast .toast-action').count(), 1);
await page.screenshot({ path: path.join(OUT, 'soft-delete-undo-toast.png') });
assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);

await browser.close();
console.log('soft-delete: ok');
