// SHV-03 browser evidence: the capacity meter, the persistent save-failure
// banner, the two distinct rescue actions and the emergency journal round trip
// through a mock host.  This is Chromium evidence, not WPF/WebView2 evidence.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';

const MOCK_DOCUMENT = {
  schemaVersion: 4,
  preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali' },
  notes: {},
  events: [],
  tasks: [],
  meta: {}
};

const RECOVERED_DOCUMENT = {
  ...MOCK_DOCUMENT,
  notes: { '1404/01/01': 'یادداشت بازیابی‌شده' }
};

const browser = await chromium.launch();

async function openPage({ failSave = false, emergency = null, width = 1200, height = 800 } = {}) {
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(({ document, failSave, emergency, recovered }) => {
    window.__hostMessages = [];
    window.__failSave = failSave;
    window.__emergency = emergency;
    window.__recovered = recovered;
    window.__files = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(message) {
        window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
        setTimeout(() => {
          const host = window.ShavinHost;
          if (!host) return;
          switch (message.action) {
            case 'ready':
              host.receiveData(document, message.handshakeId);
              host.hostModeChanged('popup');
              break;
            case 'save':
              if (window.__failSave) {
                host.saveConfirmed(false, 'disk-full');
                host.hostEvent({ requestId: message.requestId, ok: false, error: 'disk-full' });
              } else {
                host.saveConfirmed(true, 'mock-saved');
                host.hostEvent({ requestId: message.requestId, ok: true });
              }
              break;
            case 'saveEmergency':
              host.hostEvent({ requestId: message.requestId, ok: true, size: 2048 });
              break;
            case 'emergencyState':
              host.hostEvent({
                requestId: message.requestId,
                ok: true,
                exists: Boolean(window.__emergency),
                valid: Boolean(window.__emergency?.valid),
                reason: window.__emergency?.reason ?? null,
                createdAt: window.__emergency?.createdAt ?? null,
                size: 2048,
                primaryExists: true,
                primaryUpdatedAt: '2026-12-29T17:00:00.000Z'
              });
              break;
            case 'recoverEmergency':
              host.hostEvent({
                requestId: message.requestId,
                ok: true,
                data: window.__recovered,
                safetyBackup: 'C:/data/ShavinCalendar.data.json.20261229-181000-000.pre-recovery.bak'
              });
              break;
            case 'discardEmergency':
              window.__emergency = null;
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            case 'saveFile':
              window.__files.push({ name: message.name, unsaved: message.unsaved, content: message.content });
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            case 'backup':
              window.__hostMessages.push({ action: 'backup-answered' });
              host.hostEvent({ requestId: message.requestId, ok: true, name: 'ShavinCalendar.bak' });
              break;
            case 'backupHealth':
              host.hostEvent({ requestId: message.requestId, ok: true, health: { state: 'ok', backups: [] } });
              break;
            case 'startupState':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
              break;
            case 'dataPath':
              host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:/data' });
              break;
            default:
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
          }
        }, 5);
      }
    };
  }, { document: MOCK_DOCUMENT, failSave, emergency, recovered: RECOVERED_DOCUMENT });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(400);
  return { context, page, consoleErrors };
}

const meter = (page) => page.evaluate(() => {
  const app = window.ShavinApp;
  const compact = document.getElementById('popupStorageState');
  const full = document.getElementById('fullStorageState');
  return {
    capacity: app.capacity,
    compactText: compact?.textContent || '',
    compactLevel: compact?.dataset.level || '',
    compactTitle: compact?.title || '',
    compactLabel: compact?.getAttribute('aria-label') || '',
    fullText: full?.textContent || ''
  };
});

