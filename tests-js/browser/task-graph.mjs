// Chromium validation for task dependencies, waiting/blocked state and the
// postpone counter (P5-02 / TSK-02): the day list draws a blocked and a waiting
// indicator plus the postpone count read from the stored history, the editor
// loads and saves the edges and the reason, a cycle is refused before it is
// stored, deleting a task keeps the record and the edges that point at it
// (SHV-04 soft delete), and a reload keeps every edge and the history.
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
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const { normalizeTask } = window.ShavinCore;
  const day = app.todayISO;
  const history = [
    { from: '2026-12-10', to: '2026-12-12', at: '2026-12-10T09:00:00.000Z' },
    { from: '2026-12-12', to: '2026-12-14', at: '2026-12-12T09:00:00.000Z' },
    { from: '2026-12-14', to: day, at: '2026-12-14T09:00:00.000Z' }
  ];
  app.data.tasks = [
    normalizeTask({ id: 'task_prereq', title: 'پیش‌نیاز', dueDate: day, status: 'todo' }),
    normalizeTask({ id: 'task_dependent', title: 'وابسته', dueDate: day, status: 'todo', dependsOn: ['task_prereq'] }),
    normalizeTask({ id: 'task_waiting', title: 'در انتظار', dueDate: day, status: 'todo', waitingReason: 'منتظر پاسخ تأمین‌کننده' }),
    normalizeTask({ id: 'task_late', title: 'بارها عقب‌افتاده', dueDate: day, status: 'todo', dueHistory: history }),
    normalizeTask({ id: 'task_ready', title: 'آماده', dueDate: day, status: 'todo' })
  ];
  app.invalidate();
  app.persist();
  app.refresh();
  return { day };
});

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(500);
assert.equal(await page.locator('#fullView').isVisible(), true, 'the full surface is open');

// ---------- AC-1 / AC-3 / AC-4: the list draws the derived indicators ----------
assert.equal(await page.locator('#taskList .task-item').count(), 5, 'every task of the day is listed');

const dependent = page.locator('#taskList .task-item[data-task-id="task_dependent"]');
assert.equal(await dependent.locator('.task-state.blocked').count(), 1, 'a task with an open dependency is blocked');
assert.equal(await dependent.locator('.task-state.blocked').textContent(), '⛓ مسدود');
assert.ok((await dependent.locator('.task-state.blocked').getAttribute('title')).includes('پیش‌نیاز'), 'the blocker is named');

const waiting = page.locator('#taskList .task-item[data-task-id="task_waiting"]');
assert.equal(await waiting.locator('.task-state.waiting').count(), 1, 'a declared waiting task is shown');
assert.equal(await waiting.locator('.task-state.waiting').getAttribute('title'), 'منتظر پاسخ تأمین‌کننده', 'the reason is the tooltip');

const late = page.locator('#taskList .task-item[data-task-id="task_late"]');
assert.equal(await late.locator('.task-postpone').count(), 1, 'a recorded postpone is shown');
assert.equal(await late.locator('.task-postpone').getAttribute('data-count'), '3', 'the count is the stored history');
assert.equal(await late.locator('.task-postpone').textContent(), '↻ ۳');
assert.ok((await late.locator('.task-postpone').getAttribute('class')).includes('repeated'), 'three postponements are "repeated"');

const readyItem = page.locator('#taskList .task-item[data-task-id="task_ready"]');
assert.equal(await readyItem.locator('.task-state').count(), 0, 'a plain task has no state badge');
assert.equal(await readyItem.locator('.task-postpone').count(), 0, 'a task without history has no counter');

await page.locator('#taskFilters').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: path.join(OUT, '22-task-graph-fa-dark.png') });

// ---------- AC-1: a cycle is refused in the editor and nothing is written ----------
await page.locator('#taskList .task-item[data-task-id="task_prereq"] .label').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#taskDependsInput').count(), 1, 'the editor offers the dependency picker');
const options = await page.locator('#taskDependsInput option').evaluateAll((nodes) => nodes.map((node) => node.value));
assert.equal(options.includes('task_prereq'), false, 'a task is never offered as its own dependency');
assert.ok(options.includes('task_dependent'), 'the dependent task is offered');
await page.selectOption('#taskDependsInput', ['task_dependent']);
const beforeCycle = await page.evaluate(() => JSON.stringify(window.ShavinApp.data.tasks));
await page.locator('.modal-actions .primary-btn').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 1, 'the editor stays open on a cycle');
assert.equal(await page.locator('#toast').textContent(), 'این وابستگی چرخه می‌سازد؛ ثبت نشد');
assert.equal(await page.evaluate(() => JSON.stringify(window.ShavinApp.data.tasks)), beforeCycle, 'a refused cycle writes nothing');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);

// ---------- AC-3: the waiting reason is loaded, edited and saved ----------
await page.locator('#taskList .task-item[data-task-id="task_waiting"] .label').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#taskWaitingReasonInput').inputValue(), 'منتظر پاسخ تأمین‌کننده');
await page.locator('#taskWaitingReasonInput').fill('منتظر تأیید مدیر');
await page.locator('.modal-actions .primary-btn').click();
await page.waitForTimeout(400);
const savedWaiting = await page.evaluate(() => window.ShavinApp.data.tasks.find((task) => task.id === 'task_waiting').waitingReason);
assert.equal(savedWaiting, 'منتظر تأیید مدیر', 'the waiting reason is saved on the task');
assert.equal(await waiting.locator('.task-state.waiting').getAttribute('title'), 'منتظر تأیید مدیر');

