// High contrast across the four surfaces a Windows user actually sees: dock,
// popup, full and settings. Chromium is not Windows runtime evidence; it proves
// the shipped CSS tokens and painted elements keep readable text and themed
// scrollbars, and writes screenshots under docs/screenshots/high-contrast.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  contrastRatio, compositeOver, parseColor, A11Y_TEXT_CONTRAST_MIN
} from '../../src/ShavinCalendar.App/Web/js/core/a11y.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.join(ROOT, 'docs', 'screenshots', 'high-contrast');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const pageErrors = [];

async function openPage(theme, mode, viewport) {
  const context = await browser.newContext({ viewport, locale: 'fa-IR' });
  await context.addInitScript((initial) => {
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(message) {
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
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(400);
  await page.evaluate(({ themeName, modeName }) => {
    window.ShavinApp.prefs.theme = themeName;
    window.ShavinApp.applyDocumentPreferences();
    window.ShavinBridge.mode(modeName);
  }, { themeName: theme, modeName: mode });
  await page.waitForTimeout(350);
  return { context, page };
}

// The painted background may be a gradient; the last opaque colour in it is
// the control's accent fill. Otherwise walk to the first opaque parent.
async function surfaceOf(page, selector) {
  return page.evaluate((target) => {
    const parse = (value) => {
      const match = String(value).match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1].split(',').map((part) => Number(part.trim()));
      return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1, text: `rgb(${parts[0]}, ${parts[1]}, ${parts[2]})` };
    };
    const element = document.querySelector(target);
    if (!element) return null;
    const gradientFill = (style) => {
      const colors = [...String(style.backgroundImage).matchAll(/rgba?\([^)]+\)/g)]
        .map((match) => parse(match[0]))
        .filter(Boolean);
      return colors.filter((color) => color.a >= 0.9).at(-1) ?? null;
    };
    const style = getComputedStyle(element);
    let background = parse(style.backgroundColor);
    if (!background || background.a < 0.9) background = gradientFill(style);
    let node = element.parentElement;
    while ((!background || background.a < 0.9) && node) {
      const parentStyle = getComputedStyle(node);
      const parent = parse(parentStyle.backgroundColor);
      background = parent && parent.a >= 0.9 ? parent : gradientFill(parentStyle);
      node = node.parentElement;
    }
    return {
      color: style.color,
      background: background ? background.text : null
    };
  }, selector);
}

async function assertReadable(page, selector, label) {
  const surface = await surfaceOf(page, selector);
  assert.ok(surface, `${label}: ${selector} must exist`);
  const fg = parseColor(surface.color);
  const bg = parseColor(surface.background);
  assert.ok(fg && bg, `${label}: ${selector} needs resolved colours (${surface.color} on ${surface.background})`);
  const effective = fg.a < 1 ? compositeOver(fg, bg) : fg;
  const ratio = contrastRatio(effective, bg);
  assert.ok(
    ratio >= A11Y_TEXT_CONTRAST_MIN,
    `${label}: ${selector} is ${ratio.toFixed(2)}:1 (${surface.color} on ${surface.background}), below ${A11Y_TEXT_CONTRAST_MIN}:1`
  );
  return ratio;
}

