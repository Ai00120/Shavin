// Chromium validation for the portable (no host) dock panel drag: free move,
// snap-left, drag-away-to-undock and a repeated dock/undock cycle. The Windows
// host owns the native window; this proves the browser build moves its own
// panel box with the same policy instead of leaving the orb fixed.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(err.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(300);

assert.equal(await page.evaluate(() => window.ShavinBridge.isHost), false,
  'this suite must run without the native host');

const orbBox = async () => {
  const box = await page.locator('#dockBtn').boundingBox();
  assert.ok(box, 'the dock orb must be laid out');
  return box;
};
const viewBox = async () => {
  const box = await page.locator('#dockView').boundingBox();
  assert.ok(box, 'the dock view must be laid out');
  return box;
};
const center = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const near = (actual, expected, tolerance = 2) =>
  Math.abs(actual - expected) <= tolerance;

async function dragBy(dx, dy) {
  const start = center(await orbBox());
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(80);
}

// A first small drag turns the full-page dock surface into the panel box.
await dragBy(6, 6);
const base = await viewBox();
const orb = await orbBox();
assert.ok(base.width <= orb.width + 2, 'the panel box shrinks to the orb width');
assert.ok(base.height <= orb.height + 2, 'the panel box shrinks to the orb height');
assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('dockView')).position), 'fixed');

// Free move: the panel follows the pointer and stays floating.
await dragBy(220, 140);
let moved = await viewBox();
assert.ok(near(moved.x, base.x + 220), `free move x: ${moved.x} vs ${base.x + 220}`);
assert.ok(near(moved.y, base.y + 140), `free move y: ${moved.y} vs ${base.y + 140}`);

// A pointer cancel restores the box instead of dropping the panel midway.
const beforeCancel = await viewBox();
let cancelStart = center(await orbBox());
await page.mouse.move(cancelStart.x, cancelStart.y);
await page.mouse.down();
await page.mouse.move(cancelStart.x + 90, cancelStart.y + 60, { steps: 4 });
await page.waitForTimeout(60);
await page.evaluate(() => {
  const orb = document.getElementById('dockBtn');
  orb.dispatchEvent(new PointerEvent('pointercancel', {
    bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true
  }));
});
await page.waitForTimeout(80);
const restored = await viewBox();
assert.ok(near(restored.x, beforeCancel.x), `cancel restores x: ${restored.x} vs ${beforeCancel.x}`);
assert.ok(near(restored.y, beforeCancel.y), `cancel restores y: ${restored.y} vs ${beforeCancel.y}`);
await page.mouse.up();
await page.waitForTimeout(80);

// Snap-left: dropping near the left edge docks to the 8 px margin.
let start = center(await orbBox());
await page.mouse.move(start.x, start.y);
await page.mouse.down();
await page.mouse.move(2, start.y, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(80);
let docked = await viewBox();
assert.ok(near(docked.x, 8), `snap-left x: ${docked.x}`);

// Drag away: the panel undocks and stays where it was dropped.
await dragBy(200, 0);
let floating = await viewBox();
assert.ok(near(floating.x, 208), `undock x: ${floating.x}`);
assert.ok(!near(floating.x, 8), 'a drop 200 px from the edge must not stick');

// A repeated dock/undock cycle returns to the same resting boxes.
for (let cycle = 0; cycle < 2; cycle += 1) {
  start = center(await orbBox());
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(2, start.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  docked = await viewBox();
  assert.ok(near(docked.x, 8), `cycle ${cycle}: dock-left ${docked.x}`);

  await dragBy(200, 0);
  floating = await viewBox();
  assert.ok(near(floating.x, 208), `cycle ${cycle}: undock ${floating.x}`);
}

// A viewport resize must pull the panel back inside the page.
const corner = await viewBox();
await dragBy(
  (900 - corner.width - 10) - corner.x,
  (700 - corner.height - 10) - corner.y
);
const beforeResize = await viewBox();
assert.ok(beforeResize.x > 600, 'the panel starts outside the smaller viewport');
await page.setViewportSize({ width: 600, height: 500 });
await page.waitForTimeout(120);
const resized = await viewBox();
assert.ok(resized.x >= 0 && resized.y >= 0, 'the panel stays inside the resized viewport');
assert.ok(resized.x + resized.width <= 600, 'the panel stays inside the resized width');
assert.ok(resized.y + resized.height <= 500, 'the panel stays inside the resized height');

assert.deepEqual(errors, []);
await browser.close();
console.log('portable panel drag browser validation OK');
