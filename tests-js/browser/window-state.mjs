// Window-state transitions and resize handling against a mocked WebView2 host.
// The host is simulated in the page, so this proves the page reacts to the
// exact messages WPF sends and that a resize storm collapses to one frame.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(error.message));

await page.addInitScript((initial) => {
  window.__hostMessages = [];
  window.__hostState = { mode: 'dock', fullscreen: false, maximized: false, minimized: false };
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
          case 'mode':
            window.__hostState.mode = message.mode;
            if (message.mode !== 'full') {
              window.__hostState.fullscreen = false;
              window.__hostState.maximized = false;
            }
            host.hostModeChanged(message.mode);
            host.windowStateChanged({ ...window.__hostState });
            break;
          case 'fullscreen':
            window.__hostState.fullscreen = Boolean(message.enabled);
            if (window.__hostState.fullscreen) window.__hostState.maximized = false;
            host.windowStateChanged({ ...window.__hostState });
            break;
          case 'maximize':
            window.__hostState.maximized = Boolean(message.enabled);
            host.windowStateChanged({ ...window.__hostState });
            break;
          case 'minimize':
            window.__hostState.minimized = true;
            host.windowStateChanged({ ...window.__hostState });
            break;
          case 'close':
            window.__hostState = { mode: 'dock', fullscreen: false, maximized: false, minimized: false };
            host.hostModeChanged('dock');
            host.windowStateChanged({ ...window.__hostState });
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true });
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
}, createDefaultData());

await page.goto('http://127.0.0.1:8099/index.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
await page.waitForTimeout(400);

// ---------- mode and fullscreen ----------
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForFunction(() => document.body.dataset.mode === 'full');
assert.equal(await page.evaluate(() => document.body.dataset.fullscreen), 'false');
assert.equal(await page.evaluate(() => document.body.dataset.presentation), 'normal');

// ---------- the full surface reports its caption geometry ----------
// The host can only give the borderless full window a native caption (drag,
// edge resize, Snap Layouts) if the page says where the header and the three
// window buttons are. The report is geometry only, measured from the real DOM.
const chrome = await page.evaluate(() => {
  const last = [...window.__hostMessages].reverse().find((message) => message.action === 'windowChrome' && message.drag);
  return last || null;
});
assert.ok(chrome, 'the full surface must report its caption boxes');
assert.ok(chrome.drag.top >= 0 && chrome.drag.top <= 96, 'the caption strip sits near the top of the client box');
assert.ok(chrome.drag.height > 0 && chrome.drag.height <= 160, 'the strip is a caption, not the whole page');
assert.ok(chrome.drag.top + chrome.drag.height <= 200, 'the strip stays in the header band');
for (const name of ['minimize', 'maximize', 'close']) {
  const rect = chrome.buttons?.[name];
  assert.ok(rect, `the report must carry the ${name} button box`);
  assert.ok(rect.width >= 24 && rect.height >= 24, `the ${name} button box must be a real target`);
  assert.ok(rect.left >= chrome.drag.left, `the ${name} button sits inside the caption strip`);
}
assert.ok(chrome.width >= 900 && chrome.height >= 600, 'the report carries the client box it was measured in');
// The header controls stay clickable: they are client islands inside the
// caption, so a search or quick-view click never becomes a window move.
assert.ok(Array.isArray(chrome.content) && chrome.content.length >= 4,
  'the header controls must be reported as client islands');
for (const island of chrome.content) {
  assert.ok(island.width > 0 && island.height > 0, 'every client island is a real box');
  assert.ok(island.top >= chrome.drag.top && island.top <= chrome.drag.top + chrome.drag.height,
    'every client island sits inside the caption band');
}
assert.equal(await page.evaluate(() => window.innerWidth), chrome.width);

await page.evaluate(() => window.ShavinBridge.fullscreen(true));
await page.waitForFunction(() => document.body.dataset.fullscreen === 'true');
assert.equal(await page.evaluate(() => document.querySelector('#fullFullscreen').getAttribute('aria-pressed')), 'true');
assert.equal(await page.evaluate(() => document.querySelector('#fullMaximize').disabled), true);
// Genuine fullscreen is its own presentation, not a bigger maximized window.
assert.equal(await page.evaluate(() => document.body.dataset.presentation), 'fullscreen');

await page.evaluate(() => window.ShavinBridge.fullscreen(false));
await page.waitForFunction(() => document.body.dataset.fullscreen === 'false');
assert.equal(await page.evaluate(() => document.querySelector('#fullFullscreen').getAttribute('aria-pressed')), 'false');
assert.equal(await page.evaluate(() => document.querySelector('#fullMaximize').disabled), false);
assert.equal(await page.evaluate(() => document.body.dataset.presentation), 'normal');

await page.evaluate(() => window.ShavinBridge.maximize(true));
await page.waitForFunction(() => document.body.dataset.maximized === 'true');
assert.equal(await page.evaluate(() => document.querySelector('#fullMaximize').getAttribute('aria-pressed')), 'true');
assert.equal(await page.evaluate(() => document.body.dataset.presentation), 'maximized');

await page.evaluate(() => window.ShavinBridge.minimize());
await page.waitForFunction(() => window.__hostState.minimized === true);

// ---------- leaving the full surface clears the caption report ----------
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForFunction(() => document.body.dataset.mode === 'popup');
assert.equal(await page.evaluate(() => document.body.dataset.presentation), 'normal');
const cleared = await page.evaluate(() =>
  [...window.__hostMessages].reverse().find((message) => message.action === 'windowChrome'));
assert.ok(cleared, 'leaving the full surface must report the cleared caption');
assert.equal(cleared.drag, undefined, 'the dock and popup keep a plain client area');

// ---------- a stale fullscreen message cannot mark a popup as fullscreen ----------
await page.evaluate(() => {
  window.ShavinHost.windowStateChanged({ mode: 'popup', fullscreen: true, maximized: true, minimized: true });
});
await page.waitForTimeout(50);
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'popup');
assert.equal(await page.evaluate(() => document.body.dataset.fullscreen), 'false');
assert.equal(await page.evaluate(() => document.body.dataset.maximized), 'false');
assert.equal(await page.evaluate(() => window.ShavinApp._fullscreen), false);
assert.equal(await page.evaluate(() => window.ShavinApp._maximized), false);

