// Chromium validation for the durable reminder scheduler (P5-04 / REM-03).
//
// The app runs against a mocked WPF host (the same `chrome.webview.postMessage`
// protocol the real window uses), so this covers the UI half of the contract with
// the real modules and the real bridge: one delivery ledger (a repeated check or
// tick never duplicates), the plan posted for the Windows task, the deep link of
// a notification click, and the scheduler/notification state lines in settings.
// The C# host and the Task Scheduler themselves are covered by the Core tests and
// still need a real Windows run (see docs/REMINDER_SCHEDULER_FA.md).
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

// The mocked host answers exactly the actions this feature uses, and records
// every message so the test can read what the UI really sent.
await page.addInitScript(() => {
  window.__hostMessages = [];
  // Any outbound request would break the local-only contract, so both entry
  // points are recorded instead of being assumed unused.
  window.__network = [];
  const originalFetch = window.fetch;
  window.fetch = (...args) => {
    window.__network.push(String(args[0]?.url || args[0]));
    return originalFetch.apply(window, args);
  };
  const OriginalXhr = window.XMLHttpRequest;
  window.XMLHttpRequest = class extends OriginalXhr {
    open(method, url, ...rest) {
      window.__network.push(String(url));
      return super.open(method, url, ...rest);
    }
  };
  window.__schedulerAnswer = {
    ok: true, scheduler: 'task', reason: 'Registered', intervalMinutes: 5,
    notifications: { available: true, reason: 'available' }
  };
  window.__mockData = {
    schemaVersion: 3,
    preferences: { uiLocale: 'en', theme: 'dark', primaryCalendar: 'gregorian' },
    notes: {}, events: [], tasks: [], inbox: [], meta: {}
  };
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(raw) {
      const message = JSON.parse(JSON.stringify(raw));
      window.__hostMessages.push(message);
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(window.__mockData, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'notify':
            host.hostEvent({
              requestId: message.requestId, ok: true,
              capability: window.__schedulerAnswer.notifications
            });
            break;
          case 'reminderPlan':
            // Mirror the real host: the validator extracts the root `data`
            // property, so a plan posted at the root is rejected (SHV-02).
            if (!message.data || message.plan) {
              host.hostEvent({ requestId: message.requestId, ok: false, error: 'invalid-plan' });
            } else {
              host.hostEvent({ requestId: message.requestId, ...window.__schedulerAnswer });
            }
            break;
          case 'reminderSchedulerState':
            host.hostEvent({ requestId: message.requestId, ...window.__schedulerAnswer });
            break;
          default:
            host.hostEvent({ requestId: message.requestId, ok: true });
        }
      }, 10);
    }
  };
});

const ready = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(600);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(400);

// ---------- a due reminder, collected from a real event and a real task ----------
const setup = await page.evaluate(() => {
  const app = window.ShavinApp;
  const { normalizeEvent, normalizeTask } = window.ShavinCore;
  // Five minutes from now in the reference zone, so a 15 minute reminder is due.
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: app.prefs.timeZoneId, hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date(Date.now() + 5 * 60000));
  const time = `${parts.find((part) => part.type === 'hour').value}:${parts.find((part) => part.type === 'minute').value}`;
  app.data.events.push(normalizeEvent({
    id: 'evt_sched',
    title: 'Durable reminder',
    start: { date: app.todayISO, time, tz: app.prefs.timeZoneId },
    durationMinutes: 30,
    reminders: [{ minutesBefore: 15, method: 'popup' }]
  }));
  app.data.tasks.push(normalizeTask({
    id: 'task_sched', title: 'Task reminder', dueDate: app.todayISO, dueTime: time, status: 'todo',
    reminders: [{ minutesBefore: 15, method: 'popup' }]
  }));
  app.invalidate();
  app.persist();
  app.refresh();
  return { date: app.todayISO, time };
});

const first = await page.evaluate(() => window.ShavinApp.runReminderCheck());
assert.equal(first.delivered, 2, 'both due reminders are delivered by one check');
assert.equal(await page.locator('#reminderTray .reminder-card').count(), 2, 'each delivery is one actionable card');

// ---------- AC-2: a repeated check never duplicates a delivery ----------
const second = await page.evaluate(() => window.ShavinApp.runReminderCheck());
assert.equal(second.delivered, 0, 'a second check delivers nothing');
assert.equal(await page.locator('#reminderTray .reminder-card').count(), 2, 'the cards are not duplicated');

// ---------- AC-3: the notification payload names the exact record ----------
const notifications = await page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'notify'));
assert.equal(notifications.length, 2, 'both deliveries reached the host');
const kinds = notifications.map((message) => `${message.kind}:${message.recordId}`).sort();
assert.deepEqual(kinds, ['event:evt_sched', 'task:task_sched'], 'each notification names its record');
assert.equal(notifications.find((message) => message.kind === 'event').eventId, 'evt_sched');

// ---------- the persisted plan the Windows tick reads ----------
const plans = await page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'reminderPlan'));
assert.ok(plans.length >= 1, 'the UI published a plan for the host');
const lastPlanMessage = plans.at(-1);
assert.ok(lastPlanMessage.data, 'the plan rides under the root data property');
assert.ok(!('plan' in lastPlanMessage), 'the old root plan property is not used');
const payload = lastPlanMessage.data;
assert.equal(payload.version, 1);
assert.equal(payload.enabled, true);
assert.ok(payload.generatedAt.endsWith('Z'), 'the plan carries an absolute generation instant');
assert.ok(Array.isArray(payload.items), 'the plan lists the upcoming deliveries');
for (const item of payload.items) {
  assert.match(item.fireAt, /Z$/, 'every delivery instant carries its offset');
  assert.ok(['event', 'task'].includes(item.kind));
  assert.ok(item.key);
}
// Both reminders were delivered, so the delivered instances left the sidecar.
assert.deepEqual(payload.items, [], 'a delivered reminder is not left in the plan');

