// Chromium validation for desktop window dragging and the fullscreen controls
// through a mock host (DW-01, FS-01, FS-02). The host mock records every
// posted action and echoes the window state the real WPF host would publish.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(err.message));

await page.addInitScript(() => {
  window.__hostMessages = [];
  window.__windowState = { mode: 'dock', fullscreen: false, maximized: false, minimized: false };
  window.__mockData = {
    schemaVersion: 3,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali' },
    notes: {},
    events: [],
    tasks: [],
    meta: {}
  };
  const publish = () => {
    const host = window.ShavinHost;
    if (host) host.windowStateChanged({ ...window.__windowState });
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
            host.hostModeChanged('dock');
            publish();
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            break;
          case 'mode':
            window.__windowState.mode = message.mode;
            if (message.mode !== 'full') {
              window.__windowState.fullscreen = false;
              window.__windowState.maximized = false;
            }
            host.hostModeChanged(message.mode);
            publish();
            break;
          case 'fullscreen':
            window.__windowState.fullscreen = Boolean(message.enabled) && window.__windowState.mode === 'full';
            window.__windowState.maximized = false;
            publish();
            break;
          case 'close':
            window.__windowState = { mode: 'dock', fullscreen: false, maximized: false, minimized: false };
            host.hostModeChanged('dock');
            publish();
            break;
          case 'maximize':
            window.__windowState.maximized = Boolean(message.enabled);
            publish();
            break;
          case 'minimize':
            window.__windowState.minimized = true;
            publish();
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          default:
            break;
        }
      }, 5);
    }
  };
});

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

const messages = (action) => page.evaluate(
  (name) => window.__hostMessages.filter((message) => message.action === name),
  action
);
const dragCount = async () => (await messages('drag')).length;
const mode = () => page.evaluate(() => document.body.dataset.mode);
const state = () => page.evaluate(() => ({ ...window.__windowState }));

async function clickZone(selector) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${selector} must be laid out`);
  await page.mouse.move(box.x + (box.width / 2), box.y + (box.height / 2));
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(80);
}

async function openFull() {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(120);
  assert.equal(await mode(), 'full');
}

// --- Window dragging -------------------------------------------------------
await openFull();
let before = await dragCount();
await clickZone('.full-head .brand');
assert.equal(await dragCount(), before + 1, 'the full header starts a native window drag');
assert.equal(await mode(), 'full', 'dragging the header never changes the surface');

// An interactive control inside the header keeps its own gesture.
before = await dragCount();
await page.locator('#fullMinimize').click();
await page.waitForTimeout(80);
assert.equal(await dragCount(), before, 'a header button must not start a window drag');
assert.equal((await messages('minimize')).length, 1, 'the minimize control still posts its action');

// The popup header is a drag zone too; its close button is not.
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForTimeout(120);
assert.equal(await mode(), 'popup');
before = await dragCount();
await clickZone('.popup-head .head-date');
assert.equal(await dragCount(), before + 1, 'the popup header starts a native window drag');
before = await dragCount();
await page.locator('#popupClose').click();
await page.waitForTimeout(120);
assert.equal(await dragCount(), before, 'the popup close button must not start a window drag');
assert.equal(await mode(), 'dock');

// --- Genuine fullscreen ----------------------------------------------------
await openFull();
before = await dragCount();
await page.locator('#fullFullscreen').click();
await page.waitForTimeout(120);
assert.equal(await dragCount(), before, 'the fullscreen button must not start a window drag');
const entered = await messages('fullscreen');
assert.equal(entered.length, 1);
assert.equal(entered[0].enabled, true, 'the control asks the host to enter fullscreen');
assert.equal((await state()).fullscreen, true);
assert.equal(await page.evaluate(() => document.body.dataset.fullscreen), 'true');
const fullscreenLabel = await page.locator('#fullFullscreen').getAttribute('aria-label');
assert.equal(fullscreenLabel, 'خروج از تمام‌صفحه', 'the visible control becomes the exit control');
assert.equal(await page.locator('#fullFullscreen').getAttribute('aria-pressed'), 'true');
assert.equal(await page.locator('#fullMaximize').isDisabled(), true, 'fullscreen is not a second maximize');

// A fullscreen window must not be moved by the header gesture.
before = await dragCount();
await clickZone('.full-head .brand');
assert.equal(await dragCount(), before, 'a fullscreen window refuses the header drag');

// Escape is the keyboard exit and restores the host state.
await page.keyboard.press('Escape');
await page.waitForTimeout(120);
const exits = await messages('fullscreen');
assert.equal(exits.length, 2);
assert.equal(exits[1].enabled, false, 'Escape asks the host to leave fullscreen');
assert.equal((await state()).fullscreen, false);
assert.equal(await page.evaluate(() => document.body.dataset.fullscreen), 'false');
assert.equal(await mode(), 'full', 'leaving fullscreen keeps the full surface');
assert.equal(await page.locator('#fullFullscreen').getAttribute('aria-label'), 'تمام‌صفحه');
assert.equal(await page.locator('#fullMaximize').isDisabled(), false, 'maximize returns when fullscreen ends');

// F11 enters and leaves again.
await page.keyboard.press('F11');
await page.waitForTimeout(120);
assert.equal((await messages('fullscreen')).at(-1).enabled, true, 'F11 enters fullscreen');
await page.keyboard.press('F11');
await page.waitForTimeout(120);
assert.equal((await messages('fullscreen')).at(-1).enabled, false, 'F11 leaves fullscreen');

// --- Maximize / restore ----------------------------------------------------
before = await dragCount();
await page.locator('#fullMaximize').click();
await page.waitForTimeout(120);
assert.equal(await dragCount(), before, 'the maximize control must not start a window drag');
const maximize = await messages('maximize');
assert.equal(maximize.length, 1);
assert.equal(maximize[0].enabled, true);
assert.equal(await page.evaluate(() => document.body.dataset.maximized), 'true');
assert.equal(await page.locator('#fullMaximize').getAttribute('aria-label'), 'بازگرداندن اندازه');
await page.locator('#fullMaximize').click();
await page.waitForTimeout(120);
assert.equal((await messages('maximize')).at(-1).enabled, false, 'the same control restores the window');
assert.equal(await page.evaluate(() => document.body.dataset.maximized), 'false');
assert.equal(await page.locator('#fullMaximize').getAttribute('aria-label'), 'بزرگ کردن');

// --- The Floating Island gesture stays independent -------------------------
await page.evaluate(() => window.ShavinBridge.mode('dock'));
await page.waitForTimeout(120);
assert.equal(await mode(), 'dock');
const orb = await page.locator('#dockBtn').boundingBox();
assert.ok(orb);
before = await dragCount();
await page.mouse.move(orb.x + orb.width / 2, orb.y + orb.height / 2);
await page.mouse.down();
await page.mouse.move(orb.x + orb.width / 2 + 30, orb.y + orb.height / 2 + 20, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(120);
assert.equal(await dragCount(), before + 1, 'the dock orb still posts its own native drag');
assert.equal(await mode(), 'dock', 'the dock drag never opens a surface or changes fullscreen');
assert.equal((await state()).fullscreen, false);

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);
await page.screenshot({ path: path.join(OUT, 'window-drag-fullscreen.png') });
await browser.close();
console.log('window-drag browser suite passed');