// Every visible text node on the surface, not only the hand-picked samples
// above, so a new unreadable element cannot slip through the screenshot review.
async function assertAllTextReadable(page, label) {
  const entries = await page.evaluate(() => {
    const parse = (value) => {
      const match = String(value).match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1].split(',').map((part) => Number(part.trim()));
      return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
    };
    const over = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1
    });
    const backgroundOf = (element) => {
      let node = element;
      let background = null;
      while (node && node.nodeType === 1) {
        const style = getComputedStyle(node);
        const gradient = style.backgroundImage && style.backgroundImage !== 'none'
          ? [...style.backgroundImage.matchAll(/rgba?\([^)]+\)/g)]
            .map((match) => parse(match[0]))
            .filter((color) => color && color.a >= 0.9)
            .at(-1)
          : null;
        const direct = parse(style.backgroundColor);
        const layer = direct && direct.a > 0.01 ? direct : gradient;
        if (layer) {
          background = background ? over(background, layer) : layer;
          if (layer.a >= 0.99 || gradient) return background;
        }
        node = node.parentElement;
      }
      return background || { r: 0, g: 0, b: 0, a: 1 };
    };

    const found = [];
    for (const element of document.querySelectorAll('body *')) {
      if (['SCRIPT', 'STYLE', 'TITLE', 'OPTION'].includes(element.tagName)) continue;
      if (element.closest('[aria-hidden="true"], .hidden, [hidden], .sr-only')) continue;
      const text = (element.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (style.webkitBackgroundClip === 'text' || style.backgroundClip === 'text') continue;
      const rect = element.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      if (rect.bottom < 0 || rect.right < 0 || rect.top > innerHeight || rect.left > innerWidth) continue;
      let opacity = 1;
      for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
        opacity *= Number(getComputedStyle(node).opacity) || 0;
      }
      if (opacity < 0.05) continue;
      const color = parse(style.color);
      if (!color || color.a < 0.05) continue;
      const background = backgroundOf(element);
      found.push({
        selector: element.id ? `#${element.id}` : element.tagName.toLowerCase(),
        text: text.slice(0, 48),
        color: `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`,
        background: `rgb(${background.r}, ${background.g}, ${background.b})`,
        opacity
      });
      if (element.matches('input[placeholder], textarea[placeholder]')) {
        const placeholder = parse(getComputedStyle(element, '::placeholder').color);
        if (placeholder && placeholder.a >= 0.05) {
          found.push({
            selector: `${element.id ? `#${element.id}` : element.tagName.toLowerCase()}::placeholder`,
            text: element.placeholder.slice(0, 48),
            color: `rgba(${placeholder.r}, ${placeholder.g}, ${placeholder.b}, ${placeholder.a})`,
            background: `rgb(${background.r}, ${background.g}, ${background.b})`,
            opacity
          });
        }
      }
    }
    return found;
  });

  const failures = [];
  for (const entry of entries) {
    const fg = parseColor(entry.color);
    const bg = parseColor(entry.background);
    if (!fg || !bg) continue;
    const effective = compositeOver({ ...fg, a: fg.a * entry.opacity }, bg);
    const ratio = contrastRatio(effective, bg);
    if (ratio < A11Y_TEXT_CONTRAST_MIN) {
      failures.push(`${entry.selector} "${entry.text}" is ${ratio.toFixed(2)}:1 (${entry.color} on ${entry.background})`);
    }
  }
  assert.deepEqual(failures, [], `${label}: unreadable text: ${failures.join('; ')}`);
}

async function scrollbarOf(page, selector) {
  return page.evaluate((target) => {
    const element = document.querySelector(target);
    return {
      width: getComputedStyle(element, '::-webkit-scrollbar').width,
      thumb: getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor,
      track: getComputedStyle(element, '::-webkit-scrollbar-track').backgroundColor,
      standardColor: getComputedStyle(element).scrollbarColor
    };
  }, selector);
}

// ---------- dock ----------
{
  const { context, page } = await openPage('high-contrast', 'dock', { width: 88, height: 88 });
  assert.equal(await page.evaluate(() => document.body.dataset.theme), 'high-contrast');
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), 'dark');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--accent').trim()), '#ffd400');
  await assertReadable(page, '#dockPrimary', 'high-contrast dock primary line');
  await assertReadable(page, '#dockGregorian', 'high-contrast dock gregorian line');
  await assertAllTextReadable(page, 'high-contrast dock');
  await page.screenshot({ path: path.join(OUT, 'high-contrast-dock.png') });
  await context.close();
}

