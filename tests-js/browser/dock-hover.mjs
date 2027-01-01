// Chromium validation for dock hover-open (DCK-02) in the browser fallback:
// delay, leave-cancel, click fallback, the persisted on/off + delay settings,
// and suppression in full mode and while a modal is open.
import { chromium } from 'playwright';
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

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

const mode = () => page.evaluate(() => document.body.dataset.mode);
const moveAway = () => page.mouse.move(2, 2);
const hoverOrb = async () => {
  const box = await page.locator('#dockBtn').boundingBox();
  assert.ok(box, 'the dock orb must be laid out');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
};
const enterDock = async () => {
  await moveAway();
  await page.evaluate(() => window.ShavinBridge.mode('dock'));
  await page.waitForTimeout(150);
  assert.equal(await mode(), 'dock');
};

assert.equal(await mode(), 'dock');
assert.equal(await page.evaluate(() => window.ShavinBridge.isHost), false);

// AC-1: enter arms the delay, leave before it elapses cancels.
await hoverOrb();
await page.waitForTimeout(120);
assert.equal(await mode(), 'dock', 'the popup must not open before the 300 ms default delay');
await moveAway();
await page.waitForTimeout(400);
assert.equal(await mode(), 'dock', 'leaving before the delay must cancel the pending open');

// AC-1: staying past the delay opens the popup without a click.
await hoverOrb();
await page.waitForTimeout(450);
assert.equal(await mode(), 'popup', 'hover past the delay opens the popup');
assert.equal(await page.getAttribute('#dockBtn', 'aria-expanded'), 'true');
await page.screenshot({ path: path.join(OUT, 'hover-open-popup.png') });

// AC-5: a click is still immediate, not queued behind the hover delay.
await enterDock();
await page.locator('#dockBtn').click();
await page.waitForTimeout(60);
assert.equal(await mode(), 'popup', 'click must open the popup immediately (well under the 300 ms delay)');

// AC-4: the persisted switch turns hover off.
await enterDock();
await page.evaluate(() => window.ShavinApp.updatePrefs({ hoverOpenEnabled: false }));
await page.waitForTimeout(100);
assert.equal(await page.evaluate(() => window.ShavinApp.hoverGate().enabled), false);
await hoverOrb();
await page.waitForTimeout(500);
assert.equal(await mode(), 'dock', 'hover must do nothing while the setting is off');

// AC-4: the configured delay is honoured (200 ms instead of the default).
await moveAway();
await page.evaluate(() => window.ShavinApp.updatePrefs({ hoverOpenEnabled: true, hoverOpenDelayMs: 200 }));
await page.waitForTimeout(100);
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.hoverOpenDelayMs), 200);
await hoverOrb();
await page.waitForTimeout(120);
assert.equal(await mode(), 'dock', 'the shorter 200 ms delay has not elapsed yet');
await page.waitForTimeout(220);
assert.equal(await mode(), 'popup', 'the popup opens after the configured 200 ms delay');

// AC-3: full mode suppresses hover.
await enterDock();
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(150);
await page.evaluate(() => document.getElementById('dockBtn').dispatchEvent(new PointerEvent('pointerenter')));
await page.waitForTimeout(400);
assert.equal(await mode(), 'full', 'hover must be suppressed in full mode');

// AC-3: an open modal suppresses hover even if the dock becomes visible.
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForTimeout(150);
await page.locator('#popupFull').click();
await page.waitForTimeout(300);
await page.locator('#fullSettings').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#modalRoot .modal-backdrop').count(), 1, 'the settings modal is open');
await page.screenshot({ path: path.join(OUT, 'hover-settings.png') });
await page.evaluate(() => window.ShavinBridge.mode('dock'));
await page.waitForTimeout(150);
const modalGate = await page.evaluate(() => window.ShavinApp.hoverGate());
assert.equal(modalGate.modalOpen, true);
await page.evaluate(() => document.getElementById('dockBtn').dispatchEvent(new PointerEvent('pointerenter')));
await page.waitForTimeout(400);
assert.equal(await mode(), 'dock', 'hover must be suppressed while a modal is open');
await page.locator('#modalRoot .modal-close').click();
await page.waitForTimeout(200);
assert.equal(await page.locator('#modalRoot .modal-backdrop').count(), 0);

// Closing the modal restores hover with the stored delay.
await hoverOrb();
await page.waitForTimeout(300);
assert.equal(await mode(), 'popup', 'hover works again after the modal closes');

// The setting is persisted, not only applied in memory.
await page.waitForTimeout(900);
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')).preferences);
assert.equal(stored.hoverOpenEnabled, true);
assert.equal(stored.hoverOpenDelayMs, 200);

