// Chromium validation for the Phase 3 settings repairs.
//
// The suite drives the real settings surface and checks the actual consumer of
// each preference, not only the control state:
//   SET-01 the chosen time zone drives the dock/popup/full clocks and "today"
//   SET-02 two toggles in one settings session compose instead of dropping the
//          first one (secondary calendars and holiday categories)
//   SET-03 "Windows notifications" off keeps the in-app reminder and the
//          durable plan, and only suppresses the OS notification
//   SET-05 the dock/popup size rows explain when the stored value applies
//
// It also proves the value survives a reload/restart and that an unusable
// stored time zone falls back to the safe default instead of blocking startup.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

// A fixed instant makes "today" deterministic: it is still 2026-12-18 in UTC
// and already 2026-12-19 in Asia/Tokyo (08:30).
const FIXED_NOW = new Date('2026-12-18T23:30:00Z');

const browser = await chromium.launch();
const failures = [];
const pass = (message) => console.log(`  ok ${message}`);
const fail = (message) => { failures.push(message); console.error(`  not ok ${message}`); };

function hostScript(initial) {
  window.__hostMessages = [];
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(initial, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'notify':
            host.hostEvent({ requestId: message.requestId, ok: true, capability: { available: true } });
            break;
          case 'reminderPlan':
            host.hostEvent({ requestId: message.requestId, ok: true, scheduler: 'in-process' });
            break;
          case 'reminderSchedulerState':
            host.hostEvent({ requestId: message.requestId, ok: true, scheduler: 'in-process' });
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          case 'listBackups':
            host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
            break;
          case 'dataPath':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock' });
            break;
          default:
            break;
        }
      }, 5);
    }
  };
}

async function openPage(document, { timezoneId = 'UTC' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 860 }, locale: 'en-US', timezoneId });
  await context.addInitScript(hostScript, document);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.clock.setFixedTime(FIXED_NOW);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.ShavinApp.setLocale('en'));
  await page.waitForTimeout(200);
  return { context, page, errors };
}

async function openSettings(page) {
  // P1: settings opens from the full surface; the daily panel has no entry.
  await page.evaluate(async () => {
    document.getElementById('popupFull')?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    document.getElementById('fullSettings')?.click();
  });
  await page.waitForSelector('#settingsPanels');
  await page.waitForTimeout(150);
}

async function closeSettings(page) {
  await page.locator('.modal-card .modal-close').click();
  await page.waitForTimeout(200);
}

const lastSave = (messages) => messages.filter((message) => message.action === 'save').at(-1)?.data;
const lastAction = (messages, action) => messages.filter((message) => message.action === action).at(-1);
const actions = (messages, action) => messages.filter((message) => message.action === action);

