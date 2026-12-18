// Chromium validation for the dock scale and clock format: three sizes, 12/24
// hour, Persian and English, text bounds inside the orb, persistence across a
// reload, click-to-open, and a hover cancelled before the delay.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const NATIVE = { small: 76, medium: 88, large: 100 };
const ORB = { small: 68, medium: 80, large: 92 };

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
    spans[name] = {
      text: el.textContent,
      font: parseFloat(getComputedStyle(el).fontSize),
      overflowX: el.scrollWidth > el.clientWidth + 1,
      rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
    };
  }
  return {
    mode: document.body.dataset.mode,
    dockSize: document.body.dataset.dockSize,
    orb: { width: orbRect.width, height: orbRect.height },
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
// noon and fail after it.  Measure the widest reading of the locale instead.
const WIDEST_CLOCK = { fa: '۱۲:۵۹ ب.ظ', en: '11:59 PM' };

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

for (const locale of ['fa', 'en']) {
  await page.evaluate((next) => window.ShavinApp.setLocale(next), locale);
  for (const cycle of ['h23', 'h12']) {
    await page.evaluate((next) => { window.ShavinApp.updatePrefs({ hourCycle: next }); window.ShavinApp.refresh(); }, cycle);
    for (const size of Object.keys(NATIVE)) {
      await page.evaluate((next) => window.ShavinApp.updatePrefs({ dockSize: next }), size);
      await page.setViewportSize({ width: NATIVE[size], height: NATIVE[size] });
      await page.waitForTimeout(120);
      const result = await measure();
      const label = `${locale}/${cycle}/${size}`;
      assert.equal(result.dockSize, size, `${label}: body carries the scale`);
      assert.equal(Math.round(result.orb.width), ORB[size], `${label}: orb width`);
      assert.equal(Math.round(result.orb.height), ORB[size], `${label}: orb height`);
      assertHierarchy(result, label);
      assertFits(result, label);
      await withClockText(WIDEST_CLOCK[locale], async () => {
        assertFits(await measure(), `${label}/widest-clock`);
      });
      if (cycle === 'h12') {
        const expected = locale === 'fa' ? /(ق\.ظ|ب\.ظ)/ : /(AM|PM)/;
        assert.match(result.spans.clock.text, expected, `${label}: 12-hour suffix follows the locale`);
      } else {
        assert.doesNotMatch(result.spans.clock.text, /(AM|PM|ق\.ظ|ب\.ظ)/, `${label}: 24-hour clock has no suffix`);
      }
      await page.screenshot({ path: path.join(OUT, `dock-${size}-${locale}-${cycle}.png`) });
    }
  }
}

// A persisted choice must survive a reload (browser fallback keeps localStorage).
await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'large', hourCycle: 'h12' }));
await page.waitForTimeout(900);
await page.setViewportSize({ width: NATIVE.large, height: NATIVE.large });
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
assert.equal(persisted.clockFont, 18, 'the large scale typography is applied after reload');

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
