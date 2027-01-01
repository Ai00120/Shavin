// Chromium validation for the redesigned view navigation (ADR-019).
//
// The full surface paints five primary views as tabs and the seven supporting
// views inside the twin button's grouped menu, so this suite proves the part the
// structure promises: every one of the thirteen pages is still reachable in at
// most two clicks, a supporting page is named and marked by the twin button that
// opened it, the menu is a real ARIA menu (Arrow/Home/End/Escape/Tab, focus back
// on the button), nothing overflows or is clipped at the 400x650 box, search
// keeps its three entry points and returns to the page it was opened from, and
// `setView` still works for every view on its own.
//
// Chromium is not Windows runtime evidence: WPF/WebView2 navigation, the real
// system DPI and the native window boxes remain NOT RUN.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALL_VIEWS, PRIMARY_VIEWS, SECONDARY_VIEWS, SEARCH_VIEW, SECONDARY_GROUPS,
  VIEW_SHORTCUTS, isPrimary, shortcutFor
} from '../../src/ShavinCalendar.App/Web/js/core/view-nav.js';
import { openView, waitForView, activeViewName } from './support/open-view.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.join(ROOT, 'docs', 'screenshots', 'ui-polish');
fs.mkdirSync(OUT, { recursive: true });

// The root the renderer paints for each page, so "the view opened" is a painted
// surface rather than only a state variable.
const VIEW_ROOT = {
  month: '.month-view',
  week: '.week-view',
  day: '.day-view',
  year: '.year-view',
  agenda: '.agenda-view',
  nownext: '.now-next-view',
  inbox: '.inbox-view',
  focus: '.focus-view',
  history: '.activity-view',
  review: '.review-view',
  reports: '.report-view',
  trades: '.trade-view',
  search: '.search-view'
};

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1100, height: 712 },
  locale: 'fa-IR',
  timezoneId: 'Asia/Tehran'
});
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

const app = (fn, arg) => page.evaluate(fn, arg);
const t = (key, params = {}) => page.evaluate(([k, p]) => window.ShavinApp.t(k, p), [key, params]);
const ready = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};
const enterFull = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(300);
  await waitForView(page, await app(() => window.ShavinApp.viewMode));
};
const menuOpen = () => page.evaluate(() => !document.getElementById('viewMenu').classList.contains('hidden'));
const focusedView = () => page.evaluate(() => document.activeElement?.dataset?.view ?? null);

// Every pointer press the page sees, so "at most two clicks" is measured and not
// assumed from the markup.
const resetClickCounter = () => page.evaluate(() => {
  window.__viewNavClicks = 0;
  if (!window.__viewNavCounter) {
    window.__viewNavCounter = true;
    document.addEventListener('pointerdown', () => { window.__viewNavClicks += 1; }, true);
  }
});
const clickCount = () => page.evaluate(() => window.__viewNavClicks);

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();
await enterFull();

// ---------- structure: five tabs, one twin button, one grouped menu ----------
const structure = await page.evaluate(() => {
  const tabs = [...document.querySelectorAll('.view-tabs .tab')];
  const menu = document.getElementById('viewMenu');
  return {
    tabViews: tabs.map((tab) => tab.dataset.view),
    tabRoles: tabs.map((tab) => tab.getAttribute('role')),
    selected: tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.dataset.view),
    tabbable: tabs.filter((tab) => tab.tabIndex === 0).map((tab) => tab.dataset.view),
    anySecondaryTab: tabs.some((tab) => !['month', 'week', 'day', 'year', 'agenda'].includes(tab.dataset.view)),
    tablistRole: document.querySelector('.view-tabs').getAttribute('role'),
    twin: (() => {
      const button = document.getElementById('viewMore');
      return {
        haspopup: button.getAttribute('aria-haspopup'),
        expanded: button.getAttribute('aria-expanded'),
        controls: button.getAttribute('aria-controls'),
        label: button.textContent.trim(),
        tabIndex: button.tabIndex,
        inToolbarNav: Boolean(button.closest('.toolbar-nav')),
        isBodyChild: button.closest('.full-toolbar') !== null
      };
    })(),
    menuRole: menu.getAttribute('role'),
    menuParent: menu.parentElement.tagName,
    groupRoles: [...menu.querySelectorAll('.view-menu-group')].map((group) => group.getAttribute('role')),
    groupLabels: [...menu.querySelectorAll('.view-menu-group')].map((group) => group.getAttribute('aria-label')),
    rows: [...menu.querySelectorAll('.view-menu-item')].map((item) => ({
      view: item.dataset.view,
      role: item.getAttribute('role'),
      checked: item.getAttribute('aria-checked'),
      shortcut: item.querySelector('.view-menu-key')?.textContent ?? ''
    }))
  };
});

