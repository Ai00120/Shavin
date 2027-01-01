// Chromium validation for sliced synchronous work (ADR-018).
//
// The decision is "slice the work, never leave the main thread", so the proof is
// a responsive window: while a 5 MB calendar is read, the page must keep
// painting (at least five animation frames), must show real progress, and a
// cancel must leave the document untouched.  Windows/WebView2 is NOT exercised
// here; this is the browser build in headless Chromium.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1100, height: 780 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.addInitScript(() => {
  window.__hostMessages = [];
  window.__pick = null;
  window.__mockData = {
    schemaVersion: 5,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali', timeZoneId: 'Asia/Tehran' },
    notes: {},
    events: [],
    tasks: [],
    inbox: [],
    meta: { schemaMigrations: [] }
  };
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(window.__mockData, message.handshakeId);
            host.hostModeChanged('full');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'pickFile':
            host.hostEvent({ requestId: message.requestId, ...window.__pick });
            break;
          default:
            if (message.requestId) host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
});

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);
await page.evaluate(() => window.ShavinApp.applyMode('full'));
await page.waitForTimeout(200);

/**
 * A calendar at the documented import cap: 15,000 events, about 4.8 MiB of text.
 * The acceptance criterion is "a 5 MB import leaves the window responsive", so
 * the fixture has to be that size, not a small file that happens to slice.
 */