// ---- deterministic lifecycle: one session, one request ---------------------
// The browser build acknowledges a mode synchronously, so a delayed native
// acknowledgement is simulated at the single request point (openPopup). The
// guard must hold until the host answers, and repeated pointer events must not
// add a second request while it does.
const resetSession = () => page.evaluate(() => {
  const app = window.ShavinApp;
  app.releaseHoverOpening({ confirmed: false });
  app._hoverOpen.cancel();
  app._hoverOpen.endDrag();
  app._hoverReopenBlocked = false;
  window.ShavinBridge.mode('dock');
  return true;
});
const installRequestCounter = () => page.evaluate(() => {
  const app = window.ShavinApp;
  window.__hoverProbe = { popupRequests: 0, openCalls: 0 };
  if (!window.__originalBridgeMode) window.__originalBridgeMode = window.ShavinBridge.mode.bind(window.ShavinBridge);
  window.ShavinBridge.mode = (next, options) => {
    if (next === 'popup') window.__hoverProbe.popupRequests += 1;
    return window.__originalBridgeMode(next, options);
  };
  if (!window.__originalOpenPopup) window.__originalOpenPopup = app.openPopup.bind(app);
  app.openPopup = (options) => {
    window.__hoverProbe.openCalls += 1;
    return window.__originalOpenPopup(options);
  };
  return true;
});
const uninstallRequestCounter = () => page.evaluate(() => {
  const app = window.ShavinApp;
  window.ShavinBridge.mode = window.__originalBridgeMode;
  app.openPopup = window.__originalOpenPopup;
  return window.__hoverProbe;
});

for (const ackMs of [50, 250, 750]) {
  await resetSession();
  await installRequestCounter();
  // The request is sent at once; the host acknowledgement is held back and
  // released only after the simulated delay, so the guard is observable.
  await page.evaluate(() => {
    const app = window.ShavinApp;
    window.__hoverProbe.acked = false;
    app.openPopup = (options) => {
      window.__hoverProbe.openCalls += 1;
      window.__hoverProbe.ack = () => {
        window.__hoverProbe.acked = true;
        window.__originalOpenPopup(options);
      };
    };
  });
  // A genuine approach every iteration: the previous iteration left the real
  // pointer on the orb, and a stationary pointer fires no new boundary event.
  await moveAway();
  await hoverOrb();
  await page.waitForFunction(() => window.__hoverProbe.openCalls === 1);
  assert.equal(await mode(), 'dock', `ack ${ackMs}ms: the popup is not open before the host answers`);
  assert.equal(await page.evaluate(() => window.__hoverProbe.acked), false, `ack ${ackMs}ms: no confirmation yet`);
  // Repeated boundary events and a slow approach while the host is thinking.
  await page.evaluate(() => {
    const orb = document.getElementById('dockBtn');
    orb.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
    orb.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
    orb.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
  });
  assert.equal(await page.evaluate(() => window.__hoverProbe.openCalls), 1, `ack ${ackMs}ms: no duplicate request`);
  assert.equal(await mode(), 'dock', `ack ${ackMs}ms: still unconfirmed after repeated events`);
  await page.waitForTimeout(ackMs);
  await page.evaluate(() => window.__hoverProbe.ack());
  await page.waitForTimeout(150);
  const probe = await uninstallRequestCounter();
  assert.equal(probe.openCalls, 1, `ack ${ackMs}ms: one request for the whole session`);
  assert.equal(probe.popupRequests, 1, `ack ${ackMs}ms: one native popup message`);
  assert.equal(await mode(), 'popup', `ack ${ackMs}ms: the popup opens once the host confirms`);
  await page.screenshot({ path: path.join(OUT, `hover-ack-${ackMs}ms.png`) });
}

// Rapid enter/leave cycles never leave a pending deadline behind.
await resetSession();
await installRequestCounter();
for (let cycle = 0; cycle < 12; cycle += 1) {
  await page.evaluate(() => {
    const orb = document.getElementById('dockBtn');
    orb.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
    orb.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' }));
  });
  await page.waitForTimeout(40);
}
await page.waitForTimeout(400);
assert.equal(await mode(), 'dock', 'rapid enter/leave cycles never open the popup');
let probe = await uninstallRequestCounter();
assert.equal(probe.openCalls, 0, 'no request survived a rapid cycle');
assert.equal(await page.evaluate(() => window.ShavinApp._hoverOpen.pending()), false, 'no orphan deadline');

