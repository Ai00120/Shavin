// Chromium validation for the reminder policy (P5-03 / REM-01, REM-02):
// the editor adds, edits and removes several reminders on an event and on a
// task, a fired reminder offers the five actions, each action is idempotent,
// a snooze schedule is recorded and survives a reload, and the repeat policy
// and the quiet window are configurable and stop the reminder as documented.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'Asia/Tehran'
});
await context.grantPermissions(['notifications'], { origin: new URL(BASE).origin });
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

const ready = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};

// The polling scheduler would deliver a reminder that is already due while the
// test drives the same policy by hand; disabling it keeps this suite about the
// manual delivery path and independent of the wall clock it runs at.
const stopBackgroundReminders = () => page.evaluate(() => {
  if (window.ShavinApp) window.ShavinApp.runReminderCheck = async () => 0;
});

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();
await stopBackgroundReminders();
await page.evaluate(() => window.ShavinApp.setLocale('en'));
await page.waitForTimeout(300);

const day = await page.evaluate(() => {
  const app = window.ShavinApp;
  const { normalizeEvent, normalizeTask } = window.ShavinCore;
  const date = app.todayISO;
  app.data.events.push(normalizeEvent({
    id: 'evt_rem',
    title: 'Design review',
    start: { date, time: '23:00', tz: 'Asia/Tehran' },
    durationMinutes: 60,
    reminders: [{ minutesBefore: 15, method: 'popup' }]
  }));
  app.data.tasks.push(normalizeTask({
    id: 'task_rem', title: 'Write report', dueDate: date, dueTime: '23:30', status: 'todo'
  }));
  app.invalidate();
  app.persist();
  app.refresh();
  return date;
});

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(500);

const row = (label) => page.locator('.modal-card .form-row').filter({ has: page.locator('label', { hasText: label }) });
const reminderRows = () => row('Reminders').locator('.reminder-row');
const offsets = async () => reminderRows().locator('[data-role="minutes"]').evaluateAll((nodes) => nodes.map((node) => node.value));
const readEvent = (id) => page.evaluate((eventId) => JSON.parse(localStorage.getItem('shavin.calendar.v3')).events.find((event) => event.id === eventId), id);
const readTask = (id) => page.evaluate((taskId) => JSON.parse(localStorage.getItem('shavin.calendar.v3')).tasks.find((task) => task.id === taskId), id);

async function openEventEditor() {
  await page.evaluate(() => {
    const app = window.ShavinApp;
    app.openEvent(app.data.events.find((event) => event.id === 'evt_rem'));
  });
  await page.waitForSelector('.modal-card');
}

async function save() {
  await page.locator('.modal-card .primary-btn').last().click();
  await page.waitForTimeout(500);
}

// ---------- AC-1: several reminders are added, edited and removed ----------
await openEventEditor();
assert.deepEqual(await offsets(), ['15'], 'the editor shows the stored reminder');

await row('Reminders').locator('.reminder-add').click();
await row('Reminders').locator('.reminder-add').click();
assert.deepEqual(await offsets(), ['15', '15', '15'], 'two more reminders are added');
await reminderRows().nth(1).locator('[data-role="minutes"]').selectOption('5');
await reminderRows().nth(2).locator('[data-role="minutes"]').selectOption('60');
await page.screenshot({ path: path.join(OUT, 'reminders-editor.png') });
await save();

let event = await readEvent('evt_rem');
assert.deepEqual(event.reminders.map((reminder) => reminder.minutesBefore), [15, 5, 60], 'every reminder is stored');

await openEventEditor();
assert.deepEqual(await offsets(), ['15', '5', '60'], 'the editor reloads every reminder');
await reminderRows().nth(1).locator('.reminder-remove').click();
await save();
event = await readEvent('evt_rem');
assert.deepEqual(event.reminders.map((reminder) => reminder.minutesBefore), [15, 60], 'removing one reminder keeps the others');

// The task editor uses the same list.
await page.evaluate(() => {
  const app = window.ShavinApp;
  app.openTask(app.data.tasks.find((task) => task.id === 'task_rem'));
});
await page.waitForSelector('.modal-card');
await page.locator('#taskReminderList .reminder-add').click();
await page.locator('#taskReminderList .reminder-add').click();
await page.locator('#taskReminderList .reminder-row').nth(0).locator('[data-role="minutes"]').selectOption('30');
await page.locator('#taskReminderList .reminder-row').nth(1).locator('[data-role="minutes"]').selectOption('1440');
await save();
const task = await readTask('task_rem');
assert.deepEqual(task.reminders.map((reminder) => reminder.minutesBefore), [30, 1440], 'a task keeps its own reminder list');
assert.equal(task.reminderMinutes, 30, 'the scalar mirror follows the first reminder');

