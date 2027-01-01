// Chromium validation for the theme-switch motion: one temporary root class
// turns on a short paint-only colour transition for the swap and is removed
// afterwards, reduced motion and high contrast keep the instant swap, rapid
// switching leaves no class behind, and the popup, full view and dialog get
// their entrance motion.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const STYLE_PATH = path.resolve('src/ShavinCalendar.App/Web/style.css');

const browser = await chromium.launch();
const failures = [];

async function openPage({ reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1100, height: 800 }, locale: 'fa-IR', reducedMotion
  });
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
            case 'mode':
              host.hostModeChanged(message.mode);
              break;
            case 'startupState':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
              break;
            default:
              break;
          }
        }, 5);
      }
    };
  }, createDefaultData());
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(300);
  return { context, page, errors };
}

// Records every change of the temporary root class, so "was it applied and
// then removed" is observed instead of sampled.
const watchThemeClass = (page) => page.evaluate(() => {
  window.__themeClassLog = [];
  window.__themeClassObserver?.disconnect();
  window.__themeClassObserver = new MutationObserver(() => {
    window.__themeClassLog.push(document.documentElement.classList.contains('theme-switching'));
  });
  window.__themeClassObserver.observe(document.documentElement, {
    attributes: true, attributeFilter: ['class']
  });
});

const themeClassLog = (page) => page.evaluate(() => window.__themeClassLog.slice());

