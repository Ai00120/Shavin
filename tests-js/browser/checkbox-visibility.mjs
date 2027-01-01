// Chromium validation for checkbox visibility (UI-05).
//
// The suite opens the real settings surface in every theme and checks the
// painted result, not the rule text:
//   - every checkbox in settings (including the two time-zone toggles and the
//     trading-session toggle) is the same size, from one --check-size token;
//   - a checked box has a solid accent fill and a visible border that both
//     differ from the unchecked state, so the checked state is never quieter
//     than the empty one;
//   - the tick sits fully inside the box and keeps at least 3:1 against the
//     fill (WCAG non-text contrast);
//   - the hover, focus-visible, disabled and indeterminate states exist.
//
// The matching before/after reference images live in docs/screenshots/ui-polish:
// checkbox-before-*.png were captured from the pre-fix build, and every run
// rewrites checkbox-after-*.png with the current build.
import { chromium } from 'playwright';
import { SETTINGS_SECTIONS, selectSettingsSection } from '../support/settings-nav.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { THEME_BACKGROUNDS } from '../../src/ShavinCalendar.App/Web/js/core/appearance.js';
import { parseColor, compositeOver, contrastRatio, A11Y_NON_TEXT_CONTRAST_MIN } from '../../src/ShavinCalendar.App/Web/js/core/a11y.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('docs/screenshots/ui-polish');
fs.mkdirSync(OUT, { recursive: true });

const THEMES = ['dark', 'light', 'high-contrast'];
const CHECK_SIZE = 20;
const QUIETER_MIN = 1.5;

const browser = await chromium.launch();
const failures = [];
const pass = (message) => console.log(`  ok ${message}`);
const fail = (message) => { failures.push(message); console.error(`  not ok ${message}`); };

function seedDocument() {
  const data = createDefaultData();
  data.preferences.companionZones = [
    { id: 'Europe/Amsterdam', label: '', enabled: true },
    { id: 'America/New_York', label: '', enabled: true }
  ];
  data.preferences.tradingSessions = [
    {
      id: 'session_ny',
      label: 'New York',
      timeZoneId: 'America/New_York',
      start: '09:30',
      end: '16:00',
      weekdays: [1, 2, 3, 4, 5],
      enabled: true
    }
  ];
  return data;
}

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
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          case 'listBackups':
            host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
            break;
          case 'dataPath':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock' });
            break;
          default:
            break;
        }
      }, 5);
    }
  };
}

async function openPage() {
  const context = await browser.newContext({ viewport: { width: 1180, height: 860 }, locale: 'en-US' });
  await context.addInitScript(hostScript, seedDocument());
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.evaluate(() => window.ShavinApp.setLocale('en'));
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.ShavinApp.applyMode('full'); window.ShavinApp.paintActiveSurface(); });
  await page.waitForTimeout(250);
  return { context, page, errors };
}

async function setTheme(page, theme) {
  await page.evaluate((value) => window.ShavinApp.updatePrefs({ theme: value }), theme);
  await page.waitForTimeout(350);
}

async function openSettings(page) {
  await page.evaluate(() => document.getElementById('fullSettings').click());
  await page.waitForSelector('#settingsPanels');
  await page.waitForTimeout(250);
}

async function closeSettings(page) {
  await page.locator('.modal-card .modal-close').click();
  await page.waitForTimeout(200);
}

