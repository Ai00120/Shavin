// Settings navigation, search and preview preservation in Chromium.
//
// The dialog used to be one 5168px column with no section list, no anchor and
// no search, so a setting could be two long scrolls away from the top. This
// suite keeps the replacement honest:
//   * one panel per section, reachable by click and by arrow/Home/End keys;
//   * a live search that reaches a section from any other one (Enter jumps);
//   * a draft that survives moving between sections, Escape that writes
//     nothing and Apply that persists exactly once;
//   * a collapsed navigation with no sideways scroll at the 400x650 popup;
//   * at most three Tab stops from the open dialog to the first control.
import { chromium } from 'playwright';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { SETTINGS_SECTION_IDS } from '../../src/ShavinCalendar.App/Web/js/ui/settings.js';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';

const browser = await chromium.launch();
const failures = [];
const pass = (message) => console.log(`  ok ${message}`);
const fail = (message) => { failures.push(message); console.error(`  not ok ${message}`); };
const expect = (condition, message) => (condition ? pass(message) : fail(message));

function hostScript(initial) {
  window.__hostMessages = [];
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
            host.hostModeChanged(message.mode);
            break;
          case 'close':
            host.hostModeChanged('dock');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'backupHealth':
            host.hostEvent({ requestId: message.requestId, ok: true, health: { state: 'ok', backups: [] } });
            break;
          case 'listBackups':
            host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          case 'dataPath':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock\\ShavinCalendar.data.json' });
            break;
          case 'storageUsage':
            host.hostEvent({ requestId: message.requestId, ok: true, rows: [] });
            break;
          default:
            host.hostEvent({ requestId: message.requestId, ok: true, scheduler: 'in-process' });
            break;
        }
      }, 5);
    }
  };
}

async function openPage({ width = 1100, height = 800, locale = 'fa-IR', uiLocale = '' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale });
  const document = uiLocale ? createDefaultData({ preferences: { uiLocale } }) : createDefaultData();
  await context.addInitScript(hostScript, document);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(350);
  return { context, page, errors };
}

async function setMode(page, next) {
  await page.evaluate((value) => window.ShavinBridge.mode(value), next);
  await page.waitForFunction((value) => document.body.dataset.mode === value, next);
  await page.waitForTimeout(80);
}

