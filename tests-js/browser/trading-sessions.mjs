// Chromium validation for the trading-session calendar (P6-01 / CAL-07,
// TRD-01): sessions are schedules in their own IANA zone, a non-trading date
// removes only that day from the day timeline, an overnight window is clipped
// at the reference midnight, and the overlay is read-only with no signal text.
// The settings surface adds a non-trading date and the choice survives a
// reload, which is the restart-persistence path the UI owns.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });
const PX_PER_HOUR = 44;

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 860 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

const dates = await page.evaluate(async () => {
  const { addDaysToISO } = await import('/js/core/civil.js');
  const today = window.ShavinApp.todayISO;
  return { today, tomorrow: addDaysToISO(today, 1) };
});

const sessions = await page.evaluate(async (dates) => {
  const app = window.ShavinApp;
  const allDays = [0, 1, 2, 3, 4, 5, 6];
  const seeded = [
    { id: 'nyse', label: 'NYSE', timeZoneId: 'America/New_York', weekdays: allDays, start: '09:30', end: '16:00', enabled: true },
    { id: 'tokyo', label: 'TSE', timeZoneId: 'Asia/Tokyo', weekdays: allDays, start: '09:00', end: '15:00', enabled: true },
    { id: 'crypto', label: 'Crypto desk', timeZoneId: 'America/New_York', weekdays: allDays, start: '18:00', end: '02:00', enabled: true },
    { id: 'closed', label: 'Closed market', timeZoneId: 'America/New_York', weekdays: allDays, start: '10:00', end: '12:00', exceptions: [dates.today], enabled: true },
    { id: 'off', label: 'Disabled desk', timeZoneId: 'UTC', weekdays: allDays, start: '00:00', end: '23:59', enabled: false }
  ];
  app.updatePrefs({ tradingSessions: seeded });
  app.select(dates.today);
  app.setView('day');
  return app.prefs.tradingSessions;
}, dates);

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForFunction(() => document.body.dataset.mode === 'full');
await page.waitForTimeout(400);
assert.equal(await page.locator('#calendarStage .day-view').count(), 1);

const expectedFor = async (date) => page.evaluate(async ({ sessions, date }) => {
  const { projectSessionBands } = await import('/js/core/trading-sessions.js');
  return projectSessionBands({ sessions, date, timeZoneId: window.ShavinApp.prefs.timeZoneId });
}, { sessions, date });

// AC-1 + AC-2: every enabled session is drawn, the disabled one never is, and
// the exception date removes only the session that lists it.  A window that
// crosses the reference midnight is drawn as two clipped bands, one per day.
let expected = await expectedFor(dates.today);
assert.equal(expected.length, 4, 'NYSE is split at midnight, plus Tokyo and the overnight carry-over');
assert.deepEqual(expected.map((band) => band.sessionId).sort(), ['crypto', 'nyse', 'nyse', 'tokyo']);
assert.equal(expected.some((band) => band.sessionId === 'closed'), false, 'the non-trading date closes its session');
assert.equal(expected.some((band) => band.sessionId === 'off'), false, 'a disabled session is never drawn');
assert.equal(expected.filter((band) => band.sessionId === 'nyse').some((band) => band.continuesAfter), true, 'the evening part is clipped at midnight');

let drawn = await page.evaluate(() => [...document.querySelectorAll('.day-col .timeline-session')].map((node) => ({
  session: node.dataset.session,
  top: node.style.top,
  height: node.style.height,
  label: node.querySelector('.session-band-label')?.textContent || '',
  aria: node.getAttribute('aria-label'),
  tag: node.tagName,
  pointerEvents: getComputedStyle(node).pointerEvents
})));
assert.deepEqual(drawn.map((band) => band.session), expected.map((band) => band.sessionId),
  'the bands are drawn in projection order');