// ---------- AC-4: a real due-date move is recorded and counted ----------
await page.locator('#taskList .task-item[data-task-id="task_late"] .label').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#taskPostponeNote').textContent(), 'تعویق ثبت‌شده: ۳ بار', 'the editor shows the derived count');
const laterDay = await page.evaluate(() => {
  const app = window.ShavinApp;
  const date = new Date(`${app.todayISO}T00:00:00`);
  date.setDate(date.getDate() + 2);
  return date.toISOString().slice(0, 10);
});
await page.locator('#modalRoot input[type="date"]').fill(laterDay);
await page.locator('.modal-actions .primary-btn').click();
await page.waitForTimeout(400);
const afterPostpone = await page.evaluate(() => {
  const task = window.ShavinApp.data.tasks.find((item) => item.id === 'task_late');
  return { dueDate: task.dueDate, history: task.dueHistory };
});
assert.equal(afterPostpone.dueDate, laterDay, 'the user action moves the due date');
assert.equal(afterPostpone.history.length, 4, 'the move is appended to the stored history');
assert.equal(afterPostpone.history[3].from, seeded.day);
assert.equal(afterPostpone.history[3].to, laterDay);
assert.ok(afterPostpone.history[3].at, 'the move carries the time it happened');
assert.equal(await page.evaluate(() => window.ShavinCore.taskPostponeStats(window.ShavinApp.data.tasks.find((t) => t.id === 'task_late')).count), 4);
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.find((t) => t.id === 'task_prereq').dueDate), seeded.day, 'no other task is rescheduled');

// ---------- AC-2: deleting a task keeps the record and its edges ----------
await page.locator('#taskList .task-item[data-task-id="task_prereq"] .del').click();
await page.waitForTimeout(400);
const afterDelete = await page.evaluate(() => {
  const app = window.ShavinApp;
  const prereq = app.data.tasks.find((task) => task.id === 'task_prereq');
  return {
    ids: app.data.tasks.map((task) => task.id),
    deleted: prereq ? window.ShavinCore.isRecordDeleted(prereq) : null,
    dependent: app.data.tasks.find((task) => task.id === 'task_dependent')
  };
});
assert.equal(afterDelete.ids.includes('task_prereq'), true, 'the deleted task stays in the document');
assert.equal(afterDelete.deleted, true, 'the deleted task carries a deletion timestamp');
assert.deepEqual(afterDelete.dependent.dependsOn, ['task_prereq'], 'the edge that pointed at it is kept');
assert.equal(await page.locator('#toast .toast-text').textContent(), await page.evaluate(() => window.ShavinApp.t('taskDeleted')));
assert.equal(await page.locator('#toast .toast-action').count(), 1, 'the delete is reversible');
await page.waitForTimeout(300);
assert.equal(await dependent.locator('.task-state.blocked').count(), 0, 'a trashed dependency does not block');
assert.equal(await dependent.locator('.task-state.trashed').count(), 1, 'the trashed dependency is named instead');

// ---------- The edges and the history survive a reload ----------
await page.waitForTimeout(900);
await page.reload({ waitUntil: 'networkidle' });
await ready();
const reloaded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const waitingTask = app.data.tasks.find((task) => task.id === 'task_waiting');
  const lateTask = app.data.tasks.find((task) => task.id === 'task_late');
  return {
    count: app.data.tasks.length,
    active: app.data.tasks.filter((task) => !window.ShavinCore.isRecordDeleted(task)).length,
    waitingReason: waitingTask.waitingReason,
    dueDate: lateTask.dueDate,
    historyLength: lateTask.dueHistory.length
  };
});
assert.equal(reloaded.count, 5, 'the soft-deleted task survives the reload');
assert.equal(reloaded.active, 4);
assert.equal(reloaded.waitingReason, 'منتظر تأیید مدیر');
assert.equal(reloaded.dueDate, laterDay);
assert.equal(reloaded.historyLength, 4, 'the stored history is restored, so the count is rebuilt');

// ---------- English labels ----------
await page.evaluate(() => {
  const app = window.ShavinApp;
  app.data.tasks.push(window.ShavinCore.normalizeTask({
    id: 'task_blocked_en', title: 'Blocked one', dueDate: app.todayISO, dependsOn: ['task_ready']
  }));
  app.invalidate();
  app.persist();
  app.refresh();
  window.ShavinBridge.mode('full');
  app.setLocale('en');
});
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => document.body.dir), 'ltr');
const englishList = await page.locator('#taskList').textContent();
assert.ok(englishList.includes('Waiting'), 'the English waiting label is used');
assert.ok(englishList.includes('Blocked'), 'the English blocked label is used');

assert.deepEqual(errors, [], 'the task graph produces no console or page errors');
console.log('task graph browser OK; screenshots: 1');
await browser.close();
