// Chromium validation for the circular dock (P1): three circle scales,
// Persian and English with both numbering systems, the two date lines inside
// the painted circle, no clock and no badge, contrast in every theme,
// persistence across a reload, click-to-open, and a hover cancelled before
// the delay.  WPF/WebView2 rendering of the same box stays NOT RUN here.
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

// The native window is the painted circle plus the 4 DIP frame on every side,
// and both boxes are square at every scale.
const NATIVE = { small: [76, 76], medium: [88, 88], large: [100, 100] };
const ISLAND = { small: [68, 68], medium: [80, 80], large: [92, 92] };
const PRIMARY_FONT = { small: 12, medium: 13.5, large: 15 };
const GREGORIAN_FONT = { small: 10, medium: 11, large: 12 };
const GREGORIAN_ABBR = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: 'fa-IR' });
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

const measure = () => page.evaluate(() => {
  const orb = document.getElementById('dockBtn');
  const parts = {
    primary: document.getElementById('dockPrimary'),
    gregorian: document.getElementById('dockGregorian')
  };
  const style = getComputedStyle(orb);
  const orbRect = orb.getBoundingClientRect();
  const padLeft = parseFloat(style.paddingLeft);
  const padRight = parseFloat(style.paddingRight);
  const padTop = parseFloat(style.paddingTop);
  const padBottom = parseFloat(style.paddingBottom);
  const border = parseFloat(style.borderLeftWidth);
  const content = {
    left: orbRect.left + border + padLeft,
    right: orbRect.right - border - padRight,
    top: orbRect.top + border + padTop,
    bottom: orbRect.bottom - border - padBottom
  };
  const spans = {};
  for (const [name, el] of Object.entries(parts)) {
    const rect = el.getBoundingClientRect();
    const spanStyle = getComputedStyle(el);
    spans[name] = {
      text: el.textContent,
      font: parseFloat(spanStyle.fontSize),
      opacity: Number(spanStyle.opacity),
      overflowX: el.scrollWidth > el.clientWidth + 1,
      rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    };
  }
  return {
    mode: document.body.dataset.mode,
    dockSize: document.body.dataset.dockSize,
    orb: { width: orbRect.width, height: orbRect.height },
    center: { x: orbRect.left + orbRect.width / 2, y: orbRect.top + orbRect.height / 2 },
    radius: parseFloat(style.borderRadius),
    hasClock: Boolean(document.getElementById('dockClock')),
    hasBadge: Boolean(document.getElementById('dockBadge')),
    mark: (() => {
      const coin = getComputedStyle(document.querySelector('.dock-mark'));
      const icon = document.querySelector('.dock-mark-icon');
      const rect = icon?.getBoundingClientRect();
      return { background: coin.backgroundColor, color: coin.color, icon: rect ? { width: rect.width, height: rect.height } : null };
    })(),
    content,
    spans
  };
});

const assertFits = (result, label) => {
  const { content, spans, orb } = result;
  const radius = orb.width / 2;
  for (const [name, span] of Object.entries(spans)) {
    assert.ok(!span.overflowX, `${label}: ${name} text overflows its own box`);
    assert.ok(span.rect.left >= content.left - 0.5, `${label}: ${name} starts inside the orb`);
    assert.ok(span.rect.right <= content.right + 0.5, `${label}: ${name} ends inside the orb`);
    assert.ok(span.rect.top >= content.top - 0.5, `${label}: ${name} is above the orb padding`);
    assert.ok(span.rect.bottom <= content.bottom + 0.5, `${label}: ${name} is below the orb padding`);
    // Every corner of the painted text rect must sit inside the painted
    // circle, not merely inside its square bounding box: a line can fit the
    // box and still poke through the round edge.
    for (const [x, y] of [
      [span.rect.left, span.rect.top], [span.rect.right, span.rect.top],
      [span.rect.left, span.rect.bottom], [span.rect.right, span.rect.bottom]
    ]) {
      assert.ok(Math.hypot(x - result.center.x, y - result.center.y) <= radius + 1,
        `${label}: ${name} corner stays inside the circle`);
    }
  }
};

const assertHierarchy = (result, label) => {
  const { primary, gregorian } = result.spans;
  assert.ok(primary.font > gregorian.font, `${label}: primary (${primary.font}) must be larger than gregorian (${gregorian.font})`);
};