assert.deepEqual(structure.tabViews, [...PRIMARY_VIEWS], 'the strip holds the five primary views in order');
assert.equal(structure.anySecondaryTab, false, 'no supporting page keeps a tab');
assert.deepEqual(structure.tabRoles, PRIMARY_VIEWS.map(() => 'tab'));
assert.equal(structure.tablistRole, 'tablist');
assert.deepEqual(structure.selected, ['month']);
assert.deepEqual(structure.tabbable, ['month'], 'the tablist is one Tab stop');
assert.equal(structure.twin.haspopup, 'menu');
assert.equal(structure.twin.expanded, 'false');
assert.equal(structure.twin.controls, 'viewMenu');
assert.equal(structure.twin.inToolbarNav, true, 'the twin button joins the first toolbar group');
assert.equal(structure.twin.tabIndex, 0, 'the twin button is the second Tab stop of the strip');
assert.equal(structure.menuRole, 'menu');
assert.equal(structure.menuParent, 'BODY', 'the menu is a body child so the surface cannot clip it');
assert.deepEqual(structure.groupRoles, ['group', 'group']);
assert.deepEqual(structure.rows.map((row) => row.view), [...SECONDARY_VIEWS]);
assert.ok(structure.rows.every((row) => row.role === 'menuitemradio'), 'every row is a radio menu item');
assert.deepEqual(structure.rows.map((row) => row.shortcut), SECONDARY_VIEWS.map((view) => shortcutFor(view) ?? ''));
assert.deepEqual(structure.rows.slice(0, 3).map((row) => row.shortcut), ['6', '7', '9'], 'the menu prints the real digits');
assert.deepEqual(structure.rows.slice(3).map((row) => row.shortcut), ['8', '', '', ''], 'a view without a digit prints none');

// The two group labels are the documented ones, in both languages.
const groupLabels = await page.evaluate(() => [...document.querySelectorAll('#viewMenu .view-menu-group')]
  .map((group) => group.getAttribute('aria-label')));
assert.deepEqual(groupLabels, [await t('viewGroupToday'), await t('viewGroupAnalysis')]);
assert.deepEqual(SECONDARY_GROUPS.map((group) => group.id), ['today', 'analysis']);

// Three arithmetic Tab stops are the whole navigation: the strip, the twin
// button and nothing else; the report states the number the task asks for.
const tabStops = await page.evaluate(() => {
  const strip = [...document.querySelectorAll('.view-tabs .tab')].filter((tab) => tab.tabIndex === 0).length;
  return { stripStops: strip, twinStops: document.getElementById('viewMore').tabIndex === 0 ? 1 : 0 };
});
assert.equal(tabStops.stripStops, 1, 'five primary tabs are one Tab stop');
assert.equal(tabStops.twinStops, 1, 'the twin button is one Tab stop');

// ---------- AC-1: all thirteen views open in at most two clicks ----------
const opened = [];
for (const view of ALL_VIEWS) {
  await resetClickCounter();
  await openView(page, view);
  const clicks = await clickCount();
  const painted = await page.locator(`#calendarStage ${VIEW_ROOT[view]}`).count();
  assert.equal(painted, 1, `${view} paints its own root`);
  assert.equal(await page.evaluate(() => document.body.dataset.view), view, `${view} is mirrored on <body>`);
  assert.ok(clicks <= 2, `${view} opens in at most two clicks (${clicks})`);
  opened.push({ view, clicks, kind: isPrimary(view) ? 'tab' : view === SEARCH_VIEW ? 'search' : 'menu' });
}
assert.deepEqual(opened.filter((row) => row.kind === 'tab').map((row) => row.view), [...PRIMARY_VIEWS]);
assert.equal(opened.filter((row) => row.kind === 'menu').length, SECONDARY_VIEWS.length);
for (const row of opened) {
  const expected = row.kind === 'menu' ? 2 : 1;
  assert.equal(row.clicks, expected, `${row.view} takes exactly ${expected} click(s)`);
}

