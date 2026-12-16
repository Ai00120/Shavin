// Chromium validation for the task lifecycle (P5-01 / TSK-01): the day list
// shows status, priority, estimate, next action and links, the status and
// priority filters only change what is drawn, the quick check moves a task
// between done and open with a matching completedAt, the editor offers only the
// allowed transitions, the editor is keyboard operable, and a reload keeps the
// stored lifecycle.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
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

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
// The browser fallback keeps the document in localStorage; start from a clean
// one so the run is repeatable.
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const { normalizeEvent, normalizeTask } = window.ShavinCore;
  const day = app.todayISO;
  const event = normalizeEvent({
    title: 'جلسه بودجه', start: { date: day, time: '10:00', tz: app.prefs.timeZoneId }, durationMinutes: 60
  });
  app.data.events = [event];
  app.data.notes[app.noteKey(day)] = 'یادداشت مرتبط با کار';
  app.data.tasks = [
    normalizeTask({
      title: 'خرید کتاب', dueDate: day, dueTime: '18:00', priority: 'high', status: 'todo',
      nextAction: 'سفارش از کتاب‌فروشی', estimateMinutes: 45,
      links: [{ kind: 'event', id: event.id }, { kind: 'note', id: app.noteKey(day) }]
    }),
    normalizeTask({
      title: 'ارسال گزارش', dueDate: day, priority: 'low', status: 'done',
      completedAt: '2026-12-16T08:00:00.000Z'
    }),
    normalizeTask({ title: 'پیگیری تلفنی', dueDate: day, status: 'cancelled' })
  ];
  app.invalidate();
  app.persist();
  app.refresh();
  return { day, eventId: event.id, noteKey: app.noteKey(day) };
});

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(500);
assert.equal(await page.locator('#fullView').isVisible(), true, 'the full surface is open');
assert.equal(await page.evaluate(() => document.body.dir), 'rtl', 'Persian stays RTL');

// ---------- AC-1 / AC-3 / AC-4: the day list shows the lifecycle ----------
assert.equal(await page.locator('#taskList .task-item').count(), 3, 'every task of the day is listed');
assert.equal(await page.locator('#taskList .task-item[data-status="todo"]').count(), 1);
assert.equal(await page.locator('#taskList .task-item[data-status="done"]').count(), 1);
assert.equal(await page.locator('#taskList .task-item[data-status="cancelled"]').count(), 1);

const openItem = page.locator('#taskList .task-item[data-status="todo"]');
assert.equal(await openItem.locator('.task-title').textContent(), 'خرید کتاب');
assert.equal(await openItem.locator('.task-next').textContent(), 'سفارش از کتاب‌فروشی', 'the next action is shown next to the title');
assert.equal(await openItem.locator('.task-priority').textContent(), 'زیاد', 'the priority is visible');
assert.ok((await openItem.locator('.task-meta').textContent()).includes('۴۵ دقیقه'), 'the estimate is visible');
assert.equal(await openItem.locator('.task-link.kind-event').count(), 1, 'the event link is drawn');
assert.equal(await openItem.locator('.task-link.kind-note').count(), 1, 'the note link is drawn');
assert.equal(await openItem.locator('.task-link.kind-event').textContent(), '◆ جلسه بودجه');
await page.locator('#taskFilters').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: path.join(OUT, '20-task-lifecycle-fa-dark.png') });

// The links open the record they point at, they do not copy it.
await openItem.locator('.task-link.kind-event').scrollIntoViewIfNeeded();
await openItem.locator('.task-link.kind-event').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 1, 'the event link opens the event editor');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 0, 'Escape closes it');
// Escape also dismisses the surface (existing behaviour), so the full view is
// reopened before the next check.
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
await openItem.locator('.task-link.kind-note').scrollIntoViewIfNeeded();
await openItem.locator('.task-link.kind-note').click();
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.selectedISO), seeded.day, 'the note link selects its day');

// ---------- AC-3: status and priority filters ----------
await page.selectOption('#taskStatusFilter', 'done');
await page.waitForTimeout(200);
assert.equal(await page.locator('#taskList .task-item').count(), 1, 'the status filter narrows the list');
assert.equal(await page.locator('#taskList .task-item').getAttribute('data-status'), 'done');
await page.selectOption('#taskStatusFilter', 'open');
await page.waitForTimeout(200);
assert.equal(await page.locator('#taskList .task-item').count(), 1, '"open" excludes done and cancelled tasks');
assert.equal(await page.locator('#taskList .task-item').getAttribute('data-status'), 'todo');
await page.selectOption('#taskStatusFilter', '');
await page.selectOption('#taskPriorityFilter', 'urgent');
await page.waitForTimeout(200);
assert.equal(await page.locator('#taskList .task-item').count(), 0, 'the priority filter narrows the list');
assert.equal(await page.locator('#taskList .muted').textContent(), 'وظیفه‌ای با این فیلتر نیست', 'an empty filter result says so');
await page.selectOption('#taskPriorityFilter', 'high');
await page.waitForTimeout(200);
assert.equal(await page.locator('#taskList .task-item').count(), 1);
await page.selectOption('#taskPriorityFilter', '');
await page.waitForTimeout(200);
assert.equal(await page.locator('#taskList .task-item').count(), 3, 'clearing the filters restores the day');
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.length), 3, 'filtering never deletes a task');

