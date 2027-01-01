import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, locale: 'fa-IR' });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(600);

const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const ev = (o) => window.ShavinCore.normalizeEvent(o);
  const add = (iso, days) => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const today = app.todayISO;
  // No seed carries a reminder: a due reminder card in the fixed tray covers the
  // event editor's save button, so the flow would otherwise depend on the clock.
  app.data.events.push(
    ev({ title: 'بازبینی روزانه', start: { date: today, time: '10:00', tz: 'Asia/Tehran' }, durationMinutes: 60, category: 'work', color: '#0ea5e9' }),
    ev({ title: 'جلسه تیم محصول', start: { date: today, time: '09:00', tz: 'Asia/Tehran' }, durationMinutes: 60, category: 'work', color: '#4f8cff', location: 'اتاق جلسات', description: 'بررسی نقشه راه نسخه ۴.۰', recurrence: { freq: 'WEEKLY', interval: 1, byDay: [{ day: 'MO', ordinal: null }], count: 12, until: null, byMonth: [], byMonthDay: [], wkst: 'MO' } }),
    ev({ title: 'سفر به شیراز', allDay: true, start: { date: today, tz: 'Asia/Tehran' }, durationMinutes: 3 * 1440, category: 'personal', color: '#22c55e', location: 'شیراز' }),
    ev({ title: 'Dentist appointment', start: { date: add(today, 2), time: '14:30', tz: 'Asia/Tehran' }, durationMinutes: 45, category: 'health', color: '#ef4444', priority: 'high' }),
    ev({ title: 'یادگیری TypeScript', start: { date: add(today, 1), time: '18:00', tz: 'Asia/Tehran' }, durationMinutes: 90, category: 'study', color: '#a855f7' }),
    ev({ title: 'نوروز', allDay: true, start: { date: '2027-03-21', tz: 'Asia/Tehran' }, durationMinutes: 1440, category: 'family', color: '#f59e0b' })
  );
  app.data.tasks.push(window.ShavinCore.normalizeTask({ title: 'خرید کتاب', dueDate: today, priority: 'high' }));
  app.data.tasks.push(window.ShavinCore.normalizeTask({ title: 'ارسال گزارش هفتگی', dueDate: add(today, 1) }));
  app.data.notes[app.noteKey(today)] = 'امروز جلسه مهم داریم. یادداشت تست.';
  app.invalidate();
  app.persist();
  app.refresh();
  return { today, nextDay: add(today, 1), dayAfter: add(today, 2) };
});
await page.waitForTimeout(700);

// Full month view (Persian, dark)
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(500);
assert.equal(await page.locator('#fullView').isVisible(), true);
assert.equal(await page.locator('#calendarStage .day').count(), 42);
assert.ok(await page.locator('#calendarStage .event-chip').count() >= 1);
await page.screenshot({ path: path.join(OUT, '01-full-month-fa-dark.png') });

// Week view
await openView(page, 'week');
await page.waitForTimeout(300);
assert.ok(await page.locator('.week-view .day-col').count() === 7);
// The displayed week always holds today, so the today-only timed event and the
// weekly series are always drawn: DTSTART is the first occurrence of a series
// even when BYDAY names another weekday. The two one-off timed seeds appear
// only when their date is in the week, and the series adds its Monday once a
// Monday after DTSTART is in the week.
const weekTimed = await page.evaluate(({ today, nextDay, dayAfter }) => {
  const dates = [...document.querySelectorAll('.week-view .day-col')].map((el) => el.dataset.date);
  const monday = dates.find((iso) => new Date(iso + 'T00:00:00Z').getUTCDay() === 1);
  const expected = [today, nextDay, dayAfter].filter((iso) => dates.includes(iso)).length
    + 1
    + Number(Boolean(monday) && monday > today);
  return { expected, rendered: document.querySelectorAll('.week-view .timed-event').length };
}, seeded);
assert.equal(weekTimed.rendered, weekTimed.expected, 'the week view draws exactly the timed events that fall in it');
await page.screenshot({ path: path.join(OUT, '02-full-week-fa-dark.png') });

