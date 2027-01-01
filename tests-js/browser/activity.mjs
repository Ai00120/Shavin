// Chromium validation for the activity-memory page (P3-04 / CAL-08): a past day
// is rebuilt from the stored records, search narrows it without losing the
// caret, every row opens its own Event/Task/Note/Inbox source, the deletion
// boundary is visible, and browsing writes nothing to the document.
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
  viewport: { width: 1200, height: 820 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(400);

// Seed a past day relative to the app's own today, so the default 30-day range
// always contains it: an event, a task, a daily note and an inbox capture, plus
// a cancelled event, a deleted capture, a late completion and an old record
// outside the default range.
const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const { normalizeEvent, normalizeTask, createInboxItem, markInboxDeleted } = window.ShavinCore;
  const tz = app.prefs.timeZoneId;
  const shiftISO = (iso, days) => {
    const at = new Date(`${iso}T00:00:00Z`);
    at.setUTCDate(at.getUTCDate() + days);
    return at.toISOString().slice(0, 10);
  };
  const today = app.todayISO;
  const yesterday = shiftISO(today, -1);
  const twoDaysAgo = shiftISO(today, -2);
  const threeDaysAgo = shiftISO(today, -3);
  const longAgo = shiftISO(today, -40);

  const meeting = normalizeEvent({
    title: 'جلسه دیروز', start: { date: yesterday, time: '09:00', tz }, durationMinutes: 60, category: 'work', location: 'اتاق جلسات'
  });
  const report = normalizeTask({ title: 'گزارش دیروز', dueDate: yesterday, dueTime: '17:00' });
  const lateTask = normalizeTask({ title: 'کار دیرانجام', dueDate: threeDaysAgo, done: true, completedAt: `${twoDaysAgo}T18:00:00.000Z` });
  const cancelled = normalizeEvent({
    title: 'رویداد لغو‌شده', start: { date: twoDaysAgo, time: '12:00', tz }, durationMinutes: 30, status: 'cancelled'
  });
  const old = normalizeEvent({ title: 'رویداد قدیمی', start: { date: longAgo, time: '10:00', tz }, durationMinutes: 30 });
  const capture = createInboxItem({ rawText: 'ایده دیروز برای حافظه تاریخی' }, { now: `${yesterday}T09:30:00.000Z` });
  const removed = markInboxDeleted(
    createInboxItem({ rawText: 'ثبت حذف‌شده' }, { now: `${twoDaysAgo}T08:00:00.000Z` }),
    { now: `${twoDaysAgo}T09:00:00.000Z` }
  );

  app.data.events = [meeting, cancelled, old];
  app.data.tasks = [report, lateTask];
  app.data.inbox = [capture, removed];
  app.setNote(yesterday, 'یادداشت دیروز');
  app.invalidate();
  app.persist();
  app.refresh();
  return { today, yesterday, twoDaysAgo, threeDaysAgo, longAgo, tz, zone: app.prefs.timeZoneId };
});
assert.equal(seeded.zone, 'Asia/Tehran', 'the app uses the zone of the browser context');

// Reach the page from the twin button (ADR-019: it holds no tab).
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
await openView(page, 'history');
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'history');
assert.equal(await page.locator('#periodLabel').textContent(), 'تاریخچه');
assert.equal(await activeViewName(page), 'تاریخچه', 'the twin button names the open page');

// AC-1: the past day is rebuilt from real data, and the record kinds are labelled.
const dayTitles = await page.locator(`.activity-day[data-date="${seeded.yesterday}"] .activity-title`).allTextContents();
assert.deepEqual(dayTitles, ['یادداشت دیروز', 'ایده دیروز برای حافظه تاریخی', 'جلسه دیروز', 'گزارش دیروز']);
const dayKinds = await page.locator(`.activity-day[data-date="${seeded.yesterday}"] .activity-kind`).allTextContents();
assert.deepEqual(dayKinds, ['یادداشت', 'صندوق ورودی', 'رویداد', 'کار']);

// AC-2: a change and a removal keep their boundary.
const cancelledMarks = await page.locator(`.activity-day[data-date="${seeded.twoDaysAgo}"] .activity-entry.kind-event .activity-mark`).allTextContents();
assert.deepEqual(cancelledMarks, ['لغو‌شده']);
const lateMarks = await page.locator(`.activity-day[data-date="${seeded.threeDaysAgo}"] .activity-mark`).allTextContents();
assert.deepEqual(lateMarks, ['انجام‌شده', 'بعد از آن روز انجام شد']);
assert.equal(await page.locator(`.activity-day[data-date="${seeded.twoDaysAgo}"] .activity-entry.kind-inbox`).count(), 0,
  'a soft-deleted capture is hidden until it is asked for');

// The boundary statement is on the page, not only in the docs.
const boundary = await page.locator('.activity-boundary-list li').allTextContents();
assert.equal(boundary.length, 2);
assert.match(boundary[0], /کامل حذف شود/);
assert.match(boundary[1], /یادداشت روز زمان ویرایش ندارد/);

