// Chromium validation for the icon set and pointer targets:
// every header/toolbar/settings control paints from the one inline SVG sprite,
// every button in the popup, the full toolbar and the settings header keeps at
// least a 36x36 pointer target (including the pseudo-element pads that leave the
// painted header at 31px), neighbours do not overlap, and every icon-only
// control has a localized title and aria-label in fa and en.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { width: 1280, height: 800, name: '1280x800' },
  { width: 960, height: 700, name: '960x700' }
];
const LEGACY_GLYPHS = ['📌', '⚙', '◎', '⏱', '⌕', '▣', '⛶', '×', '‹', '›', '⟲', '⧉'];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

const setMode = async (mode) => {
  await page.evaluate((next) => window.ShavinBridge.mode(next), mode);
  await page.waitForTimeout(350);
};
const setLocale = async (locale) => {
  await page.evaluate((next) => window.ShavinApp.setLocale(next), locale);
  await page.waitForTimeout(450);
};

const measureButtons = (selector) => page.evaluate((sel) => {
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const owns = (el, x, y) => {
    const hit = document.elementFromPoint(x, y);
    return hit === el || el.contains(hit);
  };
  const extent = (el, x, y, dx, dy) => {
    let inside = 0;
    let outside = 16;
    for (let i = 0; i < 32; i += 1) {
      const mid = (inside + outside) / 2;
      if (owns(el, x + dx * mid, y + dy * mid)) inside = mid;
      else outside = mid;
    }
    return inside;
  };
  return [...document.querySelectorAll(sel)].filter(visible).map((el) => {
    const box = el.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const svg = el.querySelector('svg.icon');
    const icon = svg ? getComputedStyle(svg) : null;
    return {
      id: el.id || el.className || el.tagName,
      text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
      title: el.getAttribute('title') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      width: box.width,
      height: box.height,
      hitWidth: box.width + extent(el, box.left, cy, -1, 0) + extent(el, box.right, cy, 1, 0),
      hitHeight: box.height + extent(el, cx, box.top, 0, -1) + extent(el, cx, box.bottom, 0, 1),
      icon: icon ? {
        width: parseFloat(icon.width),
        height: parseFloat(icon.height),
        strokeWidth: icon.strokeWidth,
        fill: icon.fill,
        stroke: icon.stroke,
        href: svg.querySelector('use')?.getAttribute('href') || ''
      } : null
    };
  });
}, selector);

const assertTargets = (buttons, where) => {
  assert.ok(buttons.length > 0, `${where}: controls exist`);
  for (const button of buttons) {
    assert.ok(button.hitWidth >= 35.9, `${where} ${button.id}: hit width ${button.hitWidth.toFixed(1)} is at least 36`);
    assert.ok(button.hitHeight >= 35.9, `${where} ${button.id}: hit height ${button.hitHeight.toFixed(1)} is at least 36`);
  }
};

// ADR-019: the twin button draws the active view and names it in the same
// control, so it is the one icon control that carries a visible label.
const LABELLED_ICON_CONTROLS = new Set(['viewMore']);

