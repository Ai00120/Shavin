// Chromium validation for the in-app dock hint (SHV-08).
//
// The dock control used to carry a native `title`, which Chromium paints as an
// OS-level balloon pinned to the screen position it was opened at; after a
// dock -> popup/full transition it could stay detached on the desktop. This
// suite fails on that implementation and proves the replacement: the control
// keeps its accessible name but no native title, the page paints a bubble that
// is clamped inside the visible viewport, and the bubble hides immediately on
// leave, blur, Escape, a mode change and a resize, with no stale timer able to
// reopen it. Mouse, keyboard focus, touch, reduced motion, light/dark and
// forced colours are covered. Chromium is not Windows runtime evidence: real
// WPF/WebView2 capsule and desktop-composition behaviour stays NOT RUN.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseColor, compositeOver, contrastRatio, A11Y_TEXT_CONTRAST_MIN
} from '../../src/ShavinCalendar.App/Web/js/core/a11y.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const SHOW_DELAY_MS = 600;
const VIEWPORT = { width: 900, height: 700 };

const readTooltip = (page) => page.evaluate(() => {
  const el = document.getElementById('dockTooltip');
  if (!el) return { exists: false };
  const style = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  return {
    exists: true,
    hidden: el.classList.contains('hidden') || style.display === 'none' || rect.width === 0,
    text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
    placement: el.dataset.placement || '',
    pointerEvents: style.pointerEvents,
    background: style.backgroundColor,
    color: style.color,
    borderColor: style.borderTopColor,
    animationName: style.animationName,
    transitionDuration: style.transitionDuration,
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
    viewport: {
      width: document.documentElement.clientWidth,
      height: document.documentElement.clientHeight
    },
    orb: (() => {
      const box = document.getElementById('dockBtn').getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    })()
  };
});

const assertInsideViewport = (hint, where) => {
  const { rect, viewport } = hint;
  assert.ok(rect.left >= 0, `${where}: left edge ${rect.left} is on screen`);
  assert.ok(rect.top >= 0, `${where}: top edge ${rect.top} is on screen`);
  assert.ok(rect.right <= viewport.width + 0.5, `${where}: right edge ${rect.right} is inside ${viewport.width}`);
  assert.ok(rect.bottom <= viewport.height + 0.5, `${where}: bottom edge ${rect.bottom} is inside ${viewport.height}`);
};

const orbCentre = async (page) => {
  const box = await page.locator('#dockBtn').boundingBox();
  assert.ok(box, 'the dock control is laid out');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
};

const away = (page) => page.mouse.move(2, 2);

const hoverDock = async (page) => {
  const centre = await orbCentre(page);
  await page.mouse.move(centre.x, centre.y);
  return centre;
};

const setMode = async (page, mode) => {
  await page.evaluate((next) => window.ShavinBridge.mode(next), mode);
  await page.waitForTimeout(220);
  assert.equal(await page.evaluate(() => document.body.dataset.mode), mode, `mode is ${mode}`);
};

const launch = async (options = {}) => {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { ...VIEWPORT }, locale: 'fa-IR', timezoneId: 'Asia/Tehran', ...options
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
  await page.waitForTimeout(400);
  return { browser, context, page, errors };
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { ...VIEWPORT }, locale: 'fa-IR', timezoneId: 'Asia/Tehran' });
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(String(error)));
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

// ---- AC-1: the native balloon is gone, the accessible name stays -----------
const dockTag = await page.evaluate(() => {
  const orb = document.getElementById('dockBtn');
  return {
    title: orb.getAttribute('title'),
    domTitle: orb.title,
    ariaLabel: orb.getAttribute('aria-label'),
    role: orb.getAttribute('role') || orb.tagName.toLowerCase(),
    type: orb.getAttribute('type'),
    tabIndex: orb.tabIndex,
    expanded: orb.getAttribute('aria-expanded'),
    hasTooltip: Boolean(document.getElementById('dockTooltip'))
  };
});
assert.equal(dockTag.title, null, 'the dock control carries no native title attribute');
assert.equal(dockTag.domTitle, '', 'the dock control carries no native title property');
assert.ok(dockTag.ariaLabel && dockTag.ariaLabel.length > 4, 'the accessible name is preserved');
assert.equal(dockTag.role, 'button');
assert.equal(dockTag.type, 'button');
assert.equal(dockTag.tabIndex, 0, 'the dock control stays keyboard reachable');
assert.equal(dockTag.expanded, 'false');
assert.equal(dockTag.hasTooltip, true, 'the page owns the hint element');

