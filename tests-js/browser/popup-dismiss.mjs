// Chromium validation for the dock -> popup dismiss behaviour (DCK-03/DCK-04)
// in the browser fallback: crossing the gap, the final leave, the temporary and
// persisted pins, and the modal / context-menu / text-field suppression.
//
// The host window is resized when the popup opens, so the pointer leaves the
// popup window by travelling over the desktop; the browser fallback has no
// desktop, so pointer boundary events are mocked with dispatchEvent.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });
const CLOSE_DELAY = 300;
// Mirrors DOCK_HOVER_CROSSING_MIN_MS; the host region replaces it on Windows.
const CROSSING = 1500;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(err.message));

const ready = () => page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.waitForTimeout(300);

const mode = () => page.evaluate(() => document.body.dataset.mode);
const dismiss = () => page.evaluate(() => ({
  open: window.ShavinApp._dismiss.open,
  pending: window.ShavinApp._dismiss.pending(),
  pinned: window.ShavinApp._dismiss.pinned,
  pointerInside: window.ShavinApp._dismiss.pointerInside,
  suppressed: window.ShavinApp._dismiss.suppressed,
  region: window.ShavinApp._dismiss.region,
  hostTracked: window.ShavinApp._dismiss.hostTracked,
  deadlineMs: window.ShavinApp._dismiss.deadlineMs,
  reopenBlocked: window.ShavinApp._hoverReopenBlocked
}));
const pinAttribute = () => page.getAttribute('#popupPin', 'data-pin');
const leavePopup = () => page.evaluate(() => document.getElementById('popupView').dispatchEvent(new PointerEvent('pointerleave')));
const enterPopup = () => page.evaluate(() => document.getElementById('popupView').dispatchEvent(new PointerEvent('pointerenter')));
const clickId = (id) => page.evaluate((target) => document.getElementById(target).click(), id);
// UX-DOCK-01: the host reports dock/crossing/popup/outside while a hover popup
// is open. The browser build has no native cursor, so the sample is delivered
// through the same bridge event the host uses.
const sendRegion = (region, seq) =>
  page.evaluate((payload) => window.ShavinApp.onBridgeEvent('hover-pointer-region', payload), { region, seq });
const forceHoverSession = () => page.evaluate(() => {
  const machine = window.ShavinApp._dismiss;
  machine.closed();
  machine.setPin('none');
  machine.setSuppressed(false);
  return machine.opened({ source: 'hover' });
});
const hoverOrb = async () => {
  const box = await page.locator('#dockBtn').boundingBox();
  assert.ok(box, 'the dock orb must be laid out');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
};
const toDock = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('dock'));
  await page.waitForTimeout(120);
  assert.equal(await mode(), 'dock');
};

assert.equal(await mode(), 'dock');
assert.equal(await page.evaluate(() => window.ShavinBridge.isHost), false);

// The close delay is the persisted preference, not a hard-coded value.
await page.evaluate((ms) => window.ShavinApp.updatePrefs({ hoverCloseDelayMs: ms }), CLOSE_DELAY);
await page.waitForTimeout(120);
assert.equal(await page.evaluate(() => window.ShavinApp._dismiss.delayMs), CLOSE_DELAY);

// AC-1: hovering the dock opens the popup, and crossing into it keeps it open.
await hoverOrb();
await page.waitForTimeout(450);
assert.equal(await mode(), 'popup', 'hover past the open delay opens the popup');
await page.screenshot({ path: path.join(OUT, 'popup-dismiss-open.png') });
assert.equal((await dismiss()).pending, false, 'the browser popup is entered as soon as it renders');
await leavePopup();
await page.waitForTimeout(120);
assert.equal(await mode(), 'popup', 'the popup must not close while the pointer is crossing the gap');
await enterPopup();
await page.waitForTimeout(CLOSE_DELAY + 200);
assert.equal(await mode(), 'popup', 'arriving in the popup cancels the pending close');
assert.equal((await dismiss()).pointerInside, true);

