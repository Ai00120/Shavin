// Chromium validation for the active-surface render gate (P8-06 / PERF-01,
// R-11): a repaint renders exactly the surface that is on screen, a hidden
// surface is not rebuilt, and each surface is correct and fresh the moment it
// becomes active. The dataset is the deterministic 500-event synthetic document
// from scripts/perf-dataset.mjs; no real data is involved.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { buildDocument } from '../../scripts/perf-dataset.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const document = buildDocument({ events: 500, tasks: 120, notes: 60 });
const expectedEvents = document.events.length;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'fa-IR' });
await context.addInitScript((json) => {
  localStorage.setItem('shavin.calendar.v3', json);
}, JSON.stringify(document));
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(300);

assert.equal(await page.evaluate(() => window.ShavinApp.data.events.length), expectedEvents,
  'the synthetic dataset reached the page');

// Count every surface render, whatever the mode.
await page.evaluate(() => {
  const app = window.ShavinApp;
  app.__counts = { dock: 0, popup: 0, full: 0 };
  for (const surface of ['renderDock', 'renderPopup', 'renderFull']) {
    const original = app[surface].bind(app);
    const key = surface.replace('render', '').toLowerCase();
    app[surface] = (...rest) => {
      app.__counts[key] += 1;
      return original(...rest);
    };
  }
});
const resetCounts = () => page.evaluate(() => { window.ShavinApp.__counts = { dock: 0, popup: 0, full: 0 }; });
const counts = () => page.evaluate(() => ({ ...window.ShavinApp.__counts }));
const refreshTimes = (times = 5) => page.evaluate((runs) => {
  const samples = [];
  for (let run = 0; run < runs; run += 1) {
    const startedAt = performance.now();
    window.ShavinApp.refresh();
    samples.push(performance.now() - startedAt);
  }
  return samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
}, times);

// ---- dock mode: the popup and the full surface are hidden and untouched ----
await page.evaluate(() => window.ShavinBridge.mode('dock'));
await resetCounts();
// Measure only what renderPopup owns (summary, event list, note value).  The
// whole popupView tree also contains body-level chrome (save-state and
// storage banners) that a dock repaint legitimately repaints.
const popupTreeOf = () => page.evaluate(() => [
  document.getElementById('popupSummary')?.innerHTML ?? '',
  document.getElementById('popupEvents')?.innerHTML ?? '',
  document.getElementById('popupNote')?.value ?? ''
].join('\n---\n'));
const popupTreeBefore = await popupTreeOf();
const dockRefreshMs = await refreshTimes();
const dockCounts = await counts();
assert.deepEqual(dockCounts, { dock: 5, popup: 0, full: 0 },
  `a dock repaint must not render a hidden surface (got ${JSON.stringify(dockCounts)})`);
const popupTreeAfter = await popupTreeOf();
assert.equal(popupTreeAfter, popupTreeBefore, 'a dock repaint leaves the hidden popup tree alone');

// ---- popup mode: only the popup is repainted, and it is complete ----
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await resetCounts();
const popupRefreshMs = await refreshTimes();
const popupCounts = await counts();
assert.deepEqual(popupCounts, { dock: 0, popup: 5, full: 0 },
  `a popup repaint must not render a hidden surface (got ${JSON.stringify(popupCounts)})`);
const popupState = await page.evaluate(() => ({
  cells: document.querySelectorAll('#popupGrid .day').length,
  title: document.getElementById('popupTitle').textContent,
  expected: window.ShavinApp.formatDate(window.ShavinApp.todayISO),
  summary: document.getElementById('popupSummary').textContent.trim().length,
  visible: !document.getElementById('popupView').classList.contains('hidden'),
  dockHidden: document.getElementById('dockView').classList.contains('hidden')
}));
assert.equal(popupState.cells, 0, 'the daily panel paints no calendar cells');
assert.equal(popupState.title, popupState.expected, 'the popup title follows today');
assert.ok(popupState.summary > 0, 'the popup summary is still rendered');
assert.ok(popupState.visible && popupState.dockHidden, 'only the popup surface is visible');

// ---- full mode: only the full surface is repainted ----
await page.evaluate(() => window.ShavinBridge.mode('full'));
await resetCounts();
const fullRefreshMs = await refreshTimes();
const fullCounts = await counts();
assert.deepEqual(fullCounts, { dock: 0, popup: 0, full: 5 },
  `a full repaint must not render a hidden surface (got ${JSON.stringify(fullCounts)})`);
assert.equal(await page.evaluate(() => document.querySelectorAll('#calendarStage .day').length), 42,
  'the full month view still renders its grid');

