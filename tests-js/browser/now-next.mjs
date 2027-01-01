// Chromium validation for the "Now & Next" page (CAL-05): the three cards read
// the shared model, the reason chips explain each choice, a cancelled event and
// a done task never appear, the empty state is reachable, RTL is preserved, and
// every item opens the existing editor without writing to the document.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openView, activeViewName } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1200, height: 800 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(400);

// Seed a running event, a next event, a cancelled event, today's all-day event,
// an overdue task, a future urgent task and a done task, all relative to the
// real clock in the app's own zone.
const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const normalizeEvent = window.ShavinCore.normalizeEvent;
  const normalizeTask = window.ShavinCore.normalizeTask;
  const tz = app.prefs.timeZoneId;
  const wall = (date) => {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    });
    const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  };
  const shift = (base, minutes) => {
    const at = new Date(`${base.date}T${base.time}:00Z`);
    at.setUTCMinutes(at.getUTCMinutes() + minutes);
    return { date: at.toISOString().slice(0, 10), time: at.toISOString().slice(11, 16) };
  };
  const now = wall(new Date());
  const running = shift(now, -10);
  const next = shift(now, 120);
  const cancelled = shift(now, 30);
  app.data.events = [
    normalizeEvent({ title: 'جلسه در جریان', start: { date: running.date, time: running.time, tz }, durationMinutes: 60, category: 'work', location: 'اتاق جلسات' }),
    normalizeEvent({ title: 'رویداد بعدی تست', start: { date: next.date, time: next.time, tz }, durationMinutes: 30, category: 'study', priority: 'high' }),
    normalizeEvent({ title: 'رویداد لغو‌شده', start: { date: cancelled.date, time: cancelled.time, tz }, durationMinutes: 30, status: 'cancelled' }),
    normalizeEvent({ title: 'تمام‌روز امروز', allDay: true, start: { date: now.date, tz }, durationMinutes: 1440, category: 'personal' })
  ];
  app.data.tasks = [
    normalizeTask({ title: 'کار عقب‌افتاده', dueDate: shift(now, -1440).date, priority: 'normal' }),
    normalizeTask({ title: 'کار مهم بعدی', dueDate: shift(now, 2880).date, priority: 'urgent' }),
    normalizeTask({ title: 'کار انجام‌شده', dueDate: now.date, done: true })
  ];
  app.invalidate();
  app.persist();
  app.refresh();
  return { now, tz, zone: app.prefs.timeZoneId };
});
assert.equal(seeded.zone, 'Asia/Tehran', 'the app uses the zone of the browser context');

// P1: the daily popup carries no Now & Next shortcut; the page is reached
// from the full surface (grouped menu), exercised again below.
assert.equal(await page.locator('#popupNowNext').count(), 0, 'the daily panel has no now/next button');
await page.evaluate(() => { window.ShavinApp.setView('nownext'); window.ShavinApp.openFull(); });
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full', 'opening the full surface shows the page');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'nownext');

// Reach the page from the tab as well.
await openView(page, 'month');
await page.waitForTimeout(200);
await openView(page, 'nownext');
await page.waitForTimeout(400);
assert.equal(await page.locator('#calendarStage .now-next-view').count(), 1);
assert.equal(await page.locator('#calendarStage .nn-card').count(), 3);
assert.equal(await page.evaluate(() => document.body.dir), 'rtl', 'the page keeps the Persian RTL direction');
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.nn-item')).direction), 'rtl');
assert.equal(await page.evaluate(() => document.getElementById('periodLabel').textContent), 'الان و بعدش');
assert.equal(await activeViewName(page), 'الان و بعدش', 'the twin button label comes from i18n');

const cardTitles = await page.locator('.nn-card-title').allTextContents();
assert.deepEqual(cardTitles, ['اکنون', 'رویداد بعدی', 'کار مهم بعدی']);

// AC-1/AC-3: the running event and today's all-day event are "now".
const nowTitles = await page.locator('.nn-card').nth(0).locator('.nn-title').allTextContents();
assert.ok(nowTitles.includes('جلسه در جریان'), 'the running event is listed under Now');
assert.ok(nowTitles.includes('تمام‌روز امروز'), 'an all-day event covers the whole day');
const nowMeta = await page.locator('.nn-card').nth(0).locator('.nn-meta').allTextContents();
assert.ok(nowMeta.some((text) => text.includes('باقی مانده')), 'a running event reports the time it has left');

// AC-1: the next event with its reason chips.
assert.equal(await page.locator('.nn-card').nth(1).locator('.nn-title').textContent(), 'رویداد بعدی تست');
const nextReasons = await page.locator('.nn-card').nth(1).locator('.nn-reason').allTextContents();
assert.ok(nextReasons.includes('نزدیک‌ترین زمان شروع'), 'the next event explains that it is the soonest start');
assert.ok(nextReasons.includes('اولویت زیاد'), 'a high-priority event says so');
const nextLabel = await page.locator('.nn-card').nth(1).locator('.nn-item').getAttribute('aria-label');
assert.ok(nextLabel.includes('نزدیک‌ترین زمان شروع'), 'the reason is part of the accessible name');
const nextMeta = await page.locator('.nn-card').nth(1).locator('.nn-meta').textContent();
assert.ok(nextMeta.includes('دیگر'), `the distance is shown: ${nextMeta}`);