async function check(name, run) {
  try {
    await run();
    console.log(`ok - ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`not ok - ${name}: ${error?.stack || error}`);
  }
}

// The declarations are the contract: a paint-only list inside the requested
// 150-220 ms window, with the reduced-motion and high-contrast guards present.
const css = fs.readFileSync(STYLE_PATH, 'utf8');
const themeRuleStart = css.indexOf('html.theme-switching body,');
const themeRuleEnd = css.indexOf('/* Entrance motion');
const themeRule = css.slice(themeRuleStart, themeRuleEnd);

await check('the theme transition is paint-only and 150-220 ms', () => {
  assert.ok(themeRuleStart > -1, 'the temporary theme class rule exists');
  const duration = Number(themeRule.match(/transition-duration:(\d+)ms/)?.[1]);
  assert.ok(duration >= 150 && duration <= 220, `transition duration ${duration}ms is inside 150-220ms`);
  for (const property of ['color', 'background-color', 'border-color']) {
    assert.match(themeRule, new RegExp(property), `the transition covers ${property}`);
  }
  for (const property of ['width', 'height', 'margin', 'padding', 'top', 'left', 'right', 'bottom', 'font-size', 'transform']) {
    assert.doesNotMatch(themeRule, new RegExp(`(^|[^a-z-])${property}\\s*:`), `${property} is not animated`);
  }
  assert.match(css, /body\.reduced-motion \*\{transition:none!important/,
    'the stored reduced-motion preference still cancels transitions');
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\s*\*\{transition:none!important/,
    'the OS reduced-motion query still cancels transitions');
  assert.match(themeRule, /body\[data-theme="high-contrast"\][^{]*\{transition:none!important\}/,
    'high contrast keeps an instant swap');
});

await check('a theme switch applies the class, animates, then removes it', async () => {
  const { context, page, errors } = await openPage();
  try {
    await watchThemeClass(page);
    const during = await page.evaluate(() => {
      window.ShavinApp.updatePrefs({ theme: 'light' });
      const style = getComputedStyle(document.body);
      return {
        class: document.documentElement.classList.contains('theme-switching'),
        theme: document.body.dataset.theme,
        duration: style.transitionDuration,
        properties: style.transitionProperty
      };
    });
    assert.equal(during.class, true, 'the temporary class is applied before the theme changes');
    assert.equal(during.theme, 'light', 'the theme is applied in the same turn');
    assert.equal(during.duration, '0.18s', 'the swap runs the short transition');
    for (const property of ['color', 'background-color', 'border-color']) {
      assert.ok(during.properties.includes(property), `the swap transitions ${property}`);
    }
    for (const property of ['transform', 'width', 'height', 'margin', 'padding', 'font-size']) {
      assert.ok(!during.properties.includes(property), `the swap does not transition ${property}`);
    }

    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({
      class: document.documentElement.classList.contains('theme-switching'),
      theme: document.body.dataset.theme,
      duration: getComputedStyle(document.body).transitionDuration
    }));
    assert.equal(after.class, false, 'the class is removed after the swap');
    assert.equal(after.theme, 'light', 'the new theme stays applied');
    assert.equal(after.duration, '0s', 'normal interactions are not slowed afterwards');
    const log = await themeClassLog(page);
    assert.equal(log[0], true, 'the class was observed as applied');
    assert.equal(log.at(-1), false, 'the class was observed as removed');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

await check('the stored reduced-motion preference skips the transition', async () => {
  const { context, page, errors } = await openPage();
  try {
    await page.evaluate(() => window.ShavinApp.updatePrefs({ reducedMotion: true }));
    await watchThemeClass(page);
    const during = await page.evaluate(() => {
      window.ShavinApp.updatePrefs({ theme: 'light' });
      return {
        class: document.documentElement.classList.contains('theme-switching'),
        theme: document.body.dataset.theme,
        duration: getComputedStyle(document.body).transitionDuration,
        reduced: document.body.classList.contains('reduced-motion')
      };
    });
    await page.waitForTimeout(350);
    assert.equal(during.reduced, true, 'the preference is painted');
    assert.equal(during.class, false, 'no temporary class is added');
    assert.equal(during.theme, 'light', 'the theme still switches');
    assert.equal(during.duration, '0s', 'no transition runs');
    assert.deepEqual(await themeClassLog(page), [], 'the class never appears');
    await page.evaluate(() => window.ShavinBridge.mode('popup'));
    await page.waitForFunction(() => document.body.dataset.mode === 'popup');
    const animation = await page.evaluate(() => getComputedStyle(document.getElementById('popupView')).animationName);
    assert.equal(animation, 'none', 'surface entrance motion is cancelled too');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

await check('the OS prefers-reduced-motion query skips the transition', async () => {
  const { context, page, errors } = await openPage({ reducedMotion: 'reduce' });
  try {
    await watchThemeClass(page);
    const during = await page.evaluate(() => {
      window.ShavinApp.updatePrefs({ theme: 'light' });
      return {
        class: document.documentElement.classList.contains('theme-switching'),
        theme: document.body.dataset.theme,
        duration: getComputedStyle(document.body).transitionDuration
      };
    });
    await page.waitForTimeout(350);
    assert.equal(during.class, false, 'no temporary class is added');
    assert.equal(during.theme, 'light', 'the theme still switches');
    assert.equal(during.duration, '0s', 'no transition runs');
    assert.deepEqual(await themeClassLog(page), [], 'the class never appears');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

await check('high contrast never animates a theme swap', async () => {
  const { context, page, errors } = await openPage();
  try {
    await watchThemeClass(page);
    const intoHighContrast = await page.evaluate(() => {
      window.ShavinApp.updatePrefs({ theme: 'high-contrast' });
      return {
        class: document.documentElement.classList.contains('theme-switching'),
        theme: document.body.dataset.theme
      };
    });
    await page.waitForTimeout(300);
    assert.equal(intoHighContrast.class, false, 'entering high contrast is instant');
    assert.equal(intoHighContrast.theme, 'high-contrast');
    assert.deepEqual(await themeClassLog(page), [], 'no class appears entering high contrast');

    await watchThemeClass(page);
    const outOfHighContrast = await page.evaluate(() => {
      window.ShavinApp.updatePrefs({ theme: 'dark' });
      return {
        class: document.documentElement.classList.contains('theme-switching'),
        theme: document.body.dataset.theme
      };
    });
    await page.waitForTimeout(300);
    assert.equal(outOfHighContrast.class, false, 'leaving high contrast is instant');
    assert.equal(outOfHighContrast.theme, 'dark');
    assert.deepEqual(await themeClassLog(page), [], 'no class appears leaving high contrast');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

await check('rapid repeated switching leaves no stuck state', async () => {
  const { context, page, errors } = await openPage();
  try {
    await watchThemeClass(page);
    await page.evaluate(() => {
      for (const theme of ['light', 'dark', 'light', 'dark', 'light']) {
        window.ShavinApp.updatePrefs({ theme });
      }
    });
    await page.waitForTimeout(450);
    const rapid = await page.evaluate(() => ({
      class: document.documentElement.classList.contains('theme-switching'),
      theme: document.body.dataset.theme,
      duration: getComputedStyle(document.body).transitionDuration
    }));
    assert.equal(rapid.class, false, 'the class is not left behind');
    assert.equal(rapid.theme, 'light', 'the last requested theme wins');
    assert.equal(rapid.duration, '0s', 'the document returns to normal transitions');
    const log = await themeClassLog(page);
    assert.equal(log[0], true, 'the class was applied during the burst');
    assert.equal(log.at(-1), false, 'the class was removed at the end of the burst');

    // A later switch must still animate: a cleared timer must not disable the
    // feature or leave a stale one that removes the class too early.
    const again = await page.evaluate(() => {
      window.ShavinApp.updatePrefs({ theme: 'dark' });
      return document.documentElement.classList.contains('theme-switching');
    });
    assert.equal(again, true, 'the next switch still starts a transition');
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('theme-switching')), false,
      'the next switch also cleans up');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

await check('popup, full view and dialog get short entrance motion', async () => {
  const { context, page, errors } = await openPage();
  try {
    const dockMotion = await page.evaluate(() => getComputedStyle(document.getElementById('dockView')).animationName);
    assert.equal(dockMotion, 'none', 'the first paint (dock) never animates');

    await page.evaluate(() => window.ShavinBridge.mode('popup'));
    await page.waitForFunction(() => document.body.dataset.mode === 'popup');
    const popup = await page.evaluate(() => {
      const style = getComputedStyle(document.getElementById('popupView'));
      return { name: style.animationName, duration: parseFloat(style.animationDuration) };
    });
    assert.notEqual(popup.name, 'none', 'the popup has entrance motion');
    assert.ok(popup.duration > 0 && popup.duration < 0.2, `popup motion is under 200ms (${popup.duration}s)`);

    await page.evaluate(async () => {
  document.getElementById('popupFull')?.click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  document.getElementById('fullSettings')?.click();
});
    await page.waitForSelector('#settingsPanels');
    const dialog = await page.evaluate(() => {
      const card = document.querySelector('#modalRoot .modal-card');
      const style = getComputedStyle(card);
      return { name: style.animationName, duration: parseFloat(style.animationDuration) };
    });
    assert.notEqual(dialog.name, 'none', 'the settings overlay has entrance motion');
    assert.ok(dialog.duration > 0 && dialog.duration < 0.2, `dialog motion is under 200ms (${dialog.duration}s)`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    await page.evaluate(() => window.ShavinBridge.mode('full'));
    await page.waitForFunction(() => document.body.dataset.mode === 'full');
    const full = await page.evaluate(() => {
      const style = getComputedStyle(document.getElementById('fullView'));
      return { name: style.animationName, duration: parseFloat(style.animationDuration) };
    });
    assert.notEqual(full.name, 'none', 'the full view has entrance motion');
    assert.ok(full.duration > 0 && full.duration < 0.2, `full view motion is under 200ms (${full.duration}s)`);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

await browser.close();

if (failures.length) {
  console.error(`\n${failures.length} theme-motion check(s) failed`);
  process.exit(1);
}
console.log('theme switching + motion browser validation OK');