const assertIconSet = (buttons, where) => {
  const iconButtons = buttons.filter((button) => button.icon);
  assert.ok(iconButtons.length > 0, `${where}: icon buttons exist`);
  for (const button of iconButtons) {
    assert.equal(button.icon.width, 18, `${where} ${button.id}: icon width follows the grid`);
    assert.equal(button.icon.height, 18, `${where} ${button.id}: icon height follows the grid`);
    assert.equal(button.icon.strokeWidth, '1.8px', `${where} ${button.id}: one stroke width`);
    assert.equal(button.icon.fill, 'none', `${where} ${button.id}: icons are outline by default`);
    assert.match(button.icon.href, /^#icon-[a-z-]+$/, `${where} ${button.id}: the symbol is in the sprite`);
    if (LABELLED_ICON_CONTROLS.has(button.id)) {
      assert.match(button.text, /[\u0600-\u06FF]/, `${where} ${button.id}: the labelled twin names the active view`);
    } else {
      assert.ok(button.text === '', `${where} ${button.id}: an icon control has no font glyph`);
    }
  }
};

const assertLabels = (buttons, where, locale) => {
  const iconOnly = buttons.filter((button) => button.icon);
  for (const button of iconOnly) {
    assert.ok(button.title.trim(), `${where} ${button.id}: title exists in ${locale}`);
    assert.ok(button.ariaLabel.trim(), `${where} ${button.id}: aria-label exists in ${locale}`);
    if (locale === 'en') {
      assert.ok(!/[\u0600-\u06FF]/.test(button.title), `${where} ${button.id}: English title is translated`);
      assert.ok(!/[\u0600-\u06FF]/.test(button.ariaLabel), `${where} ${button.id}: English aria-label is translated`);
    } else {
      assert.match(button.title, /[\u0600-\u06FF]/, `${where} ${button.id}: Persian title is translated`);
      assert.match(button.ariaLabel, /[\u0600-\u06FF]/, `${where} ${button.id}: Persian aria-label is translated`);
    }
  }
};

const assertHeaderGap = async (where) => {
  const gaps = await page.evaluate(() => {
    // P1: the daily panel head carries exactly two icon actions — close and
    // pin — with the date title between them.  The gap contract now applies
    // between those neighbours (and across the title, never under a button).
    const buttons = [...document.querySelectorAll('.popup-head .icon-btn')]
      .filter((el) => el.getClientRects().length)
      .map((el) => el.getBoundingClientRect())
      .sort((a, b) => a.left - b.left);
    return buttons.slice(1).map((box, index) => {
      const previous = buttons[index];
      const x = (previous.right + box.left) / 2;
      const y = previous.top + previous.height / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        gap: box.left - previous.right,
        steals: Boolean(hit?.closest('button'))
      };
    });
  });
  assert.ok(gaps.length >= 1, `${where}: the header carries its close and pin neighbours`);
  for (const gap of gaps) {
    assert.ok(gap.gap >= 6.5, `${where}: neighbours keep ${gap.gap.toFixed(1)}px of space`);
    assert.equal(gap.steals, false, `${where}: a hit pad never covers the gap between neighbours`);
  }
};

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge?.isReady));
  await page.waitForTimeout(500);
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge?.isReady));
  await page.waitForTimeout(500);

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await setMode('popup');

    const popup = await measureButtons('#popupView button');
    assertTargets(popup, `${viewport.name} popup`);
    assertIconSet(popup.filter((button) => !button.id.startsWith('day')), `${viewport.name} popup`);
    assertLabels(popup.filter((button) => !button.id.startsWith('day')), `${viewport.name} popup`, 'fa');
    await assertHeaderGap(`${viewport.name} popup`);

    const header = await page.evaluate(() => {
      const head = document.querySelector('.popup-head');
      const date = document.querySelector('.popup-head .head-date');
      const actions = document.querySelector('.popup-head .head-actions');
      return {
        head: head.getBoundingClientRect().toJSON(),
        date: date.getBoundingClientRect().toJSON(),
        actions: actions.getBoundingClientRect().toJSON(),
        overflow: head.scrollWidth > head.clientWidth + 4,
        docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        bodyText: head.textContent || ''
      };
    });
    assert.equal(header.overflow, false, `${viewport.name}: the popup header does not overflow`);
    assert.equal(header.docOverflow, false, `${viewport.name}: the page has no horizontal overflow`);
    assert.ok(header.head.height <= 75, `${viewport.name}: the hit pads do not make the header taller (${header.head.height})`);
    assert.ok(header.actions.right <= header.date.left + 0.5, `${viewport.name}: the actions stay clear of the date`);
    for (const glyph of LEGACY_GLYPHS) {
      assert.ok(!header.bodyText.includes(glyph), `${viewport.name}: the header has no legacy glyph ${glyph}`);
    }

    // The pin is the one toggle in the header: aria-pressed and the filled
    // glyph must both report the pinned state.
    const pin = page.locator('#popupPin');
    assert.equal(await pin.getAttribute('aria-pressed'), 'false', `${viewport.name}: the pin starts unpinned`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#popupPin svg')).fill), 'none');
    await pin.click();
    await page.waitForTimeout(250);
    assert.equal(await pin.getAttribute('aria-pressed'), 'true', `${viewport.name}: the pin reports pressed`);
    assert.match(await pin.getAttribute('class'), /pinned/, `${viewport.name}: the pin reports its state visually`);
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('#popupPin svg')).fill), 'none', `${viewport.name}: the pin glyph fills when pressed`);
    await pin.click();
    await pin.click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, `icon-targets-popup-${viewport.name}.png`) });

    await setMode('full');
    const toolbar = await measureButtons('.full-toolbar button');
    assertTargets(toolbar, `${viewport.name} full toolbar`);
    assertIconSet(toolbar, `${viewport.name} full toolbar`);
    assertLabels(toolbar, `${viewport.name} full toolbar`, 'fa');

    const maximizeIcon = () => page.evaluate(() => document.querySelector('#fullMaximize use').getAttribute('href'));
    assert.equal(await maximizeIcon(), '#icon-maximize', `${viewport.name}: maximize starts with the maximize glyph`);
    await page.evaluate(() => { window.ShavinApp._maximized = true; window.ShavinApp.syncWindowControls(); });
    assert.equal(await maximizeIcon(), '#icon-restore', `${viewport.name}: maximize swaps to restore`);
    assert.equal(await page.getAttribute('#fullMaximize', 'aria-pressed'), 'true', `${viewport.name}: maximize reports pressed`);
    await page.evaluate(() => { window.ShavinApp._maximized = false; window.ShavinApp.syncWindowControls(); });
    assert.equal(await maximizeIcon(), '#icon-maximize', `${viewport.name}: restore swaps back to maximize`);

    await page.click('#fullSettings');
    await page.waitForTimeout(450);
    const settingsHeader = await measureButtons('.modal-card .modal-close');
    assertTargets(settingsHeader, `${viewport.name} settings header`);
    assertIconSet(settingsHeader, `${viewport.name} settings header`);
    assertLabels(settingsHeader, `${viewport.name} settings header`, 'fa');
    const segments = await page.evaluate(() => [...document.querySelectorAll('.modal-card .segmented button')]
      .filter((button) => button.getClientRects().length > 0)
      .map((button) => button.getBoundingClientRect().height));
    assert.ok(segments.length > 0, `${viewport.name}: the theme/language segments exist`);
    for (const height of segments) assert.ok(height >= 36, `${viewport.name}: a segment is ${height.toFixed(1)}px high`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }

  // Both languages carry a title and an aria-label for every icon control.
  await page.setViewportSize({ width: 960, height: 700 });
  await setLocale('en');
  await setMode('popup');
  const popupEn = await measureButtons('#popupView button');
  assertLabels(popupEn.filter((button) => !button.id.startsWith('day')), 'en popup', 'en');
  await setMode('full');
  const toolbarEn = await measureButtons('.full-toolbar button');
  assertLabels(toolbarEn, 'en full toolbar', 'en');
  await page.click('#fullSettings');
  await page.waitForTimeout(450);
  const settingsEn = await measureButtons('.modal-card .modal-close');
  assertLabels(settingsEn, 'en settings header', 'en');
  await page.keyboard.press('Escape');

  await setLocale('fa');
  await setMode('popup');
  const popupFa = await measureButtons('#popupView button');
  assertLabels(popupFa.filter((button) => !button.id.startsWith('day')), 'fa popup', 'fa');

  assert.deepEqual(errors, [], 'the page logs no errors');
  console.log(`icon targets: ${VIEWPORTS.length} viewports, popup/full/settings controls pass`);
} finally {
  await browser.close();
}