// Day view
await openView(page, 'day');
await page.waitForTimeout(300);
assert.equal(await page.locator('.day-view .day-col').count(), 1);
await page.screenshot({ path: path.join(OUT, '03-full-day-fa-dark.png') });

// Year view
await openView(page, 'year');
await page.waitForTimeout(300);
assert.equal(await page.locator('.year-view .mini-month').count(), 12);
await page.screenshot({ path: path.join(OUT, '04-full-year-fa-dark.png') });

// Agenda view
await openView(page, 'agenda');
await page.waitForTimeout(300);
assert.ok(await page.locator('.agenda-view .agenda-item').count() >= 1);
await page.screenshot({ path: path.join(OUT, '05-full-agenda-fa-dark.png') });

// Event editor: create an event
await openView(page, 'month');
await page.locator('#fullAddEvent').click();
await page.waitForSelector('.modal-card');
assert.ok(await page.locator('.modal-card h3').textContent().then((t) => t.includes('افزودن')));
const before = await page.evaluate(() => window.ShavinApp.data.events.length);
await page.locator('.modal-card input[type="text"]').first().fill('رویداد آزمایشی رابط');
await page.locator('.modal-card input[type="date"]').first().fill('2026-12-20');
await page.locator('.modal-card .primary-btn').last().click();
await page.waitForTimeout(700);
const after = await page.evaluate(() => window.ShavinApp.data.events.length);
assert.equal(after, before + 1);
assert.ok(await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')).events.some((e) => e.title === 'رویداد آزمایشی رابط')));
await page.screenshot({ path: path.join(OUT, '06-full-month-after-create-fa-dark.png') });

// Settings + language switch to English/light
await page.locator('#fullSettings').click();
await page.waitForSelector('.modal-card');
await page.screenshot({ path: path.join(OUT, '07-settings-fa-dark.png') });
await page.getByRole('button', { name: 'English', exact: true }).click();
await page.waitForTimeout(500);
assert.equal(await page.evaluate(() => document.body.dir), 'ltr');
await page.locator('.modal-card .modal-close').click();
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(OUT, '08-full-month-en-dark.png') });
// switch theme to light
await page.locator('#fullSettings').click();
await page.waitForSelector('.modal-card');
const light = page.locator('#themePicker [data-theme-choice="light"]');
if (await light.count()) await light.click();
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => document.body.dataset.theme), 'light');
await page.locator('.modal-card .modal-close').click();
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(OUT, '09-full-month-en-light.png') });

// Popup at its real window size
await page.setViewportSize({ width: 400, height: 650 });
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForTimeout(500);
assert.equal(await page.locator('#popupView').isVisible(), true);
// P1: the popup is a today-only daily panel — no calendar grid, the note
// editor is its one prominent control.
assert.equal(await page.locator('#popupGrid .day').count(), 0);
assert.equal(await page.locator('#popupNote').isVisible(), true);
assert.ok((await page.locator('#popupTitle').textContent()).trim().length > 0);
await page.screenshot({ path: path.join(OUT, '10-popup-en-light.png') });

// Back to Persian/dark for the Persian popup screenshot
await page.evaluate(() => { window.ShavinApp.setLocale('fa'); window.ShavinApp.updatePrefs({ theme: 'dark' }); window.ShavinApp.refresh(); });
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(OUT, '11-popup-fa-dark.png') });

// Dock at the default medium scale (88x88 native circular window)
await page.setViewportSize({ width: 88, height: 88 });
await page.evaluate(() => window.ShavinBridge.mode('dock'));
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(OUT, '12-dock-fa-dark.png') });

// Persistence across reload
await page.setViewportSize({ width: 1200, height: 800 });
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp));
await page.waitForTimeout(600);
const persisted = await page.evaluate(() => window.ShavinApp.data.events.some((e) => e.title === 'رویداد آزمایشی رابط'));
assert.equal(persisted, true);

console.log('browser integration OK; screenshots:', fs.readdirSync(OUT).length);
console.log('console errors:', errors);
assert.deepEqual(errors, []);
await browser.close();
