// Chromium validation for Inbox → Event/Task/Note conversion (P4-05 / CAP-05).
//
// The user-visible contract: a row offers the three targets, an event or task is
// created only through the confirmation dialog, a note is appended to that day,
// the source keeps its raw text and a reference to the target, a second
// conversion creates nothing, the undo soft-deletes the created record (SHV-04:
// no user record is destroyed by any path), and every step survives a reload.  Windows/WebView2 behaviour is NOT exercised here.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1200, height: 820 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

const openInbox = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'inbox');
  await page.waitForTimeout(250);
};

const captureItem = async (text, kind = null) => {
  if (kind) await page.locator(`.inbox-kind-chip[data-kind="${kind}"]`).click();
  await page.fill('#inboxRawText', text);
  await page.locator('.inbox-composer .primary-btn').click();
  await page.waitForTimeout(250);
  return page.evaluate((rawText) => window.ShavinApp.data.inbox.find((item) => item.rawText === rawText)?.id, text);
};

// `normalizeEvent`/`normalizeTask` rewrite `updatedAt` on load, so it is not an
// edit signal and not part of a stable snapshot (see AGENTS.md).
const snapshot = () => page.evaluate(() => {
  const strip = (list) => list.map(({ updatedAt, ...rest }) => rest);
  return JSON.stringify({
    events: strip(window.ShavinApp.data.events),
    tasks: strip(window.ShavinApp.data.tasks),
    notes: window.ShavinApp.data.notes,
    inbox: window.ShavinApp.data.inbox
  });
});

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await openInbox();

// ---------- the row offers the three targets, and nothing is written yet ----------
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full');
const eventText = 'جلسه با تیم فردا ساعت ۱۰';
const eventId = await captureItem(eventText, 'event');
const row = page.locator(`.inbox-item[data-inbox-id="${eventId}"]`);
assert.equal(await row.locator('.inbox-convert-btn').count(), 3, 'event, task and note are offered');
assert.deepEqual(
  await row.locator('.inbox-convert-btn').evaluateAll((nodes) => nodes.map((node) => node.dataset.convert)),
  ['event', 'task', 'note']
);
assert.equal((await row.locator('.inbox-convert-btn[data-convert="event"]').textContent()).trim(), 'رویداد');
assert.match(
  await row.locator('.inbox-convert-btn[data-convert="event"]').getAttribute('aria-label'),
  /تبدیل به رویداد/,
  'the action is labelled for assistive technology'
);
assert.equal(await page.evaluate(() => window.ShavinApp.data.events.length), 0, 'nothing is created by rendering');
await page.screenshot({ path: path.join(OUT, '30-inbox-convert-actions-fa-dark.png'), fullPage: false });

// ---------- converting to an event goes through the confirmation dialog ----------
await row.locator('.inbox-convert-btn[data-convert="event"]').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#captureReviewDialog h3').textContent(), 'تبدیل مورد صندوق ورودی');
assert.equal(await page.locator('#captureReviewToInbox').count(), 0, 'a conversion cannot create a second capture');
assert.equal(await page.locator('#captureReviewKind').inputValue(), 'event', 'the requested kind is preselected');
assert.equal(await page.locator('#captureReviewRaw').textContent(), eventText, 'the raw text is shown');
assert.match(await page.locator('#captureReviewTitle').inputValue(), /جلسه/, 'the parser proposes a title');

await page.fill('#captureReviewTitle', 'جلسه با تیم');
await page.fill('#captureReviewDate', '2026-12-17');
await page.uncheck('#captureReviewAllDay');
await page.fill('#captureReviewTime', '10:00');
await page.locator('#captureReviewConfirm').click();
await page.waitForTimeout(400);

const afterEvent = await page.evaluate((id) => {
  const app = window.ShavinApp;
  const item = app.data.inbox.find((entry) => entry.id === id);
  const event = app.data.events[0];
  return {
    events: app.data.events.length,
    eventId: event?.id,
    title: event?.title,
    date: event?.start?.date,
    time: event?.start?.time,
    state: item.state,
    kind: item.kind,
    rawText: item.rawText,
    convertedTo: item.convertedTo,
    schemaVersion: app.data.schemaVersion,
    valid: window.ShavinCore.normalizeEvent(event) && true
  };
}, eventId);
assert.equal(afterEvent.events, 1, 'exactly one event is created');
assert.equal(afterEvent.eventId, `evt_${eventId}`, 'the event id is derived from the inbox id');
assert.equal(afterEvent.title, 'جلسه با تیم');
assert.equal(afterEvent.date, '2026-12-17');
assert.equal(afterEvent.time, '10:00');
assert.equal(afterEvent.state, 'converted');
assert.equal(afterEvent.kind, 'event', 'the conversion confirms the kind');
assert.equal(afterEvent.rawText, eventText, 'the raw text is kept');
assert.equal(afterEvent.convertedTo.type, 'event');
assert.equal(afterEvent.convertedTo.id, `evt_${eventId}`, 'the source keeps a reference, not a copy');
assert.equal(afterEvent.schemaVersion, SCHEMA_VERSION, 'the schema version is unchanged');