// The host moves the window under a stationary pointer, so pointerenter is not
// guaranteed. A move or a press inside the panel is an arrival too.
await leavePopup();
await page.waitForTimeout(60);
assert.equal((await dismiss()).pending, true, 'leaving arms the close deadline');
await page.evaluate(() => document.getElementById('popupView')
  .dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 9, isPrimary: true })));
assert.equal((await dismiss()).pending, false, 'a pointer move inside the panel cancels the deadline');
await leavePopup();
await page.waitForTimeout(60);
await page.evaluate(() => document.getElementById('popupView')
  .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, isPrimary: true, button: 0, buttons: 1 })));
assert.equal((await dismiss()).pending, false, 'a press inside the panel cancels the deadline');
await enterPopup();

// AC-2: the final leave closes the popup after the configured delay.
await leavePopup();
await page.waitForTimeout(120);
assert.equal(await mode(), 'popup', 'the close delay has not elapsed yet');
await page.waitForTimeout(CLOSE_DELAY + 200);
assert.equal(await mode(), 'dock', 'the final leave closes the popup after the delay');
assert.equal((await dismiss()).open, false);

// R-08: a pointer still resting on the orb must not reopen the popup in a loop.
assert.equal((await dismiss()).reopenBlocked, true);
// FI-07: the old duplicate pointercancel listener cleared this block again.
await page.evaluate(() => document.getElementById('dockBtn')
  .dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 5, isPrimary: true, buttons: 0 })));
assert.equal((await dismiss()).reopenBlocked, true, 'pointercancel must not lift the reopen block');
await page.evaluate(() => document.getElementById('dockBtn').dispatchEvent(new PointerEvent('pointerenter')));
await page.waitForTimeout(450);
assert.equal(await mode(), 'dock', 'hover must wait for a fresh approach after an automatic close');
await page.evaluate(() => document.getElementById('dockBtn').dispatchEvent(new PointerEvent('pointerleave')));
await page.evaluate(() => document.getElementById('dockBtn').dispatchEvent(new PointerEvent('pointerenter')));
await page.waitForTimeout(450);
assert.equal(await mode(), 'popup', 'leaving and re-entering the orb opens the popup again');

// AC-3: a temporary pin blocks the hover close and ends with the session.
await clickId('popupPin');
assert.equal(await pinAttribute(), 'temp');
assert.equal(await page.getAttribute('#popupPin', 'aria-pressed'), 'true');
await leavePopup();
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup', 'a temporarily pinned popup ignores the hover close');
assert.equal((await dismiss()).pending, false);
await page.screenshot({ path: path.join(OUT, 'popup-pinned.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
assert.equal(await mode(), 'dock', 'Escape closes a pinned popup');
assert.equal((await dismiss()).pinned, 'none', 'a temporary pin does not survive the session');

// AC-3: a sticky pin is persisted and still blocks the hover close.
await toDock();
await clickId('dockBtn');
await page.waitForTimeout(150);
assert.equal(await mode(), 'popup');
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup', 'a click-opened popup is not closed by the hover delay');
await clickId('popupPin');
await clickId('popupPin');
assert.equal(await pinAttribute(), 'sticky');
assert.equal(await page.getAttribute('#popupPin', 'aria-pressed'), 'true');
await page.waitForTimeout(600);
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')).preferences);
assert.equal(stored.popupPinSticky, true, 'the sticky pin is persisted, not only applied in memory');
await leavePopup();
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup', 'a sticky pin ignores the hover close');

await page.reload({ waitUntil: 'networkidle' });
await ready();
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => window.ShavinApp._dismiss.pinned), 'sticky', 'the sticky pin is restored on load');
await clickId('dockBtn');
await page.waitForTimeout(150);
assert.equal(await mode(), 'popup');
assert.equal(await pinAttribute(), 'sticky', 'the restored pin is shown on the popup head');
await clickId('popupPin');
assert.equal(await pinAttribute(), 'none');
await page.waitForTimeout(600);
assert.equal(
  await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')).preferences.popupPinSticky),
  false,
  'unpinning clears the persisted pin'
);
await toDock();

// AC-4: an open modal suspends the hover close and the close resumes after it.
await clickId('dockBtn');
await page.waitForTimeout(150);
// P1: settings no longer opens over the popup; the event editor does, from
// today's quick menu — the modal-over-popup case this AC is about.
await page.locator('#popupTitle').click({ button: 'right' });
await page.waitForTimeout(200);
await page.locator('#quickMenu .quick-menu-item[data-action="add-event"]').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#modalRoot .modal-backdrop').count(), 1, 'the event editor modal is open');
await leavePopup();
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup', 'an open modal blocks the hover close');
assert.equal((await dismiss()).suppressed, true);
await page.evaluate(() => {
  // The event editor's dismiss control is its Cancel action (it has no
  // .modal-close button — that class belongs to the settings dialog).
  const cancel = [...document.querySelectorAll('#modalRoot .modal-actions button')]
    .find((button) => button.classList.contains('subtle-btn'));
  cancel?.click();
});
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'dock', 'closing the modal resumes the pending close');