// Read the painted state of every checkbox in the dialog.  Computed style is
// the source of truth here: a rule that never reaches the element (the old
// 16px overrides) or a gradient that never paints would both pass a text grep
// and fail a user.
async function readCheckboxes(page) {
  // The dialog paints one section at a time; a checkbox in a hidden panel has
  // no box to measure, so every section is visited and the readings are merged.
  const all = [];
  for (const section of SETTINGS_SECTIONS) {
    await selectSettingsSection(page, section);
    const rows = await page.evaluate(() => [...document.querySelectorAll('[data-settings-panel]:not([hidden]) input[type="checkbox"]')].map((el, index) => {
    const style = getComputedStyle(el);
    const after = getComputedStyle(el, '::after');
    const rect = el.getBoundingClientRect();
    const borderWidth = parseFloat(style.borderTopWidth) || 0;
    const afterWidth = parseFloat(after.width) || 0;
    const afterHeight = parseFloat(after.height) || 0;
    const afterBorder = parseFloat(after.borderRightWidth) || 0;
    const tick = after.borderRightColor !== 'rgba(0, 0, 0, 0)' ? after.borderRightColor : after.backgroundColor;
    return {
      index,
      checked: el.checked,
      width: rect.width,
      height: rect.height,
      padding: style.padding,
      background: style.backgroundColor,
      backgroundImage: style.backgroundImage,
      borderColor: style.borderTopColor,
      borderWidth,
      afterContent: after.content,
      afterWidth,
      afterHeight,
      afterBorder,
      afterColor: tick,
      afterBackground: after.backgroundColor
    };
    }));
    all.push(...rows);
  }
  return all;
}

// The tick is a 45deg-rotated rectangle; its axis-aligned box is
// (w + h) / sqrt(2), which must fit inside the box's content area.
function tickInsideBox(box) {
  const fullWidth = box.afterWidth + box.afterBorder;
  const fullHeight = box.afterHeight + box.afterBorder;
  const diagonal = (fullWidth + fullHeight) / Math.SQRT2;
  const inner = box.width - box.borderWidth * 2;
  return diagonal <= inner + 0.5;
}

function alpha(color) {
  const parsed = parseColor(color);
  return parsed ? parsed.a : 0;
}

function over(theme, color) {
  return compositeOver(color, THEME_BACKGROUNDS[theme]);
}

async function capturePair(page, file) {
  // The pair must be painted, so the first section that shows a checked and an
  // unchecked row together supplies the clip.
  for (const section of SETTINGS_SECTIONS) {
    await selectSettingsSection(page, section);
    const found = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-settings-panel]:not([hidden]) .check-row')];
      return rows.some((row) => row.querySelector('input[type="checkbox"]:checked'))
        && rows.some((row) => row.querySelector('input[type="checkbox"]:not(:checked)'));
    });
    if (found) break;
  }
  const clip = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-settings-panel]:not([hidden]) .check-row')];
    const checked = rows.find((row) => row.querySelector('input[type="checkbox"]:checked'));
    const unchecked = rows.find((row) => row.querySelector('input[type="checkbox"]:not(:checked)'));
    const rects = [checked, unchecked].filter(Boolean).map((row) => row.getBoundingClientRect());
    if (!rects.length) return null;
    const top = Math.min(...rects.map((rect) => rect.top));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    const left = Math.min(...rects.map((rect) => rect.left));
    const right = Math.max(...rects.map((rect) => rect.right));
    return {
      x: Math.max(0, left - 14),
      y: Math.max(0, top - 10),
      width: right - left + 28,
      height: bottom - top + 20
    };
  });
  if (!clip) return false;
  await page.screenshot({ path: file, clip });
  return true;
}

const { context, page, errors } = await openPage();