const convertedRow = page.locator(`.inbox-item[data-inbox-id="${eventId}"]`);
assert.equal(await convertedRow.locator('.inbox-state').textContent(), 'تبدیل‌شده');
assert.match(await convertedRow.locator('.inbox-trace').textContent(), /تبدیل شد به رویداد/);
assert.equal(await convertedRow.locator('.inbox-convert-btn').count(), 0, 'a converted item offers no second conversion');
assert.equal(await convertedRow.locator('.inbox-item-actions .text-btn[data-undo="event"]').count(), 1, 'the undo is offered');
assert.match(await page.locator('#toast').textContent(), /به رویداد تبدیل شد/);

// ---------- converting again is refused and creates nothing ----------
const beforeRepeat = await snapshot();
const repeated = await page.evaluate((id) => window.ShavinApp.convertInboxItem(id, 'event'), eventId);
assert.equal(repeated, null, 'the controller refuses a second conversion');
assert.match(await page.locator('#toast').textContent(), /قبلاً تبدیل شده است/);
assert.equal(await snapshot(), beforeRepeat, 'a refused repeat changes nothing');

// ---------- a task conversion uses the same dialog and the task model ----------
const taskText = 'زنگ به دکتر';
const taskId = await captureItem(taskText, 'task');
await page.locator(`.inbox-item[data-inbox-id="${taskId}"] .inbox-convert-btn[data-convert="task"]`).click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#captureReviewKind').inputValue(), 'task', 'the task kind is preselected');
await page.fill('#captureReviewTitle', 'زنگ به دکتر');
await page.fill('#captureReviewDate', '2026-12-18');
await page.uncheck('#captureReviewAllDay');
await page.fill('#captureReviewTime', '09:30');
await page.locator('#captureReviewConfirm').click();
await page.waitForTimeout(400);

const afterTask = await page.evaluate((id) => {
  const app = window.ShavinApp;
  const task = app.data.tasks[0];
  const item = app.data.inbox.find((entry) => entry.id === id);
  return {
    tasks: app.data.tasks.length,
    id: task?.id,
    status: task?.status,
    dueDate: task?.dueDate,
    dueTime: task?.dueTime,
    converted: item.convertedTo
  };
}, taskId);
assert.equal(afterTask.tasks, 1, 'exactly one task is created');
assert.equal(afterTask.id, `task_${taskId}`);
assert.equal(afterTask.status, 'todo');
assert.equal(afterTask.dueDate, '2026-12-18');
assert.equal(afterTask.dueTime, '09:30');
assert.equal(afterTask.converted.type, 'task');

// ---------- a note conversion appends to that day note without a dialog ----------
const noteText = 'خرید نان و پنیر 🥖';
const noteId = await captureItem(noteText, 'note');
await page.locator(`.inbox-item[data-inbox-id="${noteId}"] .inbox-convert-btn[data-convert="note"]`).click();
await page.waitForTimeout(350);

const noteKey = await page.evaluate(() => window.ShavinApp.noteKey(window.ShavinApp.todayISO));
const afterNote = await page.evaluate(({ id, key }) => {
  const app = window.ShavinApp;
  const item = app.data.inbox.find((entry) => entry.id === id);
  return { text: app.data.notes[key], convertedTo: item.convertedTo, events: app.data.events.length, tasks: app.data.tasks.length };
}, { id: noteId, key: noteKey });
assert.equal(afterNote.text, noteText, 'the capture is appended to the day note');
assert.equal(afterNote.convertedTo.type, 'note');
assert.equal(afterNote.convertedTo.id, noteKey, 'the note trace is the day key');
assert.equal(afterNote.events, 1, 'a note conversion creates no event');
assert.equal(afterNote.tasks, 1, 'a note conversion creates no task');
assert.match(await page.locator('#toast').textContent(), /به یادداشت/);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 0, 'no dialog was needed for the note');

await page.screenshot({ path: path.join(OUT, '31-inbox-convert-fa-dark.png'), fullPage: false });

// ---------- everything survives a reload ----------
const beforeReload = await snapshot();
await page.reload({ waitUntil: 'networkidle' });
await openInbox();
assert.equal(await snapshot(), beforeReload, 'the reload does not rewrite the document');
assert.equal(await page.locator(`.inbox-item[data-inbox-id="${eventId}"] .inbox-state`).textContent(), 'تبدیل‌شده');
assert.equal(await page.evaluate(() => window.ShavinApp.data.events.length), 1);
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.length), 1);

// A reloaded item is still terminal: the trace is the idempotency key.
const afterReloadRepeat = await page.evaluate((id) => window.ShavinApp.convertInboxItem(id, 'task'), eventId);
assert.equal(afterReloadRepeat, null, 'a reloaded converted item refuses a second conversion');
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.length), 1, 'no duplicate task was added');

// ---------- undo removes the created record and returns the item ----------
await page.locator(`.inbox-item[data-inbox-id="${taskId}"] .inbox-item-actions .text-btn[data-undo="task"]`).click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#modalRoot .modal-card h3').textContent(), 'لغو تبدیل؟');
assert.match(await page.locator('#modalRoot .modal-card p').textContent(), /در داده می‌ماند/,
  'the dialog says the record is hidden, not destroyed');
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(350);