// A repaint (timer tick, locale switch, appearance change) must not re-add it.
await page.evaluate(() => window.ShavinApp.refresh());
await page.evaluate(() => window.ShavinApp.updatePrefs({ textSize: 'large' }));
await page.waitForTimeout(200);
assert.equal(await page.getAttribute('#dockBtn', 'title'), null, 'a repaint never restores a native title');

const initial = await readTooltip(page);
assert.equal(initial.exists, true);
assert.equal(initial.hidden, true, 'the hint starts hidden');

// ---- AC-2: hover paints the clamped bubble after the delay ----------------
await page.evaluate(() => window.ShavinApp.updatePrefs({ hoverOpenEnabled: false }));
await page.waitForTimeout(120);
await away(page);
await hoverDock(page);
await page.waitForTimeout(200);
assert.equal((await readTooltip(page)).hidden, true, `nothing appears before the ${SHOW_DELAY_MS} ms delay`);
await page.waitForTimeout(SHOW_DELAY_MS);
let hint = await readTooltip(page);
assert.equal(hint.hidden, false, 'hovering the capsule shows the hint');
assert.equal(hint.text, await page.evaluate(() => window.ShavinApp.t('openCalendar')), 'the hint is the localized dock action');
assert.equal(hint.pointerEvents, 'none', 'the hint never captures a pointer event');
assert.equal(hint.placement, 'below', 'the bubble prefers the side with room');
assertInsideViewport(hint, 'hover');
assert.ok(hint.rect.top >= hint.orb.bottom, 'below means beside the capsule, not over it');
const hitsHint = await page.evaluate(({ x, y }) => {
  const hit = document.elementFromPoint(x, y);
  return Boolean(hit && hit.id === 'dockTooltip');
}, { x: hint.rect.left + hint.rect.width / 2, y: hint.rect.top + hint.rect.height / 2 });
assert.equal(hitsHint, false, 'the hint is not the hit target at its own centre');
await page.screenshot({ path: path.join(OUT, 'dock-tooltip-hover.png') });

// ---- AC-3: pointerleave hides immediately ---------------------------------
await away(page);
await page.waitForTimeout(120);
assert.equal((await readTooltip(page)).hidden, true, 'leaving the capsule hides the hint at once');

// ---- AC-3: a second approach re-arms it, Escape hides it ------------------
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 120);
assert.equal((await readTooltip(page)).hidden, false, 'a fresh approach shows the hint again');
await page.keyboard.press('Escape');
await page.waitForTimeout(80);
assert.equal((await readTooltip(page)).hidden, true, 'Escape dismisses the hint');

// ---- keyboard focus: the same hint without a delay ------------------------
await away(page);
await page.waitForTimeout(80);
await page.evaluate(() => document.getElementById('dockBtn').focus());
await page.waitForTimeout(60);
hint = await readTooltip(page);
assert.equal(hint.hidden, false, 'keyboard focus shows the hint immediately, not after a delay');
assertInsideViewport(hint, 'focus');
await page.evaluate(() => document.getElementById('dockBtn').focus());
await page.evaluate(() => document.activeElement.blur());
await page.waitForTimeout(80);
assert.equal((await readTooltip(page)).hidden, true, 'blur hides the hint');

// ---- AC-1 regression: a mode change leaves nothing behind -----------------
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 100);
assert.equal((await readTooltip(page)).hidden, false, 'the hint is up before the transition');
await setMode(page, 'popup');
hint = await readTooltip(page);
assert.equal(hint.hidden, true, 'the dock hint is gone as soon as the page leaves the dock box');
assert.ok(hint.rect.width === 0 || hint.rect.bottom <= hint.viewport.height, 'no bubble is painted on the popup surface');

// ---- AC-5: a pending deadline cannot survive the transition ---------------
await setMode(page, 'dock');
await away(page);
await hoverDock(page);
await page.waitForTimeout(220);
assert.equal((await readTooltip(page)).hidden, true, 'still inside the delay');
await setMode(page, 'popup');
await page.waitForTimeout(SHOW_DELAY_MS + 260);
assert.equal((await readTooltip(page)).hidden, true, 'the stale deadline never reopens the hint on another surface');
await setMode(page, 'dock');
await page.waitForTimeout(120);
assert.equal((await readTooltip(page)).hidden, true, 'returning to the dock does not resurrect it either');
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 120);
assert.equal((await readTooltip(page)).hidden, false, 'a genuine new approach still works');
await away(page);