// ---- freshness: a hidden surface is rendered the moment it becomes active ----
const nextISO = await page.evaluate(() => {
  const app = window.ShavinApp;
  const target = app.dateParts(app.selectedISO);
  void target;
  const moved = new Date(`${app.selectedISO}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + 3);
  app.select(moved.toISOString().slice(0, 10));
  return app.selectedISO;
});
await page.evaluate(() => window.ShavinBridge.mode('popup'));
const popupAfterSelect = await page.evaluate(() => ({
  title: document.getElementById('popupTitle').textContent,
  expected: window.ShavinApp.formatDate(window.ShavinApp.todayISO),
  selected: document.querySelectorAll('#popupGrid .day.selected').length
}));
assert.equal(popupAfterSelect.title, popupAfterSelect.expected,
  'opening the popup renders today even though another day was selected while it was hidden');
assert.equal(popupAfterSelect.selected, 0, 'the daily panel marks no selected day cell');
assert.equal(await page.evaluate(() => window.ShavinApp.selectedISO), nextISO,
  'the full surface selection itself is unchanged by opening the daily panel');

// ---- shared chrome is not a surface: the focus ring follows every mode ----
await page.evaluate(() => {
  const app = window.ShavinApp;
  app.data.focus.active = { state: 'paused', startedAt: new Date().toISOString(), accumulatedMs: 0 };
  app.refresh();
});
assert.equal(await page.evaluate(() => document.body.dataset.focus), 'paused',
  'the body-level focus ring is updated while the dock is hidden');
const dockLabel = await page.evaluate(() => document.getElementById('dockBtn').getAttribute('aria-label'));
assert.ok(dockLabel.includes('·'), 'the dock button still carries the focus state in its accessible name');
await page.evaluate(() => {
  window.ShavinApp.data.focus.active = null;
  window.ShavinApp.refresh();
});
assert.equal(await page.evaluate(() => document.body.dataset.focus), 'idle');

// ---- back to the dock: the orb is repainted, the others are not ----
await page.evaluate(() => window.ShavinBridge.mode('dock'));
await resetCounts();
await refreshTimes(3);
assert.deepEqual(await counts(), { dock: 3, popup: 0, full: 0 }, 'returning to the dock renders only the dock');
assert.ok(await page.evaluate(() => document.getElementById('dockPrimary').textContent.trim().length > 0),
  'the dock circle still shows its primary date line');

// ---- the narrowed single-day index still finds every spanning occurrence ----
// PERF-01: a one-day question now builds a window as wide as the longest
// occurrence instead of a fixed 370 days. A multi-day recurring event and a
// multi-day single event that started earlier must both still be listed, and
// the day's list must match a full 370-day expansion.
const expansionCheck = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const rec = await import('/js/core/recurrence.js');
  const today = app.todayISO;
  const addDays = (iso, n) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const original = app.data.events;
  app.data.events = [...original,
    window.ShavinCore.normalizeEvent({
      id: 'evt_perf_span_recurring', title: 'synthetic multi-day weekly',
      start: { date: addDays(today, -2), time: '09:00', tz: 'UTC' },
      durationMinutes: 5 * 1440, recurrence: { freq: 'WEEKLY', interval: 1 }
    }),
    window.ShavinCore.normalizeEvent({
      id: 'evt_perf_span_single', title: 'synthetic multi-day single',
      start: { date: addDays(today, -3), time: '09:00', tz: 'UTC' },
      durationMinutes: 10 * 1440
    })
  ];
  app.invalidate();
  const todayItems = app.eventsForDate(today);
  const coversToday = (occurrence) => occurrence.date <= today
    && (occurrence.endDate || occurrence.date) >= today;
  const key = (eventId, date) => `${eventId}@${date}`;
  const actual = todayItems.filter((item) => coversToday(item.occurrence))
    .map((item) => key(item.event.id, item.occurrence.date)).sort();
  const expected = [];
  for (const event of app.data.events) {
    if (event.status === 'cancelled') continue;
    for (const occurrence of rec.expandOccurrences(event, addDays(today, -370), addDays(today, 2))) {
      if (coversToday(occurrence)) expected.push(key(event.id, occurrence.date));
    }
  }
  expected.sort();
  const hasRecurring = todayItems.some((item) => item.event.id === 'evt_perf_span_recurring');
  const hasSingle = todayItems.some((item) => item.event.id === 'evt_perf_span_single');
  app.data.events = original;
  app.invalidate();
  return { actual, expected, hasRecurring, hasSingle };
});
assert.deepEqual(expansionCheck.actual, expansionCheck.expected,
  'the narrowed single-day index still returns every occurrence that overlaps the day');
assert.ok(expansionCheck.hasRecurring && expansionCheck.hasSingle,
  'a multi-day recurring and a multi-day single event that span today are both listed');

// A generous ceiling catches a pathological regression without making the
// suite flaky; the exact before/after numbers come from scripts/perf-profile.mjs.
assert.ok(dockRefreshMs < 250, `a dock repaint of 500 events took ${dockRefreshMs.toFixed(1)} ms`);

console.log(`dock refresh ${dockRefreshMs.toFixed(1)} ms, popup refresh ${popupRefreshMs.toFixed(1)} ms, full refresh ${fullRefreshMs.toFixed(1)} ms (500 events)`);
assert.deepEqual(errors, [], `the page reported no error: ${errors.join(' | ')}`);

await browser.close();
console.log('perf-profile (render gating): PASS');
