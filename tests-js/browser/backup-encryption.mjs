// Chromium validation for the encrypted backup workflow (BACKUP-UI-01).
//
// The host is mocked, so this suite proves the UI half: the two labelled
// actions exist beside the plaintext ones, the passphrase is typed into a
// password field, the client-side rule refuses a short, mismatched or
// unacknowledged passphrase without sending anything, the field is cleared
// before the request, a wrong passphrase never touches the document, and a
// restore reaches `replaceData` only after the confirmation dialog.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { STRINGS } from '../../src/ShavinCalendar.App/Web/js/core/i18n.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });
const FA = STRINGS.fa;
const PASSPHRASE = 'correct horse battery';

const browser = await chromium.launch();
const failures = [];

function originalDocument() {
  const document = createDefaultData({ preferences: { timeZoneId: 'Asia/Tehran' } });
  document.events = [{
    id: 'evt-original',
    uid: 'evt-original@test',
    title: 'رویداد اصلی',
    allDay: false,
    start: { date: '2026-12-23', time: '10:00', tz: 'Asia/Tehran' },
    durationMinutes: 60,
    category: 'personal'
  }];
  document.notes = { '1404/10/02': 'یادداشت اصلی' };
  return document;
}

function restoredDocument() {
  const document = createDefaultData({ preferences: { timeZoneId: 'Asia/Tehran' } });
  document.events = [{
    id: 'evt-restored',
    uid: 'evt-restored@test',
    title: 'رویداد بازیابی‌شده',
    allDay: false,
    start: { date: '2026-12-23', time: '11:00', tz: 'Asia/Tehran' },
    durationMinutes: 30,
    category: 'personal'
  }];
  document.notes = { '1404/10/02': 'یادداشت بازیابی‌شده' };
  return document;
}

const HEALTH = {
  ok: true, state: 'ok', lastSuccessAt: '2026-12-23T08:00:00.000Z', lastAttemptAt: '2026-12-23T08:00:00.000Z',
  lastError: null, running: false, verified: true, latestName: 'ShavinCalendar.data.json.20261223-080000-000.scheduled.bak',
  nextDueAt: '2026-12-24T08:00:00.000Z', verifiedCount: 2, corruptCount: 0, totalCount: 2, totalBytes: 4096
};

async function openPage() {
  const context = await browser.newContext({
    viewport: { width: 1100, height: 900 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
  });
  await context.addInitScript(({ initial, restored, health }) => {
    window.__posted = [];
    window.__restoredDoc = restored;
    window.__createResponse = {
      ok: true, path: 'C:\\Users\\test\\shavin-backup.enc', sizeBytes: 3072, iterations: 600000
    };
    window.__restoreResponse = {
      ok: true,
      data: restored,
      safetyBackup: 'ShavinCalendar.data.json.20261223-100000-000.pre-restore.bak'
    };
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(message) {
        window.__posted.push(JSON.parse(JSON.stringify(message)));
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
            case 'backupHealth':
              host.hostEvent({ requestId: message.requestId, ok: true, health });
              break;
            case 'listBackups':
              host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
              break;
            case 'dataPath':
              host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock' });
              break;
            case 'createEncryptedBackup':
            case 'restoreEncryptedBackup': {
              const response = message.action === 'createEncryptedBackup'
                ? window.__createResponse
                : window.__restoreResponse;
              setTimeout(() => host.hostEvent({ requestId: message.requestId, ...response }), 150);
              break;
            }
            default:
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
          }
        }, 5);
      }
    };
  }, { initial: originalDocument(), restored: restoredDocument(), health: HEALTH });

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
  await page.waitForSelector('#encryptedBackupHint');
  await page.waitForTimeout(150);
}

const posted = (page, action) => page.evaluate(
  (name) => window.__posted.filter((message) => message.action === name), action);
const toastText = (page) => page.evaluate(() => document.getElementById('toast')?.textContent || '');
const firstTitle = (page) => page.evaluate(() => window.ShavinApp.data.events[0]?.title || '');

async function openCreate(page) {
  await page.click('[data-encrypted-backup-create]');
  await page.waitForSelector('#encryptedBackupPassword');
}

async function openRestore(page) {
  await page.click('[data-encrypted-backup-restore]');
  await page.waitForSelector('#encryptedBackupRestorePassword');
}

