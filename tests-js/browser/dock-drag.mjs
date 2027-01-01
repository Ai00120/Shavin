// Chromium validation for the dock drag gesture (DCK-05) through a mock host:
// a short click still opens the popup, a drag past the threshold posts exactly
// one native drag and never opens the popup, pointercancel is inert, and the
// persisted snap distance reaches the host on load and from the settings UI.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(err.message));

await page.addInitScript(() => {
  window.__hostMessages = [];
  window.__mockData = {
    schemaVersion: 3,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali' },
    notes: {},
    events: [],
    tasks: [],
    meta: {}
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
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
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
await page.waitForTimeout(500);

const mode = () => page.evaluate(() => document.body.dataset.mode);
const messages = (action) => page.evaluate(
  (name) => window.__hostMessages.filter((message) => message.action === name),
  action
);
const toDock = async () => {
  await page.mouse.move(2, 2);
  await page.evaluate(() => window.ShavinBridge.mode('dock'));
  await page.waitForTimeout(200);
  assert.equal(await mode(), 'dock');
};
const orbBox = async () => {
  const box = await page.locator('#dockBtn').boundingBox();
  assert.ok(box, 'the dock orb must be laid out');
  return box;
};

assert.equal(await page.evaluate(() => window.ShavinBridge.isHost), true);
// AC-3: the persisted snap distance reaches the host on load.
assert.ok(
  (await messages('dockSnap')).some((message) => message.distance === 24),
  'the default snap distance is sent to the host on load'
);

// AC-2: a short click still opens the popup and never posts a drag.
await page.locator('#dockBtn').click();
await page.waitForTimeout(120);
assert.equal(await mode(), 'popup', 'a short click opens the popup');
assert.equal((await messages('drag')).length, 0, 'a click must not start a native drag');
await toDock();

// AC-1 + AC-2: crossing the threshold posts one drag and suppresses the click.
let box = await orbBox();
const centerX = box.x + box.width / 2;
const centerY = box.y + box.height / 2;
await page.mouse.move(centerX, centerY);
await page.mouse.down();
await page.mouse.move(centerX + 24, centerY + 18, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(120);
assert.equal((await messages('drag')).length, 1, 'a drag past the threshold posts exactly one native drag');
assert.equal(await mode(), 'dock', 'the synthetic click after a drag must not open the popup');
await page.screenshot({ path: path.join(OUT, 'dock-after-drag.png') });

// The pointer is still on the orb (the host moves the window with it), so the
// drag must not hand the resting pointer straight back to hover: otherwise the
// popup would open on release and close again on the next leave.
await page.waitForTimeout(500);
assert.equal(await mode(), 'dock', 'hover must not reopen while the pointer rests on the orb after a drag');
await page.mouse.move(2, 2);
await page.waitForTimeout(80);
await page.mouse.move(centerX, centerY);
await page.waitForTimeout(500);
assert.equal(await mode(), 'popup', 'a fresh approach after a drag opens the popup again');
await toDock();

// FI-01: a fast gesture that leaves the orb in a single move is still a drag,
// because the pointer is captured on pointerdown.
box = await orbBox();
const fastBefore = (await messages('drag')).length;
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 90);
await page.mouse.up();
await page.waitForTimeout(120);
assert.equal(
  (await messages('drag')).length,
  fastBefore + 1,
  'a fast gesture that leaves the orb still starts the drag'
);
assert.equal(await mode(), 'dock', 'the fast drag must not open the popup');
await page.mouse.move(2, 2);
await page.waitForTimeout(80);
await toDock();

// Keyboard activation is never suppressed by the drag click window.
await page.locator('#dockBtn').focus();
await page.keyboard.press('Enter');
await page.waitForTimeout(120);
assert.equal(await mode(), 'popup', 'Enter still opens the popup right after a drag');
await toDock();

// The suppression window expires, so the next intentional click works.
await page.waitForTimeout(320);
await page.locator('#dockBtn').click();
await page.waitForTimeout(120);
assert.equal(await mode(), 'popup', 'a normal click works again after the drag suppression window');
await toDock();

// A sub-threshold movement stays a click.
box = await orbBox();
const beforeTap = (await messages('drag')).length;
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2 + 2);
await page.mouse.up();
await page.waitForTimeout(120);
assert.equal((await messages('drag')).length, beforeTap, 'movement under the threshold does not start a drag');
assert.equal(await mode(), 'popup', 'a sub-threshold press still opens the popup');
await toDock();

// pointercancel ends the gesture without a drag or a popup.
const beforeCancel = (await messages('drag')).length;
await page.evaluate(() => {
  const orb = document.getElementById('dockBtn');
  const rect = orb.getBoundingClientRect();
  const options = {
    bubbles: true, cancelable: true, pointerId: 77, pointerType: 'mouse',
    isPrimary: true, button: 0, buttons: 1,
    clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2
  };
  orb.dispatchEvent(new PointerEvent('pointerdown', options));
  orb.dispatchEvent(new PointerEvent('pointercancel', { ...options, buttons: 0 }));
});
await page.waitForTimeout(120);
assert.equal((await messages('drag')).length, beforeCancel, 'pointercancel must not start a native drag');
assert.equal(await mode(), 'dock', 'pointercancel must not open the popup');

// FI-04: a native DragMove can swallow the pointerup. A boundary event that
// carries no button (or another pointer's id) ends the gesture instead of
// leaving the tracker armed and hover dead for the rest of the session.
const beforeSwallow = (await messages('drag')).length;
box = await orbBox();
await page.evaluate(() => {
  const orb = document.getElementById('dockBtn');
  const rect = orb.getBoundingClientRect();
  const base = {
    bubbles: true, cancelable: true, pointerType: 'mouse', isPrimary: true,
    button: 0, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2
  };
  orb.dispatchEvent(new PointerEvent('pointerdown', { ...base, pointerId: 41, buttons: 1 }));
  orb.dispatchEvent(new PointerEvent('pointermove', {
    ...base, pointerId: 42, buttons: 0, clientX: base.clientX + 60, clientY: base.clientY + 60
  }));
});
await page.waitForTimeout(150);
assert.equal((await messages('drag')).length, beforeSwallow, 'a move with no button pressed does not start a drag');
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.waitForTimeout(500);
assert.equal(await mode(), 'popup', 'the tracker is not stuck after a swallowed pointerup');
await toDock();

// The host reports the end of a native move because it can swallow the
// pointerup. The reply carries the gesture id, so it ends the waiting gesture
// and a stale reply cannot reset a newer one.
await toDock();
box = await orbBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 20, { steps: 3 });
await page.waitForTimeout(80);
const firstDragId = (await messages('drag')).at(-1)?.dragId;
assert.ok(Number.isInteger(firstDragId), 'the drag message carries a gesture id');
assert.equal(await page.evaluate(() => window.ShavinApp._dockDrag.tracking), true);
await page.evaluate((id) => window.ShavinHost.dockDragEnded(id, true), firstDragId);
await page.waitForTimeout(80);
assert.equal(await page.evaluate(() => window.ShavinApp._dockDrag.tracking), false,
  'the host completion reply ends the gesture');
assert.equal(await page.evaluate(() => window.ShavinApp._activeDockDragId), null);
await page.mouse.up();
await page.waitForTimeout(80);
assert.equal(await mode(), 'dock', 'the reply-ended drag still suppresses the synthetic click');

// A stale reply for the previous gesture must not reset the current one.
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2 + 20, { steps: 3 });
await page.waitForTimeout(80);
const secondDragId = (await messages('drag')).at(-1)?.dragId;
assert.notEqual(secondDragId, firstDragId);
await page.evaluate((id) => window.ShavinHost.dockDragEnded(id, true), firstDragId);
await page.waitForTimeout(80);
assert.equal(await page.evaluate(() => window.ShavinApp._dockDrag.tracking), true,
  'a stale completion reply is ignored');