// ---------- AC-2 / AC-3: the five actions on a fired reminder ----------
const fire = (key, minutesBefore) => page.evaluate(({ reminderKey, minutes }) => {
  const app = window.ShavinApp;
  return app.deliverReminder({
    key: reminderKey,
    baseFireAt: Date.now() - 60000,
    title: 'Design review',
    body: `23:00 Design review (${minutes})`,
    date: app.todayISO,
    time: '23:00',
    kind: 'event',
    recordId: 'evt_rem',
    quietHours: app.prefs.reminderQuietHours
  });
}, { reminderKey: key, minutes: minutesBefore });

const key15 = `evt_rem|${day}|23:00|15`;
const key60 = `evt_rem|${day}|23:00|60`;
assert.equal(await fire(key15, 15), true, 'a due reminder is delivered');
const card = page.locator(`#reminderTray .reminder-card[data-reminder-key="${key15}"]`);
assert.equal(await card.count(), 1, 'the fired reminder is an actionable card');
for (const action of ['done', 'later', 'snooze', 'reschedule', 'cancel']) {
  assert.equal(await card.locator(`[data-action="${action}"]`).count(), 1, `the card offers ${action}`);
}
assert.equal(await page.locator('#reminderTray').isVisible(), true);
await page.screenshot({ path: path.join(OUT, 'reminders-tray.png') });

// Done closes the instance for good and the card goes away.
await card.locator('[data-action="done"]').click();
await page.waitForTimeout(400);
assert.equal(await page.locator(`#reminderTray .reminder-card[data-reminder-key="${key15}"]`).count(), 0, 'the card is dismissed');

const actionState = () => page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')).meta.reminderActions || {});
let state = await actionState();
assert.equal(state[key15].action, 'done', 'the action is persisted in meta, not on the event');
assert.equal((await readEvent('evt_rem')).reminders.length, 2, 'the event keeps its reminder definition');

// The same gesture twice is a no-op, and a closed reminder refuses new actions.
const twice = await page.evaluate((reminderKey) => {
  const app = window.ShavinApp;
  const item = { fireAt: null };
  const first = app.applyReminderAction({ key: reminderKey, action: 'done', item });
  const second = app.applyReminderAction({ key: reminderKey, action: 'done', item });
  return { first: first.changed, second: second.changed, reason: second.reason };
}, key15);
assert.deepEqual(twice, { first: false, second: false, reason: 'terminal' }, 'a closed reminder refuses every later action');

// A delivered reminder is not delivered twice.
assert.equal(await fire(key15, 15), false, 'an already fired reminder is not delivered again');

// ---------- AC-3: the snooze schedule is recorded and survives a reload ----------
assert.equal(await fire(key60, 60), true, 'the second reminder is delivered');
const card60 = page.locator(`#reminderTray .reminder-card[data-reminder-key="${key60}"]`);
await card60.locator('[data-role="snooze-minutes"]').selectOption('30');
await card60.locator('[data-action="snooze"]').click();
await page.waitForTimeout(400);
state = await actionState();
assert.equal(state[key60].action, 'snooze');
assert.equal(state[key60].repeats, 1);
const snoozeAt = Date.parse(state[key60].snoozeUntil);
assert.ok(Math.abs(snoozeAt - Date.now() - 30 * 60000) < 120000, 'the snooze target is about thirty minutes ahead');

await page.reload({ waitUntil: 'networkidle' });
await ready();
await stopBackgroundReminders();
// The host owns the surface; a reload starts in dock mode again.
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(500);
const restored = await page.evaluate((reminderKey) => {
  const app = window.ShavinApp;
  const entry = app._reminderState[reminderKey];
  const fireState = window.ShavinCore.reminderFireState({
    fireAt: Date.now() - 60000, entry, now: Date.now(), quietHours: app.prefs.reminderQuietHours, timeZoneId: app.prefs.timeZoneId
  });
  return { entry, reason: fireState.reason };
}, key60);
assert.equal(restored.entry.snoozeUntil, state[key60].snoozeUntil, 'a restart keeps the snooze schedule');
assert.equal(restored.reason, 'future', 'the snoozed reminder waits for its new time');