// ---------- AC-2: the quick check keeps completedAt consistent ----------
await page.locator('#taskList .task-item[data-status="todo"] .check').click();
await page.waitForTimeout(250);
const afterDone = await page.evaluate(() => {
  const item = window.ShavinApp.data.tasks.find((task) => task.title === 'خرید کتاب');
  return { status: item.status, done: item.done, completedAt: item.completedAt };
});
assert.equal(afterDone.status, 'done');
assert.equal(afterDone.done, true);
assert.ok(afterDone.completedAt, 'completing a task stamps completedAt');
assert.equal(await page.locator('#taskList .task-item[data-status="done"]').count(), 2);

await page.locator('#taskList .task-item[data-status="done"]').filter({ hasText: 'خرید کتاب' }).locator('.check').click();
await page.waitForTimeout(250);
const afterReopen = await page.evaluate(() => {
  const item = window.ShavinApp.data.tasks.find((task) => task.title === 'خرید کتاب');
  return { status: item.status, done: item.done, completedAt: item.completedAt };
});
assert.equal(afterReopen.status, 'todo');
assert.equal(afterReopen.done, false);
assert.equal(afterReopen.completedAt, null, 'reopening clears completedAt');

// ---------- AC-1: the editor offers only the allowed transitions ----------
await page.locator('#taskList .task-item[data-status="done"]').filter({ hasText: 'ارسال گزارش' }).locator('.label').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#taskStatusInput').count(), 1, 'the editor has a status select');
const doneOptions = await page.locator('#taskStatusInput option').evaluateAll((nodes) => nodes.map((node) => node.value));
assert.deepEqual(doneOptions, ['done', 'todo'], 'a finished task can only stay done or be reopened');
assert.equal(await page.evaluate(() => document.querySelector('#taskStatusInput').value), 'done');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);

await page.locator('#taskList .task-item[data-status="todo"] .label').click();
await page.waitForTimeout(300);
const todoOptions = await page.locator('#taskStatusInput option').evaluateAll((nodes) => nodes.map((node) => node.value));
assert.deepEqual(todoOptions, ['todo', 'in_progress', 'done', 'cancelled'], 'an open task offers every forward move');
assert.equal(await page.locator('#taskEstimateInput').inputValue(), '45', 'the estimate is loaded into the editor');
assert.equal(await page.locator('#taskNextActionInput').inputValue(), 'سفارش از کتاب‌فروشی', 'the next action is loaded into the editor');
assert.equal(await page.locator('#taskEventLink').inputValue(), seeded.eventId, 'the event link is loaded into the editor');
assert.equal(await page.locator('#taskNoteLink').inputValue(), seeded.noteKey, 'the note link is loaded into the editor');
await page.screenshot({ path: path.join(OUT, '21-task-editor-lifecycle-fa-dark.png') });

// Escape writes nothing.
const before = await page.evaluate(() => JSON.stringify(window.ShavinApp.data.tasks));
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 0, 'Escape closes the editor');
assert.equal(await page.evaluate(() => JSON.stringify(window.ShavinApp.data.tasks)), before, 'closing the editor writes nothing');
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);

// ---------- Keyboard: type the next action, choose a status, save with Enter ----------
await page.locator('#taskList .task-item[data-status="todo"] .label').click();
await page.waitForTimeout(300);
await page.locator('#taskNextActionInput').focus();
await page.keyboard.press('ControlOrMeta+A');
await page.keyboard.type('تماس با ناشر');
await page.locator('#taskEstimateInput').fill('90');
await page.selectOption('#taskStatusInput', 'in_progress');
await page.locator('.modal-actions .primary-btn').focus();
await page.keyboard.press('Enter');
await page.waitForTimeout(400);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 0, 'Enter on the focused save button saves');
const saved = await page.evaluate(() => {
  const item = window.ShavinApp.data.tasks.find((task) => task.title === 'خرید کتاب');
  return {
    status: item.status, nextAction: item.nextAction, estimateMinutes: item.estimateMinutes,
    title: item.title, links: item.links
  };
});
assert.equal(saved.status, 'in_progress');
assert.equal(saved.nextAction, 'تماس با ناشر');
assert.equal(saved.title, 'خرید کتاب', 'the next action does not rewrite the title');
assert.equal(saved.estimateMinutes, 90);
assert.equal(saved.links.length, 2, 'editing keeps the links');

// ---------- AC-5: a reload keeps the lifecycle ----------
await page.waitForTimeout(700);
await page.reload({ waitUntil: 'networkidle' });
await ready();
const reloaded = await page.evaluate(() => {
  const item = window.ShavinApp.data.tasks.find((task) => task.title === 'خرید کتاب');
  return { status: item.status, done: item.done, nextAction: item.nextAction, estimateMinutes: item.estimateMinutes, links: item.links };
});
assert.equal(reloaded.status, 'in_progress');
assert.equal(reloaded.done, false);
assert.equal(reloaded.nextAction, 'تماس با ناشر');
assert.equal(reloaded.estimateMinutes, 90);
assert.equal(reloaded.links.length, 2);

// ---------- A cancelled task is not open work ----------
const openTaskCount = await page.evaluate(() => window.ShavinApp.nowNextModel(new Date()).openTaskCount);
assert.equal(openTaskCount, 1, 'only the in-progress task counts as open work');

// ---------- English labels ----------
await page.evaluate(() => { window.ShavinBridge.mode('full'); window.ShavinApp.setLocale('en'); });
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => document.body.dir), 'ltr');
assert.ok((await page.locator('#taskList').textContent()).includes('In progress'), 'the English status label is used');
assert.equal(await page.locator('#taskList .task-priority').first().textContent(), 'High');

assert.deepEqual(errors, [], 'the task lifecycle produces no console or page errors');
console.log('task lifecycle browser OK; screenshots: 2');
await browser.close();