await page.evaluate((id) => window.ShavinHost.dockDragEnded(id, true), secondDragId);
await page.waitForTimeout(80);
assert.equal(await page.evaluate(() => window.ShavinApp._dockDrag.tracking), false);
await page.mouse.up();
await page.waitForTimeout(80);

// AC-3: changing the setting updates the preference and the host value.
await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSnapDistance: 8 }));
await page.waitForTimeout(150);
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.dockSnapDistance), 8);
assert.ok(
  (await messages('dockSnap')).some((message) => message.distance === 8),
  'the changed snap distance is sent to the host'
);

// AC-3: the settings surface exposes the same value.
await page.locator('#dockBtn').click();
await page.waitForTimeout(120);
await page.locator('#popupFull').click();
await page.waitForTimeout(300);
await page.locator('#fullSettings').click();
await page.waitForTimeout(250);
await selectSettingsSection(page, 'dock');
const snapSelect = page.locator('#modalRoot select:has(option[value="8"])');
assert.equal(await snapSelect.count(), 1, 'the settings surface has a snap distance select');
assert.equal(await snapSelect.inputValue(), '8', 'the stored value is shown');
await snapSelect.selectOption('16');
await page.waitForTimeout(150);
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.dockSnapDistance), 16);
assert.ok(
  (await messages('dockSnap')).some((message) => message.distance === 16),
  'a settings change reaches the host'
);
await page.screenshot({ path: path.join(OUT, 'dock-snap-setting-fa-dark.png') });

// The preference is persisted through the host save path, not only applied in
// memory (the browser fallback would use localStorage instead).
await page.waitForTimeout(900);
const saves = await messages('save');
assert.ok(saves.length > 0, 'the changed preference is saved');
assert.equal(
  saves.at(-1).data.preferences.dockSnapDistance,
  16,
  'the snap distance is part of the persisted document'
);

assert.deepEqual(errors, []);
console.log('dock drag browser validation OK');
await browser.close();