// ---------- AC-4: the quiet window and the repeat policy ----------
const quiet = await page.evaluate(async (date) => {
  const app = window.ShavinApp;
  app.updatePrefs({ reminderQuietHours: { enabled: true, start: '22:00', end: '07:00' } });
  // 23:50 in the reference zone, which is inside the window.
  const lateNight = new Date(`${date}T23:50:00`).getTime();
  const key = `evt_rem|${date}|23:00|5`;
  const delivered = await app.deliverReminder({
    key,
    baseFireAt: lateNight,
    title: 'Quiet',
    body: 'quiet',
    date,
    time: '23:00',
    kind: 'event',
    recordId: 'evt_rem',
    quietHours: app.prefs.reminderQuietHours,
    now: lateNight
  });
  return { delivered, cards: document.querySelectorAll(`#reminderTray .reminder-card[data-reminder-key="${key}"]`).length };
}, day);
assert.equal(quiet.delivered, false, 'a reminder inside the quiet window is not delivered');
assert.equal(quiet.cards, 0, 'no card is shown during the quiet window');

// The same reminder is delivered once the window ends.
const afterQuiet = await page.evaluate(async (date) => {
  const app = window.ShavinApp;
  const key = `evt_rem|${date}|23:00|5`;
  const lateNight = new Date(`${date}T23:50:00`).getTime();
  const delivered = await app.deliverReminder({
    key,
    baseFireAt: lateNight,
    title: 'Quiet',
    body: 'quiet',
    date,
    time: '23:00',
    kind: 'event',
    recordId: 'evt_rem',
    quietHours: app.prefs.reminderQuietHours,
    now: new Date(`${date}T23:50:00`).getTime() + 7.5 * 3600000
  });
  return delivered;
}, day);
assert.equal(afterQuiet, true, 'the deferred reminder is delivered at the end of the window');

// The repeat policy and the quiet window are editable in settings.
await page.locator('#fullSettings').click();
await page.waitForSelector('#settingsPanels');
await selectSettingsSection(page, 'reminders');
assert.equal(await page.locator('#reminderRepeatMode').inputValue(), 'none', 'the default policy is a single delivery');
await page.locator('#reminderRepeatMode').selectOption('interval');
await page.waitForTimeout(300);
await page.locator('#reminderRepeatMax').fill('2');
await page.locator('#reminderRepeatMax').dispatchEvent('change');
await page.waitForTimeout(400);
const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')).preferences);
assert.deepEqual(prefs.reminderRepeatPolicy, { mode: 'interval', intervalMinutes: 15, maxRepeats: 2 }, 'the repeat policy is persisted');
assert.deepEqual(prefs.reminderQuietHours, { enabled: true, start: '22:00', end: '07:00' }, 'the quiet window is persisted');
await page.locator('.modal-card .modal-close').click();
await page.waitForTimeout(300);

// Later re-arms under the interval policy and the reminder fires again.
const repeat = await page.evaluate(async (date) => {
  const app = window.ShavinApp;
  const key = `evt_rem|${date}|23:00|60`;
  app._fired.clear();
  app.applyReminderAction({ key, action: 'later', item: { fireAt: null } });
  const entry = app._reminderState[key];
  const delivered = await app.deliverReminder({
    key,
    baseFireAt: Date.now() - 60000,
    title: 'Design review',
    body: 'again',
    date,
    time: '23:00',
    kind: 'event',
    recordId: 'evt_rem',
    quietHours: app.prefs.reminderQuietHours,
    now: Date.parse(entry.nextFireAt) + 1000
  });
  return { nextFireAt: entry.nextFireAt, delivered, repeats: entry.repeats };
}, day);
assert.equal(repeat.repeats, 2, 'the repeat counter follows the policy');
assert.equal(repeat.delivered, true, 'the re-armed reminder fires again');

// At the cap the reminder stops asking instead of repeating for ever.
const stopped = await page.evaluate((date) => {
  const app = window.ShavinApp;
  const key = `evt_rem|${date}|23:00|60`;
  const entry = app._reminderState[key];
  // The gesture belongs to the re-armed delivery, so it is a new action token.
  return app.applyReminderAction({ key, action: 'later', item: { fireAt: entry.nextFireAt } });
}, day);
assert.equal(stopped.changed, false, 'the repeat cap stops the reminder');
assert.equal(stopped.reason, 'policy-stop');

assert.deepEqual(errors, [], 'no console errors');
await browser.close();
console.log('reminders browser OK; screenshots: 2');