// The sidecar is only re-published when it changes.
const published = plans.length;
await page.evaluate(async () => {
  await window.ShavinApp.runReminderCheck();
  await window.ShavinApp.runReminderCheck();
});
const afterIdle = await page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'reminderPlan').length);
assert.equal(afterIdle, published, 'an unchanged plan is not posted again');

// A reminder that is still ahead is in the plan.
const upcoming = await page.evaluate(async (date) => {
  const app = window.ShavinApp;
  const { normalizeEvent } = window.ShavinCore;
  app.data.events.push(normalizeEvent({
    id: 'evt_upcoming',
    title: 'Later today',
    start: { date, time: '23:59', tz: app.prefs.timeZoneId },
    durationMinutes: 5,
    reminders: [{ minutesBefore: 1, method: 'popup' }]
  }));
  app.invalidate();
  await app.runReminderCheck();
  const plan = window.__hostMessages.filter((message) => message.action === 'reminderPlan').at(-1).data;
  return plan.items;
}, setup.date);
assert.equal(upcoming.length, 1, 'the reminder that is still ahead is planned');
assert.equal(upcoming[0].recordId, 'evt_upcoming');
assert.equal(upcoming[0].kind, 'event');
assert.match(upcoming[0].fireAt, /Z$/);

// ---------- AC-1: the host tick entry point re-runs the check ----------
const tick = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const before = document.querySelectorAll('#reminderTray .reminder-card').length;
  window.ShavinHost.reminderTick();
  await new Promise((resolve) => setTimeout(resolve, 600));
  const afterSame = document.querySelectorAll('#reminderTray .reminder-card').length;
  // A reminder that became due in the meantime is delivered by the same entry
  // point, which is what a wake-up task, a resume or a clock change trigger.
  app.data.events.find((event) => event.id === 'evt_upcoming').reminders = [{ minutesBefore: 1440, method: 'popup' }];
  app.invalidate();
  window.ShavinHost.reminderTick();
  await new Promise((resolve) => setTimeout(resolve, 900));
  const afterNew = document.querySelectorAll('#reminderTray .reminder-card').length;
  return { before, afterSame, afterNew };
});
assert.equal(tick.afterSame, tick.before, 'a tick with nothing due adds no card');
assert.equal(tick.afterNew, tick.before + 1, 'a tick delivers the reminder that became due');

// ---------- AC-4: the scheduler and notification state are explained ----------
await page.locator('#fullSettings').click();
await page.waitForSelector('#settingsPanels');
await selectSettingsSection(page, 'reminders');
await page.waitForTimeout(400);
const taskLine = await page.locator('#reminderSchedulerState').innerText();
assert.match(taskLine, /Windows scheduler is registered/i);
await page.screenshot({ path: path.join(OUT, 'reminder-scheduler-settings.png') });

const fallbackLine = await page.evaluate(async () => {
  const app = window.ShavinApp;
  window.__schedulerAnswer = {
    ok: true, scheduler: 'in-process', reason: 'Denied',
    notifications: { available: false, reason: 'toasts-off' }
  };
  await app.refreshReminderSchedulerState();
  return document.getElementById('reminderSchedulerState').textContent;
});
assert.match(fallbackLine, /only checked while the app is running/i, 'the fallback is stated plainly');
assert.match(fallbackLine, /Windows notifications are off/i, 'a disabled system notification state is explained');
await page.locator('.modal-card .modal-close').click();
await page.waitForTimeout(300);

// ---------- AC-3: a notification click opens the exact record ----------
const clickTask = await page.evaluate(async (date) => {
  window.ShavinHost.notificationClicked({ date, kind: 'task', recordId: 'task_sched' });
  await new Promise((resolve) => setTimeout(resolve, 500));
  const card = document.querySelector('.modal-card');
  // The title is an input value, so innerText alone cannot identify the record.
  return card ? card.querySelector('input[type="text"]')?.value || '' : '';
}, setup.date);
assert.equal(clickTask, 'Task reminder', 'a task notification opens that task');
await page.locator('.modal-card .modal-actions .subtle-btn').click();
await page.waitForTimeout(300);

const clickEvent = await page.evaluate(async (date) => {
  window.ShavinHost.notificationClicked({ date, kind: 'event', recordId: 'evt_sched', eventId: 'evt_sched' });
  await new Promise((resolve) => setTimeout(resolve, 500));
  const card = document.querySelector('.modal-card');
  return card ? card.querySelector('input[type="text"]')?.value || '' : '';
}, setup.date);
assert.equal(clickEvent, 'Durable reminder', 'an event notification opens that event');
await page.locator('.modal-card .modal-actions .subtle-btn').click();
await page.waitForTimeout(300);

// ---------- local-only: no request leaves the page ----------
const external = await page.evaluate(() => window.__network
  .filter((url) => /^[a-z]+:\/\//i.test(url) && !url.startsWith(location.origin)));
assert.deepEqual(external, [], 'the scheduler makes no outbound request');

assert.deepEqual(errors, [], 'no console errors');
await browser.close();
console.log('reminder scheduler browser OK; screenshots: 1');