const largeCalendar = await page.evaluate(() => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shavin//Test//FA', 'X-WR-CALNAME:آزمون بزرگ', 'METHOD:PUBLISH'];
  for (let index = 0; index < 15000; index += 1) {
    const day = String((index % 28) + 1).padStart(2, '0');
    lines.push(
      'BEGIN:VEVENT',
      `UID:bulk-${index}@shavin.test`,
      'DTSTAMP:20261201T080000Z',
      `DTSTART;TZID=Asia/Tehran:202612${day}T090000`,
      'DURATION:PT1H',
      `SUMMARY:رویداد انبوه ${index}`,
      `DESCRIPTION:توضیح رویداد شماره ${index} برای آزمون پاسخ‌گویی`,
      'LOCATION:اتاق جلسات',
      'ATTENDEE:mailto:someone@example.com',
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
});

const snapshot = () => page.evaluate(() => JSON.stringify({
  events: window.ShavinApp.data.events.length,
  tasks: window.ShavinApp.data.tasks.length,
  notes: Object.keys(window.ShavinApp.data.notes).length
}));

const saveCount = () => page.evaluate(() => window.__hostMessages
  .filter((message) => message.action === 'save' && message.reason !== 'migration' && message.reason !== 'startup')
  .length);

const startFrameCounter = () => page.evaluate(() => {
  window.__frames = 0;
  window.__countFrames = true;
  const tick = () => {
    if (!window.__countFrames) return;
    window.__frames += 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

const stopFrameCounter = () => page.evaluate(() => {
  window.__countFrames = false;
  return window.__frames;
});

const largeBytes = Buffer.byteLength(largeCalendar, 'utf8');
assert.ok(largeBytes >= 4.5 * 1024 * 1024, `the fixture is a 5 MB-class import (got ${largeBytes} bytes)`);
assert.ok(largeBytes <= 5 * 1024 * 1024, `the fixture stays inside the documented 5 MB import cap (got ${largeBytes} bytes)`);

const before = await snapshot();

// 0. The same read without slicing, as the baseline: it paints nothing, which
// is exactly the freeze the sliced path removes.  Measured in the page so the
// two numbers come from the same engine and the same file.
const baseline = await page.evaluate(async (content) => {
  const { parseICS } = await import('/js/core/ics.js');
  let counting = true;
  let frames = 0;
  const tick = () => { if (!counting) return; frames += 1; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const started = performance.now();
  const parsed = parseICS(content, { defaultTimeZone: window.ShavinApp.prefs.timeZoneId });
  const ms = performance.now() - started;
  counting = false;
  return { ms, frames, events: parsed.events.length };
}, largeCalendar);
console.log(`one-shot read: ${(largeBytes / 1048576).toFixed(2)} MB in ${baseline.ms.toFixed(0)} ms, ${baseline.frames} frames painted`);
assert.equal(baseline.frames, 0, 'the one-shot read paints no frame at all, which is the freeze being removed');
assert.equal(baseline.events, 15000, 'the baseline really read the whole file');

// 1. The window keeps painting while a large file is read.
await page.evaluate((content) => { window.__pick = { ok: true, name: 'bulk.ics', content }; }, largeCalendar);
await startFrameCounter();
const runsBefore = await page.evaluate(() => window.ShavinApp.chunkedRuns);
await page.evaluate(() => {
  // Not awaited: the test has to observe the window *during* the read.
  window.__importSettled = false;
  window.__readStart = performance.now();
  window.__readMs = null;
  window.ShavinApp.importICS().finally(() => {
    window.__readMs = performance.now() - window.__readStart;
    window.__importSettled = true;
  });
});
await page.waitForSelector('#modalRoot .work-progress', { timeout: 5000 });
const firstProgress = await page.evaluate(() => document.querySelector('#modalRoot .work-progress-value')?.textContent || '');
await page.screenshot({ path: path.join(OUT, 'ADR-018-ics-import-progress.png') });
await page.waitForSelector('#modalRoot .report-box', { timeout: 60000 });
const frames = await stopFrameCounter();
const readMs = await page.evaluate(() => window.__readMs);
const runsAfter = await page.evaluate(() => window.ShavinApp.chunkedRuns);
console.log(`large import: ${(largeBytes / 1048576).toFixed(2)} MB read in ${readMs?.toFixed(0)} ms, ${frames} frames painted`);
assert.ok(frames >= 5, `the page must paint at least 5 frames during the read (got ${frames})`);
assert.ok(readMs > 0, 'the read time was measured');
assert.ok(runsAfter > runsBefore, 'the import must run on the sliced path, not the one-shot parse');
assert.match(firstProgress, /[\d\u06F0-\u06F9]/, 'the progress panel shows a percentage');
assert.equal(await page.evaluate(() => window.__importSettled), true, 'the read finished');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

// 2. Cancelling the read writes nothing.
const beforeCancel = await snapshot();
const savesBeforeCancel = await saveCount();
await page.evaluate(() => {
  window.__importSettled = false;
  window.ShavinApp.importICS().finally(() => { window.__importSettled = true; });
});
await page.waitForSelector('#modalRoot .work-progress', { timeout: 5000 });
await page.locator('#modalRoot .work-progress .modal-actions button').click();
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => window.__importSettled), true, 'a cancel settles the read');
assert.equal(await snapshot(), beforeCancel, 'a cancelled import must not touch the document');
assert.equal(await saveCount(), savesBeforeCancel, 'a cancelled import must not schedule a save');
assert.equal(
  await page.evaluate(() => document.querySelector('#modalRoot .report-box') === null),
  true,
  'a cancelled import never reaches the preview'
);

// 3. A small file keeps the one-shot parse and still imports.
const smallCalendar = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shavin//Test//FA', 'METHOD:PUBLISH',
  'BEGIN:VEVENT', 'UID:small-1@shavin.test', 'DTSTAMP:20261201T080000Z',
  'DTSTART;TZID=Asia/Tehran:20261220T090000', 'DURATION:PT1H', 'SUMMARY:رویداد کوچک',
  'END:VEVENT', 'END:VCALENDAR'
].join('\r\n');
const runsBeforeSmall = await page.evaluate(() => window.ShavinApp.chunkedRuns);
await page.evaluate((content) => { window.__pick = { ok: true, name: 'small.ics', content }; }, smallCalendar);
await page.evaluate(() => window.ShavinApp.importICS());
await page.waitForSelector('#modalRoot .report-box', { timeout: 5000 });
assert.equal(
  await page.evaluate(() => window.ShavinApp.chunkedRuns),
  runsBeforeSmall,
  'a small file must not pay for a sliced run'
);
await page.locator('#modalRoot .modal-card .primary-btn').click();
await page.waitForTimeout(500);
assert.equal(
  await page.evaluate(() => window.ShavinApp.data.events.some((event) => event.uid === 'small-1@shavin.test')),
  true,
  'the small import still writes its event'
);

// 4. The search index is built between slices on a large document.
const searchRuns = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const before = app.chunkedRuns;
  const document = { events: [], tasks: [], notes: {}, inbox: [], trades: [] };
  for (let index = 0; index < 1500; index += 1) {
    document.events.push(window.ShavinCore.normalizeEvent({
      title: `رویداد جست‌وجو ${index}`,
      description: `متن آزمون نمایه ${index}`,
      start: { date: `2026-12-${String((index % 28) + 1).padStart(2, '0')}` }
    }));
  }
  app.data.events = document.events;
  app.invalidate();
  app.setView('search');
  const pending = app.searchModel();
  const pendingFlag = Boolean(pending.pending);
  // The sliced build finishes on its own and repaints.
  for (let waited = 0; waited < 400 && app.searchModel().pending; waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const model = app.searchModel();
  return {
    pendingFlag,
    runs: app.chunkedRuns - before,
    pending: Boolean(model.pending),
    total: model.total,
    results: model.results.length
  };
});
assert.equal(searchRuns.pendingFlag, true, 'the first query reports the indexing state');
assert.ok(searchRuns.runs >= 1, 'the index was built on the sliced path');
assert.equal(searchRuns.pending, false, 'the index finishes without a second query');
assert.ok(searchRuns.total > 0, 'the finished index answers the query');

// 5. The review and the report show their progress state, then their model.
const reviewState = await page.evaluate(async () => {
  const app = window.ShavinApp;
  app.data.tasks = Array.from({ length: 1500 }, (_, index) => window.ShavinCore.normalizeTask({
    title: `کار ${index}`,
    dueDate: '2026-12-10',
    status: index % 3 === 0 ? 'done' : 'todo',
    completedAt: index % 3 === 0 ? '2026-12-19T10:00:00.000Z' : null
  }));
  app.invalidate();
  app.setView('review');
  const progressShown = Boolean(document.querySelector('#reviewProgress'));
  for (let waited = 0; waited < 400 && app.reviewModel().pending; waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const model = app.reviewModel();
  return { progressShown, pending: Boolean(model.pending), sections: Object.keys(model.sections).length };
});
assert.equal(reviewState.progressShown, true, 'the review paints its progress state first');
assert.equal(reviewState.pending, false, 'the review model finishes on its own');
assert.equal(reviewState.sections, 5, 'the finished review still has its five sections');

const reportState = await page.evaluate(async () => {
  const app = window.ShavinApp;
  // The report opens on the current month, so the fixture is dated today.
  app.data.events = Array.from({ length: 1500 }, (_, index) => window.ShavinCore.normalizeEvent({
    title: `رویداد ${index}`,
    start: { date: app.todayISO, time: '09:00' },
    durationMinutes: 60
  }));
  app.invalidate();
  app.setView('reports');
  const progressShown = Boolean(document.querySelector('#reportProgress'));
  for (let waited = 0; waited < 400 && app.reportModel().pending; waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const model = app.reportModel();
  return {
    progressShown,
    pending: Boolean(model.pending),
    events: model.metrics.events.value,
    groups: Object.keys(model.groups).length
  };
});
assert.equal(reportState.progressShown, true, 'the report paints its progress state first');
assert.equal(reportState.pending, false, 'the report model finishes on its own');
assert.ok(reportState.events > 0, 'the finished report counts its events');
assert.equal(reportState.groups, 4, 'the finished report keeps its four groups');

assert.deepEqual(errors, [], `no console error: ${errors.join(' | ')}`);
await browser.close();
console.log(`chunked-import browser OK; frames during read: ${frames}`);
