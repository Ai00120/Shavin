// Settings label cleanup in Chromium.
//
// Every check row used to render the row label and the checkbox text from the
// same i18n key. The row now has one wrapping label and an optional hint that
// is linked through aria-describedby. The same check runs in Persian and in
// English, so a missing or stale translation fails here too.
import { chromium } from 'playwright';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { STRINGS } from '../../src/ShavinCalendar.App/Web/js/core/i18n.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const CHECK_ROW_HINTS = {
  hoverOpen: 'hoverOpenHint',
  pinStickySetting: 'pinStickyHint',
  weekNumbers: 'weekNumbersHint',
  reducedMotion: 'reducedMotionHint',
  showHolidays: 'showHolidaysHint',
  remindersEnabled: 'remindersEnabledHint',
  notifications: 'notificationsHint',
  reminderQuietEnabled: 'reminderQuietEnabledHint',
  startup: 'startupHint',
  quickCaptureHotkeyEnabled: 'quickCaptureEnabledHint'
};

const browser = await chromium.launch();
const failures = [];
const pass = (message) => console.log(`  ok ${message}`);
const fail = (message) => { failures.push(message); console.error(`  not ok ${message}`); };

function hostScript(initial) {
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(initial, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'close':
            host.hostModeChanged('dock');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          case 'listBackups':
            host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
            break;
          case 'backupHealth':
            host.hostEvent({ requestId: message.requestId, ok: true, health: { state: 'ok' } });
            break;
          case 'dataPath':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock' });
            break;
          default:
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
}

const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'fa-IR' });
await context.addInitScript(hostScript, createDefaultData());
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
await page.waitForTimeout(350);
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForFunction(() => document.body.dataset.mode === 'full');
await page.evaluate(() => document.getElementById('fullSettings').click());
await page.waitForSelector('#appearanceSection');
await page.waitForTimeout(150);

async function checkLocale(locale) {
  const strings = STRINGS[locale];
  const rows = await page.evaluate(() => [...document.querySelectorAll('.modal-card .form-row')]
    .filter((row) => row.querySelector('.check-row'))
    .map((row) => {
      const check = row.querySelector('.check-row');
      const input = check.querySelector('input[type="checkbox"]');
      const hint = row.querySelector('.hint');
      return {
        labels: [...row.querySelectorAll('label, .form-label')].map((label) => label.textContent.trim()),
        checkText: check.textContent.trim(),
        spans: [...check.querySelectorAll('span')].map((span) => span.textContent.trim()),
        hint: hint?.textContent.trim() || '',
        hintId: hint?.id || '',
        describedBy: input?.getAttribute('aria-describedby') || ''
      };
    }));

  for (const [key, hintKey] of Object.entries(CHECK_ROW_HINTS)) {
    const expected = strings[key];
    const expectedHint = strings[hintKey];
    const row = rows.find((item) => item.checkText === expected);
    if (!row) {
      fail(`${locale}.${key}: no check row with the expected label`);
      continue;
    }
    if (row.labels.length === 1) pass(`${locale}.${key}: one label`);
    else fail(`${locale}.${key}: ${row.labels.length} labels (${row.labels.join(' | ')})`);
    if (row.spans.length === 1 && row.spans[0] === expected) pass(`${locale}.${key}: the checkbox text is the label`);
    else fail(`${locale}.${key}: checkbox text ${row.spans.join(' | ')} does not match ${expected}`);
    if (row.hint === expectedHint) pass(`${locale}.${key}: hint is ${hintKey}`);
    else fail(`${locale}.${key}: hint was ${row.hint || '(none)'}, expected ${expectedHint}`);
    if (row.hintId && row.describedBy.split(/\s+/).includes(row.hintId)) pass(`${locale}.${key}: hint is described by the checkbox`);
    else fail(`${locale}.${key}: hint is not linked with aria-describedby`);
  }

  for (const row of rows) {
    if (row.labels.length > 1 || row.labels[0] !== row.checkText) {
      fail(`${locale}: a check row repeats its label (${row.labels.join(' | ')})`);
    }
  }
}

await checkLocale('fa');

// The language buttons rebuild the dialog; the English labels must satisfy the
// same contract and the control ids must survive the re-render.
await page.locator('.modal-card button', { hasText: 'English' }).click();
await page.waitForSelector('#appearanceSection');
await page.waitForFunction(() => document.documentElement.dir === 'ltr');
await page.waitForTimeout(150);
await checkLocale('en');
const ids = await page.evaluate(() => [...document.querySelectorAll('.modal-card [id]')].map((element) => element.id));
for (const id of ['timeZoneSelect', 'remindersEnabledSetting', 'notificationsEnabledSetting',
  'reminderQuietEnabled', 'hotkeyEnabled', 'accentColor', 'fontFamilySelect',
  'popupSizeSelect', 'windowOpacitySelect']) {
  if (ids.includes(id)) pass(`the ${id} control keeps its id after the locale switch`);
  else fail(`the ${id} control lost its id after the locale switch`);
}

if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
await context.close();
await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} settings label failure(s)`);
  process.exit(1);
}
console.log('\nsettings labels passed');