// ---------- popup ----------
{
  const { context, page } = await openPage('high-contrast', 'popup', { width: 400, height: 650 });
  assert.equal(await page.evaluate(() => document.body.dataset.fullscreen), 'false');
  await assertReadable(page, '#popupFull', 'high-contrast popup');
  await assertReadable(page, '#popupTitle', 'high-contrast popup title');
  await assertReadable(page, '#popupSub', 'high-contrast popup secondary date');
  await assertAllTextReadable(page, 'high-contrast popup');
  const scrollbar = await scrollbarOf(page, '#popupEvents');
  assert.equal(scrollbar.thumb, 'rgb(255, 212, 0)', 'the high contrast scrollbar thumb is the yellow accent');
  assert.equal(scrollbar.track, 'rgb(0, 0, 0)', 'the high contrast scrollbar track is black');
  assert.notEqual(scrollbar.standardColor, 'auto', 'the standard scrollbar properties are themed');
  await page.screenshot({ path: path.join(OUT, 'high-contrast-popup.png') });
  await context.close();
}

// ---------- full ----------
{
  const { context, page } = await openPage('high-contrast', 'full', { width: 1100, height: 780 });
  await assertReadable(page, '#todayBtn', 'high-contrast full');
  await assertReadable(page, '.brand-logo', 'high-contrast full');
  await assertReadable(page, '.view-tabs .tab.active', 'high-contrast full');
  await assertReadable(page, '.day-panel .panel-kicker', 'high-contrast full');
  await assertAllTextReadable(page, 'high-contrast full');
  await page.screenshot({ path: path.join(OUT, 'high-contrast-full.png') });
  await context.close();
}

// ---------- settings from the full surface ----------
{
  const { context, page } = await openPage('high-contrast', 'full', { width: 1100, height: 780 });
  await page.click('#fullSettings');
  await page.waitForFunction(() => Boolean(document.querySelector('#modalRoot .modal-card')));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.querySelector('#themePicker .theme-option.on')?.dataset.themeChoice), 'high-contrast');
  await assertReadable(page, '#themePicker .theme-option.on', 'high-contrast settings');
  await assertReadable(page, '#modalRoot h3', 'high-contrast settings');
  await assertAllTextReadable(page, 'high-contrast settings');
  await page.mouse.move(1, 1);
  await page.waitForTimeout(220);
  const scrollbar = await scrollbarOf(page, '#modalRoot .modal-card');
  assert.equal(scrollbar.thumb, 'rgb(255, 212, 0)', 'the settings scrollbar thumb is the yellow accent');
  assert.equal(scrollbar.track, 'rgb(0, 0, 0)', 'the settings scrollbar track is black');
  await selectSettingsSection(page, 'appearance');
  await page.locator('#appearanceSection').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, 'high-contrast-settings.png') });
  await context.close();
}

// ---------- settings from the 360 DIP popup ----------
{
  const { context, page } = await openPage('high-contrast', 'popup', { width: 360, height: 600 });
  await page.click('#popupFull');
  await page.waitForTimeout(300);
  await page.click('#fullSettings');
  await page.waitForFunction(() => Boolean(document.querySelector('#modalRoot .modal-card')));
  await page.waitForTimeout(300);
  await assertReadable(page, '#themePicker .theme-option.on', 'high-contrast narrow settings');
  await assertAllTextReadable(page, 'high-contrast narrow settings');
  await page.screenshot({ path: path.join(OUT, 'high-contrast-settings-narrow.png') });
  await context.close();
}

// ---------- light theme scrollbar is never the platform black ----------
{
  const { context, page } = await openPage('light', 'full', { width: 1100, height: 780 });
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), 'light');
  const scrollbar = await scrollbarOf(page, '.day-panel-body');
  assert.notEqual(scrollbar.thumb, 'rgb(0, 0, 0)', 'the light scrollbar thumb is not black');
  assert.notEqual(scrollbar.track, 'rgb(0, 0, 0)', 'the light scrollbar track is not black');
  assert.equal(scrollbar.thumb, 'rgba(48, 78, 150, 0.3)');
  assert.equal(scrollbar.track, 'rgba(48, 78, 150, 0.08)');
  await page.screenshot({ path: path.join(OUT, 'light-full-scrollbar.png') });
  await context.close();
}

assert.deepEqual(pageErrors, [], `the surfaces logged page errors: ${pageErrors.join('; ')}`);
await browser.close();
console.log('High contrast dock, popup, full and settings are readable; screenshots written.');