// ---- AC-5: a resize invalidates the anchor --------------------------------
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 100);
assert.equal((await readTooltip(page)).hidden, false, 'the hint is up before the resize');
await page.setViewportSize({ width: 780, height: 640 });
await page.waitForTimeout(260);
assert.equal((await readTooltip(page)).hidden, true, 'a window resize drops the hint instead of leaving it anchored to the old box');
await page.setViewportSize({ ...VIEWPORT });
await page.waitForTimeout(200);

// ---- geometry: direction flips at the bottom edge, clamps at the side ------
const placeDock = async (left, top) => {
  await away(page);
  await page.evaluate(({ nextLeft, nextTop }) => {
    const view = document.getElementById('dockView');
    view.style.position = 'fixed';
    view.style.inset = 'auto';
    view.style.left = `${nextLeft}px`;
    view.style.top = `${nextTop}px`;
    view.style.width = '140px';
    view.style.height = '64px';
  }, { nextLeft: left, nextTop: top });
  await page.waitForTimeout(60);
};

await placeDock(40, 0);
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 120);
hint = await readTooltip(page);
assert.equal(hint.hidden, false);
assert.equal(hint.placement, 'below', 'a capsule at the top edge opens downwards');
assert.ok(Math.abs(hint.rect.top - (hint.orb.bottom + 8)) <= 1, 'the gap is the documented 8 px');
assertInsideViewport(hint, 'top-edge');

await placeDock(40, VIEWPORT.height - 64);
await away(page);
await page.waitForTimeout(80);
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 120);
hint = await readTooltip(page);
assert.equal(hint.hidden, false);
assert.equal(hint.placement, 'above', 'a capsule at the bottom edge opens upwards');
assert.ok(Math.abs(hint.rect.bottom - (hint.orb.top - 8)) <= 1, 'the bubble clears the capsule');
assertInsideViewport(hint, 'bottom-edge');

await placeDock(-40, 120);
await away(page);
await page.waitForTimeout(80);
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 120);
hint = await readTooltip(page);
assert.equal(hint.hidden, false);
assert.ok(hint.rect.left >= 6 - 0.5, `a capsule off the inline edge clamps the bubble (left ${hint.rect.left})`);
assertInsideViewport(hint, 'inline-edge');
await page.screenshot({ path: path.join(OUT, 'dock-tooltip-clamped.png') });

// The dock must go back to its resting box for the rest of the suite.
await page.evaluate(() => {
  const view = document.getElementById('dockView');
  view.style.cssText = '';
});
await away(page);
await page.waitForTimeout(120);

// ---- the native capsule has no room outside itself: clamp, never clip ------
await page.setViewportSize({ width: 150, height: 90 });
await page.waitForTimeout(220);
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 120);
hint = await readTooltip(page);
assert.equal(hint.hidden, false, 'the hint still appears in a capsule-sized viewport');
assert.equal(hint.placement, 'inside', 'with no room outside the anchor the bubble is reported as inside');
assertInsideViewport(hint, 'capsule');
const centre = await orbCentre(page);
await page.mouse.click(centre.x, centre.y);
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'popup', 'the dock click still reaches the control through the bubble');
assert.equal((await readTooltip(page)).hidden, true, 'opening the popup drops the hint');
await page.setViewportSize({ ...VIEWPORT });
await setMode(page, 'dock');
await away(page);
await page.waitForTimeout(160);

// ---- light, dark and high contrast ---------------------------------------
const themeContrast = async (theme) => {
  await page.evaluate((next) => window.ShavinApp.updatePrefs({ theme: next }), theme);
  await page.waitForTimeout(280);
  await away(page);
  await hoverDock(page);
  await page.waitForTimeout(SHOW_DELAY_MS + 150);
  const measured = await readTooltip(page);
  assert.equal(measured.hidden, false, `${theme}: the hint is visible`);
  assertInsideViewport(measured, `${theme}`);
  // The page is transparent (the native window supplies the desktop), so the
  // browser canvas is the worst-case backdrop for the translucent bubble.
  const solid = compositeOver(parseColor(measured.background), parseColor('rgba(255,255,255,1)'));
  const ratio = contrastRatio(parseColor(measured.color), solid);
  assert.ok(ratio >= A11Y_TEXT_CONTRAST_MIN, `${theme}: hint text contrast ${ratio.toFixed(2)} is at least ${A11Y_TEXT_CONTRAST_MIN}`);
  await page.screenshot({ path: path.join(OUT, `dock-tooltip-${theme}.png`) });
  await away(page);
  await page.waitForTimeout(100);
  return measured;
};
const dark = await themeContrast('dark');
const light = await themeContrast('light');
const high = await themeContrast('high-contrast');
assert.notEqual(dark.background + dark.color, light.background + light.color, 'the hint follows the theme palette');
assert.equal(high.background, 'rgb(0, 0, 0)', 'high contrast keeps its solid black surface');
await page.evaluate(() => window.ShavinApp.updatePrefs({ theme: 'dark' }));
await page.waitForTimeout(250);

