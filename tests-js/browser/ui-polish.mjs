// Interaction-state evidence for the UI polish pass.
//
// Chromium is not Windows runtime evidence: this suite proves the computed
// contract (themed scrollbars, one accent focus ring, perceivable hover,
// pressed feedback, reduced motion) in the two shipped light/dark themes and
// high contrast.  It also writes the screenshots under docs/screenshots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.join(ROOT, 'docs', 'screenshots', 'ui-polish');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const pageErrors = [];

function parseColor(value) {
  const match = String(value).match(/rgba?\(([^)]+)\)/);
  if (!match) return null;
  const parts = match[1].split(',').map((part) => Number(part.trim()));
  return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
}

function alpha(value) {
  return parseColor(value)?.a ?? 0;
}

function rgbText(hex) {
  const match = String(hex).match(/^#([0-9a-f]{6})$/i);
  if (!match) return String(hex);
  const value = Number.parseInt(match[1], 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

function rgbaText(value) {
  const color = parseColor(value);
  if (!color) return String(value);
  return color.a === 1 ? `rgb(${color.r}, ${color.g}, ${color.b})` : `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`;
}

async function openPage(theme, { mode = 'full', reducedMotion = 'no-preference', viewport = { width: 1100, height: 800 } } = {}) {
  const context = await browser.newContext({ viewport, locale: 'fa-IR', reducedMotion });
  await context.addInitScript((initial) => {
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
  }, createDefaultData());

  const page = await context.newPage();
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(500);
  await page.evaluate(({ themeName, modeName }) => {
    window.ShavinApp.prefs.theme = themeName;
    window.ShavinApp.applyDocumentPreferences();
    window.ShavinBridge.mode(modeName);
  }, { themeName: theme, modeName: mode });
  await page.waitForTimeout(400);

  // The side panel and the popup lists need real rows for hover and scroll.
  await page.evaluate(() => {
    const app = window.ShavinApp;
    const today = app.todayISO;
    const tz = app.prefs.timeZoneId;
    app.data.events = [];
    for (let index = 0; index < 8; index += 1) {
      app.data.events.push(window.ShavinCore.normalizeEvent({
        title: `رویداد ${index + 1}`,
        category: 'work',
        start: { date: today, time: `${String(8 + index).padStart(2, '0')}:00`, tz },
        durationMinutes: 45
      }));
    }
    app.data.tasks = [];
    for (let index = 0; index < 6; index += 1) {
      app.data.tasks.push(window.ShavinCore.normalizeTask({
        title: `وظیفه ${index + 1}`,
        dueDate: today,
        priority: index % 2 === 0 ? 'normal' : 'high'
      }));
    }
    app.selectedISO = today;
    app.invalidate();
    app.refresh();
  });
  await page.waitForTimeout(350);
  return { context, page };
}

async function tokens(page) {
  return page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return {
      accent: style.getPropertyValue('--accent').trim(),
      focus: style.getPropertyValue('--focus').trim(),
      surface: style.getPropertyValue('--surface').trim(),
      surfaceHover: style.getPropertyValue('--surface-hover').trim(),
      surfacePressed: style.getPropertyValue('--surface-pressed').trim(),
      scrollbarThumb: style.getPropertyValue('--scrollbar-thumb').trim(),
      scrollbarThumbHover: style.getPropertyValue('--scrollbar-thumb-hover').trim(),
      scrollbarTrack: style.getPropertyValue('--scrollbar-track').trim()
    };
  });
}

async function focusRing(page, selector) {
  await page.locator(selector).first().focus();
  await page.waitForTimeout(260);
  return page.evaluate((target) => {
    const element = document.querySelector(target);
    const style = getComputedStyle(element);
    return {
      focusVisible: element.matches(':focus-visible'),
      boxShadow: style.boxShadow,
      outlineStyle: style.outlineStyle,
      accent: getComputedStyle(document.body).getPropertyValue('--accent').trim()
    };
  }, selector);
}

async function computed(page, selector) {
  return page.evaluate((target) => {
    const element = document.querySelector(target);
    const style = getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      filter: style.filter,
      transform: style.transform,
      borderColor: style.borderColor
    };
  }, selector);
}

