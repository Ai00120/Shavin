// Chromium validation for backup health (P8-03 / AC-4): the settings surface
// shows the latest successful backup, the verification state, the health state
// and the last error, repaints when the host publishes a new snapshot, and never
// turns host text into markup.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const failures = [];

function documentWithRecords() {
  const document = createDefaultData({ preferences: { timeZoneId: 'Asia/Tehran' } });
  document.events = [{
    id: 'evt-backup-1',
    uid: 'evt-backup-1@test',
    title: 'رویداد نمونه',
    allDay: false,
    start: { date: '2026-12-17', time: '10:00', tz: 'Asia/Tehran' },
    durationMinutes: 60,
    category: 'personal'
  }];
  return document;
}

const HEALTHY = {
  ok: true,
  state: 'ok',
  lastSuccessAt: '2026-12-17T08:00:00.000Z',
  lastAttemptAt: '2026-12-17T08:00:00.000Z',
  lastError: null,
  running: false,
  verified: true,
  latestName: 'ShavinCalendar.data.json.20261217-080000-000.scheduled.bak',
  nextDueAt: '2026-12-18T08:00:00.000Z',
  verifiedCount: 2,
  corruptCount: 0,
  totalCount: 2,
  totalBytes: 4096
};

async function openPage(health) {
  const context = await browser.newContext({
    viewport: { width: 1100, height: 900 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
  });
  await context.addInitScript(({ initial, snapshot }) => {
    window.__backupHealth = snapshot;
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
            case 'save':
              host.saveConfirmed(true, 'mock-saved');
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            case 'startupState':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
              break;
            case 'backupHealth':
              host.hostEvent({ requestId: message.requestId, ok: true, health: window.__backupHealth });
              break;
            case 'listBackups':
              host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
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
  }, { initial: documentWithRecords(), snapshot: health });

  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(400);
  return { context, page, errors };
}

async function openSettings(page) {
  await page.evaluate(async () => {
  document.getElementById('popupFull')?.click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  document.getElementById('fullSettings')?.click();
});
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'backup');
  await page.waitForSelector('#backupHealth');
  await page.waitForTimeout(200);
}

const healthRows = (page) => page.evaluate(() => {
  const box = document.getElementById('backupHealth');
  if (!box) return null;
  return {
    state: box.dataset.state,
    text: box.textContent,
    rows: [...box.querySelectorAll('.backup-health-row')].map((row) => ({
      label: row.querySelector('.backup-health-label')?.textContent || '',
      value: row.querySelector('.backup-health-value')?.textContent || ''
    })),
    images: box.querySelectorAll('img').length,
    scripts: box.querySelectorAll('script').length,
    childTags: [...box.children].map((child) => child.tagName.toLowerCase())
  };
});

try {
  // ---------- a healthy snapshot is visible ----------
  const { context, page, errors } = await openPage(HEALTHY);
  await openSettings(page);
  let state = await healthRows(page);
  assert.equal(state.state, 'backupStateOk');
  assert.equal(state.rows.length, 5);
  assert.equal(state.rows[0].value, 'سالم');
  assert.ok(state.rows.some((row) => row.value === 'هش SHA-256 تأیید شد'), 'verification is shown');
  const lastSuccess = state.rows.find((row) => row.label === 'آخرین پشتیبان موفق');
  assert.ok(lastSuccess && lastSuccess.value.length > 0, 'last success time is shown');
  assert.notEqual(lastSuccess.value, 'هنوز پشتیبانی ساخته نشده', 'a real timestamp is shown');
  assert.ok(state.rows.some((row) => row.value === 'خطایی ثبت نشده'), 'no-error state is shown');
  assert.ok(state.rows.some((row) => row.value === '۲' || row.value === '2'), 'verified count is shown');
  await page.screenshot({ path: path.join(OUT, 'backup-health-01-ok.png') });

  // ---------- the host pushes a failure, the open surface repaints ----------
  const pushed = await page.evaluate(() => {
    window.__backupHealth = {
      ...window.__backupHealth,
      state: 'failed',
      verified: false,
      lastError: 'hash-mismatch',
      corruptCount: 1
    };
    window.ShavinHost.backupHealthChanged(window.__backupHealth);
    return true;
  });
  assert.equal(pushed, true);
  await page.waitForTimeout(200);
  state = await healthRows(page);
  assert.equal(state.state, 'backupStateFailed');
  assert.equal(state.rows[0].value, 'نیازمند بررسی');
  assert.ok(state.rows.some((row) => row.value === 'hash-mismatch'), 'the error code is visible');
  assert.ok(state.rows.some((row) => row.value === 'تأیید نشده'), 'verification failure is visible');
  await page.screenshot({ path: path.join(OUT, 'backup-health-02-failed.png') });

  // ---------- host text is never markup ----------
  await page.evaluate(() => {
    window.__backupHealth = {
      ...window.__backupHealth,
      state: 'failed',
      lastError: '<img src=x onerror="window.__injected=1">'
    };
    window.ShavinHost.backupHealthChanged(window.__backupHealth);
  });
  await page.waitForTimeout(200);
  state = await healthRows(page);
  assert.equal(state.images, 0, 'no element is created from the error text');
  assert.equal(state.scripts, 0);
  assert.ok(state.text.includes('<img src=x'), 'the text is shown as text');
  assert.equal(await page.evaluate(() => window.__injected === undefined), true, 'no handler ran');
  assert.ok(state.childTags.every((tag) => tag === 'div'), 'only the row wrappers exist');

  // ---------- a fresh open asks again and shows "no backup yet" ----------
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    window.__backupHealth = {
      ok: true, state: 'no-backup', lastSuccessAt: null, lastError: null,
      running: false, verified: false, verifiedCount: 0, corruptCount: 0, totalCount: 0, totalBytes: 0
    };
  });
  await openSettings(page);
  state = await healthRows(page);
  assert.equal(state.state, 'backupStateNoBackup');
  assert.equal(state.rows[0].value, 'بدون پشتیبان');
  assert.ok(state.rows.some((row) => row.value === 'هنوز پشتیبانی ساخته نشده'));
  await page.screenshot({ path: path.join(OUT, 'backup-health-03-none.png') });

  assert.deepEqual(errors, [], 'the page logged no console errors');
  await context.close();
} catch (error) {
  failures.push(error);
} finally {
  await browser.close();
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log('Backup health browser checks passed.');