// 1. The meter reads X MB / 5 MB and a percentage on both surfaces, and the
//    three documented levels paint their state and advice.
{
  const { context, page, consoleErrors } = await openPage();
  const initial = await meter(page);
  assert.equal(initial.capacity.limit, 5 * 1024 * 1024);
  assert.match(initial.compactText, /^[\d۰-۹.]+ مگابایت \/ ۵ مگابایت \([\d۰-۹]+٪\)$/);
  assert.equal(initial.compactText, initial.fullText, 'the popup and full surfaces show one value');
  assert.equal(initial.compactLevel, 'ok');

  const levels = await page.evaluate(() => {
    const app = window.ShavinApp;
    const sizes = { warn: 3.6, high: 4.35, critical: 4.85 };
    const result = {};
    for (const [level, mib] of Object.entries(sizes)) {
      // A Persian letter is two UTF-8 bytes, so the note is half the target size.
      app.data.notes['1404/01/01'] = 'ی'.repeat(Math.floor((mib * 1024 * 1024) / 2));
      app.refreshCapacity();
      const el = document.getElementById('popupStorageState');
      result[level] = {
        level: el.dataset.level,
        text: el.textContent,
        percent: app.capacity.percent,
        title: el.title,
        aria: el.getAttribute('aria-label')
      };
    }
    app.data.notes = {};
    app.refreshCapacity();
    return result;
  });
  assert.equal(levels.warn.level, 'warn');
  assert.equal(levels.high.level, 'high');
  assert.equal(levels.critical.level, 'critical');
  assert.ok(levels.warn.percent >= 70 && levels.warn.percent < 85, `warn at ${levels.warn.percent}%`);
  assert.ok(levels.high.percent >= 85 && levels.high.percent < 95, `high at ${levels.high.percent}%`);
  assert.ok(levels.critical.percent >= 95, `critical at ${levels.critical.percent}%`);
  for (const level of ['warn', 'high', 'critical']) {
    assert.match(levels[level].text, /\([\d۰-۹]+٪\)/, 'the compact line keeps the percentage');
  }
  // The 85% and 95% states carry an actionable explanation, not just a colour.
  for (const level of ['high', 'critical']) {
    assert.ok(levels[level].title.length > 10, `the ${level} state must explain the action`);
    assert.match(levels[level].title, /(خروجی|پشتیبان|export|back up)/i);
    assert.match(levels[level].aria, /(خروجی|پشتیبان|export|back up)/i);
  }

  // Settings shows the same measurement.
  await page.evaluate(() => window.ShavinHost.hostModeChanged('popup'));
  await page.waitForSelector('#popupFull', { state: 'visible' });
  await page.click('#popupFull');
  await page.waitForTimeout(300);
  await page.waitForSelector('#fullSettings', { state: 'visible' });
  await page.click('#fullSettings');
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'storage');
  await page.waitForSelector('#storageCapacity .storage-meter-text');
  const settingsText = await page.textContent('#storageCapacity .storage-meter-text');
  assert.match(settingsText, /(مگابایت|MB)/);
  assert.deepEqual(consoleErrors, []);
  await context.close();
}

// 2. A repeated save failure keeps one persistent banner, never a toast storm,
//    and the two rescue actions stay distinct.
{
  const { context, page, consoleErrors } = await openPage({ failSave: true });
  await page.evaluate(() => window.ShavinApp.scheduleSave());
  await page.waitForSelector('#storageFailureBanner:not(.hidden)', { timeout: 5000 });

  const first = await page.evaluate(() => ({
    text: document.getElementById('storageFailureBanner').textContent,
    dirty: window.ShavinApp._dirty,
    active: window.ShavinApp._saveFailure.active,
    emergencyWrites: window.__hostMessages.filter((m) => m.action === 'saveEmergency').length,
    toasts: document.querySelectorAll('#toast.error').length
  }));
  assert.equal(first.dirty, true, 'a failed save must stay dirty');
  assert.equal(first.active, true);
  assert.match(first.text, /disk-full/, 'the banner shows the safe reason');
  assert.equal(first.emergencyWrites, 1, 'the first failure writes one journal');

  // Three more failed saves in the same episode.
  for (let index = 0; index < 3; index += 1) {
    await page.evaluate(() => window.ShavinApp.scheduleSave());
    await page.waitForTimeout(450);
  }
  const repeated = await page.evaluate(() => ({
    banners: document.querySelectorAll('#storageFailureBanner:not(.hidden)').length,
    emergencyWrites: window.__hostMessages.filter((m) => m.action === 'saveEmergency').length,
    count: window.ShavinApp._saveFailure.count
  }));
  assert.equal(repeated.banners, 1, 'one banner per episode');
  assert.equal(repeated.emergencyWrites, 1, 'one journal per episode');
  assert.ok(repeated.count >= 4);

  // Export the unsaved in-memory document.
  await page.click('[data-storage-action="export-unsaved"]');
  await page.waitForFunction(() => window.__files.length === 1);
  const exported = await page.evaluate(() => window.__files[0]);
  assert.equal(exported.unsaved, true, 'the unsaved export asks the host for the emergency bound');
  assert.match(exported.name, /unsaved/);
  assert.match(exported.content, /یادداشت|"data"/);

  // Back up the last saved file: a different action and a different label.
  const backupLabel = await page.textContent('[data-storage-action="backup-saved"]');
  assert.match(backupLabel, /(ذخیره‌شده|saved)/);
  await page.click('[data-storage-action="backup-saved"]');
  await page.waitForFunction(() => window.__hostMessages.some((m) => m.action === 'backup'));

  // A successful save clears the episode.
  await page.evaluate(() => {
    window.__failSave = false;
    window.ShavinApp.scheduleSave();
  });
  await page.waitForFunction(() => window.ShavinApp._dirty === false, null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => document.getElementById('storageFailureBanner').classList.contains('hidden')), true);
  assert.deepEqual(consoleErrors, []);
  await context.close();
}