// ---- English locale -------------------------------------------------------
await page.evaluate(() => window.ShavinApp.setLocale('en'));
await page.waitForTimeout(400);
await away(page);
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 150);
hint = await readTooltip(page);
assert.equal(hint.hidden, false);
assert.match(hint.text, /[A-Za-z]/, 'the hint is translated with the rest of the UI');
assert.doesNotMatch(hint.text, /[\u0600-\u06FF]/, 'no Persian string is hard-coded in the English UI');
await away(page);
await page.evaluate(() => window.ShavinApp.setLocale('fa'));
await page.waitForTimeout(350);

// ---- forced colours -------------------------------------------------------
await page.emulateMedia({ forcedColors: 'active' });
await page.waitForTimeout(200);
await away(page);
await hoverDock(page);
await page.waitForTimeout(SHOW_DELAY_MS + 150);
const forced = await readTooltip(page);
assert.equal(forced.hidden, false, 'forced colours keep the hint visible');
assertInsideViewport(forced, 'forced-colors');
assert.notEqual(forced.background, 'rgba(0, 0, 0, 0)', 'forced colours paint a system surface, not a transparent box');
assert.notEqual(forced.borderColor, 'rgba(0, 0, 0, 0)', 'forced colours keep a system border');
await page.screenshot({ path: path.join(OUT, 'dock-tooltip-forced-colors.png') });
await page.emulateMedia({ forcedColors: 'none' });
await away(page);
await page.waitForTimeout(120);

assert.deepEqual(errors, [], `no page errors: ${errors.join(' | ')}`);
await context.close();
await browser.close();

// ---- reduced motion -------------------------------------------------------
{
  const reduced = await launch({ reducedMotion: 'reduce' });
  await reduced.page.evaluate(() => window.ShavinApp.updatePrefs({ hoverOpenEnabled: false }));
  await reduced.page.waitForTimeout(120);
  await hoverDock(reduced.page);
  await reduced.page.waitForTimeout(SHOW_DELAY_MS + 150);
  const hint = await readTooltip(reduced.page);
  assert.equal(hint.hidden, false, 'reduced motion still shows the hint');
  assert.ok(hint.animationName === 'none' || hint.animationName === '', 'reduced motion paints no entrance animation');
  assert.equal(hint.transitionDuration, '0s', 'reduced motion paints no transition');
  assert.deepEqual(reduced.errors, [], `reduced motion: no page errors ${reduced.errors.join(' | ')}`);
  await reduced.context.close();
  await reduced.browser.close();
}

// ---- touch ---------------------------------------------------------------
{
  const touch = await launch({ hasTouch: true, isMobile: false });
  // A synthetic touch boundary event arms nothing, and a tap opens the popup.
  await touch.page.evaluate(() => {
    document.getElementById('dockBtn').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch', bubbles: false }));
  });
  await touch.page.waitForTimeout(SHOW_DELAY_MS + 200);
  assert.equal((await readTooltip(touch.page)).hidden, true, 'a touch pointer never arms the hint');
  const centre = await orbCentre(touch.page);
  await touch.page.touchscreen.tap(centre.x, centre.y);
  await touch.page.waitForTimeout(300);
  assert.equal(await touch.page.evaluate(() => document.body.dataset.mode), 'popup', 'a tap still opens the popup');
  assert.equal((await readTooltip(touch.page)).hidden, true, 'a tap leaves no hint behind');
  assert.deepEqual(touch.errors, [], `touch: no page errors ${touch.errors.join(' | ')}`);
  await touch.context.close();
  await touch.browser.close();
}

console.log('dock tooltip browser validation OK');