async function hoverState(page, selector) {
  const base = await computed(page, selector);
  await page.locator(selector).first().hover();
  await page.waitForTimeout(260);
  const hover = await computed(page, selector);
  return { base, hover };
}

async function activeState(page, selector) {
  const element = page.locator(selector).first();
  await element.hover();
  await page.waitForTimeout(180);
  const box = await element.boundingBox();
  assert.ok(box, `${selector} has a box`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(200);
  const active = await computed(page, selector);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  return active;
}

function matrixScale(transform) {
  const match = String(transform).match(/^matrix\(([-\d.]+)/);
  return match ? Number(match[1]) : 1;
}

function filterBrightness(filter) {
  const match = String(filter).match(/brightness\(([-\d.]+)\)/);
  return match ? Number(match[1]) : 1;
}

async function assertScrollbars(page, selector, expected) {
  const scrollbar = await page.evaluate((target) => {
    const element = document.querySelector(target);
    const style = getComputedStyle(element);
    return {
      standardWidth: style.scrollbarWidth,
      standardColor: style.scrollbarColor,
      width: getComputedStyle(element, '::-webkit-scrollbar').width,
      thumb: getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor,
      track: getComputedStyle(element, '::-webkit-scrollbar-track').backgroundColor,
      radius: getComputedStyle(element, '::-webkit-scrollbar-thumb').borderRadius
    };
  }, selector);
  assert.equal(scrollbar.standardWidth, 'thin', `${selector}: the standard scrollbar is slim`);
  assert.notEqual(scrollbar.standardColor, 'auto', `${selector}: the standard scrollbar is themed`);
  assert.equal(scrollbar.width, '10px', `${selector}: the WebKit scrollbar is slim`);
  assert.equal(scrollbar.radius, '999px', `${selector}: the thumb is rounded`);
  assert.equal(scrollbar.thumb, expected.thumb, `${selector}: the thumb follows the theme`);
  assert.equal(scrollbar.track, expected.track, `${selector}: the track follows the theme`);

  await page.locator(selector).first().hover({ position: { x: 8, y: 8 } });
  await page.waitForTimeout(220);
  const hover = await page.evaluate((target) => getComputedStyle(document.querySelector(target), '::-webkit-scrollbar-thumb').backgroundColor, selector);
  assert.equal(hover, expected.hover, `${selector}: the thumb lifts on hover`);
  await page.mouse.move(1, 1);
  await page.waitForTimeout(220);
  const restored = await page.evaluate((target) => getComputedStyle(document.querySelector(target), '::-webkit-scrollbar-thumb').backgroundColor, selector);
  assert.equal(restored, expected.thumb, `${selector}: the thumb returns after hover`);
}

async function assertFocus(page, selector, label) {
  const ring = await focusRing(page, selector);
  const accent = rgbText(ring.accent);
  assert.equal(ring.focusVisible, true, `${label}: keyboard focus matches :focus-visible`);
  assert.equal(ring.outlineStyle, 'none', `${label}: the UA outline is replaced`);
  assert.ok(ring.boxShadow.includes(accent), `${label}: the ring uses the theme accent (${accent}) instead of ${ring.boxShadow}`);
  return ring;
}

async function assertHoverBackground(page, selector, label) {
  const state = await hoverState(page, selector);
  assert.ok(
    alpha(state.hover.backgroundColor) >= alpha(state.base.backgroundColor) + 0.04,
    `${label}: hover is perceivable (${state.base.backgroundColor} -> ${state.hover.backgroundColor})`
  );
  return state;
}

async function assertPressed(page, selector, label, { primary = false } = {}) {
  const active = await activeState(page, selector);
  assert.ok(
    matrixScale(active.transform) < 0.99,
    `${label}: the pressed state scales the control (${active.transform})`
  );
  assert.ok(
    filterBrightness(active.filter) < 1,
    `${label}: the pressed state darkens the control (${active.filter})`
  );
  if (primary) {
    assert.ok(filterBrightness(active.filter) < 0.96, `${label}: the primary button darkens`);
  } else {
    assert.ok(alpha(active.backgroundColor) >= 0.15, `${label}: the pressed tint is visible (${active.backgroundColor})`);
  }
  return active;
}

try {
  // ---------- dark theme ----------
  {
    const { context, page } = await openPage('dark', { mode: 'popup' });
    const theme = await tokens(page);
    assert.equal(theme.accent, '#5c9dff');
    assert.equal(theme.focus, '0 0 0 3px #5c9dff', 'the dark focus token is the dark accent');
    assert.ok(alpha(theme.surfaceHover) > alpha(theme.surface), 'the dark hover is stronger than the surface');
    assert.ok(alpha(theme.surfacePressed) > alpha(theme.surfaceHover), 'the dark pressed state is stronger than hover');

    await assertFocus(page, '#popupPin', 'dark pin');
    await page.screenshot({ path: path.join(OUT, 'ui-polish-dark-popup.png') });
    await assertFocus(page, '#popupFull', 'dark primary button');
    await assertFocus(page, '#popupSettings', 'dark subtle button');
    await assertFocus(page, '#popupNote', 'dark text field');
    await assertFocus(page, '#popupGrid .day:not(.outside)', 'dark day cell');

    await assertHoverBackground(page, '#popupPin', 'dark icon button');
    await assertHoverBackground(page, '#popupGrid .day:not(.outside)', 'dark day cell');
    await assertHoverBackground(page, '#popupEvents .quick-item', 'dark list row');
    const primaryHover = await hoverState(page, '#popupFull');
    assert.ok(filterBrightness(primaryHover.hover.filter) > 1, 'dark primary button brightens on hover');

    await assertPressed(page, '#popupPin', 'dark icon button');
    await assertPressed(page, '#popupGrid .day:not(.outside)', 'dark day cell');
    await assertPressed(page, '#popupFull', 'dark primary button', { primary: true });

    await assertScrollbars(page, '#popupEvents', {
      thumb: rgbaText(theme.scrollbarThumb),
      hover: rgbaText(theme.scrollbarThumbHover),
      track: rgbaText(theme.scrollbarTrack)
    });
    await context.close();
  }

  // ---------- light theme ----------
  {
    const { context, page } = await openPage('light', { mode: 'popup' });
    const theme = await tokens(page);
    assert.equal(theme.accent, '#2050d8');
    assert.equal(theme.focus, '0 0 0 3px #2050d8', 'the light focus token follows the light accent');
    assert.ok(alpha(theme.surfaceHover) > alpha(theme.surface), 'the light hover is stronger than the surface');
    assert.ok(alpha(theme.surfacePressed) > alpha(theme.surfaceHover), 'the light pressed state is stronger than hover');

    const pin = await assertFocus(page, '#popupPin', 'light pin');
    assert.ok(!pin.boxShadow.includes('122, 84, 6'), 'the pin never uses the gold border colour as its focus ring');
    assert.ok(!pin.boxShadow.includes('240, 207, 148'), 'the pin never uses the sticky gold as its focus ring');
    await page.screenshot({ path: path.join(OUT, 'ui-polish-light-popup-focus.png') });
    await assertFocus(page, '#popupFull', 'light primary button');
    await assertFocus(page, '#popupSettings', 'light subtle button');
    await assertFocus(page, '#popupNote', 'light text field');
    await assertFocus(page, '#popupGrid .day:not(.outside)', 'light day cell');
    await page.screenshot({ path: path.join(OUT, 'ui-polish-light-popup-day-focus.png') });
    await assertScrollbars(page, '#popupEvents', {
      thumb: 'rgba(48, 78, 150, 0.3)',
      hover: 'rgba(48, 78, 150, 0.48)',
      track: 'rgba(48, 78, 150, 0.08)'
    });

    await assertHoverBackground(page, '#popupPin', 'light icon button');
    await page.screenshot({ path: path.join(OUT, 'ui-polish-light-popup-hover.png') });
    await assertHoverBackground(page, '#popupGrid .day:not(.outside)', 'light day cell');
    await assertHoverBackground(page, '#popupEvents .quick-item', 'light list row');
    const primaryHover = await hoverState(page, '#popupFull');
    assert.ok(filterBrightness(primaryHover.hover.filter) > 1, 'light primary button brightens on hover');

    await assertPressed(page, '#popupPin', 'light icon button');
    const dayBox = await page.locator('#popupGrid .day:not(.outside)').first().boundingBox();
    await page.locator('#popupGrid .day:not(.outside)').first().hover();
    await page.mouse.move(dayBox.x + dayBox.width / 2, dayBox.y + dayBox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(180);
    await page.screenshot({ path: path.join(OUT, 'ui-polish-light-popup-active.png') });
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await assertPressed(page, '#popupFull', 'light primary button', { primary: true });

    await context.close();
  }

  // ---------- full surface, side panel and settings ----------
  {
    const { context, page } = await openPage('light', { mode: 'full' });
    await assertFocus(page, '.view-tabs .tab[data-view="week"]', 'light tab');
    await assertFocus(page, '#todayBtn', 'light full primary button');
    await assertFocus(page, '#fullPrev', 'light full icon button');
    await assertFocus(page, '.month-view .day:not(.outside)', 'light full day cell');
    await assertFocus(page, '#eventList .event-main', 'light event row');
    await assertFocus(page, '#fullNote', 'light full note');
    await assertScrollbars(page, '.day-panel-body', {
      thumb: 'rgba(48, 78, 150, 0.3)',
      hover: 'rgba(48, 78, 150, 0.48)',
      track: 'rgba(48, 78, 150, 0.08)'
    });

    await assertHoverBackground(page, '.view-tabs .tab[data-view="week"]', 'light tab');
    await page.screenshot({ path: path.join(OUT, 'ui-polish-light-full-hover.png') });
    await assertHoverBackground(page, '#fullPrev', 'light full icon button');
    await assertHoverBackground(page, '.month-view .day:not(.outside)', 'light full day cell');
    await assertHoverBackground(page, '#eventList .event-item', 'light event row');

    await assertPressed(page, '.view-tabs .tab[data-view="week"]', 'light tab');
    await assertPressed(page, '.month-view .day:not(.outside)', 'light full day cell');
    await assertPressed(page, '#eventList .event-main', 'light event row');
    await assertPressed(page, '#todayBtn', 'light full primary button', { primary: true });

    // Settings is a second scroll container and owns the appearance controls.
    await page.locator('#fullSettings').click();
    await page.waitForSelector('#modalRoot .modal-card');
    await page.mouse.move(1, 1);
    await page.waitForTimeout(350);
    await assertScrollbars(page, '#modalRoot .modal-card', {
      thumb: 'rgba(48, 78, 150, 0.3)',
      hover: 'rgba(48, 78, 150, 0.48)',
      track: 'rgba(48, 78, 150, 0.08)'
    });
    await selectSettingsSection(page, 'appearance');
    await page.locator('#appearanceSection').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, 'ui-polish-light-settings.png') });

    // A checkbox setting card is as wide as its own content, so a short label
    // never paints a full-width empty clickable strip across the dialog — and
    // the row that carries it must hug that card instead of stretching to the
    // full dialog width (the audit's 714px row over a 31px label).
    const checkCards = await page.evaluate(() => [...document.querySelectorAll('.modal-card .check-row')].map((card) => {
      const style = getComputedStyle(card);
      const parts = [...card.children].map((child) => child.getBoundingClientRect());
      const row = card.closest('.form-row');
      const rowParts = row ? [...row.children].map((child) => child.getBoundingClientRect()) : [];
      return {
        card: card.getBoundingClientRect().width,
        content: Math.max(...parts.map((box) => box.right)) - Math.min(...parts.map((box) => box.left)),
        padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
        rowBlank: row && rowParts.length
          ? row.getBoundingClientRect().width - (Math.max(...rowParts.map((box) => box.right)) - Math.min(...rowParts.map((box) => box.left)))
          : 0,
        label: (card.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28)
      };
    }));
    assert.ok(checkCards.length >= 10, `settings renders ${checkCards.length} checkbox cards to measure`);
    for (const card of checkCards) {
      const empty = card.card - card.content - card.padding;
      assert.ok(empty <= 40, `a checkbox card leaves at most 40px unfilled (${empty.toFixed(1)}px of ${card.card}px)`);
      assert.ok(card.rowBlank <= 40, `the row of "${card.label}" leaves at most 40px unfilled (${card.rowBlank.toFixed(1)}px)`);
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#modalRoot .modal-card'));

    // The existing scrollbar-gutter declarations survive the polish.
    await page.evaluate(() => window.ShavinApp.setView('search'));
    await page.waitForTimeout(300);
    const gutter = await page.evaluate(() => getComputedStyle(document.querySelector('.search-view')).scrollbarGutter);
    assert.equal(gutter, 'stable', 'scroll containers keep their stable gutter');
    await context.close();
  }

  // ---------- high contrast ----------
  {
    const { context, page } = await openPage('high-contrast', { mode: 'popup' });
    const theme = await tokens(page);
    assert.equal(theme.accent, '#ffd400');
    const ring = await assertFocus(page, '#popupPin', 'high-contrast pin');
    assert.ok(ring.boxShadow.includes('255, 212, 0'), 'high contrast uses its yellow accent for the focus ring');
    await assertHoverBackground(page, '#popupPin', 'high-contrast icon button');
    await page.screenshot({ path: path.join(OUT, 'ui-polish-high-contrast.png') });
    await context.close();
  }

  // ---------- reduced motion: OS query ----------
  {
    const { context, page } = await openPage('light', { mode: 'full', reducedMotion: 'reduce' });
    const transition = await page.evaluate(() => getComputedStyle(document.querySelector('.view-tabs .tab[data-view="week"]')).transitionDuration);
    assert.equal(transition, '0s', 'prefers-reduced-motion removes transitions');
    const active = await activeState(page, '.view-tabs .tab[data-view="week"]');
    assert.equal(active.transform, 'none', 'prefers-reduced-motion removes the pressed scale');
    await context.close();
  }

  // ---------- reduced motion: stored preference ----------
  {
    const { context, page } = await openPage('light', { mode: 'full' });
    await page.evaluate(() => {
      window.ShavinApp.prefs.reducedMotion = true;
      window.ShavinApp.applyDocumentPreferences();
    });
    await page.waitForTimeout(200);
    const state = await page.evaluate(() => ({
      bodyClass: document.body.classList.contains('reduced-motion'),
      transition: getComputedStyle(document.querySelector('.view-tabs .tab[data-view="week"]')).transitionDuration
    }));
    assert.equal(state.bodyClass, true, 'the stored reducedMotion preference reaches the body');
    assert.equal(state.transition, '0s', 'the stored reducedMotion preference removes transitions');
    const active = await activeState(page, '.view-tabs .tab[data-view="week"]');
    assert.equal(active.transform, 'none', 'the stored reducedMotion preference removes the pressed scale');
    await context.close();
  }

  assert.deepEqual(pageErrors, [], `no page errors: ${pageErrors.join(' | ')}`);
  console.log('ui-polish: interaction states verified in dark, light and high contrast');
} finally {
  await browser.close();
}