// 3. A failed final flush writes the journal and never claims a clean exit.
{
  const { context, page, consoleErrors } = await openPage({ failSave: true });
  await page.evaluate(() => {
    window.ShavinApp.data.notes['1404/01/02'] = 'یادداشت خروج';
    window.ShavinApp.scheduleSave();
    window.ShavinHost.prepareForShutdown();
  });
  await page.waitForFunction(() => window.__hostMessages.some((m) => m.action === 'shutdownComplete'), null, { timeout: 8000 });
  const outcome = await page.evaluate(() => ({
    shutdown: window.__hostMessages.find((m) => m.action === 'shutdownComplete'),
    emergency: window.__hostMessages.filter((m) => m.action === 'saveEmergency').at(-1)
  }));
  assert.equal(outcome.shutdown.ok, false, 'a failed flush must not report a clean exit');
  assert.ok(outcome.emergency, 'the failed flush writes the emergency journal');
  assert.equal(outcome.emergency.data.data.notes['1404/01/02'], 'یادداشت خروج');
  assert.equal(outcome.emergency.data.schemaVersion, 5);
  assert.deepEqual(consoleErrors, []);
  await context.close();
}

// 4. A valid journal newer than the primary offers Recover/Discard; recovery
//    saves the document first and only then deletes the journal.
{
  const { context, page, consoleErrors } = await openPage({
    emergency: { valid: true, createdAt: '2026-12-29T18:10:00.000Z' }
  });
  await page.waitForSelector('#emergencyRecoveryBanner:not(.hidden)', { timeout: 5000 });
  const offered = await page.textContent('#emergencyRecoveryBanner');
  assert.match(offered, /(بازیابی|Recover)/);
  assert.equal(await page.isVisible('[data-emergency-action="recover"]'), true);
  assert.equal(await page.isVisible('[data-emergency-action="discard"]'), true);

  await page.click('[data-emergency-action="recover"]');
  await page.waitForFunction(() => window.__hostMessages.some((m) => m.action === 'discardEmergency'), null, { timeout: 8000 });
  const order = await page.evaluate(() => window.__hostMessages
    .filter((m) => m.action === 'recoverEmergency' || m.action === 'save' || m.action === 'discardEmergency')
    .map((m) => m.action));
  const recoverIndex = order.indexOf('recoverEmergency');
  const saveIndex = order.indexOf('save', recoverIndex);
  const discardIndex = order.indexOf('discardEmergency');
  assert.ok(recoverIndex >= 0 && saveIndex > recoverIndex, 'the recovered document is saved through the normal path');
  assert.ok(discardIndex > saveIndex, 'the journal is deleted only after the save succeeded');
  const saved = await page.evaluate(() => window.__hostMessages.filter((m) => m.action === 'save').at(-1));
  assert.equal(saved.data.notes['1404/01/01'], 'یادداشت بازیابی‌شده');
  assert.deepEqual(consoleErrors, []);
  await context.close();
}

// 5. A corrupt or over-bound journal is preserved and never applied over the
//    primary; only Discard/Open-folder are offered.
{
  const { context, page, consoleErrors } = await openPage({
    emergency: { valid: false, reason: 'emergency-too-large', createdAt: '2026-12-29T18:10:00.000Z' }
  });
  await page.waitForSelector('#emergencyRecoveryBanner:not(.hidden)', { timeout: 5000 });
  const text = await page.textContent('#emergencyRecoveryBanner');
  assert.match(text, /(نگه داشته|kept|inspection)/i);
  assert.equal(await page.isVisible('[data-emergency-action="recover"]'), false, 'an invalid journal is never applied');
  assert.equal(await page.isVisible('[data-emergency-action="open-folder"]'), true);

  const savesBefore = await page.evaluate(() => window.__hostMessages.filter((m) => m.action === 'save').length);
  await page.click('[data-emergency-action="discard"]');
  // Discarding is explicit: the shared confirm dialog must be answered.
  await page.waitForSelector('.modal-actions .danger-btn');
  await page.click('.modal-actions .danger-btn');
  await page.waitForFunction(
    () => document.getElementById('emergencyRecoveryBanner').classList.contains('hidden'),
    null,
    { timeout: 5000 }
  );
  const savesAfter = await page.evaluate(() => window.__hostMessages.filter((m) => m.action === 'save').length);
  assert.equal(savesAfter, savesBefore, 'discarding an invalid journal never writes the primary');
  assert.deepEqual(consoleErrors, []);
  await context.close();
}

await browser.close();
console.log('storage-safety: all scenarios passed');