// Slow movement across the island: many small steps, still exactly one request.
await resetSession();
await installRequestCounter();
await moveAway();
const slowBox = await page.locator('#dockBtn').boundingBox();
assert.ok(slowBox, 'the dock orb must be laid out');
const slowY = slowBox.y + slowBox.height / 2;
const slowStartX = slowBox.x - 40;
await page.mouse.move(slowStartX, slowY);
for (let step = 1; step <= 10; step += 1) {
  await page.mouse.move(slowStartX + ((slowBox.width / 2 + 40) * step) / 10, slowY);
  await page.waitForTimeout(35);
}
await page.waitForTimeout(450);
assert.equal(await mode(), 'popup', 'slow movement across the island still opens the popup');
probe = await uninstallRequestCounter();
assert.equal(probe.popupRequests, 1, 'slow movement produces one popup message');

// A stationary pointer over the orb opens once and then stays open.
await resetSession();
await installRequestCounter();
await moveAway();
await hoverOrb();
await page.waitForTimeout(600);
assert.equal(await mode(), 'popup');
probe = await uninstallRequestCounter();
assert.equal(probe.popupRequests, 1, 'a stationary pointer produces one popup message');
await page.waitForTimeout(600);
assert.equal(await mode(), 'popup', 'the popup stays open while the pointer rests on the orb');

// Pointer type: touch has no hover, mouse and hover-capable pen do.
await moveAway();
await resetSession();
await installRequestCounter();
await page.evaluate(() => document.getElementById('dockBtn')
  .dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'touch' })));
await page.waitForTimeout(450);
assert.equal(await mode(), 'dock', 'a touch boundary event must not arm hover');
await page.evaluate(() => document.getElementById('dockBtn')
  .dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'pen' })));
await page.waitForTimeout(450);
assert.equal(await mode(), 'popup', 'a hover-capable pen opens the popup');
probe = await uninstallRequestCounter();
assert.equal(probe.popupRequests, 1, 'touch contributed no popup message');

// Keyboard activation stays immediate and never needs a simulated hover.
await moveAway();
await resetSession();
await installRequestCounter();
await page.evaluate(() => document.getElementById('dockBtn').focus());
await page.keyboard.press('Enter');
await page.waitForTimeout(80);
assert.equal(await mode(), 'popup', 'Enter on the focused orb opens the popup immediately');
probe = await uninstallRequestCounter();
assert.equal(probe.popupRequests, 1, 'keyboard activation sends one popup message');
// A click is not a hover session, so the machine must stay out of "opening":
// the guarded path is reserved for hover and a click can never be left holding it.
assert.equal(await page.evaluate(() => window.ShavinApp._hoverOpen.state), 'idle', 'a click does not occupy the hover machine');
assert.equal(await page.evaluate(() => window.ShavinApp._hoverOpening), false, 'a click releases the opening guard');

// 20 consecutive open/close cycles: one request each, no orphaned timer.
await resetSession();
await installRequestCounter();
for (let cycle = 0; cycle < 20; cycle += 1) {
  // A genuine new approach each time: leave the orb, then enter it again.
  await moveAway();
  await hoverOrb();
  await page.waitForTimeout(420);
  assert.equal(await mode(), 'popup', `cycle ${cycle + 1} opened`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  assert.equal(await mode(), 'dock', `cycle ${cycle + 1} closed`);
}
// Escape restores the dock beneath the still-stationary pointer. A fresh hover
// deadline at that point is legitimate; leave the island so pointerleave can
// cancel it, then assert the machine is quiescent after the final session.
await moveAway();
await page.waitForTimeout(350);
assert.equal(await mode(), 'dock', 'leaving after the final close keeps the popup closed');
probe = await uninstallRequestCounter();
assert.equal(probe.popupRequests, 20, 'each of the 20 sessions sent exactly one popup message');
assert.equal(await page.evaluate(() => window.ShavinApp._hoverOpen.pending()), false, 'no timer remains after pointerleave cancels the final hover');

// Drag then hover: the gesture owns the pointer, so no hover request is sent.
await resetSession();
await installRequestCounter();
const orbBox = await page.locator('#dockBtn').boundingBox();
await page.mouse.move(orbBox.x + orbBox.width / 2, orbBox.y + orbBox.height / 2);
await page.mouse.down();
await page.mouse.move(orbBox.x + orbBox.width / 2 + 14, orbBox.y + orbBox.height / 2 + 14, { steps: 3 });
await page.waitForTimeout(200);
await page.mouse.up();
await page.waitForTimeout(400);
probe = await uninstallRequestCounter();
assert.equal(probe.popupRequests, 0, 'a drag never becomes a hover request');
assert.equal(await mode(), 'dock', 'the drag did not open the popup');

assert.deepEqual(errors, []);
console.log('dock hover browser validation OK');
await browser.close();
