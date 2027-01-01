// Chromium validation for the day capacity metric (P3-05 / CAL-09, BUF-01):
// the panel is read-only, the formula matches the hand-calculated fixture, an
// unknown task duration marks the figure as an estimate, an overbooked day is
// negative instead of clamped, and the base window/break/buffer are adjustable
// and persisted as preferences without touching events or tasks.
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
  viewport: { width: 1200, height: 800 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(400);

const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const normalizeEvent = window.ShavinCore.normalizeEvent;
  const normalizeTask = window.ShavinCore.normalizeTask;
  const tz = app.prefs.timeZoneId;
  const day = app.todayISO;
  app.data.events = [
    normalizeEvent({ title: 'جلسه الف', start: { date: day, time: '09:00', tz }, durationMinutes: 60, category: 'work' }),
    normalizeEvent({ title: 'جلسه ب', start: { date: day, time: '09:30', tz }, durationMinutes: 60, category: 'study' }),
    normalizeEvent({ title: 'سفر تمام‌روز', allDay: true, start: { date: day, tz }, durationMinutes: 1440, category: 'personal' })
  ];
  app.data.tasks = [
    normalizeTask({ title: 'گزارش', dueDate: day, estimateMinutes: 60 }),
    normalizeTask({ title: 'بدون تخمین', dueDate: day })
  ];
  app.updatePrefs({
    capacityParams: { windowStart: '08:00', windowEnd: '18:00', breakMinutes: 60, bufferMinutes: 5 }
  });
  app.invalidate();
  app.refresh();
  return { day, tz, events: JSON.stringify(app.data.events), tasks: JSON.stringify(app.data.tasks) };
});
assert.equal(seeded.tz, 'Asia/Tehran', 'the app uses the zone of the browser context');

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
await openView(page, 'day');
await page.waitForTimeout(400);

// The panel exists, is read-only and keeps the Persian direction.
assert.equal(await page.locator('.day-view .capacity-panel').count(), 1);
assert.equal(await page.evaluate(() => document.body.dir), 'rtl');
const panel = page.locator('.capacity-panel');
assert.equal(await panel.getAttribute('data-capacity'), 'free');

// Hand calculation: 600 window - 60 break = 540 available; 90 minutes of
// concurrent events (union, not 120); 60 minutes of task estimate; 3
// commitments x 5 minute buffer = 15; 540 - 90 - 60 - 15 = 375.
assert.equal(await panel.getAttribute('data-capacity-minutes'), '375');
assert.equal(await panel.getAttribute('data-estimated'), 'true', 'the task without an estimate marks the figure');
assert.equal(await page.locator('.capacity-badge').textContent(), 'تخمینی');
assert.match(await page.locator('.capacity-unknown').textContent(), /۱/);
assert.match(await page.locator('.capacity-value').textContent(), /آزاد/);
const formula = await page.locator('.capacity-formula').textContent();
assert.match(formula, /−/, 'the formula shows the subtraction');
assert.match(formula, /=/, 'the formula shows the result');
const meterLabel = await page.locator('.capacity-meter').getAttribute('aria-label');
assert.match(meterLabel, /نوار ظرفیت روز/);
assert.equal(await page.locator('.capacity-meter').getAttribute('role'), 'img');
assert.ok(await page.locator('.capacity-seg.capacity-events').count() >= 1);
assert.ok(await page.locator('.capacity-seg.capacity-tasks').count() >= 1);
assert.ok(await page.locator('.capacity-seg.capacity-buffers').count() >= 1);
assert.ok(await page.locator('.capacity-seg.capacity-break').count() >= 1);

// The document itself is untouched by the metric.
const afterView = await page.evaluate(() => ({
  events: JSON.stringify(window.ShavinApp.data.events),
  tasks: JSON.stringify(window.ShavinApp.data.tasks),
  serialized: JSON.stringify(window.ShavinApp.data)
}));
assert.equal(afterView.events, seeded.events);
assert.equal(afterView.tasks, seeded.tasks);
assert.equal(afterView.serialized.includes('capacityMinutes'), false, 'the metric is never stored');
await page.screenshot({ path: path.join(OUT, 'day-capacity-free.png'), fullPage: false });

// AC-4: the base is adjustable.  A 08:00-09:30 window with the same workload is
// overbooked: 90 window - 60 break = 30 available; the 09:00 event is clipped
// to 30 minutes and the 09:30 event starts at the window end, so it is not a
// commitment; 60 minutes of task estimate; 2 commitments x 5 = 10 buffer;
// 30 - 30 - 60 - 10 = -70.
await page.locator('.capacity-base summary').click();
await page.locator('#capacityWindowEndInput').fill('09:30');
await page.locator('.capacity-save').click();
await page.waitForTimeout(400);
assert.equal(await page.locator('.capacity-panel').getAttribute('data-capacity'), 'over');
assert.equal(await page.locator('.capacity-panel').getAttribute('data-capacity-minutes'), '-70');
assert.match(await page.locator('.capacity-value').textContent(), /بیش از ظرفیت/);
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.capacityParams.windowEnd), '09:30');
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.capacityParams.breakMinutes), 60);
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.capacityParams.bufferMinutes), 5);
assert.equal(await page.locator('.toast').textContent(), 'ذخیره شد');
await page.screenshot({ path: path.join(OUT, 'day-capacity-overbooked.png'), fullPage: false });

// An inverted window is refused and nothing is written.
await page.locator('.capacity-base summary').click();
await page.locator('#capacityWindowStartInput').fill('18:00');
await page.locator('#capacityWindowEndInput').fill('09:00');
await page.locator('.capacity-save').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('.toast').textContent(), 'پایان بازه باید بعد از شروع آن باشد.');
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.capacityParams.windowStart), '08:00');
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.capacityParams.windowEnd), '09:30');

// Switching to English keeps the panel readable in LTR.
await page.evaluate(() => window.ShavinApp.setLocale('en'));
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.body.dir), 'ltr');
assert.match(await page.locator('.capacity-title').textContent(), /Day capacity/);

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);
await browser.close();
console.log('day capacity browser OK; screenshots: 2');
