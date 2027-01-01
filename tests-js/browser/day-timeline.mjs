// Chromium validation for the day timeline (P3-02 / CAL-06, BUF-01): concurrent
// events keep their own column, all-day values stay in their own row, the
// 24-hour column scrolls and survives a smaller viewport (the layout effect of
// browser zoom), the free gaps are the exact complement of the busy time, and a
// timed task is a marker whose missing duration is stated instead of guessed.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });
const HOUR = 44; // PX_PER_HOUR / --hour-h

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

// Two concurrent events, an overnight event, an all-day value, a timed task and
// a date-only task, all on the app's own "today" in its own zone.
const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const normalizeEvent = window.ShavinCore.normalizeEvent;
  const normalizeTask = window.ShavinCore.normalizeTask;
  const tz = app.prefs.timeZoneId;
  const day = app.todayISO;
  app.data.events = [
    normalizeEvent({ title: 'جلسه الف', start: { date: day, time: '09:00', tz }, durationMinutes: 60, category: 'work' }),
    normalizeEvent({ title: 'جلسه ب', start: { date: day, time: '09:30', tz }, durationMinutes: 60, category: 'study' }),
    normalizeEvent({ title: 'شیفت شب', start: { date: day, time: '23:00', tz }, durationMinutes: 120, category: 'health' }),
    normalizeEvent({ title: 'سفر تمام‌روز', allDay: true, start: { date: day, tz }, durationMinutes: 1440, category: 'personal' })
  ];
  app.data.tasks = [
    normalizeTask({ title: 'تماس با تیم', dueDate: day, dueTime: '14:30', priority: 'high' }),
    normalizeTask({ title: 'کار بدون ساعت', dueDate: day })
  ];
  app.invalidate();
  app.refresh();
  return { day, tz };
});
assert.equal(seeded.tz, 'Asia/Tehran', 'the app uses the zone of the browser context');

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
await openView(page, 'day');
await page.waitForTimeout(400);
assert.equal(await page.locator('#calendarStage .day-view').count(), 1);
assert.equal(await page.locator('.day-view .day-col').count(), 1, 'the day view keeps a single column');
assert.equal(await page.evaluate(() => document.body.dir), 'rtl', 'the timeline keeps the Persian RTL direction');
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.day-view')).direction), 'rtl');

// AC-2: all-day values are separated from the clock axis.
assert.equal(await page.locator('.day-view .all-day-cell .all-day-chip').count(), 1);
assert.equal(await page.locator('.day-view .all-day-chip').first().textContent(), 'سفر تمام‌روز');
assert.equal(await page.locator('.time-grid .all-day-chip').count(), 0, 'an all-day value never sits on the clock axis');
assert.equal(await page.locator('.day-view .timed-event').count(), 3, 'three timed events are drawn');

// AC-1: the two concurrent events are both visible, side by side, not stacked.
const boxes = await page.locator('.day-view .timed-event').evaluateAll((nodes) => nodes.map((node) => {
  const rect = node.getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, label: node.getAttribute('aria-label'), cls: node.className };
}));
const [first, second, overnight] = boxes;
assert.ok(Math.abs(first.width - second.width) < 2, `concurrent blocks share the column width: ${first.width} vs ${second.width}`);
const sideBySide = Math.abs(first.x - second.x) > first.width * 0.8;
assert.ok(sideBySide, 'the concurrent events sit in different columns');
const overlap = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
assert.ok(overlap < 3, `concurrent blocks do not cover each other: overlap ${overlap}`);
assert.ok(first.label.includes('رویداد هم‌زمان'), `the conflict is named in the accessible label: ${first.label}`);
assert.ok(second.label.includes('رویداد هم‌زمان'));

// AC-3: the block sits on its own hour and the overnight one is clipped at midnight.
assert.ok(Math.abs(first.y - (await page.locator('.day-view .day-col').boundingBox()).y - 9 * HOUR) < 2, 'the 09:00 event is 9 hours down the axis');
assert.ok(Math.abs(first.height - HOUR) < 2, `a one-hour event is one hour tall: ${first.height}`);
assert.ok(overnight.cls.includes('continues-after'), 'the overnight event is marked as continuing');
assert.ok(Math.abs(overnight.height - HOUR) < 2, 'the overnight event is clipped at midnight');

// AC-4 / BUF-01: the timed task is a marker and says its duration is unknown.
assert.equal(await page.locator('.timeline-task').count(), 1, 'a date-only task is not drawn on the axis');
const marker = await page.locator('.timeline-task').evaluate((node) => {
  const rect = node.getBoundingClientRect();
  return { text: node.textContent, label: node.getAttribute('aria-label'), centre: rect.top + rect.height / 2 };
});
assert.ok(marker.text.includes('تماس با تیم'));
assert.ok(marker.text.includes('مدت نامشخص'), 'the missing task duration is stated, not invented');
assert.ok(marker.label.includes('مدت نامشخص'), 'the accessible name carries the same warning');
assert.ok(Math.abs(marker.centre - (await page.locator('.day-view .day-col').boundingBox()).y - 14.5 * HOUR) < 2, 'the marker sits at 14:30');

// AC-4: the free gaps are exactly the complement of the timed events, and the
// 14:30 marker does not cut the afternoon gap.
assert.equal(await page.locator('.free-gap').count(), 2, 'the marker does not split a free gap');
const gaps = await page.locator('.free-gap').evaluateAll((nodes) => nodes.map((node) => ({
  text: node.textContent, height: node.getBoundingClientRect().height
})));
assert.deepEqual(gaps.map((gap) => gap.text), ['زمان آزاد · ۹ ساعت', 'زمان آزاد · ۱۲ ساعت و ۳۰ دقیقه']);
assert.ok(Math.abs(gaps[1].height - 12.5 * HOUR) < 2, `the afternoon gap is 12.5 hours tall: ${gaps[1].height}`);