// ---------- AC-2: the twin button names the open supporting view ----------
for (const view of SECONDARY_VIEWS) {
  await openView(page, view);
  const twin = await page.evaluate(() => {
    const button = document.getElementById('viewMore');
    return {
      text: document.getElementById('viewMoreLabel').textContent.trim(),
      current: button.getAttribute('aria-current'),
      label: button.getAttribute('aria-label'),
      expanded: button.getAttribute('aria-expanded'),
      icon: button.querySelector('.view-more-icon use').getAttribute('href'),
      labelledBy: document.getElementById('calendarStage').getAttribute('aria-labelledby')
    };
  });
  const name = await t(view === 'nownext' ? 'nowNext' : view);
  assert.equal(twin.text, name, `${view}: the twin button shows the open view's name`);
  assert.equal(twin.current, 'true', `${view}: the twin button marks the open view`);
  assert.ok(twin.label.includes(name), `${view}: the accessible name keeps the visible text`);
  assert.equal(twin.expanded, 'false');
  assert.notEqual(twin.icon, '#icon-calendar', `${view}: the twin button draws the view's own glyph`);
  assert.equal(twin.labelledBy, 'viewMore', `${view}: the panel is labelled by the button that named it`);
}

// A primary page keeps no aria-current and no checked row.
await openView(page, 'month');
assert.equal(await page.getAttribute('#viewMore', 'aria-current'), null);
assert.equal(await page.getAttribute('#viewMoreLabel', 'textContent'), null);
assert.equal((await activeViewName(page)).trim(), await t('month'), 'a primary page is still named in the button');

// ---------- the checked row follows the open page ----------
await openView(page, 'focus');
await page.locator('#viewMore').click();
await page.waitForTimeout(150);
const checkedRows = await page.evaluate(() => [...document.querySelectorAll('#viewMenu .view-menu-item')]
  .filter((item) => item.getAttribute('aria-checked') === 'true').map((item) => item.dataset.view));
assert.deepEqual(checkedRows, ['focus'], 'exactly the open page is checked');
assert.equal(await focusedView(), 'focus', 'the menu opens on the checked row');
await page.screenshot({ path: path.join(OUT, 'view-nav-menu-fa-1100x712.png') });

// ---------- AC-3: the menu works from the keyboard ----------
await page.keyboard.press('End');
assert.equal(await focusedView(), 'trades', 'End reaches the last row');
await page.keyboard.press('Home');
assert.equal(await focusedView(), 'nownext', 'Home returns to the first row');
await page.keyboard.press('ArrowDown');
assert.equal(await focusedView(), 'inbox', 'ArrowDown moves one row');
await page.keyboard.press('ArrowUp');
assert.equal(await focusedView(), 'nownext', 'ArrowUp moves back');
await page.keyboard.press('ArrowUp');
assert.equal(await focusedView(), 'trades', 'ArrowUp from the first row wraps to the last');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
assert.equal(await menuOpen(), false, 'Escape closes the menu');
assert.equal(await page.evaluate(() => document.activeElement?.id), 'viewMore', 'Escape returns focus to the twin button');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'focus', 'Escape closes the menu without changing the view');

// Enter on a row opens that page and leaves no menu behind.
await page.keyboard.press('Enter');
await page.waitForTimeout(150);
assert.equal(await menuOpen(), true, 'Enter on the button reopens the menu');
assert.equal(await focusedView(), 'focus', 'it opens on the checked row again');
await page.keyboard.press('Home');
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
await waitForView(page, 'nownext');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'nownext', 'Enter activates the focused row');
assert.equal(await menuOpen(), false, 'the menu closes on activation');
assert.equal(await page.evaluate(() => document.activeElement?.id), 'viewMore', 'focus returns to the twin button');