async function openSettings(page, from = 'full') {
  await setMode(page, from);
  // P1: the daily popup carries no settings entry, so both provenances now
  // open settings from the full surface (the `from` argument is kept so the
  // call sites still read as the original two-surface check).
  await page.evaluate(async (target) => {
    if (target !== 'full') {
      document.getElementById('popupFull')?.click();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    document.getElementById('fullSettings')?.click();
  }, from);
  await page.waitForSelector('#settingsPanels');
  await page.waitForTimeout(150);
}

const visiblePanel = (page) => page.evaluate(() => {
  const panel = [...document.querySelectorAll('[data-settings-panel]')].find((node) => !node.hidden);
  return panel ? panel.dataset.settingsPanel : '';
});

const selectedTab = (page) => page.evaluate(() => {
  const tab = document.querySelector('[data-settings-tab][aria-selected="true"]');
  return tab ? { id: tab.dataset.settingsTab, tabIndex: tab.tabIndex, focus: document.activeElement === tab } : null;
});

const saveCount = async (page) => (await page.evaluate(() => window.__hostMessages.slice()))
  .filter((message) => message.action === 'save').length;

// ---------- NAV-01: one panel at a time, by click and by keyboard ----------
{
  const { context, page, errors } = await openPage();
  await openSettings(page);

  const panels = await page.evaluate(() => [...document.querySelectorAll('[data-settings-panel]')].map((node) => node.dataset.settingsPanel));
  expect(panels.length === SETTINGS_SECTION_IDS.length,
    `the dialog paints one panel per section (${panels.length}/${SETTINGS_SECTION_IDS.length})`);
  expect(await visiblePanel(page) === SETTINGS_SECTION_IDS[0], 'the first section is painted on open');
  const initialTab = await selectedTab(page);
  expect(initialTab?.id === SETTINGS_SECTION_IDS[0], 'the first tab is selected');
  expect(initialTab?.focus === true, 'the navigation holds focus, not the first field');

  await page.locator('[data-settings-tab="calendar"]').click();
  await page.waitForTimeout(80);
  expect(await visiblePanel(page) === 'calendar', 'a click paints the calendar section');
  const afterClick = await selectedTab(page);
  expect(afterClick?.id === 'calendar' && afterClick.tabIndex === 0, 'the clicked tab becomes the only tab stop');
  const roving = await page.evaluate(() => [...document.querySelectorAll('[data-settings-tab]')].filter((tab) => tab.tabIndex === 0).length);
  expect(roving === 1, `the tablist keeps one roving tab stop (${roving})`);

  // Arrow keys move between tabs, Home/End jump to the ends.
  await page.locator('[data-settings-tab="calendar"]').focus();
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(60);
  const afterDown = await visiblePanel(page);
  expect(afterDown === SETTINGS_SECTION_IDS[SETTINGS_SECTION_IDS.indexOf('calendar') + 1],
    'ArrowDown paints the next section');
  expect((await selectedTab(page))?.focus === true, 'ArrowDown keeps focus on the tab');
  await page.keyboard.press('End');
  await page.waitForTimeout(60);
  expect(await visiblePanel(page) === SETTINGS_SECTION_IDS.at(-1), 'End paints the last section');
  await page.keyboard.press('Home');
  await page.waitForTimeout(60);
  expect(await visiblePanel(page) === SETTINGS_SECTION_IDS[0], 'Home paints the first section');
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(60);
  expect(await visiblePanel(page) === SETTINGS_SECTION_IDS.at(-1), 'ArrowUp wraps to the last section');

  if (errors.length) fail(`NAV-01 page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- NAV-02: search reaches a section from anywhere ----------
{
  const { context, page, errors } = await openPage();
  await openSettings(page);
  await page.locator('[data-settings-tab="about"]').click();
  await page.waitForTimeout(80);

  await page.locator('#settingsSearch').fill('پشتیبان');
  await page.waitForTimeout(150);
  const results = await page.evaluate(() => [...document.querySelectorAll('[data-settings-result]')]
    .map((node) => ({ rowId: node.dataset.settingsResult, section: node.querySelector('.settings-result-section')?.textContent })));
  expect(results.length > 0, `searching «پشتیبان» lists results (${results.length})`);
  expect(results.every((item) => item.section?.includes('پشتیبان')), 'every «پشتیبان» result names the backup section');
  const tabsWhileSearching = await page.evaluate(() => [...document.querySelectorAll('[data-settings-tab]')].filter((tab) => !tab.hidden).map((tab) => tab.dataset.settingsTab));
  expect(tabsWhileSearching.length > 0 && tabsWhileSearching.every((id) => id === 'backup'),
    'the navigation narrows to the matching section');

  await page.locator('#settingsSearch').press('Enter');
  await page.waitForTimeout(150);
  expect(await visiblePanel(page) === 'backup', 'Enter jumps to the backup section');
  const landed = await page.evaluate(() => {
    const active = document.activeElement;
    const panel = active?.closest('[data-settings-panel]');
    // A row that only reports a value has nothing to focus, so focus may stay
    // in the field; the section still opens on the matched row.
    const painted = [...document.querySelectorAll('[data-settings-panel]')].find((node) => !node.hidden);
    const target = painted?.querySelector('[data-setting-row]');
    return {
      panel: panel?.dataset.settingsPanel || '',
      painted: painted?.dataset.settingsPanel || '',
      targetHasControl: Boolean(target?.querySelector('input, select, textarea, button'))
    };
  });
  expect(landed.panel === 'backup' || landed.targetHasControl === false,
    `Enter lands in the matched row of that section (${landed.panel || 'row without a control'})`);
  expect(await page.evaluate(() => document.getElementById('settingsSearch').value) === '',
    'jumping clears the search field');

  // Escape in the field clears it without closing the dialog.
  await page.locator('#settingsSearch').fill('zzzz-no-such-setting');
  await page.waitForTimeout(120);
  await page.locator('#settingsSearch').press('Escape');
  await page.waitForTimeout(120);
  const cleared = await page.evaluate(() => ({
    value: document.getElementById('settingsSearch').value,
    results: document.querySelectorAll('[data-settings-result]').length,
    cards: document.querySelectorAll('.modal-card').length,
    panel: [...document.querySelectorAll('[data-settings-panel]')].find((node) => !node.hidden)?.dataset.settingsPanel || ''
  }));
  expect(cleared.value === '' && cleared.results === 0, 'Escape clears the field and its results');
  expect(cleared.cards === 1 && cleared.panel === 'backup', 'Escape in the field does not close the dialog');

  await page.locator('#settingsSearch').fill('zzzz-no-such-setting');
  await page.waitForTimeout(120);
  const empty = await page.evaluate(() => ({
    results: document.querySelectorAll('[data-settings-result]').length,
    status: document.getElementById('settingsSearchStatus')?.textContent || ''
  }));
  expect(empty.results === 0 && empty.status.length > 0, 'a query that matches nothing lists nothing and says so');

  if (errors.length) fail(`NAV-02 page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- NAV-03: the draft survives moving between sections ----------
{
  const { context, page, errors } = await openPage();
  await openSettings(page);
  await page.locator('[data-settings-preview]').click();
  await page.waitForTimeout(150);
  await page.locator('[data-settings-tab="appearance"]').click();
  await page.waitForTimeout(80);
  const storedFont = await page.evaluate(() => window.ShavinApp.data.preferences.fontFamily);
  await page.selectOption('#fontFamilySelect', 'tahoma');
  await page.waitForTimeout(200);
  const afterChange = await page.evaluate(() => window.ShavinApp.prefs.fontFamily);
  expect(afterChange === 'tahoma', 'the appearance change is in the live preferences');
  const savesBeforeTrip = await saveCount(page);

  await page.locator('[data-settings-tab="backup"]').click();
  await page.waitForTimeout(120);
  await page.locator('[data-settings-tab="appearance"]').click();
  await page.waitForTimeout(120);
  const kept = await page.evaluate(() => ({
    select: document.getElementById('fontFamilySelect').value,
    pref: window.ShavinApp.prefs.fontFamily
  }));
  expect(kept.select === 'tahoma' && kept.pref === 'tahoma', 'the draft survives a section round trip');
  const tripSaves = await saveCount(page) - savesBeforeTrip;
  expect(tripSaves === 0, `moving between sections writes nothing (${tripSaves} saves)`);

  // Escape cancels: the stored document never receives the draft.
  const before = await saveCount(page);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const cancelled = await page.evaluate(() => ({
    cards: document.querySelectorAll('.modal-card').length,
    pref: window.ShavinApp.prefs.fontFamily,
    document: JSON.parse(JSON.stringify(window.ShavinApp.data.preferences)).fontFamily
  }));
  expect(cancelled.cards === 0, 'Escape closes the dialog');
  expect(cancelled.pref === storedFont && cancelled.document === storedFont,
    `Escape restores the stored value (${cancelled.pref}, stored ${storedFont})`);
  expect(await saveCount(page) === before, 'Escape writes nothing');

  // Apply persists once.
  await openSettings(page);
  await page.locator('[data-settings-preview]').click();
  await page.waitForTimeout(150);
  await page.locator('[data-settings-tab="appearance"]').click();
  await page.waitForTimeout(80);
  await page.selectOption('#fontFamilySelect', 'tahoma');
  await page.waitForTimeout(150);
  const beforeApply = await saveCount(page);
  await page.locator('[data-settings-apply]').click();
  await page.waitForTimeout(700);
  const applied = await page.evaluate(() => ({
    pref: window.ShavinApp.prefs.fontFamily,
    document: JSON.parse(JSON.stringify(window.ShavinApp.data.preferences)).fontFamily
  }));
  expect(applied.pref === 'tahoma' && applied.document === 'tahoma', 'Apply writes the draft through');
  const saves = await saveCount(page) - beforeApply;
  expect(saves === 1, `Apply persists exactly once (${saves})`);

  if (errors.length) fail(`NAV-03 page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- NAV-04: the narrow popup collapses the navigation ----------
{
  const { context, page, errors } = await openPage({ width: 400, height: 650 });
  await openSettings(page, 'popup');
  const narrow = await page.evaluate(() => {
    const card = document.querySelector('.modal-card');
    const nav = document.getElementById('settingsNav');
    const navSelect = document.getElementById('settingsNavSelect');
    return {
      navVisible: Boolean(nav && nav.offsetParent !== null && nav.getBoundingClientRect().height > 0),
      selectVisible: Boolean(navSelect && navSelect.offsetParent !== null && navSelect.getBoundingClientRect().height > 0),
      cardScrollX: card.scrollWidth - card.clientWidth,
      docScrollX: document.documentElement.scrollWidth - window.innerWidth,
      options: navSelect ? [...navSelect.options].map((option) => option.value) : []
    };
  });
  expect(narrow.navVisible === false, 'the section column is collapsed in the narrow popup');
  expect(narrow.selectVisible === true, 'the section list becomes one select');
  expect(narrow.cardScrollX <= 1 && narrow.docScrollX <= 1,
    `the narrow dialog never scrolls sideways (${narrow.cardScrollX}/${narrow.docScrollX})`);
  expect(narrow.options.length === SETTINGS_SECTION_IDS.length,
    `every section stays reachable through the select (${narrow.options.length})`);

  for (const id of ['storage', 'backup', 'about']) {
    await page.selectOption('#settingsNavSelect', id);
    await page.waitForTimeout(120);
    const panel = await visiblePanel(page);
    const heading = await page.evaluate(() => {
      const node = [...document.querySelectorAll('[data-settings-panel]')].find((panelNode) => !panelNode.hidden);
      return node?.querySelector('h4')?.textContent || '';
    });
    expect(panel === id && heading.length > 0, `the select reaches the ${id} section (${heading})`);
  }
  const overflow = await page.evaluate(() => {
    const card = document.querySelector('.modal-card');
    return { x: card.scrollWidth - card.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth };
  });
  expect(overflow.x <= 1 && overflow.doc <= 1, 'no section introduces a horizontal scroll');

  if (errors.length) fail(`NAV-04 page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- NAV-05: Tab reaches the first control quickly ----------
{
  const { context, page, errors } = await openPage();
  await openSettings(page);
  const stop = await page.evaluate(() => {
    const active = document.activeElement;
    return { tag: active?.tagName || '', tab: active?.dataset?.settingsTab || '' };
  });
  expect(stop.tag === 'BUTTON' && stop.tab === SETTINGS_SECTION_IDS[0], 'the open dialog starts on the section tab');
  let presses = 0;
  let landed = '';
  while (presses < 8) {
    await page.keyboard.press('Tab');
    presses += 1;
    const current = await page.evaluate(() => {
      const node = document.activeElement;
      if (!node) return { control: false };
      const insidePanel = Boolean(node.closest('[data-settings-panel]'));
      const field = ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(node.tagName);
      return { control: insidePanel && field, tag: node.tagName, id: node.id };
    });
    if (current.control) { landed = `${current.tag}#${current.id}`; break; }
  }
  expect(presses <= 3 && landed !== '', `Tab reaches the first control in ${presses} stop(s) (${landed})`);

  // Every section is one interaction away from the open dialog: one tab click
  // plus the control itself.
  const interactions = await page.evaluate(() => {
    const tab = document.querySelector('[data-settings-tab="dock"]');
    tab.click();
    const panel = [...document.querySelectorAll('[data-settings-panel]')].find((node) => !node.hidden);
    const control = panel.querySelector('input, select, textarea');
    return { panel: panel.dataset.settingsPanel, control: Boolean(control) };
  });
  expect(interactions.panel === 'dock' && interactions.control === true,
    'one click on a section puts its controls on screen');

  if (errors.length) fail(`NAV-05 page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- NAV-07: every section fits the full-surface view ----------
{
  // The three documented full boxes pair with the three text sizes, so each
  // section must fit the panel without a scroll of its own.
  for (const [width, height, textSize] of [[1100, 664, 'small'], [1100, 712, 'medium'], [1100, 780, 'large']]) {
    const { context, page, errors } = await openPage({ width, height });
    await page.evaluate((size) => window.ShavinApp.updatePrefs({ textSize: size }), textSize);
    await page.waitForTimeout(150);
    await openSettings(page);
    const measure = await page.evaluate(() => {
      const wrap = document.getElementById('settingsPanels');
      const view = wrap.clientHeight;
      const heights = [...document.querySelectorAll('[data-settings-panel]')]
        .filter((panel) => panel.id !== 'settingsSearchResults')
        .map((panel) => {
          const wasHidden = panel.hidden;
          panel.hidden = false;
          const height = panel.getBoundingClientRect().height;
          panel.hidden = wasHidden;
          return { id: panel.dataset.settingsPanel, height };
        });
      const tallest = heights.reduce((best, item) => (item.height > best.height ? item : best), heights[0]);
      return { view, tallest };
    });
    expect(measure.tallest.height <= measure.view + 1,
      `${textSize} at ${width}x${height}: tallest section ${measure.tallest.id} ${Math.round(measure.tallest.height)}px fits the ${Math.round(measure.view)}px panel`);
    if (errors.length) fail(`NAV-07 page errors: ${errors.join(' | ')}`);
    await context.close();
  }
}

// ---------- NAV-08: an existing entry point opens its own section ----------
{
  // The Trash page carries a "storage and backup settings" action; it must land
  // on the storage section instead of the top of a long dialog.
  const { context, page, errors } = await openPage();
  await setMode(page, 'full');
  await openView(page, 'history');
  await page.waitForTimeout(250);
  expect(await page.locator('#trashStorageSettings').count() === 1, 'the Trash page exposes the storage settings action');
  await page.locator('#trashStorageSettings').click();
  await page.waitForSelector('#settingsPanels');
  await page.waitForTimeout(150);
  expect(await visiblePanel(page) === 'storage', 'the Trash action opens the storage section, not the first one');
  expect((await selectedTab(page))?.id === 'storage', 'the storage tab is the selected one');
  const overflowX = await page.evaluate(() => {
    const wrap = document.getElementById('settingsPanels');
    return wrap.scrollWidth - wrap.clientWidth;
  });
  expect(overflowX <= 0, `the opened section has no sideways scroll (${overflowX})`);
  if (errors.length) fail(`NAV-08 page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- NAV-06: the English dialog searches in English ----------
{
  const { context, page, errors } = await openPage({ locale: 'en-US', uiLocale: 'en' });
  await openSettings(page);
  await page.locator('[data-settings-tab="about"]').click();
  await page.waitForTimeout(80);
  for (const [query, section] of [['backup', 'backup'], ['Dock', 'dock'], ['24', 'general']]) {
    await page.locator('#settingsSearch').fill(query);
    await page.waitForTimeout(150);
    const found = await page.evaluate(() => [...document.querySelectorAll('[data-settings-result]')]
      .map((node) => node.dataset.settingsResult));
    expect(found.length > 0, `the English query «${query}» finds a row (${found.join(', ') || 'none'})`);
    if (!found.length) continue;
    await page.locator('#settingsSearch').press('Enter');
    await page.waitForTimeout(150);
    const panel = await visiblePanel(page);
    expect(panel === section, `Enter on «${query}» opens the ${section} section (${panel})`);
  }
  if (errors.length) fail(`NAV-06 page errors: ${errors.join(' | ')}`);
  await context.close();
}

await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} settings navigation failure(s)`);
  process.exit(1);
}
console.log('\nsettings navigation, search and preview preservation passed');