await page.screenshot({ path: path.join(OUT, '18-activity-history-fa-dark.png') });

// Search narrows the list, the caret stays in the field and the count follows.
const before = await page.locator('.activity-entry').count();
await page.locator('#activityQuery').fill('گزارش');
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => document.activeElement?.id), 'activityQuery', 'typing never loses the caret');
const filtered = await page.locator('.activity-entry').count();
assert.equal(filtered < before, true);
assert.deepEqual(await page.locator('.activity-title').allTextContents(), ['گزارش دیروز']);
assert.equal(await page.locator('#activityClearQuery').isVisible(), true);
assert.match(await page.locator('#activityCount').textContent(), /۱ مورد/);
await page.screenshot({ path: path.join(OUT, '19-activity-history-search-fa-dark.png') });

await page.locator('#activityClearQuery').click();
await page.waitForTimeout(200);
assert.equal(await page.locator('.activity-entry').count(), before);
assert.equal(await page.locator('#activityClearQuery').isHidden(), true);

// AC-3: every row opens its own source and nothing is written.
const documentBefore = await page.evaluate(() => JSON.stringify(window.ShavinApp.data));

await page.locator(`.activity-day[data-date="${seeded.yesterday}"] .activity-entry.kind-event .activity-row`).click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 1, 'the event row opens the event editor');
assert.equal(await page.locator('#modalRoot input[type="text"]').first().inputValue(), 'جلسه دیروز');
// The editor is closed with its own Cancel button: Escape is owned by the
// surface (it returns the window to the dock), which is unchanged behaviour.
await page.locator('#modalRoot .modal-actions .subtle-btn', { hasText: 'انصراف' }).click();
await page.waitForTimeout(200);

await page.locator(`.activity-day[data-date="${seeded.yesterday}"] .activity-entry.kind-task .activity-row`).click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 1, 'the task row opens the task editor');
assert.equal(await page.locator('#modalRoot input[type="text"]').first().inputValue(), 'گزارش دیروز');
await page.locator('#modalRoot .modal-actions .subtle-btn', { hasText: 'انصراف' }).click();
await page.waitForTimeout(200);

await page.locator(`.activity-day[data-date="${seeded.yesterday}"] .activity-entry.kind-note .activity-row`).click();
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => window.ShavinApp.selectedISO), seeded.yesterday, 'the note row selects its day');
assert.equal(await page.locator('#fullNote').inputValue(), 'یادداشت دیروز');
assert.equal(await page.evaluate(() => document.activeElement?.id), 'fullNote', 'the caret lands in the daily note');

await page.locator(`.activity-day[data-date="${seeded.yesterday}"] .activity-entry.kind-inbox .activity-row`).click();
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'inbox', 'the capture row opens the inbox');
assert.equal(await page.locator('.inbox-item.flash').count(), 1, 'the capture itself is highlighted');
await openView(page, 'history');
await page.waitForTimeout(300);

assert.equal(await page.evaluate(() => JSON.stringify(window.ShavinApp.data)), documentBefore,
  'browsing the history writes nothing to the document');

// The deletion boundary is reachable and reversible in the view.
await page.locator('#activityShowDeleted').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#activityShowDeleted').getAttribute('aria-pressed'), 'true');
const tombstone = page.locator(`.activity-day[data-date="${seeded.twoDaysAgo}"] .activity-entry.kind-inbox`);
assert.equal(await tombstone.count(), 1);
const tombstoneMarks = await tombstone.locator('.activity-mark').allTextContents();
assert.equal(tombstoneMarks.length, 2);
assert.equal(tombstoneMarks[0], 'حذف‌شده');
assert.match(tombstoneMarks[1], /^حذف در /, 'the deletion date is part of the boundary');
await page.locator('#activityShowDeleted').click();
await page.waitForTimeout(250);
assert.equal(await page.locator(`.activity-day[data-date="${seeded.twoDaysAgo}"] .activity-entry.kind-inbox`).count(), 0);

// The range is a window that can be widened and paged into the past.
await page.locator('#activityRangeSelect').selectOption('7');
await page.waitForTimeout(250);
assert.equal(await page.locator('#activityRangeSelect').inputValue(), '7');
assert.equal(await page.locator(`.activity-day[data-date="${seeded.longAgo}"]`).count(), 0);
const rangeBefore = await page.locator('.activity-range').textContent();
await page.locator('#activityOlder').click();
await page.waitForTimeout(250);
assert.notEqual(await page.locator('.activity-range').textContent(), rangeBefore, 'older pages the window back');
assert.equal(await page.locator('#activityNewer').isEnabled(), true);

// English/LTR keeps working for the same page.
await page.evaluate(() => {
  window.ShavinApp.setLocale('en');
  window.ShavinApp.refresh();
});
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.body.dir), 'ltr');
assert.equal(await page.locator('.activity-title-head').textContent(), 'Activity memory');
assert.equal(await activeViewName(page), 'History');

assert.deepEqual(errors, [], 'the page produces no console or page errors');
console.log('activity browser OK; screenshots: 2');
await browser.close();