for (const theme of THEMES) {
  await setTheme(page, theme);
  await openSettings(page);

  const boxes = await readCheckboxes(page);
  if (boxes.length >= 15) pass(`${theme}: the settings dialog renders ${boxes.length} checkboxes`);
  else fail(`${theme}: only ${boxes.length} checkboxes were found`);

  const token = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--check-size').trim());
  if (token === `${CHECK_SIZE}px`) pass(`${theme}: --check-size is the ${CHECK_SIZE}px token`);
  else fail(`${theme}: --check-size was "${token}"`);

  // getBoundingClientRect reports 20.000015 on a fractional device scale, so the
  // reading is rounded to 0.1px: a real size change (16px, 21px) still fails.
  const sizes = [...new Set(boxes.map((box) => `${box.width.toFixed(1)}x${box.height.toFixed(1)}`))];
  if (sizes.length === 1 && sizes[0] === `${CHECK_SIZE.toFixed(1)}x${CHECK_SIZE.toFixed(1)}`) {
    pass(`${theme}: all ${boxes.length} checkboxes are ${CHECK_SIZE}×${CHECK_SIZE}`);
  } else {
    fail(`${theme}: checkbox sizes were ${sizes.join(', ')}`);
  }
  const padded = boxes.filter((box) => box.padding !== '0px');
  if (!padded.length) pass(`${theme}: no checkbox carries text-field padding`);
  else fail(`${theme}: ${padded.length} checkbox(es) still inherit padding (${padded.map((box) => box.padding).join(', ')})`);

  const zoneToggles = await page.locator('[data-zone-toggle]').count();
  const sessionToggles = await page.locator('[data-session-toggle]').count();
  if (zoneToggles === 2) pass(`${theme}: both companion time-zone toggles are in the dialog`);
  else fail(`${theme}: ${zoneToggles} companion toggles were found`);
  if (sessionToggles === 1) pass(`${theme}: the trading-session toggle is in the dialog`);
  else fail(`${theme}: ${sessionToggles} session toggles were found`);

  const checked = boxes.find((box) => box.checked);
  const unchecked = boxes.find((box) => !box.checked);
  if (checked && unchecked) pass(`${theme}: the dialog shows a checked and an unchecked box`);
  else fail(`${theme}: a checked/unchecked pair was not found`);

  if (checked && unchecked) {
    if (checked.backgroundImage === 'none') pass(`${theme}: the checked fill is a solid colour, not a gradient`);
    else fail(`${theme}: the checked fill still uses ${checked.backgroundImage}`);

    if (checked.background !== unchecked.background) pass(`${theme}: checked and unchecked backgrounds differ`);
    else fail(`${theme}: checked and unchecked share the background ${checked.background}`);

    if (checked.borderColor !== unchecked.borderColor) pass(`${theme}: checked and unchecked borders differ`);
    else fail(`${theme}: checked and unchecked share the border ${checked.borderColor}`);

    if (alpha(checked.background) === 1) pass(`${theme}: the checked fill is opaque`);
    else fail(`${theme}: the checked fill is translucent (${checked.background})`);

    if (checked.borderWidth >= 1 && alpha(checked.borderColor) === 1) pass(`${theme}: the checked state keeps a visible border`);
    else fail(`${theme}: the checked border is missing (${checked.borderWidth}px, ${checked.borderColor})`);

    const tickContrast = contrastRatio(checked.afterColor, checked.background);
    if (checked.afterContent !== 'none' && tickContrast >= A11Y_NON_TEXT_CONTRAST_MIN) {
      pass(`${theme}: the tick keeps ${tickContrast.toFixed(2)}:1 against the fill`);
    } else {
      fail(`${theme}: the tick contrast is ${tickContrast.toFixed(2)}:1 (content ${checked.afterContent})`);
    }

    if (tickInsideBox(checked)) pass(`${theme}: the tick sits fully inside the box`);
    else fail(`${theme}: the tick overflows the ${checked.width}px box`);

    const quieter = contrastRatio(checked.background, over(theme, unchecked.background));
    if (quieter >= QUIETER_MIN) pass(`${theme}: the checked fill is ${quieter.toFixed(2)}:1 stronger than unchecked`);
    else fail(`${theme}: the checked fill is only ${quieter.toFixed(2)}:1 against unchecked`);
  }

  const saved = await capturePair(page, path.join(OUT, `checkbox-after-${theme}.png`));
  if (saved) pass(`${theme}: saved checkbox-after-${theme}.png`);
  else fail(`${theme}: the before/after pair could not be framed`);

  if (theme === 'light') {
    await selectSettingsSection(page, 'clocks');
    await page.locator('.zone-list').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await page.locator('.zone-list').screenshot({ path: path.join(OUT, 'checkbox-after-zone.png') });
    pass('saved checkbox-after-zone.png');
  }

  await closeSettings(page);
}