// AC-4 + AC-5: a focused text field blocks the close and Escape only blurs it.
await clickId('dockBtn');
await page.waitForTimeout(150);
await page.evaluate(() => document.getElementById('popupNote').focus());
await leavePopup();
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup', 'a focused note field blocks the hover close');
assert.equal((await dismiss()).suppressed, true);
await page.keyboard.press('Escape');
await page.waitForTimeout(120);
assert.equal(await mode(), 'popup', 'Escape inside a text field leaves the field, it does not close the popup');
assert.notEqual(
  await page.evaluate(() => document.activeElement.id),
  'popupNote',
  'the first Escape blurs the field instead of dismissing the popup'
);
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'dock', 'the close resumes once the text field no longer holds focus');

// AC-4: the platform context menu suspends the close until the next interaction.
await clickId('dockBtn');
await page.waitForTimeout(150);
await page.evaluate(() => document.getElementById('popupView').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
await leavePopup();
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup', 'the context menu blocks the hover close');
await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'dock', 'the next interaction resumes the close');

// UX-DOCK-01: the Windows host samples the real cursor and reports the region
// while a hover-opened popup is crossing the desktop gap. A safe region (dock,
// corridor, popup) removes the layout budget; only "outside" arms the user's
// close delay. The browser build receives the same samples through the bridge.
await clickId('dockBtn');
await page.waitForTimeout(150);
assert.equal(await mode(), 'popup');
await forceHoverSession();
assert.equal((await dismiss()).pending, true, 'the layout crossing budget is the fallback');
await sendRegion('dock', 1);
let state = await dismiss();
assert.equal(state.region, 'dock');
assert.equal(state.hostTracked, true);
assert.equal(state.pending, false, 'a pointer on the dock arms no close');
await page.waitForTimeout(CROSSING + 250);
assert.equal(await mode(), 'popup', 'the popup stays open while the pointer rests on the dock');

await sendRegion('crossing', 2);
assert.equal((await dismiss()).pending, false, 'the gap between the two boxes is a safe region');
await sendRegion('outside', 3);
state = await dismiss();
assert.equal(state.pending, true, 'a real leave arms the close');
assert.equal(state.deadlineMs, CLOSE_DELAY, 'the user delay owns the leave, not the crossing budget');
await sendRegion('popup', 4);
state = await dismiss();
assert.equal(state.pending, false, 'arriving in the popup cancels the deadline');
assert.equal(state.pointerInside, true);
await sendRegion('dock', 5);
assert.equal((await dismiss()).pending, false, 'moving back from the popup to the dock stays open');
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup');
await leavePopup();
assert.equal((await dismiss()).pending, false, 'the host sample decides, a page leave does not race it');
await sendRegion('outside', 6);
assert.equal((await dismiss()).pending, true);
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'dock', 'leaving both boxes closes after the configured delay');

// A sample queued before a close cannot arm the next session.
await clickId('dockBtn');
await page.waitForTimeout(150);
await forceHoverSession();
await sendRegion('dock', 20);
assert.equal((await dismiss()).region, 'dock');
await sendRegion('outside', 10);
state = await dismiss();
assert.equal(state.region, 'dock', 'an older sample is ignored');
assert.equal(state.pending, false, 'the stale sample cannot arm a close');
// A fast move with no corridor sample must not arm anything either.
await sendRegion('popup', 21);
assert.equal((await dismiss()).pending, false, 'a direct dock -> popup jump is safe');
await sendRegion('outside', 22);
assert.equal((await dismiss()).pending, true, 'the next real leave still arms the close');
await toDock();