// AC-1/AC-5: the overdue task wins and done tasks never appear.
assert.equal(await page.locator('.nn-card').nth(2).locator('.nn-title').textContent(), 'کار عقب‌افتاده');
const taskReasons = await page.locator('.nn-card').nth(2).locator('.nn-reason').allTextContents();
assert.ok(taskReasons.includes('مهلت گذشته'), 'an overdue task is labelled as such');
const taskMeta = await page.locator('.nn-card').nth(2).locator('.nn-meta').textContent();
assert.ok(taskMeta.includes('اولویت:'), `the task priority is shown: ${taskMeta}`);
assert.ok(taskMeta.includes('پیش'), 'an overdue task reports how late it is');

const allTitles = await page.locator('.nn-title').allTextContents();
assert.ok(!allTitles.includes('رویداد لغو‌شده'), 'a cancelled event is never shown');
assert.ok(!allTitles.includes('کار انجام‌شده'), 'a done task is never shown');

await page.screenshot({ path: path.join(OUT, '14-now-next-fa-dark.png') });

// AC-4: an item opens the existing editor, and reading the page writes nothing.
const before = await page.evaluate(() => JSON.stringify({ events: window.ShavinApp.data.events, tasks: window.ShavinApp.data.tasks }));
// The modal's own cancel button is used because Escape on the full surface is
// the existing "back to the dock" shortcut, not only a modal dismissal.
const closeModal = async () => {
  await page.locator('.modal-card .modal-actions .subtle-btn').click();
  await page.waitForTimeout(200);
};

await page.locator('.nn-card').nth(1).locator('.nn-item').click();
await page.waitForSelector('.modal-card');
assert.equal(await page.locator('.modal-card input[type="text"]').first().inputValue(), 'رویداد بعدی تست');
await closeModal();
assert.equal(await page.locator('.modal-card').count(), 0, 'the event editor closes');
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full', 'the page stays open');

await page.locator('.nn-card').nth(2).locator('.nn-item').click();
await page.waitForSelector('.modal-card');
assert.equal(await page.locator('.modal-card input[type="text"]').first().inputValue(), 'کار عقب‌افتاده');
await closeModal();
assert.equal(await page.locator('.modal-card').count(), 0, 'the task editor closes');

const after = await page.evaluate(() => JSON.stringify({ events: window.ShavinApp.data.events, tasks: window.ShavinApp.data.tasks }));
assert.equal(after, before, 'opening the page and its items does not change the document');

// AC-2: the empty state for all three cards.
await page.evaluate(() => {
  const app = window.ShavinApp;
  app.data.events = [];
  app.data.tasks = [];
  app.invalidate();
  app.refresh();
});
await page.waitForTimeout(300);
assert.equal(await page.locator('.nn-item').count(), 0);
assert.equal(await page.locator('.nn-empty').count(), 3);
const emptyTexts = await page.locator('.nn-empty').allTextContents();
assert.deepEqual(emptyTexts, [
  'اکنون رویدادی در جریان نیست',
  'در ۳۰ روز آینده رویدادی نیست',
  'کار بازی با مهلت نیست'
]);

// AC-3: an overnight event is still current after midnight in its own zone.
const overnight = await page.evaluate(() => {
  const app = window.ShavinApp;
  app.data.events = [window.ShavinCore.normalizeEvent({
    title: 'شیفت شب', start: { date: '2026-12-16', time: '23:00', tz: 'Asia/Tehran' }, durationMinutes: 120
  })];
  app.invalidate();
  const model = app.nowNextModel(new Date('2026-12-16T21:00:00.000Z'));
  return {
    current: model.currentEvents.map((entry) => entry.event.title),
    date: model.now.date,
    time: model.now.time,
    next: model.nextEvent
  };
});
assert.equal(overnight.date, '2026-12-17', 'the reference zone has already crossed midnight');
assert.equal(overnight.time, '00:30');
assert.deepEqual(overnight.current, ['شیفت شب']);
assert.equal(overnight.next, null);

// English/LTR keeps working for the same page.
await page.evaluate(() => {
  window.ShavinApp.setLocale('en');
  window.ShavinApp.refresh();
});
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.body.dir), 'ltr');
const englishTitles = await page.locator('.nn-card-title').allTextContents();
assert.deepEqual(englishTitles, ['Now', 'Next event', 'Next important task']);

assert.deepEqual(errors, [], 'the page produces no console or page errors');
console.log('now-next browser OK; screenshots: 1');
await browser.close();
