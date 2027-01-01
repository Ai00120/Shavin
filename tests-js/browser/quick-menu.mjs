// Chromium validation for the quick context menu and the mini-calendar wheel
// (DCK-06): right-click opens the menu with only the destinations that exist,
// the keyboard equivalent works in RTL, and the wheel pages the month only
// over the mini-calendar - never over a text field or a scroll area.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });
const COOLDOWN = 260;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(err.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(300);

const mode = () => page.evaluate(() => document.body.dataset.mode);
const menuState = () => page.evaluate(() => {
  const menu = document.getElementById('quickMenu');
  const rect = menu.getBoundingClientRect();
  return {
    hidden: menu.classList.contains('hidden'),
    open: window.ShavinApp._quickMenuOpen,
    suppressed: window.ShavinApp._dismiss.suppressed,
    items: [...menu.querySelectorAll('.quick-menu-item')].map((el) => ({
      action: el.dataset.action, label: el.querySelector('.quick-menu-label')?.textContent.trim() || ''
    })),
    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    direction: getComputedStyle(menu).direction,
    active: document.activeElement?.dataset?.action || null
  };
});
const view = () => page.evaluate(() => ({
  year: window.ShavinApp.viewYear, month: window.ShavinApp.viewMonth, selected: window.ShavinApp.selectedISO
}));
const monthIndex = (state) => state.year * 12 + state.month;
const openPopup = async () => {
  await page.locator('#dockBtn').click();
  await page.waitForTimeout(220);
  assert.equal(await mode(), 'popup');
};
const toDock = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('dock'));
  await page.waitForTimeout(180);
  assert.equal(await mode(), 'dock');
};
const rightClick = async (selector) => {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${selector} must be laid out`);
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await page.waitForTimeout(150);
  return point;
};
const menuItem = (action) => page.locator(`#quickMenu .quick-menu-item[data-action="${action}"]`);
// Escape is handled by the modal and by the popup's own document handler, so
// closing an editor opened from the popup also returns to the dock (the
// behaviour that predates this task); the popup is reopened for the next step.
const closeModal = async () => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#modalRoot .modal-card').count(), 0, 'the modal closes');
  if (await mode() !== 'popup') await openPopup();
};
const modalTitle = () => page.evaluate(() => document.querySelector('#modalRoot .modal-card h3')?.textContent || null);
const wheelOver = async (selector, deltaY) => {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${selector} must be laid out`);
  await page.mouse.move(box.x + Math.min(box.width / 2, 40), box.y + box.height / 2);
  await page.mouse.wheel(0, deltaY);
  await page.waitForTimeout(COOLDOWN);
};
// A synthetic wheel reports whether the UI consumed it.
const dispatchWheel = (selector, deltaY, init = {}) => page.evaluate(({ selector, deltaY, init }) => {
  const target = document.querySelector(selector);
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, ...init });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}, { selector, deltaY, init });

await openPopup();

// ---------- AC-1: right-click opens the quick menu ----------
// P1: the daily panel has no day grid; the menu opens from today's title and
// carries only the daily actions (add event/task, pin, close).
const daySelector = '#popupTitle';
const clickPoint = await rightClick(daySelector);
let menu = await menuState();
assert.equal(menu.hidden, false, 'the menu is visible after a right-click');
assert.equal(menu.open, true);
assert.deepEqual(menu.items.map((item) => item.action), ['add-event', 'add-task', 'pin', 'close']);
assert.deepEqual(menu.items.map((item) => item.label), [
  'افزودن رویداد', 'افزودن وظیفه', 'سنجاق Popup', 'بستن'
], 'every entry points at a destination that exists in this build');
assert.equal(menu.active, 'add-event', 'the first entry takes focus');
assert.equal(menu.suppressed, true, 'the open menu suspends the hover close');

// AC-1: the platform menu never appears.
const prevented = await page.evaluate(() => {
  const title = document.getElementById('popupTitle');
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 320 });
  title.dispatchEvent(event);
  return event.defaultPrevented;
});
assert.equal(prevented, true, 'the browser context menu is suppressed');

// AC-4 (RTL): the menu is right-to-left, opens towards the writing start and
// stays inside the viewport.
assert.equal(menu.direction, 'rtl');
assert.ok(
  Math.abs(menu.rect.right - clickPoint.x) <= 1 || Math.abs(menu.rect.left - 8) <= 1,
  'in RTL the menu right edge sits on the pointer, or its left edge on the 8px margin when clamped'
);
assert.ok(menu.rect.left >= 0 && menu.rect.top >= 0, 'the menu is not clipped at the top/left edge');
assert.ok(menu.rect.right <= 900 && menu.rect.bottom <= 700, 'the menu is not clipped at the bottom/right edge');
await page.screenshot({ path: path.join(OUT, 'quick-menu-fa-dark.png') });

// A right-click near the left edge in RTL is clamped, not clipped.
const clamped = await page.evaluate(() => {
  const menu = document.getElementById('quickMenu');
  window.ShavinApp.openQuickMenu(new MouseEvent('contextmenu', { clientX: 1, clientY: 1 }), window.ShavinApp.selectedISO);
  const rect = menu.getBoundingClientRect();
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
});
assert.ok(clamped.left >= 8 && clamped.top >= 8, 'a corner anchor is pushed inside the margin');
assert.ok(clamped.right <= 900 && clamped.bottom <= 700);

// ---------- AC-1: every entry reaches its existing destination ----------
await menuItem('add-event').click();
await page.waitForTimeout(200);
assert.equal(await modalTitle(), 'افزودن رویداد', 'the event editor opens');
assert.equal((await menuState()).hidden, true, 'the menu closes when an entry is used');
await closeModal();

await rightClick(daySelector);
await menuItem('add-task').click();
await page.waitForTimeout(200);
assert.equal(await modalTitle(), 'افزودن وظیفه', 'the task editor opens');
await closeModal();

// P1: the popup menu carries no search/settings entries (they live on the
// full surface, whose menu destinations are verified below).

// The pin entry reflects and changes the popup pin state.
await rightClick(daySelector);
await menuItem('pin').click();
await page.waitForTimeout(200);
assert.equal(await page.getAttribute('#popupPin', 'data-pin'), 'temp', 'the pin entry pins the popup');
await rightClick(daySelector);
menu = await menuState();
assert.equal(menu.items.at(2).label, 'برداشتن سنجاق', 'the pin entry turns into an unpin entry');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
assert.equal((await menuState()).hidden, true, 'Escape closes the menu');
await page.evaluate(() => window.ShavinApp.applyPin('none'));

// The close entry dismisses the popup.
await rightClick(daySelector);
await menuItem('close').click();
await page.waitForTimeout(250);
assert.equal(await mode(), 'dock', 'the close entry returns to the dock');

// ---------- AC-4: keyboard equivalent ----------
await openPopup();

// P1: the panel owns the right-click.  On the title it opens today's quick
// menu; inside the note editor the platform menu is kept (copy/paste) and
// still suspends the hover close.
const chromeTitle = await page.evaluate(() => {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 120 });
  document.getElementById('popupTitle').dispatchEvent(event);
  return {
    prevented: event.defaultPrevented,
    hidden: document.getElementById('quickMenu').classList.contains('hidden'),
    contextFlag: window.ShavinApp._contextMenuOpen
  };
});
assert.deepEqual(chromeTitle, { prevented: true, hidden: false, contextFlag: true },
  'a right-click on the panel title opens the quick menu');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
assert.equal((await menuState()).hidden, true, 'Escape closes the title menu');
const chromeNote = await page.evaluate(() => {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 });
  document.getElementById('popupNote').dispatchEvent(event);
  return {
    prevented: event.defaultPrevented,
    hidden: document.getElementById('quickMenu').classList.contains('hidden'),
    contextFlag: window.ShavinApp._contextMenuOpen
  };
});
assert.deepEqual(chromeNote, { prevented: false, hidden: true, contextFlag: true },
  'a right-click in the note editor keeps the platform menu');
await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
await page.waitForTimeout(120);

await page.locator('#popupPin').focus();
await page.keyboard.press('Shift+F10');
await page.waitForTimeout(150);
menu = await menuState();
assert.equal(menu.hidden, false, 'Shift+F10 opens the menu');
assert.equal(menu.active, 'add-event', 'the keyboard open focuses the first entry');
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(80);
assert.equal((await menuState()).active, 'add-task', 'ArrowDown moves down the menu');
await page.keyboard.press('End');
await page.waitForTimeout(80);
assert.equal((await menuState()).active, 'close', 'End reaches the last entry');
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(80);
assert.equal((await menuState()).active, 'add-event', 'the focus order wraps around');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
assert.equal((await menuState()).hidden, true, 'Escape closes the keyboard menu');
assert.deepEqual(await page.evaluate(() => {
  const active = document.activeElement;
  return {
    isNote: active?.id === 'popupNote',
    inPopup: Boolean(active?.closest?.('#popupView'))
  };
}), { isNote: true, inPopup: true }, 'focus returns to the daily note editor');
assert.equal(await mode(), 'popup', 'closing the menu must not dismiss the popup');

// The dedicated Menu key opens the same menu (focus must be outside a text
// field, so return to the pin button first).
await page.locator('#popupPin').focus();
await page.keyboard.press('ContextMenu');
await page.waitForTimeout(150);
assert.equal((await menuState()).hidden, false, 'the Menu key opens the menu');
await page.keyboard.press('Escape');
await page.waitForTimeout(120);
assert.equal((await menuState()).hidden, true);

// P1: the daily panel is pinned to today; PageUp/PageDown cannot page it.
const beforeArrows = await view();
await page.keyboard.press('PageDown');
await page.waitForTimeout(150);
assert.equal(monthIndex(await view()), monthIndex(beforeArrows), 'PageDown does not move the daily panel');
await page.keyboard.press('PageUp');
await page.waitForTimeout(150);
assert.equal(monthIndex(await view()), monthIndex(beforeArrows), 'PageUp does not move the daily panel');

// ---------- AC-2/AC-3: the wheel never pages the daily panel (P1) ----------
const start = await view();
await wheelOver('#popupTitle', 120);
assert.equal(monthIndex(await view()), monthIndex(start), 'wheel down does not move the daily panel');
await wheelOver('#popupTitle', -120);
assert.equal(monthIndex(await view()), monthIndex(start), 'wheel up does not move the daily panel');
const guarded = await view();
const notePrevented = await dispatchWheel('#popupNote', 240);
assert.equal(notePrevented, false, 'the note field keeps its native wheel behaviour');
const listPrevented = await dispatchWheel('#popupEvents', 240);
assert.equal(listPrevented, false, 'the scrollable event list keeps its native wheel behaviour');
const zoomPrevented = await dispatchWheel('#popupTitle', 240, { ctrlKey: true });
assert.equal(zoomPrevented, false, 'a zoom gesture is not consumed');
const headPrevented = await dispatchWheel('#popupTitle', 240);
assert.equal(headPrevented, false, 'the popup never consumes the wheel to page a month');
assert.equal(monthIndex(await view()), monthIndex(guarded), 'no wheel source moves the daily panel');
await wheelOver('#popupNote', 240);
assert.equal(monthIndex(await view()), monthIndex(guarded), 'a real wheel over the note field must not page either');
assert.equal(await page.evaluate(() => document.querySelectorAll('#popupGrid .day').length), 0,
  'there is no popup grid left for the wheel to page');

// ---------- the menu does not leak into other surfaces ----------
await toDock();
const dockStart = await view();
const dockPrevented = await page.evaluate(() => {
  const target = document.getElementById('dockView');
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 240 });
  target.dispatchEvent(event);
  return event.defaultPrevented;
});
assert.equal(dockPrevented, false, 'the dock does not consume the wheel');
assert.equal(monthIndex(await view()), monthIndex(dockStart));
const dockMenu = await page.evaluate(() => {
  const orb = document.getElementById('dockBtn');
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 });
  orb.dispatchEvent(event);
  return { prevented: event.defaultPrevented, hidden: document.getElementById('quickMenu').classList.contains('hidden') };
});
assert.deepEqual(dockMenu, { prevented: false, hidden: true }, 'the dock keeps its platform context menu');

// The full surface opens the same quick menu, not the direct "add event".
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(250);
const fullContext = await page.evaluate(() => {
  const day = document.querySelector('#calendarStage .day');
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 });
  day.dispatchEvent(event);
  return {
    prevented: event.defaultPrevented,
    hidden: document.getElementById('quickMenu').classList.contains('hidden'),
    modal: Boolean(document.querySelector('#modalRoot .modal-card')),
    items: [...document.querySelectorAll('#quickMenu .quick-menu-item')].map((el) => el.dataset.action)
  };
});
assert.deepEqual(fullContext, {
  prevented: true,
  hidden: false,
  modal: false,
  items: ['add-event', 'add-task', 'search', 'settings']
}, 'a right-click in the full surface opens the quick menu with its own destinations');
await page.keyboard.press('Escape');
await page.waitForTimeout(180);
const fullAfterEscape = await page.evaluate(() => ({
  hidden: document.getElementById('quickMenu').classList.contains('hidden'),
  focusOnSelectedDay: Boolean(document.activeElement?.classList?.contains('day')
    && document.activeElement.classList.contains('selected')
    && document.activeElement.closest('.month-view'))
}));
assert.deepEqual(fullAfterEscape, { hidden: true, focusOnSelectedDay: true },
  'Escape closes the full-surface menu and returns focus to the selected day');

// An outside press closes it as well, and the menu's own entry still works.
await page.evaluate(() => {
  const day = document.querySelector('#calendarStage .day');
  day.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 320, clientY: 320 }));
});
await page.waitForTimeout(150);
assert.equal((await menuState()).hidden, false, 'the full-surface menu reopens');
await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
await page.waitForTimeout(150);
assert.equal((await menuState()).hidden, true, 'a press outside the menu closes it');
await page.evaluate(() => {
  const day = document.querySelector('#calendarStage .day');
  day.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 320, clientY: 320 }));
});
await page.waitForTimeout(150);
await menuItem('add-task').click();
await page.waitForTimeout(220);
assert.equal(await modalTitle(), 'افزودن وظیفه', 'a full-surface menu entry reaches its editor');
await page.keyboard.press('Escape');
await page.waitForTimeout(180);
assert.equal(await mode(), 'full', 'the full surface stays open after its editor closes');

// The full menu's search and settings entries reach their dialogs.
await page.evaluate(() => {
  const day = document.querySelector('#calendarStage .day');
  day.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 320, clientY: 320 }));
});
await page.waitForTimeout(150);
await menuItem('search').click();
await page.waitForTimeout(200);
assert.equal(await modalTitle(), 'جست‌وجو', 'search opens from the full menu');
assert.equal(await page.locator('#modalRoot input[type="search"]').count(), 1);
await page.keyboard.press('Escape');
await page.waitForTimeout(180);
assert.equal(await mode(), 'full', 'the full surface stays open after search closes');

await page.evaluate(() => {
  const day = document.querySelector('#calendarStage .day');
  day.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 320, clientY: 320 }));
});
await page.waitForTimeout(150);
await menuItem('settings').click();
await page.waitForTimeout(250);
assert.equal(await modalTitle(), 'تنظیمات', 'settings open from the full menu');
assert.ok(await page.locator('#modalRoot .settings-grid').count() >= 1, 'the settings sections are rendered');
await page.keyboard.press('Escape');
await page.waitForTimeout(180);
assert.equal(await mode(), 'full', 'the full surface stays open after settings closes');

// The full surface keeps the double-click shortcut for a fast add.
const doubleClick = await page.evaluate(() => {
  const day = document.querySelector('#calendarStage .day');
  day.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  return Boolean(document.querySelector('#modalRoot .modal-card'));
});
assert.equal(doubleClick, true, 'a double-click still opens the event editor directly');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);

// Light theme keeps the menu readable.
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForTimeout(250);
await page.evaluate(() => window.ShavinApp.updatePrefs({ theme: 'light' }));
await page.waitForTimeout(200);
await rightClick(daySelector);
menu = await menuState();
assert.equal(menu.hidden, false, 'the menu opens in the light theme');
assert.equal(menu.direction, 'rtl');
await page.screenshot({ path: path.join(OUT, 'quick-menu-fa-light.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(120);

assert.deepEqual(errors, []);
console.log('quick menu + wheel browser validation OK');
await browser.close();
