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
await page.locator('#popupSettings').click();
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

assert.deepEqual(errors, []);
console.log('dock hover browser validation OK');
await browser.close();