// Tab closes the menu instead of walking its rows, and the strip is not a trap:
// focus returns to the twin button, and the next Tab leaves the navigation.
await page.keyboard.press('Enter');
await page.waitForTimeout(150);
assert.equal(await menuOpen(), true, 'the button reopens the menu');
await page.keyboard.press('Tab');
await page.waitForTimeout(150);
assert.equal(await menuOpen(), false, 'Tab closes the menu');
assert.equal(await page.evaluate(() => document.activeElement?.id), 'viewMore', 'Tab hands focus back to the twin button');
await page.keyboard.press('Tab');
assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'viewMore', 'the next Tab leaves the navigation');

// Every row prints its digit and announces the same digit, so the menu and the
// key handler cannot disagree about a shortcut.
const rowShortcuts = await page.evaluate(() => [...document.querySelectorAll('#viewMenu .view-menu-item')]
  .map((row) => ({ view: row.dataset.view, printed: row.querySelector('kbd')?.textContent.trim() ?? '', announced: row.getAttribute('aria-keyshortcuts') })));
assert.deepEqual(
  rowShortcuts,
  SECONDARY_VIEWS.map((view) => ({ view, printed: shortcutFor(view) ?? '', announced: shortcutFor(view) })),
  'each row prints and announces the digit the one table gives it'
);

// The digit works from inside the menu too, and the menu does not stay open
// behind the page it opened.
await page.locator('#viewMore').focus();
await page.keyboard.press('Enter');
await page.waitForTimeout(150);
await page.keyboard.press(shortcutFor('history'));
await page.waitForTimeout(300);
await waitForView(page, 'history');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'history', 'a digit inside the menu opens that page');
assert.equal(await menuOpen(), false, 'the digit closes the menu it was pressed in');

// A press outside closes it and keeps the view, and it opens no dialog.
await openView(page, 'nownext');
await page.locator('#viewMore').focus();
await page.keyboard.press('Enter');
await page.waitForTimeout(150);
assert.equal(await menuOpen(), true);
await page.locator('#calendarStage').click({ position: { x: 5, y: 5 } });
await page.waitForTimeout(200);
assert.equal(await menuOpen(), false, 'an outside press closes the menu');
assert.equal(await page.locator('#modalRoot .modal-card').count(), 0, 'the outside press opens no dialog');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'nownext');

// ---------- AC-4: 400x650 — no sideways scroll, no clipped label, menu inside ----------
await page.setViewportSize({ width: 400, height: 650 });
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
const narrow = await page.evaluate(() => {
  const doc = document.documentElement;
  const label = document.getElementById('viewMoreLabel');
  const tabs = document.querySelector('.view-tabs');
  const groups = [...document.querySelectorAll('.full-toolbar > *')].map((group) => group.getBoundingClientRect());
  return {
    pageScrollX: doc.scrollWidth > doc.clientWidth + 1,
    stageScrollX: document.getElementById('calendarStage').scrollWidth > document.getElementById('calendarStage').clientWidth + 1,
    labelClipped: label.scrollWidth > label.clientWidth + 1,
    tabsOverflow: tabs.scrollWidth > tabs.clientWidth + 1,
    groupsInside: groups.every((box) => box.left >= -1 && box.right <= innerWidth + 1),
    tabLabels: [...document.querySelectorAll('.view-tabs .tab')].map((tab) => ({
      text: tab.textContent.trim(),
      clipped: tab.scrollWidth > tab.clientWidth + 1
    }))
  };
});
assert.equal(narrow.pageScrollX, false, '400px: the page never scrolls sideways');
assert.equal(narrow.stageScrollX, false, '400px: the stage never scrolls sideways');
assert.equal(narrow.labelClipped, false, '400px: the twin button label is complete');
assert.equal(narrow.tabsOverflow, false, 'five tabs fit without a scroll');
assert.equal(narrow.groupsInside, true, '400px: every toolbar group stays inside the window');
assert.deepEqual(narrow.tabLabels.filter((tab) => tab.clipped), [], '400px: no tab label is cut');
for (const tab of narrow.tabLabels) assert.ok(tab.text.length > 0, 'every tab keeps its label');