// The longest readings are the widest parts of both lines and they change
// with the month, so a fit measured on today's reading would pass in Dey and
// fail in Shahrivar.  Paint the widest readings directly (the longest Jalali
// month name with a two-digit day, and the widest Gregorian abbreviation).
const withWidestDates = async (texts, run) => {
  // Paint through the real formatter seam (not textContent) so the dock's
  // shrink-to-fit runs exactly as it would for a wide month.  The stub
  // returns precisely what formatDockPrimary/formatDockGregorian paint for
  // the widest month: the full Persian name, the abbreviated Latin one.
  await page.evaluate((next) => {
    const app = window.ShavinApp;
    window.__dockWideBackup = {
      primary: app.formatDockPrimary,
      gregorian: app.formatDockGregorian
    };
    app.formatDockPrimary = () => next.primary;
    app.formatDockGregorian = () => next.gregorian;
    app.refresh();
  }, texts);
  try {
    await run();
  } finally {
    await page.evaluate(() => {
      const app = window.ShavinApp;
      app.formatDockPrimary = window.__dockWideBackup.primary;
      app.formatDockGregorian = window.__dockWideBackup.gregorian;
      delete window.__dockWideBackup;
      app.refresh();
    });
  }
};

// The circle is a theme surface: --card composited over --bg with the top
// sheen, exactly what the circle paints behind its text.  Every visible text
// part has to clear the floor on that surface in all three themes.
const assertDockTextContrast = async (label) => {
  const sample = await page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const root = getComputedStyle(document.documentElement);
    const token = (name) => body.getPropertyValue(name).trim() || root.getPropertyValue(name).trim();
    const read = (id) => {
      const style = getComputedStyle(document.getElementById(id));
      return { color: style.color, opacity: Number(style.opacity) };
    };
    return {
      parts: { primary: read('dockPrimary'), gregorian: read('dockGregorian') },
      card: token('--card'), bg: token('--bg'), sheen: token('--island-sheen')
    };
  });
  const card = parseColor(sample.card);
  const bg = parseColor(sample.bg);
  const sheen = parseColor(sample.sheen) ?? { r: 0, g: 0, b: 0, a: 0 };
  const surface = compositeOver(sheen, compositeOver(card, bg));
  assert.ok(surface, `${label}: the circle surface must resolve`);
  const ratios = {};
  for (const [name, part] of Object.entries(sample.parts)) {
    const foreground = parseColor(part.color);
    assert.ok(foreground, `${label}: ${name} colour must resolve`);
    const painted = compositeOver({ ...foreground, a: foreground.a * part.opacity }, surface);
    ratios[name] = contrastRatio(painted, surface);
    assert.ok(ratios[name] >= A11Y_TEXT_CONTRAST_MIN,
      `${label}: ${name} contrast ${ratios[name].toFixed(2)}:1 is below ${A11Y_TEXT_CONTRAST_MIN}:1`);
  }
  return Math.min(...Object.values(ratios));
};

for (const locale of ['fa', 'en']) {
  for (const numbering of ['arabext', 'latn']) {
    await page.evaluate(({ locale: nextLocale, numbering: nextNumbering }) => {
      window.ShavinApp.setLocale(nextLocale);
      window.ShavinApp.updatePrefs({ numberingSystem: nextNumbering });
      window.ShavinApp.refresh();
    }, { locale, numbering });
    assert.equal(await page.evaluate(() => document.body.dir), locale === 'fa' ? 'rtl' : 'ltr', `${locale}/${numbering}: direction follows the locale`);
    // The true widest month in each script: اردیبهشت is the longest Jalali
    // month name in Persian; in English the dock paints its abbreviation
    // (Ord), the widest Latin abbreviation.  The shrink-to-fit in renderDock
    // covers the Persian width at every scale.
    const widest = locale === 'fa'
      ? { primary: numbering === 'arabext' ? '۳۰ اردیبهشت' : '30 اردیبهشت', gregorian: numbering === 'arabext' ? '۳۰ Sep' : '30 Sep' }
      : { primary: '30 Ord', gregorian: '30 Sep' };
    for (const size of Object.keys(NATIVE)) {
      await page.evaluate((next) => window.ShavinApp.updatePrefs({ dockSize: next }), size);
      await page.setViewportSize({ width: NATIVE[size][0], height: NATIVE[size][1] });
      await page.waitForTimeout(120);
      const result = await measure();
      const label = `${locale}/${numbering}/${size}`;
      assert.equal(result.dockSize, size, `${label}: body carries the scale`);
      assert.equal(Math.round(result.orb.width), ISLAND[size][0], `${label}: circle width`);
      assert.equal(Math.round(result.orb.height), ISLAND[size][1], `${label}: circle height`);
      assert.equal(result.orb.width, result.orb.height, `${label}: the dock is a circle, not a capsule`);
      assert.ok(!result.hasClock, `${label}: no clock is rendered in the dock`);
      assert.ok(!result.hasBadge, `${label}: no badge is rendered in the dock`);
      assert.ok(result.mark.icon && result.mark.icon.width > 0, `${label}: the Shavin mark is painted`);
      assert.equal(result.spans.primary.font, PRIMARY_FONT[size], `${label}: primary typography`);
      assert.equal(result.spans.gregorian.font, GREGORIAN_FONT[size], `${label}: gregorian typography`);
      assert.equal(result.spans.primary.opacity, 1, `${label}: the primary line paints at full opacity`);
      assert.match(result.spans.primary.text, numbering === 'arabext' ? /[۰-۹]/ : /[0-9]/, `${label}: primary digits follow the numbering system`);
      const gregParts = result.spans.gregorian.text.trim().split(/\s+/);
      assert.ok(GREGORIAN_ABBR.test(gregParts.at(-1)), `${label}: gregorian line ends with a month abbreviation (${result.spans.gregorian.text})`);
      assert.match(gregParts[0], numbering === 'arabext' ? /^[۰-۹]{2}$/ : /^[0-9]{2}$/, `${label}: gregorian day is zero-padded`);
      assertHierarchy(result, label);
      assertFits(result, label);
      await withWidestDates(widest, async () => {
        assertFits(await measure(), `${label}/widest-dates`);
      });
      if (numbering === (locale === 'en' ? 'latn' : 'arabext')) {
        await page.screenshot({ path: path.join(OUT, `dock-${size}-${locale}.png`) });
      }
    }
  }
}