// ---------- a window-state snapshot carries the mode too ----------
await page.evaluate(() => {
  window.ShavinHost.windowStateChanged({ mode: 'full', fullscreen: true, maximized: false, minimized: false });
});
await page.waitForFunction(() => document.body.dataset.mode === 'full');
assert.equal(await page.evaluate(() => document.body.dataset.fullscreen), 'true');
assert.equal(await page.evaluate(() => window.ShavinApp._fullscreen), true);
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForFunction(() => document.body.dataset.mode === 'popup');
assert.equal(await page.evaluate(() => document.body.dataset.fullscreen), 'false');

// ---------- close returns to the dock ----------
await page.evaluate(() => window.ShavinBridge.close());
await page.waitForFunction(() => document.body.dataset.mode === 'dock');
assert.equal(await page.evaluate(() => document.body.dataset.fullscreen), 'false');

// ---------- a resize storm runs the layout reads once per frame ----------
await page.evaluate(() => {
  window.__resizeCounts = { fit: 0, affordance: 0, overlays: 0 };
  const app = window.ShavinApp;
  app.fitNoteFields = () => { window.__resizeCounts.fit += 1; };
  app.updatePanelScrollAffordance = () => { window.__resizeCounts.affordance += 1; };
  app.flushDeferredOverlays = () => { window.__resizeCounts.overlays += 1; };
  for (let index = 0; index < 25; index += 1) window.dispatchEvent(new Event('resize'));
});
await page.evaluate(() => new Promise((resolve) => {
  requestAnimationFrame(() => requestAnimationFrame(resolve));
}));
assert.deepEqual(await page.evaluate(() => window.__resizeCounts), { fit: 1, affordance: 1, overlays: 1 });

assert.deepEqual(errors, [], `the page logged errors: ${errors.join('; ')}`);
await browser.close();
console.log('Window-state transitions and resize coalescing passed against the mocked host.');