const afterUndo = await page.evaluate((id) => {
  const app = window.ShavinApp;
  const item = app.data.inbox.find((entry) => entry.id === id);
  const task = app.data.tasks[0];
  return {
    tasks: app.data.tasks.length,
    deleted: window.ShavinCore.isRecordDeleted(task),
    active: app.data.tasks.filter((entry) => !window.ShavinCore.isRecordDeleted(entry)).length,
    state: item.state,
    convertedTo: item.convertedTo,
    rawText: item.rawText
  };
}, taskId);
assert.equal(afterUndo.tasks, 1, 'the created task stays in the document');
assert.equal(afterUndo.deleted, true, 'undoing a conversion soft-deletes the created task');
assert.equal(afterUndo.active, 0, 'the trashed task is not active work');
assert.equal(afterUndo.state, 'open', 'the item returns as an open item');
assert.equal(afterUndo.convertedTo, null, 'the trace is cleared');
assert.equal(afterUndo.rawText, taskText, 'the raw text is untouched');
assert.match(await page.locator('#toast').textContent(), /تبدیل لغو شد/);
assert.equal(
  await page.locator(`.inbox-item[data-inbox-id="${taskId}"] .inbox-convert-btn`).count(),
  3,
  'the item can be converted again'
);

// Cancelling the undo dialog keeps the record.
await page.locator(`.inbox-item[data-inbox-id="${noteId}"] .inbox-item-actions .text-btn[data-undo="note"]`).click();
await page.waitForTimeout(250);
await page.locator('#modalRoot .modal-card .subtle-btn').click();
await page.waitForTimeout(300);
assert.equal(
  await page.evaluate((key) => window.ShavinApp.data.notes[key], noteKey),
  noteText,
  'a cancelled undo removes nothing'
);

// Undoing the note removes only the block this conversion appended.
await page.locator(`.inbox-item[data-inbox-id="${noteId}"] .inbox-item-actions .text-btn[data-undo="note"]`).click();
await page.waitForTimeout(250);
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(350);
assert.equal(
  await page.evaluate((key) => window.ShavinApp.data.notes[key], noteKey),
  undefined,
  'the day note that only held this capture is removed'
);

// ---------- a refused conversion is atomic ----------
const emptyText = 'مورد بدون متن قابل تبدیل';
const emptyId = await captureItem(emptyText, 'note');
const beforeRefusal = await snapshot();
const refused = await page.evaluate((id) => {
  const app = window.ShavinApp;
  const index = app.data.inbox.findIndex((item) => item.id === id);
  const original = app.data.inbox[index];
  app.data.inbox[index] = { ...original, rawText: '   ' };
  const result = app.applyInboxConversion(id, { type: 'note', dateISO: app.todayISO });
  app.data.inbox[index] = original;
  return result;
}, emptyId);
assert.equal(refused, null, 'an empty capture is refused');
assert.match(await page.locator('#toast').textContent(), /متن این مورد خالی است/);
assert.equal(await snapshot(), beforeRefusal, 'a refused conversion writes nothing');

// ---------- final data safety ----------
const final = await page.evaluate(() => {
  const app = window.ShavinApp;
  const counts = window.ShavinCore.inboxCounts(app.data.inbox);
  const ids = app.data.events.map((event) => event.id);
  return {
    events: app.data.events.length,
    tasks: app.data.tasks.length,
    activeTasks: app.data.tasks.filter((task) => !window.ShavinCore.isRecordDeleted(task)).length,
    notes: Object.keys(app.data.notes).length,
    counts,
    uniqueIds: new Set(ids).size === ids.length,
    schemaVersion: app.data.schemaVersion
  };
});
assert.equal(final.events, 1, 'one event in total, no duplicate');
assert.equal(final.tasks, 1, 'the undone task is kept in the document');
assert.equal(final.activeTasks, 0, 'the undone task is not active work');
assert.equal(final.notes, 0, 'the undone note is gone');
assert.equal(final.counts.converted, 1, 'only the event item stays converted');
assert.equal(final.uniqueIds, true);
assert.equal(final.schemaVersion, SCHEMA_VERSION);

const overflow = await page.evaluate(() => {
  const view = document.querySelector('.inbox-view');
  return { scrollWidth: view.scrollWidth, clientWidth: view.clientWidth };
});
assert.ok(overflow.scrollWidth <= overflow.clientWidth + 1, `the inbox does not overflow horizontally (${overflow.scrollWidth}/${overflow.clientWidth})`);

await page.reload({ waitUntil: 'networkidle' });
await openInbox();
assert.equal(await page.evaluate(() => window.ShavinApp.data.events.length), 1, 'the final state is persisted');
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.length), 1, 'the soft-deleted task survives the reload');
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.filter((task) => !window.ShavinCore.isRecordDeleted(task)).length), 0);

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);
await browser.close();
console.log('inbox conversion browser OK; screenshots: 2');
