// Chromium validation for the dock edge island: three capsule scales, 12/24
// hour, Persian and English, text bounds inside the island, the mark and accent
// indicator, contrast in every theme, persistence across a reload,
// click-to-open, and a hover cancelled before the delay.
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

// The native window is the painted island plus the 4 DIP frame on every side.
const NATIVE = { small: [126, 66], medium: [148, 72], large: [164, 80] };
const ISLAND = { small: [118, 58], medium: [140, 64], large: [156, 72] };
const CLOCK_FONT = { small: 15, medium: 17, large: 19 };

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
    day: document.getElementById('dockDay'),
    month: document.getElementById('dockMonth'),
    clock: document.getElementById('dockClock')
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
    const style = getComputedStyle(el);
    spans[name] = {
      text: el.textContent,
      font: parseFloat(style.fontSize),
      opacity: Number(style.opacity),
      overflowX: el.scrollWidth > el.clientWidth + 1,
      rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    };
  }
  return {
    mode: document.body.dataset.mode,
    dockSize: document.body.dataset.dockSize,
    orb: { width: orbRect.width, height: orbRect.height },
    mark: (() => {
      const coin = getComputedStyle(document.querySelector('.dock-mark'));
      const icon = document.querySelector('.dock-mark-icon');
      const rect = icon?.getBoundingClientRect();
      return { background: coin.backgroundColor, color: coin.color, icon: rect ? { width: rect.width, height: rect.height } : null };
    })(),
    indicator: (() => {
      const node = document.querySelector('.dock-indicator');
      return node ? { width: node.getBoundingClientRect().width, color: getComputedStyle(node).backgroundColor } : null;
    })(),
    badge: (() => {
      const node = document.getElementById('dockBadge');
      const wasHidden = node.classList.contains('hidden');
      const previous = node.textContent;
      node.classList.remove('hidden');
      node.textContent = '3';
      const rect = node.getBoundingClientRect();
      const radius = orbRect.height / 2;
      // The capsule is a pill: a badge inside its bounding box can still poke
      // through a rounded end, so test the four corners against the pill.
      const insidePill = (x, y) => {
        const cx = Math.min(Math.max(x, orbRect.left + radius), orbRect.right - radius);
        const cy = Math.min(Math.max(y, orbRect.top + radius), orbRect.bottom - radius);
        return (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius + 0.001;
      };
      const corners = [[rect.left, rect.top], [rect.right, rect.top], [rect.left, rect.bottom], [rect.right, rect.bottom]];
      const inside = corners.every(([x, y]) => insidePill(x, y));
      node.classList.toggle('hidden', wasHidden);
      node.textContent = previous;
      return { width: rect.width, height: rect.height, inside };
    })(),
    content,
    spans
  };
});

const assertFits = (result, label) => {
  const { content, spans } = result;
  for (const [name, span] of Object.entries(spans)) {
    assert.ok(!span.overflowX, `${label}: ${name} text overflows its own box`);
    assert.ok(span.rect.left >= content.left - 0.5, `${label}: ${name} starts inside the orb`);
    assert.ok(span.rect.right <= content.right + 0.5, `${label}: ${name} ends inside the orb`);
    assert.ok(span.rect.top >= content.top - 0.5, `${label}: ${name} is above the orb padding`);
    assert.ok(span.rect.bottom <= content.bottom + 0.5, `${label}: ${name} is below the orb padding`);
  }
};

const assertHierarchy = (result, label) => {
  const { clock, day, month } = result.spans;
  assert.ok(clock.font > day.font, `${label}: clock (${clock.font}) must be larger than day (${day.font})`);
  assert.ok(day.font > month.font, `${label}: day (${day.font}) must be larger than month (${month.font})`);
};

// The 12-hour suffix is the widest part of the clock and it changes with the
// half of the day, so a fit measured on the current reading would pass before
// noon and fail after it.  Take the afternoon reading from the app itself so
// the check follows the locale, the numbering system and the hour cycle.
const widestClock = () => page.evaluate(() => window.ShavinApp.formatTime('23:59'));

const withClockText = async (text, run) => {
  const previous = await page.evaluate((next) => {
    const element = document.getElementById('dockClock');
    const before = element.textContent;
    element.textContent = next;
    return before;
  }, text);
  try {
    await run();
  } finally {
    await page.evaluate((next) => { document.getElementById('dockClock').textContent = next; }, previous);
  }
};