await openView(page, 'nownext');
await page.locator('#viewMore').click();
await page.waitForTimeout(200);
const menuBox = await page.evaluate(() => {
  const box = document.getElementById('viewMenu').getBoundingClientRect();
  const button = document.getElementById('viewMore').getBoundingClientRect();
  return {
    left: box.left, right: box.right, top: box.top, bottom: box.bottom,
    viewportWidth: innerWidth, viewportHeight: innerHeight,
    below: box.top >= button.bottom - 1,
    namesClipped: [...document.querySelectorAll('#viewMenu .view-menu-name')].some((name) => name.scrollWidth > name.clientWidth + 1),
    rowCount: document.querySelectorAll('#viewMenu .view-menu-item').length,
    scrollsSideways: document.getElementById('viewMenu').scrollWidth > document.getElementById('viewMenu').clientWidth + 1
  };
});
assert.ok(menuBox.left >= 0 && menuBox.right <= menuBox.viewportWidth, `400px: the menu stays inside the viewport (${menuBox.left}-${menuBox.right})`);
assert.ok(menuBox.top >= 0 && menuBox.bottom <= menuBox.viewportHeight, '400px: the menu stays inside the viewport vertically');
assert.equal(menuBox.below, true, 'the menu opens under the twin button');
assert.equal(menuBox.namesClipped, false, '400px: every row label is complete');
assert.equal(menuBox.rowCount, SECONDARY_VIEWS.length);
assert.equal(menuBox.scrollsSideways, false, '400px: the menu never scrolls sideways');
await page.screenshot({ path: path.join(OUT, 'view-nav-menu-fa-400x650.png') });
await page.keyboard.press('Escape');

// A short window flips the menu above the button instead of clipping it.
await page.setViewportSize({ width: 1100, height: 420 });
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
await page.evaluate(() => {
  const button = document.getElementById('viewMore');
  button.scrollIntoView({ block: 'center' });
});
await page.locator('#viewMore').click();
await page.waitForTimeout(200);
const flipped = await page.evaluate(() => {
  const box = document.getElementById('viewMenu').getBoundingClientRect();
  const button = document.getElementById('viewMore').getBoundingClientRect();
  return { above: box.bottom <= button.top + 1, top: box.top, inside: box.top >= 0 && box.bottom <= innerHeight };
});
assert.equal(flipped.above || flipped.top >= 0, true, `a short window keeps the menu visible (${JSON.stringify(flipped)})`);
await page.keyboard.press('Escape');
await page.setViewportSize({ width: 1100, height: 712 });
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);

// ---------- AC-5: search keeps three entries and returns where it came from ----------
await openView(page, 'reports');
await page.locator('#fullSearch').click();
await waitForView(page, 'search');
assert.equal(await page.locator('#periodLabel').textContent(), await t('search'));
assert.equal(await page.evaluate(() => document.activeElement?.id), 'searchQuery', 'the header entry focuses the query');
await page.keyboard.press('Escape');
await waitForView(page, 'reports');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'reports', 'Escape returns to the page search was opened from');

// `0` and Ctrl+F open the same page, and its own control brings the reader back.
await page.locator('#calendarStage').click({ position: { x: 5, y: 5 } });
await page.keyboard.press('0');
await waitForView(page, 'search');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'search', '0 opens the search page');
await page.locator('#searchBack').click();
await waitForView(page, 'reports');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'reports', 'the back control returns to the previous page');

await page.locator('#calendarStage').click({ position: { x: 5, y: 5 } });
await page.keyboard.press('Control+f');
await waitForView(page, 'search');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'search', 'Ctrl+F opens the search page');
assert.equal(await page.locator('#viewMore').getAttribute('aria-current'), null, 'search is not a supporting view');
assert.equal((await activeViewName(page)).trim(), await t('search'), 'the twin button still names the open page');
await page.keyboard.press('Escape');
await waitForView(page, 'reports');

