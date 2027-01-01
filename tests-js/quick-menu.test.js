// Quick context menu + mini-calendar wheel contract (DCK-06): the destinations
// that exist, the keyboard focus order, the RTL-safe viewport clamp, and the
// wheel rules that keep text fields and scroll areas untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  quickMenuItems, menuIndexFor, clampMenuBox, wheelStepsMonth,
  normalizeWheelDelta, createWheelMonthStepper,
  QUICK_MENU_MARGIN_PX, WHEEL_MONTH_THRESHOLD_PX, WHEEL_MONTH_COOLDOWN_MS
} from '../src/ShavinCalendar.App/Web/js/ui/quick-menu.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const viewsJs = read('src/ShavinCalendar.App/Web/js/ui/views.js');
const quickMenuJs = read('src/ShavinCalendar.App/Web/js/ui/quick-menu.js');
const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
const styleCss = read('src/ShavinCalendar.App/Web/style.css');
const i18nJs = read('src/ShavinCalendar.App/Web/js/core/i18n.js');

test('the popup menu lists only destinations the daily panel owns', () => {
  const items = quickMenuItems();
  // P1: search and settings left the popup menu with the popup toolbar; they
  // remain full-surface destinations (asserted below).
  assert.deepEqual(items.map((item) => item.id), ['add-event', 'add-task', 'pin', 'close']);
  assert.deepEqual(items.map((item) => item.label), [
    'Add event', 'Add task', 'Pin popup', 'Close'
  ]);
  // Every entry must have a handler in the controller; a label without a
  // destination would be a silent failure.
  for (const item of items) {
    assert.match(appJs, new RegExp(`id === '${item.id}'`), `${item.id} must be wired`);
  }
});

test('the menu labels come from the active locale', () => {
  const strings = { addEvent: 'A', addTask: 'B', search: 'C', settings: 'D', pin: 'E', unpin: 'F', close: 'G' };
  const items = quickMenuItems({ t: (key) => strings[key] });
  assert.deepEqual(items.map((item) => item.label), ['A', 'B', 'E', 'G']);
  const pinned = quickMenuItems({ pinned: true, t: (key) => strings[key] });
  assert.equal(pinned.find((item) => item.id === 'pin').label, 'F', 'a pinned popup offers unpin');
  assert.equal(pinned.filter((item) => item.separatorBefore).length, 1, 'the pin group is separated once');
});

test('both locales define the quick menu and unpin strings', () => {
  assert.equal((i18nJs.match(/quickMenu:/g) || []).length, 2);
  assert.equal((i18nJs.match(/unpin:/g) || []).length, 2);
});

test('keyboard navigation wraps and ignores keys the menu does not own', () => {
  assert.equal(menuIndexFor('ArrowDown', -1, 6), 0);
  assert.equal(menuIndexFor('ArrowUp', -1, 6), 5);
  assert.equal(menuIndexFor('ArrowDown', 5, 6), 0);
  assert.equal(menuIndexFor('ArrowUp', 0, 6), 5);
  assert.equal(menuIndexFor('Home', 4, 6), 0);
  assert.equal(menuIndexFor('End', 0, 6), 5);
  assert.equal(menuIndexFor('ArrowLeft', 2, 6), null, 'a vertical menu does not own the horizontal keys');
  assert.equal(menuIndexFor('Enter', 2, 6), null);
  assert.equal(menuIndexFor('ArrowDown', 0, 0), -1);
  assert.equal(menuIndexFor('ArrowDown', 99, 6), 0, 'an out-of-range index restarts at the top');
});

test('the menu box stays inside the viewport for every anchor', () => {
  const viewport = { viewportWidth: 900, viewportHeight: 700, width: 180, height: 210 };
  assert.deepEqual(clampMenuBox({ ...viewport, x: 400, y: 300 }), { left: 400, top: 300 });
  assert.deepEqual(clampMenuBox({ ...viewport, x: 880, y: 690 }), { left: 900 - 180 - QUICK_MENU_MARGIN_PX, top: 700 - 210 - QUICK_MENU_MARGIN_PX });
  assert.deepEqual(clampMenuBox({ ...viewport, x: -20, y: -20 }), { left: QUICK_MENU_MARGIN_PX, top: QUICK_MENU_MARGIN_PX });
  // A viewport smaller than the menu still yields the margin, never a negative box.
  const tiny = clampMenuBox({ x: 10, y: 10, width: 400, height: 400, viewportWidth: 200, viewportHeight: 200 });
  assert.deepEqual(tiny, { left: QUICK_MENU_MARGIN_PX, top: QUICK_MENU_MARGIN_PX });
});

test('the RTL anchor is the inline start, so the box grows leftwards', () => {
  const viewport = { viewportWidth: 900, viewportHeight: 700, width: 180, height: 210, rtl: true };
  assert.deepEqual(clampMenuBox({ ...viewport, x: 600, y: 300 }), { left: 420, top: 300 });
  // Near the left edge the box stops at the margin instead of leaving the window.
  assert.deepEqual(clampMenuBox({ ...viewport, x: 100, y: 300 }), { left: QUICK_MENU_MARGIN_PX, top: 300 });
  // Near the right edge it stops at the right margin.
  assert.deepEqual(clampMenuBox({ ...viewport, x: 890, y: 300 }), { left: 890 - 180, top: 300 });
  assert.deepEqual(clampMenuBox({ ...viewport, x: 980, y: 300 }), { left: 900 - 180 - QUICK_MENU_MARGIN_PX, top: 300 });
  // LTR keeps the same anchor as the left edge.
  assert.deepEqual(clampMenuBox({ ...viewport, x: 600, y: 300, rtl: false }), { left: 600, top: 300 });
});