// The island is a theme surface: --card composited over --bg with the top
// sheen, exactly what the capsule paints behind its text.  Every visible text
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
      parts: { clock: read('dockClock'), day: read('dockDay'), month: read('dockMonth') },
      card: token('--card'), bg: token('--bg'), sheen: token('--island-sheen')
    };
  });
  const card = parseColor(sample.card);
  const bg = parseColor(sample.bg);
  const sheen = parseColor(sample.sheen) ?? { r: 0, g: 0, b: 0, a: 0 };
  const surface = compositeOver(sheen, compositeOver(card, bg));
  assert.ok(surface, `${label}: the island surface must resolve`);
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
  const defaultNumbering = locale === 'en' ? 'latn' : 'arabext';
  for (const numbering of ['arabext', 'latn']) {
    for (const cycle of ['h23', 'h12']) {
      // setLocale resets the numbering system to the locale default, so the
      // explicit digit mode is written after it.
      await page.evaluate(({ locale: nextLocale, numbering: nextNumbering, cycle: nextCycle }) => {
        window.ShavinApp.setLocale(nextLocale);
        window.ShavinApp.updatePrefs({ numberingSystem: nextNumbering, hourCycle: nextCycle });
        window.ShavinApp.refresh();
      }, { locale, numbering, cycle });
      assert.equal(await page.evaluate(() => document.body.dir), locale === 'fa' ? 'rtl' : 'ltr', `${locale}/${numbering}: direction follows the locale`);
      const widest = await widestClock();
      for (const size of Object.keys(NATIVE)) {
        await page.evaluate((next) => window.ShavinApp.updatePrefs({ dockSize: next }), size);
        await page.setViewportSize({ width: NATIVE[size][0], height: NATIVE[size][1] });
        await page.waitForTimeout(120);
        const result = await measure();
        const label = `${locale}/${numbering}/${cycle}/${size}`;
        assert.equal(result.dockSize, size, `${label}: body carries the scale`);
        assert.equal(Math.round(result.orb.width), ISLAND[size][0], `${label}: island width`);
        assert.equal(Math.round(result.orb.height), ISLAND[size][1], `${label}: island height`);
        assert.ok(result.orb.width > result.orb.height, `${label}: the island is a capsule, not a square`);
        assert.ok(result.mark.icon && result.mark.icon.width > 0, `${label}: the Shavin mark is painted`);
        assert.ok(result.indicator && result.indicator.width > 0, `${label}: the accent indicator is painted`);
        assert.ok(result.badge.width > 0 && result.badge.inside, `${label}: the event badge stays inside the capsule`);
        assert.equal(result.spans.clock.font, CLOCK_FONT[size], `${label}: clock typography`);
        assert.equal(result.spans.clock.opacity, 1, `${label}: the clock paints at full opacity`);
        assert.match(result.spans.clock.text, numbering === 'arabext' ? /[۰-۹]/ : /[0-9]/, `${label}: digits follow the numbering system`);
        assertHierarchy(result, label);
        assertFits(result, label);
        await withClockText(widest, async () => {
          assertFits(await measure(), `${label}/widest-clock`);
        });
        if (cycle === 'h12') {
          const expected = locale === 'fa' ? /(ق\.ظ|ب\.ظ)/ : /(AM|PM)/;
          assert.match(result.spans.clock.text, expected, `${label}: 12-hour suffix follows the locale`);
        } else {
          assert.doesNotMatch(result.spans.clock.text, /(AM|PM|ق\.ظ|ب\.ظ)/, `${label}: 24-hour clock has no suffix`);
        }
        if (numbering === defaultNumbering) {
          await page.screenshot({ path: path.join(OUT, `dock-${size}-${locale}-${cycle}.png`) });
        }
      }
    }
  }
}

// The island keeps the same contrast floor in every shipped theme.  Measure
// the widest Persian reading at the default scale, where the capsule is
// tightest.
const contrast = {};
await page.evaluate(() => {
  window.ShavinApp.setLocale('fa');
  window.ShavinApp.updatePrefs({ numberingSystem: 'arabext', dockSize: 'medium', hourCycle: 'h12' });
  window.ShavinApp.refresh();
});
const widestFa = await widestClock();
await page.setViewportSize({ width: NATIVE.medium[0], height: NATIVE.medium[1] });
for (const theme of ['dark', 'light', 'high-contrast']) {
  await page.evaluate((next) => { window.ShavinApp.updatePrefs({ theme: next }); window.ShavinApp.refresh(); }, theme);
  // The theme switch paints a 180 ms colour transition, so a contrast sample
  // taken inside it would measure a mid-transition colour, not the theme.
  await page.waitForTimeout(400);
  await withClockText(widestFa, async () => {
    contrast[theme] = await assertDockTextContrast(`contrast/${theme}`);
  });
}
await page.evaluate(() => { window.ShavinApp.updatePrefs({ theme: 'dark' }); window.ShavinApp.refresh(); });
console.log('dock text contrast', Object.fromEntries(
  Object.entries(contrast).map(([theme, ratio]) => [theme, Number(ratio.toFixed(2))])
));

// A persisted choice must survive a reload (browser fallback keeps localStorage).
await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'large', hourCycle: 'h12' }));
await page.waitForTimeout(900);
await page.setViewportSize({ width: NATIVE.large[0], height: NATIVE.large[1] });
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp));
await page.waitForTimeout(300);
const persisted = await page.evaluate(() => ({
  prefs: window.ShavinApp.prefs,
  dataset: document.body.dataset.dockSize,
  clockFont: parseFloat(getComputedStyle(document.getElementById('dockClock')).fontSize),
  clockText: document.getElementById('dockClock').textContent
}));
assert.equal(persisted.prefs.dockSize, 'large', 'dock size survives a restart');
assert.equal(persisted.prefs.hourCycle, 'h12', 'clock format survives a restart');
assert.equal(persisted.dataset, 'large', 'the restored scale is applied to the DOM');
assert.equal(persisted.clockFont, 19, 'the large scale typography is applied after reload');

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

// Both new controls are reachable from the settings surface.
await page.locator('#popupSettings').click();
await page.waitForTimeout(300);
const options = await page.evaluate(() => [...document.querySelectorAll('select')].map((select) => [...select.options].map((option) => option.value)));
assert.ok(options.some((values) => values.includes('h12') && values.includes('h23')), 'settings expose the 12/24-hour choice');
assert.ok(options.some((values) => values.includes('small') && values.includes('medium') && values.includes('large')), 'settings expose the dock scale');
assert.ok(options.some((values) => values.includes('200') && values.includes('800')), 'settings expose the hover delay');
await page.screenshot({ path: path.join(OUT, 'dock-settings-controls.png') });

assert.deepEqual(errors, []);
console.log('dock readability browser validation OK');
await browser.close();