// ---------- States: hover, focus-visible, disabled, indeterminate ----------
{
  await setTheme(page, 'dark');
  await openSettings(page);
  let hovered = false;
  for (const section of SETTINGS_SECTIONS) {
    if (hovered) break;
    await selectSettingsSection(page, section);
    const boxes = page.locator('[data-settings-panel]:not([hidden]) input[type="checkbox"]');
    const count = await boxes.count();
    for (let index = 0; index < count && !hovered; index += 1) {
    const isChecked = await boxes.nth(index).isChecked();
    if (isChecked) continue;
    await boxes.nth(index).hover();
    await page.waitForTimeout(250);
    const state = await boxes.nth(index).evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--accent)';
      document.body.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return { border: getComputedStyle(el).borderTopColor, accent };
    });
    hovered = true;
    const border = parseColor(state.border);
    const accent = parseColor(state.accent);
    if (border && accent && border.r === accent.r && border.g === accent.g && border.b === accent.b) {
      pass('hover paints the accent border on an unchecked box');
    } else {
      fail(`hover border was ${state.border}, accent ${state.accent}`);
    }
    }
  }
  if (!hovered) fail('no unchecked checkbox was available to hover');

  const indeterminate = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.modal-card input[type="checkbox"]')].find((box) => !box.checked);
    if (!el) return null;
    el.indeterminate = true;
    const style = getComputedStyle(el);
    const after = getComputedStyle(el, '::after');
    const result = {
      fill: style.backgroundColor,
      content: after.content,
      dash: after.backgroundColor,
      width: parseFloat(after.width) || 0
    };
    el.indeterminate = false;
    return result;
  });
  if (indeterminate && indeterminate.content !== 'none' && indeterminate.width >= 8 && indeterminate.fill !== 'rgba(0, 0, 0, 0)') {
    pass('the indeterminate state paints a dash on the accent fill');
  } else {
    fail(`indeterminate state was ${JSON.stringify(indeterminate)}`);
  }

  const disabled = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.modal-card input[type="checkbox"]')].find((box) => box.checked);
    if (!el) return null;
    el.disabled = true;
    const style = getComputedStyle(el);
    const result = { opacity: style.opacity, cursor: style.cursor };
    el.disabled = false;
    return result;
  });
  if (disabled && Number(disabled.opacity) < 1 && disabled.cursor === 'not-allowed') {
    pass('the disabled state dims the box and drops the pointer cursor');
  } else {
    fail(`disabled state was ${JSON.stringify(disabled)}`);
  }

  // Keyboard focus reaches a checkbox and :focus-visible paints the ring.
  let focusState = null;
  for (let attempt = 0; attempt < 60 && !focusState; attempt += 1) {
    await page.keyboard.press('Tab');
    focusState = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el.type !== 'checkbox') return null;
      if (!el.matches(':focus-visible')) return null;
      const style = getComputedStyle(el);
      return { outline: style.outlineStyle, width: style.outlineWidth, boxShadow: style.boxShadow };
    });
  }
  if (focusState && focusState.boxShadow && focusState.boxShadow !== 'none') {
    pass('keyboard focus paints the shared accent ring on a checkbox');
  } else {
    fail(`focus-visible state was ${JSON.stringify(focusState)}`);
  }

  if (errors.length) fail(`page errors: ${errors.join(' | ')}`);
}

// ---------- A user accent keeps the tick readable in both themes ----------
for (const [theme, accent] of [['dark', '#ffd400'], ['light', '#ffd400']]) {
  await setTheme(page, theme);
  await page.evaluate((value) => window.ShavinApp.updatePrefs({ accent: value }), accent);
  await page.waitForTimeout(300);
  const contrast = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.modal-card input[type="checkbox"]')].find((box) => box.checked);
    if (!el) return null;
    const style = getComputedStyle(el);
    const after = getComputedStyle(el, '::after');
    return { fill: style.backgroundColor, tick: after.borderRightColor };
  });
  if (contrast) {
    const ratio = contrastRatio(contrast.tick, contrast.fill);
    if (ratio >= A11Y_NON_TEXT_CONTRAST_MIN) pass(`${theme} with a custom accent keeps the tick at ${ratio.toFixed(2)}:1`);
    else fail(`${theme} with a custom accent drops the tick to ${ratio.toFixed(2)}:1`);
  } else {
    fail(`${theme}: no checked box for the custom-accent check`);
  }
  await page.evaluate(() => window.ShavinApp.updatePrefs({ accent: '' }));
  await page.waitForTimeout(200);
}

await context.close();
await browser.close();

if (failures.length) {
  console.error(`\ncheckbox visibility validation FAILED (${failures.length})`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('\ncheckbox visibility validation OK');