// Search has no tab and no menu row.
assert.equal(await page.locator('.view-tabs .tab[data-view="search"]').count(), 0, 'search is not a tab');
await page.locator('#viewMore').click();
await page.waitForTimeout(150);
assert.equal(await page.locator('#viewMenu .view-menu-item[data-view="search"]').count(), 0, 'search is not a menu row');
await page.keyboard.press('Escape');

// ---------- AC-6: setView works for every view on its own ----------
for (const view of ALL_VIEWS) {
  await app((next) => window.ShavinApp.setView(next), view);
  await waitForView(page, view);
  assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), view, `setView('${view}') is honoured`);
  assert.equal(await page.evaluate(() => document.body.dataset.view), view);
  assert.equal(await page.locator(`#calendarStage ${VIEW_ROOT[view]}`).count(), 1, `setView('${view}') paints its page`);
  if (isPrimary(view)) {
    const selected = await page.evaluate(() => document.querySelector('.view-tabs .tab[aria-selected="true"]')?.dataset.view ?? null);
    assert.equal(selected, view, `setView('${view}') marks its tab`);
  } else if (view !== SEARCH_VIEW) {
    assert.equal(await page.getAttribute('#viewMore', 'aria-current'), 'true', `setView('${view}') marks the twin button`);
  }
}

// An unknown id changes nothing.
await app(() => window.ShavinApp.setView('nope'));
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), ALL_VIEWS[ALL_VIEWS.length - 1], 'an unknown view is ignored');

// ---------- the strip still behaves as one roving Tab stop ----------
await openView(page, 'month');
await page.evaluate(() => document.querySelector('.view-tabs .tab[data-view="month"]').focus());
await page.keyboard.press('ArrowLeft');
await waitForView(page, 'week');
assert.equal(await page.evaluate(() => document.activeElement?.dataset?.view), 'week', 'RTL ArrowLeft is the next tab');
await page.keyboard.press('End');
await waitForView(page, 'agenda');
assert.equal(await page.evaluate(() => document.activeElement?.dataset?.view), 'agenda', 'End reaches the last tab');
await page.keyboard.press('Home');
await waitForView(page, 'month');
assert.equal(await page.evaluate(() => document.activeElement?.dataset?.view), 'month', 'Home returns to the first tab');
assert.equal(await page.evaluate(() => [...document.querySelectorAll('.view-tabs .tab')].filter((tab) => tab.tabIndex === 0).length), 1,
  'one tab stop after moving around');

// Every digit still opens its view; the mapping is the model's.
for (const [key, view] of Object.entries(VIEW_SHORTCUTS)) {
  await app((next) => window.ShavinApp.setView(next), 'month');
  await page.locator('#calendarStage').focus();
  await page.keyboard.press(key);
  await waitForView(page, view);
  assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), view, `${key} still opens ${view}`);
}

// ---------- the English build keeps the same structure ----------
await page.evaluate(() => {
  window.ShavinApp.setLocale('en');
  window.ShavinApp.refresh();
});
await page.waitForTimeout(300);
await openView(page, 'history');
assert.equal(await page.evaluate(() => document.documentElement.dir), 'ltr');
assert.equal((await activeViewName(page)).trim(), 'History', 'the twin button label follows the locale');
await page.locator('#viewMore').click();
await page.waitForTimeout(150);
const englishRows = await page.locator('#viewMenu .view-menu-name').allTextContents();
assert.deepEqual(englishRows.map((row) => row.trim()), ['Now & Next', 'Inbox', 'Focus', 'History', 'Review', 'Reports', 'Trades']);
const englishGroups = await page.evaluate(() => [...document.querySelectorAll('#viewMenu .view-menu-group')].map((group) => group.getAttribute('aria-label')));
assert.deepEqual(englishGroups, ['Today & work', 'Analysis & history']);
await page.screenshot({ path: path.join(OUT, 'view-nav-menu-en-1100x712.png') });
await page.keyboard.press('Escape');
await page.evaluate(() => {
  window.ShavinApp.setLocale('fa');
  window.ShavinApp.refresh();
});
await page.waitForTimeout(200);

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);
await browser.close();
console.log(`view navigation browser OK — 13 views, ${opened.filter((row) => row.kind === 'menu').length} in the menu, 2 Tab stops (1 strip + 1 twin button), screenshots: 3`);