// The circle keeps the same contrast floor in every shipped theme.
const contrast = {};
await page.evaluate(() => {
  window.ShavinApp.setLocale('fa');
  window.ShavinApp.updatePrefs({ numberingSystem: 'arabext', dockSize: 'medium' });
  window.ShavinApp.refresh();
});
await page.setViewportSize({ width: NATIVE.medium[0], height: NATIVE.medium[1] });
for (const theme of ['dark', 'light', 'high-contrast']) {
  await page.evaluate((next) => { window.ShavinApp.updatePrefs({ theme: next }); window.ShavinApp.refresh(); }, theme);
  // The theme switch paints a 180 ms colour transition, so a contrast sample
  // taken inside it would measure a mid-transition colour, not the theme.
  await page.waitForTimeout(400);
  contrast[theme] = await assertDockTextContrast(`contrast/${theme}`);
}
await page.evaluate(() => { window.ShavinApp.updatePrefs({ theme: 'dark' }); window.ShavinApp.refresh(); });
console.log('dock text contrast', Object.fromEntries(
  Object.entries(contrast).map(([theme, ratio]) => [theme, Number(ratio.toFixed(2))])
));

// A persisted choice must survive a reload (browser fallback keeps localStorage).
await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'large' }));
await page.waitForTimeout(900);
await page.setViewportSize({ width: NATIVE.large[0], height: NATIVE.large[1] });
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp));
await page.waitForTimeout(300);
const persisted = await page.evaluate(() => ({
  prefs: window.ShavinApp.prefs,
  dataset: document.body.dataset.dockSize,
  primaryFont: parseFloat(getComputedStyle(document.getElementById('dockPrimary')).fontSize),
  primaryText: document.getElementById('dockPrimary').textContent
}));
assert.equal(persisted.prefs.dockSize, 'large', 'dock size survives a restart');
assert.equal(persisted.dataset, 'large', 'the restored scale is applied to the DOM');
assert.equal(persisted.primaryFont, 15, 'the large scale typography is applied after reload');
assert.ok(persisted.primaryText.trim().length > 0, 'the primary date line is painted after reload');

// A hover shorter than the delay is cancelled on leave; a click stays
// immediate. Hover-open itself is covered by dock-hover.mjs.
await page.setViewportSize({ width: 400, height: 650 });
await page.waitForTimeout(200);
const orb = await page.locator('#dockBtn').boundingBox();
await page.mouse.move(orb.x + orb.width / 2, orb.y + orb.height / 2);
await page.waitForTimeout(120);
await page.mouse.move(5, 5);
await page.waitForTimeout(400);
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'dock', 'a cancelled hover must not open the popup');
await page.locator('#dockBtn').click();
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'popup', 'click still opens the popup');

// The dock controls stay reachable from the settings surface (now via the
// full view, since the daily panel carries no settings entry).
await page.locator('#popupFull').click();
await page.waitForTimeout(300);
await page.locator('#fullSettings').click();
await page.waitForTimeout(300);
const options = await page.evaluate(() => [...document.querySelectorAll('select')].map((select) => [...select.options].map((option) => option.value)));
assert.ok(options.some((values) => values.includes('h12') && values.includes('h23')), 'settings expose the 12/24-hour choice for the full clock');
assert.ok(options.some((values) => values.includes('small') && values.includes('medium') && values.includes('large')), 'settings expose the dock scale');
assert.ok(options.some((values) => values.includes('200') && values.includes('800')), 'settings expose the hover delay');
await page.screenshot({ path: path.join(OUT, 'dock-settings-controls.png') });

assert.deepEqual(errors, []);
console.log('dock readability browser validation OK');
await browser.close();