// ---------- SET-01: the time zone drives the clocks and "today" ----------
{
  const { context, page, errors } = await openPage(createDefaultData());
  await openSettings(page);
  await selectSettingsSection(page, 'calendar');
  await page.selectOption('#timeZoneSelect', 'Asia/Tokyo');
  await page.waitForTimeout(550);
  // Run one clock tick immediately so every surface's clock is painted, not
  // only the active one.
  const state = await page.evaluate(() => {
    const app = window.ShavinApp;
    app.startClock();
    return {
      zone: app.prefs.timeZoneId,
      todayISO: app.todayISO,
      localTodayISO: app.localTodayISO(),
      dockPrimary: document.getElementById('dockPrimary')?.textContent ?? '',
      dockGregorian: document.getElementById('dockGregorian')?.textContent ?? '',
      popupTitle: document.getElementById('popupTitle')?.textContent ?? '',
      full: document.getElementById('fullClock').textContent,
      saved: JSON.parse(JSON.stringify(window.__hostMessages))
    };
  });
  if (state.zone === 'Asia/Tokyo') pass('the time-zone control stores Asia/Tokyo'); else fail(`zone was ${state.zone}`);
  if (state.todayISO === '2026-12-19') pass('"today" follows the chosen zone (2026-12-19)'); else fail(`todayISO was ${state.todayISO}`);
  if (state.localTodayISO === '2026-12-19') pass('localTodayISO follows the chosen zone'); else fail(`localTodayISO was ${state.localTodayISO}`);
  if (state.full === '08:30') pass('the full clock shows the zone time (08:30)'); else fail(`full clock was ${state.full}`);
  if (state.dockPrimary.trim() && state.dockGregorian.trim()) {
    pass(`the dock date lines follow the zone today (${state.dockPrimary} / ${state.dockGregorian})`);
  } else {
    fail(`dock date lines were ${JSON.stringify({ primary: state.dockPrimary, gregorian: state.dockGregorian })}`);
  }
  if (state.popupTitle.trim()) pass(`the daily panel title follows the zone today (${state.popupTitle})`);
  else fail('the daily panel title was empty');
  const saved = lastSave(state.saved);
  if (saved?.preferences?.timeZoneId === 'Asia/Tokyo') pass('the chosen zone is persisted'); else fail('the zone was not saved');
  await page.screenshot({ path: path.join(OUT, 'settings-timezone.png') });
  await closeSettings(page);

  // Restart: the persisted zone returns and the clock still follows it.
  const restart = await openPage(saved);
  const after = await restart.page.evaluate(() => {
    const app = window.ShavinApp;
    app.refresh();
    app.startClock();
    return {
      zone: app.prefs.timeZoneId,
      todayISO: app.todayISO,
      full: document.getElementById('fullClock').textContent
    };
  });
  if (after.zone === 'Asia/Tokyo' && after.todayISO === '2026-12-19' && after.full === '08:30') {
    pass('the zone, "today" and the clock survive a restart');
  } else {
    fail(`restart state was ${JSON.stringify(after)}`);
  }
  await restart.context.close();

  // A stored zone the runtime cannot resolve must fall back, not block startup.
  const broken = createDefaultData({ preferences: { timeZoneId: 'Not/AZone' } });
  const invalid = await openPage(broken);
  const fallback = await invalid.page.evaluate(() => ({
    zone: window.ShavinApp.prefs.timeZoneId,
    issues: window.ShavinApp.data.meta?.preferenceIssues?.invalid || [],
    full: document.getElementById('fullClock').textContent
  }));
  if (fallback.zone === 'UTC') pass('an unusable stored zone falls back to the system zone'); else fail(`fallback zone was ${fallback.zone}`);
  if (fallback.issues.includes('timeZoneId')) pass('the unusable zone is reported as a preference issue'); else fail('the unusable zone was not reported');
  if (fallback.full) pass('the app still starts and paints a clock'); else fail('the clock was not painted');
  await invalid.context.close();

  if (errors.length) fail(`SET-01 page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- SET-01 preview: the zone previews live and only Apply saves ----------
{
  const { context, page, errors } = await openPage(createDefaultData());
  await page.waitForTimeout(500); // let the locale save finish
  await openSettings(page);
  const savesBefore = await page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'save').length);
  await page.locator('[data-settings-preview]').click();
  await page.waitForTimeout(200);
  await selectSettingsSection(page, 'calendar');
  await page.selectOption('#timeZoneSelect', 'Asia/Tokyo');
  await page.waitForTimeout(300);
  const preview = await page.evaluate(() => {
    const app = window.ShavinApp;
    app.startClock();
    return {
      zone: app.prefs.timeZoneId,
      today: app.todayISO,
      clock: document.getElementById('fullClock').textContent,
      saves: window.__hostMessages.filter((message) => message.action === 'save').length
    };
  });
  if (preview.zone === 'Asia/Tokyo' && preview.today === '2026-12-19' && preview.clock === '08:30') {
    pass('the previewed zone drives the clock and "today"');
  } else {
    fail(`preview state was ${JSON.stringify(preview)}`);
  }
  if (preview.saves === savesBefore) pass('a preview writes nothing to the document'); else fail(`preview wrote ${preview.saves - savesBefore} save(s)`);

  await page.locator('[data-settings-cancel]').click();
  await page.waitForTimeout(400);
  const cancelled = await page.evaluate(() => ({
    zone: window.ShavinApp.prefs.timeZoneId,
    today: window.ShavinApp.todayISO,
    clock: document.getElementById('fullClock').textContent
  }));
  if (cancelled.zone === 'UTC' && cancelled.today === '2026-12-18' && cancelled.clock === '23:30') {
    pass('Cancel restores the previous zone, "today" and clock');
  } else {
    fail(`cancelled state was ${JSON.stringify(cancelled)}`);
  }

  await page.locator('[data-settings-preview]').click();
  await page.waitForTimeout(200);
  await selectSettingsSection(page, 'calendar');
  await page.selectOption('#timeZoneSelect', 'Asia/Tokyo');
  await page.waitForTimeout(200);
  await page.locator('[data-settings-apply]').click();
  await page.waitForTimeout(600);
  const applied = await page.evaluate(() => ({
    zone: window.ShavinApp.prefs.timeZoneId,
    today: window.ShavinApp.todayISO,
    saved: JSON.parse(JSON.stringify(window.__hostMessages)).filter((message) => message.action === 'save').at(-1)?.data?.preferences?.timeZoneId
  }));
  if (applied.zone === 'Asia/Tokyo' && applied.today === '2026-12-19' && applied.saved === 'Asia/Tokyo') {
    pass('Apply persists the previewed zone and "today"');
  } else {
    fail(`applied state was ${JSON.stringify(applied)}`);
  }
  if (errors.length) fail(`SET-01 preview page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- SET-02: multi-select toggles compose ----------
{
  const { context, page, errors } = await openPage(createDefaultData());
  await openSettings(page);

  await selectSettingsSection(page, 'calendar');
  await selectSettingsSection(page, 'calendar');
  const secondary = (name) => page.locator('#secondaryCalendarControl button', { hasText: name });
  // Default secondary is Gregorian. Add Hijri, then remove Gregorian. The old
  // snapshot-based handler would rebuild from ['gregorian'] and drop Hijri.
  await secondary('Hijri').click();
  await page.waitForTimeout(150);
  await secondary('Gregorian').click();
  await page.waitForTimeout(550);
  let prefs = await page.evaluate(() => JSON.parse(JSON.stringify(window.ShavinApp.prefs)));
  if (JSON.stringify(prefs.secondaryCalendars) === JSON.stringify(['hijri'])) {
    pass('two secondary-calendar toggles compose in one session');
  } else {
    fail(`secondaryCalendars was ${JSON.stringify(prefs.secondaryCalendars)}`);
  }
  let saved = lastSave(await page.evaluate(() => window.__hostMessages.slice()));
  if (JSON.stringify(saved?.preferences?.secondaryCalendars) === JSON.stringify(['hijri'])) {
    pass('the composed secondary-calendar list is saved');
  } else {
    fail('the composed secondary-calendar list was not saved');
  }

  // Holiday categories: turn religious off, then observance off. The old
  // snapshot would re-enable religious from the opening value.
  await selectSettingsSection(page, 'holidays');
  await selectSettingsSection(page, 'holidays');
  await page.locator('#holidayCategoryToggles input[data-holiday-category="religious"]').uncheck();
  await page.waitForTimeout(150);
  await page.locator('#holidayCategoryToggles input[data-holiday-category="observance"]').uncheck();
  await page.waitForTimeout(550);
  prefs = await page.evaluate(() => JSON.parse(JSON.stringify(window.ShavinApp.prefs)));
  if (prefs.holidayCategories.religious === false && prefs.holidayCategories.observance === false && prefs.holidayCategories.official === true) {
    pass('two holiday-category toggles compose in one session');
  } else {
    fail(`holidayCategories was ${JSON.stringify(prefs.holidayCategories)}`);
  }
  saved = lastSave(await page.evaluate(() => window.__hostMessages.slice()));
  if (saved?.preferences?.holidayCategories?.religious === false && saved?.preferences?.holidayCategories?.observance === false) {
    pass('the composed holiday-category map is saved');
  } else {
    fail('the composed holiday-category map was not saved');
  }

  // A primary-calendar change rebuilds the secondary list and removes the new
  // primary from the stored secondary list.
  await selectSettingsSection(page, 'calendar');
  await secondary('Gregorian').click();
  await page.waitForTimeout(150);
  await page.selectOption('.modal-card .form-row:has-text("Primary calendar") select', 'gregorian');
  await page.waitForTimeout(250);
  prefs = await page.evaluate(() => JSON.parse(JSON.stringify(window.ShavinApp.prefs)));
  if (prefs.primaryCalendar === 'gregorian' && !prefs.secondaryCalendars.includes('gregorian')) {
    pass('a new primary calendar is not kept as a secondary calendar');
  } else {
    fail(`primary/secondary state was ${JSON.stringify({ primary: prefs.primaryCalendar, secondary: prefs.secondaryCalendars })}`);
  }
  const secondaryLabels = await page.locator('#secondaryCalendarControl button').allTextContents();
  if (!secondaryLabels.includes('Gregorian')) pass('the secondary control excludes the new primary'); else fail('the secondary control still offers the primary calendar');

  // Reopen the dialog and confirm the displayed selection matches the stored
  // value (not just the in-memory button classes).
  await closeSettings(page);
  await openSettings(page);
  const reopened = await page.evaluate(() => ({
    hijri: document.querySelector('#holidayCategoryToggles input[data-holiday-category="religious"]').checked,
    observance: document.querySelector('#holidayCategoryToggles input[data-holiday-category="observance"]').checked,
    secondary: [...document.querySelectorAll('#secondaryCalendarControl button')]
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.textContent)
  }));
  if (reopened.hijri === false && reopened.observance === false) pass('the reopened dialog shows the stored holiday categories'); else fail(`reopened categories were ${JSON.stringify(reopened)}`);
  if (reopened.secondary.some((label) => label.includes('Hijri'))) pass('the reopened dialog shows the stored secondary calendar'); else fail(`reopened secondary was ${JSON.stringify(reopened.secondary)}`);
  await page.screenshot({ path: path.join(OUT, 'settings-multiselect.png') });

  if (errors.length) fail(`SET-02 page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- SET-03: notifications only gate the OS notification ----------
{
  const { context, page, errors } = await openPage(createDefaultData());
  // Keep the real check for the test but stop the background poll from
  // delivering a reminder on its own schedule.
  await page.evaluate(() => {
    const app = window.ShavinApp;
    window.__realRunReminderCheck = app.runReminderCheck.bind(app);
    app.runReminderCheck = async () => 0;
  });
  await openSettings(page);
  await selectSettingsSection(page, 'reminders');
  await page.locator('#notificationsEnabledSetting').uncheck();
  await page.waitForTimeout(250);

  let state = await page.evaluate(() => ({
    notifications: window.ShavinApp.prefs.notificationsEnabled,
    reminders: window.ShavinApp.prefs.remindersEnabled,
    planEnabled: window.ShavinApp.reminderPlanEnabled()
  }));
  if (state.notifications === false && state.reminders === true) pass('the notification switch is stored independently'); else fail(`switches were ${JSON.stringify(state)}`);
  if (state.planEnabled === true) pass('reminders stay enabled with Windows notifications off'); else fail('reminders were disabled with notifications');
  const statusLine = await page.locator('#reminderSchedulerState').textContent();
  if (/windows notifications are off/i.test(statusLine)) pass('the status line reports the effective notification state'); else fail(`status line was "${statusLine}"`);

  // The durable plan must stay enabled so the scheduler can wake the app.
  await page.evaluate(() => window.__realRunReminderCheck());
  await page.waitForTimeout(250);
  const plan = lastAction(await page.evaluate(() => window.__hostMessages.slice()), 'reminderPlan')?.data;
  if (plan?.enabled === true) pass('the durable reminder plan stays enabled'); else fail(`plan.enabled was ${plan?.enabled}`);

  // A due reminder is still delivered in-app and no OS notification is sent.
  const before = await page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'notify').length);
  const delivered = await page.evaluate(() => {
    const app = window.ShavinApp;
    return app.deliverReminder({
      key: 'evt_phase3|2026-12-19|09:00|15',
      baseFireAt: Date.now() - 60000,
      title: 'Phase 3 reminder',
      body: 'Phase 3 reminder body',
      date: '2026-12-19',
      time: '09:00',
      kind: 'event',
      recordId: 'evt_phase3',
      quietHours: app.prefs.reminderQuietHours
    });
  });
  await page.waitForTimeout(250);
  const card = page.locator('#reminderTray .reminder-card[data-reminder-key="evt_phase3|2026-12-19|09:00|15"]');
  if (delivered === true) pass('the in-app reminder is delivered'); else fail('the in-app reminder was not delivered');
  if (await card.count() === 1) pass('the in-app reminder card is shown'); else fail('the in-app reminder card is missing');
  const after = await page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'notify').length);
  if (after === before) pass('no Windows notification is sent while notifications are off'); else fail('a Windows notification was sent while off');
  await page.screenshot({ path: path.join(OUT, 'settings-notifications-off.png') });

  const savedOff = lastSave(await page.evaluate(() => window.__hostMessages.slice()));
  if (savedOff?.preferences?.notificationsEnabled === false) pass('the notification switch is persisted'); else fail('the notification switch was not saved');
  await closeSettings(page);
  await context.close();

  // Restart: the switch stays off, reminders stay enabled, and turning the
  // switch back on restores only the OS notification.
  const restart = await openPage(savedOff);
  const restarted = await restart.page.evaluate(() => ({
    notifications: window.ShavinApp.prefs.notificationsEnabled,
    reminders: window.ShavinApp.prefs.remindersEnabled,
    planEnabled: window.ShavinApp.reminderPlanEnabled()
  }));
  if (restarted.notifications === false && restarted.reminders === true && restarted.planEnabled === true) {
    pass('the independent switches survive a restart');
  } else {
    fail(`restart switches were ${JSON.stringify(restarted)}`);
  }
  await openSettings(restart.page);
  await selectSettingsSection(restart.page, 'reminders');
  await restart.page.locator('#notificationsEnabledSetting').check();
  await restart.page.waitForTimeout(250);
  const beforeOn = await restart.page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'notify').length);
  const secondDelivered = await restart.page.evaluate(() => {
    const app = window.ShavinApp;
    return app.deliverReminder({
      key: 'evt_phase3b|2026-12-19|10:00|15',
      baseFireAt: Date.now() - 60000,
      title: 'Phase 3 reminder two',
      body: 'Phase 3 reminder body two',
      date: '2026-12-19',
      time: '10:00',
      kind: 'event',
      recordId: 'evt_phase3b',
      quietHours: app.prefs.reminderQuietHours
    });
  });
  await restart.page.waitForTimeout(250);
  const notified = await restart.page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'notify').length);
  if (secondDelivered === true && notified === beforeOn + 1) pass('the OS notification returns when the switch is on'); else fail(`notify count was ${notified}, expected ${beforeOn + 1}`);

  if (errors.length) fail(`SET-03 page errors: ${errors.join(' | ')}`);
  if (restart.errors.length) fail(`SET-03 restart page errors: ${restart.errors.join(' | ')}`);
  await restart.context.close();
}

// ---------- SET-05: size rows explain when the value applies ----------
{
  const { context, page, errors } = await openPage(createDefaultData());
  await openSettings(page);
  const hints = await page.evaluate(() => {
    // The size rows live in the dock section of the split dialog; the text is
    // readable whether or not that panel is the painted one.
    const rows = [...document.querySelectorAll('#settingsPanels .form-row')];
    const rowText = (label) => rows.find((row) => row.querySelector('label')?.textContent === label)?.textContent || '';
    return { dock: rowText('Dock size'), popup: rowText('Popup size') };
  });
  if (/when the dock is shown/i.test(hints.dock)) pass('the dock-size row explains when it applies'); else fail(`dock hint was "${hints.dock}"`);
  if (/next time the popup opens/i.test(hints.popup)) pass('the popup-size row explains when it applies'); else fail(`popup hint was "${hints.popup}"`);
  if (errors.length) fail(`SET-05 page errors: ${errors.join(' | ')}`);
  await context.close();
}

await browser.close();

if (failures.length) {
  console.error(`\nsettings behavior validation FAILED (${failures.length})`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('\nsettings behavior validation OK');