// AC-2: the drawn geometry is the projection, so DST/overnight boundaries are
// the selector's, not a second calculation in the view.
expected.forEach((band, index) => {
  const node = drawn[index];
  const top = Number.parseFloat(node.top);
  const height = Number.parseFloat(node.height);
  assert.ok(Math.abs(top - (band.startMinute / 60) * PX_PER_HOUR) < 0.6, `${band.sessionId}: top matches the projected start`);
  assert.ok(Math.abs(height - ((band.endMinute - band.startMinute) / 60) * PX_PER_HOUR) < 0.6, `${band.sessionId}: height matches the projected length`);
  assert.equal(node.tag, 'DIV', 'a session band is a non-interactive schedule overlay');
  assert.equal(node.pointerEvents, 'none', 'the overlay never blocks the events underneath');
  assert.ok(node.label.includes(band.label), `${band.sessionId}: the visible label is present`);
  assert.ok(node.aria.includes(band.timeZoneId), `${band.sessionId}: the zone is announced`);
});
const cryptoBand = expected.find((band) => band.sessionId === 'crypto');
assert.equal(cryptoBand.overnight, true, 'the overnight session is projected from its own zone');

// The legend lists each session drawn for the day once, even when its window is
// clipped at midnight.
const uniqueSessions = [...new Set(expected.map((band) => band.sessionId))];
const legend = await page.evaluate(() => [...document.querySelectorAll('.day-session-legend .session-band-chip')].map((node) => ({
  session: node.dataset.session,
  text: node.textContent
})));
assert.deepEqual(legend.map((chip) => chip.session), uniqueSessions);
assert.equal(legend.some((chip) => chip.text.includes('Closed market')), false, 'a closed session is not listed as open');

// AC-3: the timeline is a schedule view, never a signal or a recommendation.
const stageText = await page.locator('#calendarStage').textContent();
for (const word of ['سیگنال', 'توصیه', 'خرید', 'فروش', 'buy', 'sell', 'signal', 'recommend']) {
  assert.equal(stageText.toLowerCase().includes(word.toLowerCase()), false, `the timeline must not contain "${word}"`);
}
await page.screenshot({ path: path.join(OUT, 'trading-sessions-timeline-fa-dark.png') });

// Selecting the next day restores the session that was closed today.
await page.evaluate((iso) => window.ShavinApp.select(iso), dates.tomorrow);
await page.waitForTimeout(300);
expected = await expectedFor(dates.tomorrow);
assert.equal(expected.length, 5, 'the next day is open again for every session (NYSE still split at midnight)');
assert.ok(expected.some((band) => band.sessionId === 'closed'));
drawn = await page.evaluate(() => [...document.querySelectorAll('.day-col .timeline-session')].map((node) => node.dataset.session));
assert.deepEqual(drawn, expected.map((band) => band.sessionId));
assert.equal(await page.locator('.day-session-legend .session-band-chip').count(), 4);

// AC-4: the settings surface lists the stored non-trading date, adds a new one
// and the choice is written to the document.
await page.locator('#fullSettings').click();
await page.waitForSelector('#settingsPanels');
await selectSettingsSection(page, 'clocks');
await page.waitForTimeout(250);
const chipBefore = await page.evaluate(() => [...document.querySelectorAll('.session-exception-chip')].map((node) => node.dataset.sessionException));
assert.deepEqual(chipBefore, [dates.today], 'the stored non-trading date is shown');

await page.fill('[data-session-exception-input="nyse"]', dates.tomorrow);
await page.click('[data-session-exception-add="nyse"]');
await page.waitForTimeout(900);
const stored = await page.evaluate(() => {
  const raw = localStorage.getItem('shavin.calendar.v3');
  return raw ? JSON.parse(raw).preferences.tradingSessions : null;
});
const nyse = stored.find((item) => item.id === 'nyse');
assert.deepEqual(nyse.exceptions, [dates.tomorrow], 'the added non-trading date is persisted');
assert.equal(stored.find((item) => item.id === 'closed').exceptions[0], dates.today, 'the other session keeps its own date');
await page.screenshot({ path: path.join(OUT, 'trading-sessions-settings-fa-dark.png') });

// Reload: the stored preferences come back without any re-entry.
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp));
await page.waitForTimeout(500);
const afterReload = await page.evaluate(() => window.ShavinApp.prefs.tradingSessions.map((item) => ({ id: item.id, exceptions: item.exceptions || [] })));
assert.deepEqual(afterReload.find((item) => item.id === 'nyse').exceptions, [dates.tomorrow], 'the choice survives a restart');
assert.deepEqual(afterReload.find((item) => item.id === 'closed').exceptions, [dates.today]);

assert.deepEqual(errors, [], `the page logged no error: ${errors.join(' | ')}`);
await browser.close();
console.log(`trading sessions browser test passed (today ${dates.today}, tomorrow ${dates.tomorrow})`);