test('only the mini-calendar consumes the wheel', () => {
  assert.equal(wheelStepsMonth({ inCalendar: true }), true);
  assert.equal(wheelStepsMonth({ inCalendar: false }), false);
  assert.equal(wheelStepsMonth({ inCalendar: true, editable: true }), false);
  assert.equal(wheelStepsMonth({ inCalendar: true, scrollable: true }), false);
  assert.equal(wheelStepsMonth({ inCalendar: true, ctrlKey: true }), false);
  assert.equal(wheelStepsMonth(), false);
});

test('wheel deltas are normalised from line and page modes', () => {
  assert.equal(normalizeWheelDelta(120), 120);
  assert.equal(normalizeWheelDelta(3, 1), 3 * 16);
  assert.equal(normalizeWheelDelta(1, 2), 100);
  assert.equal(normalizeWheelDelta('nope'), 0);
  assert.equal(normalizeWheelDelta(undefined), 0);
});

test('a wheel gesture pages exactly one month', () => {
  let clock = 0;
  const stepper = createWheelMonthStepper({ thresholdPx: 40, cooldownMs: 150, now: () => clock });
  assert.equal(stepper.push(10), 0, 'a small delta accumulates');
  assert.equal(stepper.push(20), 0);
  assert.equal(stepper.push(15), 1, 'crossing the threshold pages forward once');
  assert.equal(stepper.accumulated, 0, 'the accumulator resets after a step');
  clock += 200;
  assert.equal(stepper.push(-60), -1, 'a negative delta pages backwards');
  clock += 200;
  // A continuous stream inside the cooldown cannot page several months.
  assert.equal(stepper.push(120), 1);
  assert.equal(stepper.push(120), 0);
  assert.equal(stepper.push(120), 0);
  clock += 200;
  assert.equal(stepper.push(120), 1);
  assert.equal(stepper.push(0), 0);
  assert.equal(stepper.push(Number.NaN), 0);
  stepper.reset();
  assert.equal(stepper.accumulated, 0);
});

test('the stepper keeps its documented defaults', () => {
  const stepper = createWheelMonthStepper();
  assert.equal(stepper.thresholdPx, WHEEL_MONTH_THRESHOLD_PX);
  assert.equal(stepper.cooldownMs, WHEEL_MONTH_COOLDOWN_MS);
  assert.ok(WHEEL_MONTH_THRESHOLD_PX >= 16 && WHEEL_MONTH_THRESHOLD_PX <= 120);
  assert.ok(WHEEL_MONTH_COOLDOWN_MS >= 80 && WHEEL_MONTH_COOLDOWN_MS <= 400);
});

test('both surfaces own a menu, the dock keeps the shortcut, and the popup has no wheel paging', () => {
  assert.match(indexHtml, /<div id="quickMenu" class="quick-menu hidden" role="menu"/);
  assert.match(indexHtml, /id="popupEvents" data-wheel-scroll/);
  assert.match(styleCss, /\.quick-menu\{position:fixed/);
  assert.match(appJs, /openQuickMenu\(event, iso = this\.selectedISO\)/);
  assert.match(appJs, /if \(mode !== 'popup' && mode !== 'full'\) return false;/, 'the dock still has no menu');
  // P1 removed the popup mini-calendar, so there is no wheel month paging and
  // no popup grid for a wheel gesture to target; the compact event list keeps
  // its native scrolling through data-wheel-scroll.
  assert.doesNotMatch(appJs, /onPopupWheel/, 'no popup wheel handler remains');
  assert.doesNotMatch(appJs, /#popupGrid/, 'no popup grid remains to page');
  assert.doesNotMatch(appJs, /navigateMonth\(step\)/, 'wheel paging never drives the full month step from the popup');
  assert.match(appJs, /event\.key === 'ContextMenu' \|\| \(event\.shiftKey && event\.key === 'F10'\)/);
  assert.match(viewsJs, /if \(state\.openQuickMenu\?\.\(event, cell\.iso\)\) return;/);
  assert.match(viewsJs, /state\.select\(cell\.iso\);\s*state\.addEvent\(cell\.iso\);/, 'the direct add is only the fallback');
});

test('the full surface offers only the destinations it owns', () => {
  const full = quickMenuItems({ surface: 'full' });
  assert.deepEqual(full.map((item) => item.id), ['add-event', 'add-task', 'search', 'settings']);
  assert.equal(full.filter((item) => item.separatorBefore).length, 0, 'no pin group without a pin');
  // The popup menu is the smaller daily set: editors, pin and close only.
  assert.equal(quickMenuItems().length, 4);
  assert.equal(quickMenuItems({ surface: 'popup' }).length, 4);
});

test('month paging still steps one month on the full surface, never from the popup wheel', () => {
  assert.match(appJs, /navigateMonth\(delta\)/);
  assert.match(appJs, /const index = this\.viewYear \* 12 \+ \(this\.viewMonth - 1\) \+ step;/);
  assert.doesNotMatch(appJs, /this\.navigate\(step\)/);
  assert.doesNotMatch(appJs, /onPopupWheel/, 'the popup wheel no longer pages anything');
});

test('the quick menu stays inside the existing safety boundaries', () => {
  // No new bridge action, no network call and no HTML injection surface.
  assert.doesNotMatch(quickMenuJs, /innerHTML|outerHTML|document\.write|fetch\(|XMLHttpRequest/);
  assert.doesNotMatch(appJs, /renderQuickMenu\(\)[\s\S]{0,600}innerHTML/);
  assert.match(appJs, /h\('span', \{ class: 'quick-menu-label' \}, item\.label\)/);
});