try {
  const { context, page, errors } = await openPage();
  await openSettings(page);

  // ---------- the two labelled actions sit beside the plaintext one ----------
  const labels = await page.evaluate(() => ({
    create: document.querySelector('[data-encrypted-backup-create]')?.textContent || '',
    restore: document.querySelector('[data-encrypted-backup-restore]')?.textContent || '',
    hint: document.getElementById('encryptedBackupHint')?.textContent || ''
  }));
  assert.equal(labels.create, FA.encryptedBackupCreate);
  assert.equal(labels.restore, FA.encryptedBackupRestore);
  assert.equal(labels.hint, FA.encryptedBackupPlaintextHint);
  assert.match(labels.hint, /پیوست/, 'the hint names the attachments exclusion');
  // The backup section sits below the fold of the settings dialog; the
  // screenshot is evidence of how the two actions read beside the plaintext one.
  await page.evaluate(() => {
    const card = document.querySelector('.modal-card');
    const target = document.getElementById('encryptedBackupHint');
    if (card) card.scrollTop = target ? target.offsetTop : card.scrollHeight;
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT, 'backup-encryption-00-settings.png') });

  // ---------- the create dialog explains the scope and the password rule ----------
  await openCreate(page);
  const fields = await page.evaluate(() => {
    const password = document.getElementById('encryptedBackupPassword');
    const confirm = document.getElementById('encryptedBackupConfirm');
    const text = document.querySelector('.modal-card')?.textContent || '';
    return {
      passwordType: password?.type,
      confirmType: confirm?.type,
      passwordAutocomplete: password?.getAttribute('autocomplete'),
      acknowledge: Boolean(document.getElementById('encryptedBackupAcknowledge')),
      text
    };
  });
  assert.equal(fields.passwordType, 'password', 'the passphrase is masked');
  assert.equal(fields.confirmType, 'password');
  assert.equal(fields.passwordAutocomplete, 'new-password');
  assert.ok(fields.acknowledge, 'the explicit acknowledgement exists');
  assert.ok(fields.text.includes(FA.encryptedBackupExcludedScope), 'the exclusions are shown');
  assert.ok(fields.text.includes(FA.encryptedBackupWarnNoRecovery), 'the lost-passphrase consequence is shown');
  assert.ok(fields.text.includes(FA.encryptedBackupEncryptedScope), 'what is encrypted is stated');
  await page.screenshot({ path: path.join(OUT, 'backup-encryption-01-create.png') });

  // ---------- a short passphrase never reaches the host ----------
  await page.fill('#encryptedBackupPassword', 'short');
  await page.fill('#encryptedBackupConfirm', 'short');
  await page.check('#encryptedBackupAcknowledge');
  await page.click('#encryptedBackupCreateSubmit');
  await page.waitForTimeout(120);
  assert.equal((await posted(page, 'createEncryptedBackup')).length, 0, 'a short passphrase is not sent');
  assert.equal(await toastText(page), FA.encryptedErrorPassphraseTooShort);
  assert.equal(await page.evaluate(() => Boolean(document.getElementById('encryptedBackupPassword'))), true);

  // ---------- a mismatch never reaches the host ----------
  await page.fill('#encryptedBackupPassword', PASSPHRASE);
  await page.fill('#encryptedBackupConfirm', `${PASSPHRASE}x`);
  await page.click('#encryptedBackupCreateSubmit');
  await page.waitForTimeout(120);
  assert.equal((await posted(page, 'createEncryptedBackup')).length, 0, 'a mismatched confirmation is not sent');
  assert.equal(await toastText(page), FA.encryptedErrorPassphraseMismatch);

  // ---------- the acknowledgement is required ----------
  await page.fill('#encryptedBackupConfirm', PASSPHRASE);
  await page.uncheck('#encryptedBackupAcknowledge');
  await page.click('#encryptedBackupCreateSubmit');
  await page.waitForTimeout(120);
  assert.equal((await posted(page, 'createEncryptedBackup')).length, 0, 'an unacknowledged warning is not sent');
  assert.equal(await toastText(page), FA.encryptedBackupAcknowledgeRequired);

  // ---------- a valid passphrase is sent once and the field is cleared ----------
  await page.check('#encryptedBackupAcknowledge');
  await page.click('#encryptedBackupCreateSubmit');
  await page.waitForTimeout(60);
  assert.equal(
    await page.evaluate(() => document.getElementById('encryptedBackupPassword')?.value ?? 'gone'),
    '',
    'the passphrase field is emptied before the answer arrives'
  );
  await page.waitForFunction(() => !document.getElementById('encryptedBackupPassword'));
  const create = await posted(page, 'createEncryptedBackup');
  assert.equal(create.length, 1);
  assert.equal(create[0].passphrase, PASSPHRASE);
  assert.equal(create[0].acknowledgeUnrecoverable, true);
  assert.equal(await toastText(page), FA.encryptedBackupCreatedSize.replace('{size}', '3 KB'));
  await selectSettingsSection(page, 'backup');
  await page.waitForSelector('#encryptedBackupHint');

  // The passphrase only ever travels in that one request: no save payload and
  // no browser storage carries it.
  const saves = await page.evaluate(() => JSON.stringify(window.__posted.filter((message) => message.action === 'save')));
  assert.ok(!saves.includes(PASSPHRASE), 'a save payload never carries the passphrase');
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  assert.ok(!storage.includes(PASSPHRASE), 'browser storage never carries the passphrase');

  // ---------- a wrong passphrase leaves the document alone ----------
  await page.evaluate(() => {
    window.__restoreResponse = { ok: false, error: 'wrong-passphrase-or-corrupt' };
  });
  await openRestore(page);
  const restoreFields = await page.evaluate(() => ({
    type: document.getElementById('encryptedBackupRestorePassword')?.type,
    text: document.querySelector('.modal-card')?.textContent || ''
  }));
  assert.equal(restoreFields.type, 'password');
  assert.ok(restoreFields.text.includes(FA.encryptedBackupRestoreNoAttachments));
  await page.fill('#encryptedBackupRestorePassword', 'a passphrase I forgot');
  await page.click('#encryptedBackupRestoreSubmit');
  await page.waitForTimeout(400);
  assert.equal(await toastText(page), FA.encryptedErrorWrongPassphrase);
  assert.equal(await firstTitle(page), 'رویداد اصلی', 'a failed restore does not replace the document');
  assert.equal(
    await page.evaluate(() => Boolean(document.getElementById('encryptedBackupRestorePassword'))),
    true,
    'the dialog stays open for a retry'
  );

  // ---------- a cancelled confirmation keeps the document ----------
  await page.evaluate(() => {
    window.__restoreResponse = {
      ok: true,
      data: window.__restoredDoc,
      safetyBackup: 'ShavinCalendar.data.json.20261223-100000-000.pre-restore.bak'
    };
  });
  await page.fill('#encryptedBackupRestorePassword', PASSPHRASE);
  await page.click('#encryptedBackupRestoreSubmit');
  const confirm = page.locator('.modal-card', { hasText: FA.encryptedBackupRestoreConfirm });
  await confirm.waitFor();
  await page.screenshot({ path: path.join(OUT, 'backup-encryption-02-restore-confirm.png') });
  await confirm.locator('.subtle-btn').click();
  await page.waitForTimeout(300);
  assert.equal(await firstTitle(page), 'رویداد اصلی', 'a cancelled confirmation does not replace the document');
  assert.equal(await toastText(page), FA.encryptedBackupRestoreKept);

  // ---------- a confirmed restore replaces the document once ----------
  await openRestore(page);
  await page.fill('#encryptedBackupRestorePassword', PASSPHRASE);
  await page.click('#encryptedBackupRestoreSubmit');
  const confirmed = page.locator('.modal-card', { hasText: FA.encryptedBackupRestoreConfirm });
  await confirmed.waitFor();
  await confirmed.locator('.danger-btn').click();
  await page.waitForTimeout(400);
  assert.equal(await firstTitle(page), 'رویداد بازیابی‌شده', 'the confirmed restore is applied');
  assert.equal(await toastText(page), FA.encryptedBackupRestored);
  const restoreRequests = await posted(page, 'restoreEncryptedBackup');
  assert.equal(restoreRequests.length, 3, 'each attempt sends exactly one request');
  assert.deepEqual(
    restoreRequests.map((message) => message.passphrase),
    ['a passphrase I forgot', PASSPHRASE, PASSPHRASE],
    'the three attempts are the refused, the cancelled and the confirmed one'
  );
  const finalSaves = await page.evaluate(() => JSON.stringify(window.__posted.filter((message) => message.action === 'save')));
  assert.ok(!finalSaves.includes(PASSPHRASE), 'the restored save never carries the passphrase');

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
console.log('Encrypted backup browser checks passed.');
