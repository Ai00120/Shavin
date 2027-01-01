// Chromium validation for companion clocks and trading sessions (P3-03): the
// dashboard renders each enabled IANA zone with its label, local wall clock and
// offset; a session shows its local hours and open/closed state; and a zone can
// be switched off and on from settings without losing its label.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: 'fa-IR' });
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(err.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

const zones = [
  { id: 'Europe/Amsterdam', label: 'آمستردام', enabled: true },
  { id: 'Asia/Tehran', label: '', enabled: true },
  { id: 'America/New_York', label: 'نیویورک', enabled: true }
];
const sessions = [
  {
    id: 'nyse', label: 'NYSE', timeZoneId: 'America/New_York',
    weekdays: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '23:59', enabled: true
  }
];

await page.evaluate(({ zones, sessions }) => {
  window.ShavinApp.updatePrefs({ companionZones: zones, tradingSessions: sessions });
  window.ShavinBridge.mode('full');
}, { zones, sessions });
await page.waitForFunction(() => document.body.dataset.mode === 'full');
await page.waitForTimeout(500);

// AC-1 + AC-2: three zones, IANA labels, local clocks and offsets.
const clockSnapshot = await page.evaluate(() => [...document.querySelectorAll('#companionClocks .companion-clock')].map((el) => ({
  zone: el.dataset.zone,
  label: el.querySelector('.companion-label')?.textContent,
  time: el.querySelector('.companion-time')?.textContent,
  meta: el.querySelector('.companion-meta')?.textContent,
  title: el.getAttribute('title')
})));
assert.deepEqual(clockSnapshot.map((clock) => clock.zone), ['Europe/Amsterdam', 'Asia/Tehran', 'America/New_York']);
assert.deepEqual(clockSnapshot.map((clock) => clock.label), ['آمستردام', 'Asia/Tehran', 'نیویورک']);
const TIME_PATTERN = /[\d۰-۹]{1,2}:[\d۰-۹]{2}/;
for (const clock of clockSnapshot) {
  assert.match(clock.time, TIME_PATTERN, `${clock.zone}: local time is rendered`);
  assert.match(clock.meta, /UTC[+-]\d{2}:\d{2}/, `${clock.zone}: offset is rendered from Intl`);
  assert.ok(clock.title.includes(clock.zone), `${clock.zone}: the IANA id stays visible`);
}

// AC-3: the session card matches the computed local state and shows its hours.
const sessionSnapshot = await page.evaluate(async (sessions) => {
  const { sessionStateAt } = await import('/js/core/timezone.js');
  const el = document.querySelector('#sessionList .session-item');
  return {
    rendered: el?.dataset.state,
    computed: sessionStateAt(new Date(), sessions[0]).open ? 'open' : 'closed',
    meta: el?.querySelector('.session-meta')?.textContent,
    label: el?.querySelector('.session-label')?.textContent,
    next: el?.querySelector('.session-next')?.textContent || ''
  };
}, sessions);
assert.equal(sessionSnapshot.rendered, sessionSnapshot.computed, 'the open/closed badge matches sessionStateAt');
assert.ok(sessionSnapshot.meta.includes('America/New_York'), 'the session zone is explicit');
assert.match(sessionSnapshot.meta, TIME_PATTERN, 'the local start time is shown');
assert.equal(sessionSnapshot.label, 'NYSE');

await page.screenshot({ path: path.join(OUT, 'companion-clocks-fa-dark.png') });

// AC-2: the settings surface lists each zone with a toggle and label.
await page.locator('#fullSettings').click();
await page.waitForSelector('#settingsPanels');
await selectSettingsSection(page, 'clocks');
await page.waitForTimeout(200);
const settingsSnapshot = await page.evaluate(() => ({
  rows: [...document.querySelectorAll('.zone-row')].map((row) => ({
    zone: row.dataset.zone,
    label: row.querySelector('.zone-label')?.value,
    checked: row.querySelector('input[type="checkbox"]')?.checked
  })),
  sessionEditors: document.querySelectorAll('.session-editor').length,
  dayButtons: document.querySelectorAll('.session-editor .weekday-toggle').length
}));
assert.deepEqual(settingsSnapshot.rows.map((row) => row.zone), ['Europe/Amsterdam', 'Asia/Tehran', 'America/New_York']);
assert.equal(settingsSnapshot.rows[0].label, 'آمستردام');
assert.equal(settingsSnapshot.rows[0].checked, true);
assert.equal(settingsSnapshot.sessionEditors, 1);
assert.equal(settingsSnapshot.dayButtons, 7, 'all seven working-day toggles are editable');
await page.screenshot({ path: path.join(OUT, 'companion-settings-fa-dark.png') });

// AC-2: switch Amsterdam off, confirm it disappears and the choice is persisted.
await page.locator('[data-zone-toggle="Europe/Amsterdam"]').uncheck();
await page.waitForTimeout(800);
assert.equal(await page.locator('#companionClocks .companion-clock[data-zone="Europe/Amsterdam"]').count(), 0,
  'a disabled zone is removed from the dashboard');
let stored = await page.evaluate(() => {
  const raw = localStorage.getItem('shavin.calendar.v3');
  return raw ? JSON.parse(raw).preferences.companionZones : null;
});
assert.equal(stored.find((zone) => zone.id === 'Europe/Amsterdam').enabled, false, 'the toggle is saved');
assert.equal(stored.find((zone) => zone.id === 'Europe/Amsterdam').label, 'آمستردام', 'the label survives a toggle');

// Switch it back on: the label and clock return.
await page.locator('[data-zone-toggle="Europe/Amsterdam"]').check();
await page.waitForTimeout(800);
assert.equal(await page.locator('#companionClocks .companion-clock[data-zone="Europe/Amsterdam"]').count(), 1,
  're-enabling the zone restores its clock');
const restored = await page.evaluate(() => document.querySelector('#companionClocks .companion-clock[data-zone="Europe/Amsterdam"] .companion-label').textContent);
assert.equal(restored, 'آمستردام');

await page.locator('#modalRoot .modal-close').click();
await page.waitForTimeout(300);

// The session editor accepts a new session without losing the existing one.
await page.locator('#fullSettings').click();
await page.waitForSelector('#settingsPanels');
await selectSettingsSection(page, 'clocks');
await page.getByRole('button', { name: 'افزودن جلسه' }).click();
await page.waitForTimeout(600);
const sessionCount = await page.evaluate(() => window.ShavinApp.data.preferences.tradingSessions.length);
assert.equal(sessionCount, 2, 'the add-session action stores a second session');
await page.locator('#modalRoot .modal-close').click();

assert.deepEqual(errors, [], 'the page must not log console errors');
await browser.close();
console.log('companion clocks: display, labels, offsets, session state, zone toggle and persistence OK');