// AC-3: the whole 24-hour day is reachable by scrolling, in both directions of
// the grid, and the axis stays aligned with the column.
const scroll = await page.evaluate(() => {
  const grid = document.querySelector('.day-view .time-grid');
  grid.scrollTop = grid.scrollHeight;
  return { scrollHeight: grid.scrollHeight, clientHeight: grid.clientHeight, scrollTop: grid.scrollTop, scrollWidth: grid.scrollWidth, clientWidth: grid.clientWidth };
});
assert.ok(scroll.scrollHeight >= 24 * HOUR - 2, `the column is 24 hours tall: ${scroll.scrollHeight}`);
assert.ok(scroll.clientHeight < scroll.scrollHeight, 'the timeline is scrollable');
assert.ok(scroll.scrollWidth <= scroll.clientWidth + 1, 'no horizontal overflow at the default size');
const gridBox = await page.locator('.day-view .time-grid').boundingBox();
const lastHour = await page.locator('.day-view .time-axis span').last().boundingBox();
assert.ok(lastHour.y >= gridBox.y - 1 && lastHour.y + lastHour.height <= gridBox.y + gridBox.height + 1, 'the last hour label is reachable after scrolling');
await page.screenshot({ path: path.join(OUT, '16-day-timeline-scrolled-fa-dark.png') });
await page.evaluate(() => { document.querySelector('.day-view .time-grid').scrollTop = 0; });
await page.waitForTimeout(200);

// A smaller viewport is the layout effect of browser zoom: the hour scale and
// the column geometry must not drift.
await page.setViewportSize({ width: 900, height: 620 });
await page.waitForTimeout(300);
const zoomed = await page.locator('.day-view .timed-event').evaluateAll((nodes) => nodes.map((node) => {
  const rect = node.getBoundingClientRect();
  return { x: rect.x, width: rect.width, height: rect.height };
}));
assert.ok(Math.abs(zoomed[0].height - HOUR) < 2, 'the hour scale survives a smaller viewport');
assert.ok(Math.abs(zoomed[0].width - zoomed[1].width) < 2, 'the columns still share the width');
assert.ok(Math.abs(zoomed[0].x - zoomed[1].x) > zoomed[0].width * 0.8, 'the columns stay side by side');
const zoomedScroll = await page.evaluate(() => {
  const grid = document.querySelector('.day-view .time-grid');
  return { scrollWidth: grid.scrollWidth, clientWidth: grid.clientWidth, scrollHeight: grid.scrollHeight };
});
assert.ok(zoomedScroll.scrollWidth <= zoomedScroll.clientWidth + 1, 'no horizontal overflow after the viewport shrinks');
assert.ok(zoomedScroll.scrollHeight >= 24 * HOUR - 2, 'the 24-hour column keeps its height');
await page.setViewportSize({ width: 1200, height: 800 });
await page.waitForTimeout(300);

await page.screenshot({ path: path.join(OUT, '15-day-timeline-fa-dark.png') });

// Reading the timeline writes nothing, and every block opens the existing editor.
const before = await page.evaluate(() => JSON.stringify({ events: window.ShavinApp.data.events, tasks: window.ShavinApp.data.tasks }));
const closeModal = async () => {
  await page.locator('.modal-card .modal-actions .subtle-btn').click();
  await page.waitForTimeout(200);
};
await page.locator('.day-view .timed-event').nth(1).click();
await page.waitForSelector('.modal-card');
assert.equal(await page.locator('.modal-card input[type="text"]').first().inputValue(), 'جلسه ب');
await closeModal();
assert.equal(await page.locator('.modal-card').count(), 0, 'the event editor closes');
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full', 'the day view stays open');

await page.locator('.timeline-task').click();
await page.waitForSelector('.modal-card');
assert.equal(await page.locator('.modal-card input[type="text"]').first().inputValue(), 'تماس با تیم');
await closeModal();
assert.equal(await page.locator('.modal-card').count(), 0, 'the task editor closes');

const after = await page.evaluate(() => JSON.stringify({ events: window.ShavinApp.data.events, tasks: window.ShavinApp.data.tasks }));
assert.equal(after, before, 'reading the timeline does not change the document');

// A day without events shows one whole free day.
await page.evaluate(() => {
  const app = window.ShavinApp;
  const day = new Date(`${app.todayISO}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 5);
  app.select(day.toISOString().slice(0, 10));
});
await page.waitForTimeout(300);
assert.equal(await page.locator('.day-view .timed-event').count(), 0);
assert.equal(await page.locator('.free-gap').count(), 1);
assert.equal(await page.locator('.free-gap').textContent(), 'زمان آزاد · ۱ روز');

// English/LTR keeps the same labels.
await page.evaluate(() => {
  window.ShavinApp.setLocale('en');
  window.ShavinApp.refresh();
});
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.body.dir), 'ltr');
assert.ok((await page.locator('.free-gap').textContent()).startsWith('Free time'));
assert.equal(await page.locator('.day-view .all-day-chip').count(), 0, 'the free day has no all-day value');

assert.deepEqual(errors, [], 'the timeline produces no console or page errors');
console.log('day timeline browser OK; screenshots: 1');
await browser.close();
