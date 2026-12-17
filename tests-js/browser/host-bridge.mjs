import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(err.message));

await page.addInitScript(() => {
  window.__hostMessages = [];
  window.__mockData = {
    schemaVersion: 3,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali' },
    notes: {},
    events: [
      { id: 'mock-1', uid: 'mock-1', title: 'رویداد میزبان', allDay: false, start: { date: '2026-12-13', time: '10:00', tz: 'UTC' }, durationMinutes: 60, reminders: [], recurrence: null, exdates: [], rdates: [], overrides: [], category: null, priority: 'normal', status: 'confirmed', description: '', location: '', url: '' }
    ],
    tasks: [],
    meta: { migratedFrom: 2 }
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
            // The host echoes the handshake id it received with the document.
            host.receiveData(window.__mockData, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'pickFile':
            host.hostEvent({ requestId: message.requestId, ok: true, name: 'sample.ics', content: 'BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR' });
            break;
          case 'saveFile':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock\\' + message.name });
            break;
          case 'backup':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock\\backup.bak' });
            break;
          case 'listBackups':
            host.hostEvent({ requestId: message.requestId, ok: true, backups: [{ name: 'backup.bak', size: 1200, modified: new Date().toISOString() }] });
            break;
          case 'restoreBackup':
            host.hostEvent({ requestId: message.requestId, ok: true, data: window.__mockData, safetyBackup: 'C:\\mock\\safety.bak' });
            break;
          case 'dataPath':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock\\ShavinCalendar.data.json' });
            break;
          case 'diagnostics':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock\\diagnostics.log' });
            break;
          case 'notify':
          case 'openDataFolder':
          case 'setStartup':
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          case 'dockSize':
            break;
          default:
            break;
        }
      }, 5);
    }
  };
});

await page.goto('http://127.0.0.1:8099/index.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(500);

assert.equal(await page.evaluate(() => window.ShavinBridge.isHost), true);
assert.equal(await page.evaluate(() => window.ShavinBridge.isReady), true);
const ready = await page.evaluate(() => window.__hostMessages.find((m) => m.action === 'ready'));
assert.equal(ready.protocol, 1);
assert.equal(ready.bridgeVersion, 1);
assert.match(ready.handshakeId, /^hs_1_/);
assert.equal(await page.evaluate(() => window.ShavinBridge.handshakeState().state), 'ready');
assert.equal(await page.evaluate(() => window.ShavinApp.data.events.length), 1);
// The persisted scale is posted to the host that owns the window size.
assert.ok(await page.evaluate(() => window.__hostMessages.some((m) => m.action === 'dockSize' && m.size === 'medium')));
assert.equal(await page.evaluate(() => window.ShavinApp.data.events[0].title), 'رویداد میزبان');

// The startup save must request a pre-migration backup, then follow-up saves
// become normal changes once the host confirms success.
let saves = await page.evaluate(() => window.__hostMessages.filter((m) => m.action === 'save'));
assert.ok(saves.some((m) => m.reason === 'migration'));
await page.waitForTimeout(700);
saves = await page.evaluate(() => window.__hostMessages.filter((m) => m.action === 'save'));
assert.equal(saves.at(-1).reason, 'change');
assert.equal(saves.at(-1).data.schemaVersion, SCHEMA_VERSION);

// A normal edit is persisted through the host.
await page.evaluate(() => {
  const app = window.ShavinApp;
  const event = window.ShavinCore.normalizeEvent({ title: 'رویداد جدید میزبان', start: { date: '2026-12-20', time: '11:00', tz: 'UTC' }, durationMinutes: 30 });
  app.saveEvent(event, {});
});
await page.waitForTimeout(600);
saves = await page.evaluate(() => window.__hostMessages.filter((m) => m.action === 'save'));
assert.ok(saves.some((m) => m.data.events.some((e) => e.title === 'رویداد جدید میزبان')));

// File dialogs and backup/restore requests resolve through the host response channel.
const file = await page.evaluate(() => window.ShavinBridge.pickFile());
assert.equal(file.ok, true);
assert.equal(file.name, 'sample.ics');
const saved = await page.evaluate(() => window.ShavinBridge.saveFile('out.ics', 'BEGIN:VCALENDAR'));
assert.equal(saved.ok, true);
assert.ok(saved.path.endsWith('out.ics'));
const backup = await page.evaluate(() => window.ShavinBridge.backupNow());
assert.equal(backup.ok, true);
const backups = await page.evaluate(() => window.ShavinBridge.listBackups());
assert.equal(backups.backups.length, 1);
const restore = await page.evaluate(() => window.ShavinBridge.restoreBackup('backup.bak'));
assert.equal(restore.ok, true);
assert.equal(restore.data.events[0].title, 'رویداد میزبان');
const notify = await page.evaluate(() => window.ShavinBridge.notify('t', 'b'));
assert.equal(notify.ok, true);
const startup = await page.evaluate(() => window.ShavinBridge.setStartup(true));
assert.equal(startup.ok, true);
const path = await page.evaluate(() => window.ShavinBridge.dataPath());
assert.ok(path.path.includes('ShavinCalendar.data.json'));

// Mode messages round-trip and the surface switches.
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'popup');
assert.equal(await page.locator('#popupView').isVisible(), true);
assert.ok(await page.evaluate(() => window.__hostMessages.some((m) => m.action === 'mode' && m.mode === 'popup')));

// Hover-open is forwarded as mode/activate:false so the native host can show
// the popup without taking focus from the foreground application (R-08).
await page.evaluate(() => window.ShavinBridge.mode('dock'));
await page.waitForTimeout(250);
const hoverBox = await page.locator('#dockBtn').boundingBox();
await page.mouse.move(hoverBox.x + hoverBox.width / 2, hoverBox.y + hoverBox.height / 2);
await page.waitForTimeout(450);
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'popup');
const hoverMode = await page.evaluate(() => window.__hostMessages.filter((m) => m.action === 'mode').at(-1));
assert.equal(hoverMode.mode, 'popup');
assert.equal(hoverMode.activate, false, 'hover must not ask the host to activate the window');
assert.equal(hoverMode.source, 'hover');
const clickMode = await page.evaluate(async () => {
  window.ShavinBridge.mode('dock');
  await new Promise((resolve) => setTimeout(resolve, 150));
  document.getElementById('dockBtn').click();
  await new Promise((resolve) => setTimeout(resolve, 50));
  return window.__hostMessages.filter((m) => m.action === 'mode').at(-1);
});
assert.equal(clickMode.mode, 'popup');
assert.equal(clickMode.activate, true, 'a click keeps the existing activate behaviour');
assert.equal(clickMode.source, 'click');

// The pin is reported to the host so a pinned popup survives deactivation.
const pinMessages = await page.evaluate(async () => {
  const last = () => window.__hostMessages.filter((m) => m.action === 'uiState').at(-1);
  const wait = () => new Promise((resolve) => setTimeout(resolve, 80));
  document.getElementById('popupPin').click();
  await wait();
  const temp = last();
  document.getElementById('popupPin').click();
  await wait();
  const sticky = last();
  document.getElementById('popupPin').click();
  await wait();
  const none = last();
  return { temp, sticky, none };
});
assert.equal(pinMessages.temp.popupPinned, true, 'a temporary pin is reported to the host');
assert.equal(pinMessages.sticky.popupPinned, true, 'a sticky pin is reported to the host');
assert.equal(pinMessages.none.popupPinned, false, 'unpinning is reported to the host');

assert.deepEqual(errors, []);
console.log('host bridge integration OK; messages:', await page.evaluate(() => window.__hostMessages.length));
await browser.close();