// UX-DOCK-04: the popup the user dragged away from the dock. The host keeps
// reporting the travel corridor for the whole way (HoverCrossing bridges the
// facing edges of the two boxes, whatever their relative position), so the page
// must stay open on that path and still close on a genuine departure.
await clickId('dockBtn');
await page.waitForTimeout(150);
await forceHoverSession();
await sendRegion('dock', 30);
assert.equal((await dismiss()).pending, false, 'the orb is the start of the travel');
for (const seq of [31, 32, 33]) {
  await sendRegion('crossing', seq);
  assert.equal((await dismiss()).pending, false, 'the corridor to a moved popup arms no deadline');
}
await sendRegion('popup', 34);
assert.equal((await dismiss()).pointerInside, true);
await page.waitForTimeout(CROSSING + 250);
assert.equal(await mode(), 'popup', 'the popup survives the whole travel');
await sendRegion('outside', 35);
state = await dismiss();
assert.equal(state.pending, true, 'leaving both boxes arms the close');
assert.equal(state.deadlineMs, CLOSE_DELAY);
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'dock', 'a genuine departure still closes the moved popup');
await toDock();

// Escape still dismisses while a host session is tracking.
await clickId('dockBtn');
await page.waitForTimeout(150);
await forceHoverSession();
await sendRegion('dock', 40);
assert.equal((await dismiss()).pending, false);
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
assert.equal(await mode(), 'dock', 'Escape keeps its dismissal path');
assert.equal(await page.locator('#modalRoot .modal-backdrop').count(), 0);

// An open modal still suspends a host-reported leave.
await clickId('dockBtn');
await page.waitForTimeout(150);
await page.locator('#popupTitle').click({ button: 'right' });
await page.waitForTimeout(200);
await page.locator('#quickMenu .quick-menu-item[data-action="add-event"]').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#modalRoot .modal-backdrop').count(), 1);
await sendRegion('outside', 50);
state = await dismiss();
assert.equal(state.suppressed, true);
assert.equal(state.pending, false, 'an active dialog blocks the host leave too');
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup');
await page.evaluate(() => {
  // The event editor's dismiss control is its Cancel action (it has no
  // .modal-close button — that class belongs to the settings dialog).
  const cancel = [...document.querySelectorAll('#modalRoot .modal-actions button')]
    .find((button) => button.classList.contains('subtle-btn'));
  cancel?.click();
});
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'dock', 'closing the dialog resumes the host leave');
await toDock();

// Repeated surface transitions: every open/close pair settles, and a fast
// dock -> popup move never leaves a deadline or a session behind.
await toDock();
for (let cycle = 0; cycle < 10; cycle += 1) {
  await clickId('dockBtn');
  await page.waitForTimeout(120);
  assert.equal(await mode(), 'popup', `cycle ${cycle + 1} opened`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  assert.equal(await mode(), 'dock', `cycle ${cycle + 1} closed`);
}
assert.equal((await dismiss()).open, false, 'the last close ended the dismiss session');
assert.equal((await dismiss()).pending, false, 'no deadline survived the transitions');

// A rapid dock -> popup move with a host sample in flight: the newest region
// wins and a stale one cannot arm a close.
await clickId('dockBtn');
await page.waitForTimeout(150);
await forceHoverSession();
await sendRegion('dock', 60);
await sendRegion('crossing', 61);
await sendRegion('popup', 62);
assert.equal((await dismiss()).pointerInside, true, 'the rapid move arrives in the popup');
assert.equal((await dismiss()).pending, false, 'no close is armed on the way in');
await page.waitForTimeout(CLOSE_DELAY + 250);
assert.equal(await mode(), 'popup', 'the popup survives the rapid crossing');
await sendRegion('outside', 63);
assert.equal((await dismiss()).pending, true, 'a genuine departure still arms the close');
await toDock();

assert.deepEqual(errors, []);
console.log('dock popup dismiss browser validation OK');
await browser.close();
