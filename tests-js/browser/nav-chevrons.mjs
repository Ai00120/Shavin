// Chromium validation for SHV-09: calendar previous/next chevrons follow the
// reading direction. In Persian RTL the Previous action points right and Next
// points left; in English LTR they keep their original direction. Only controls
// carrying the semantic data-calendar-nav attribute are mirrored, and their
// glyphs and click handlers stay the same — only the icon is flipped.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

const ready = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};
const setMode = async (mode) => {
  await page.evaluate((next) => window.ShavinBridge.mode(next), mode);
  await page.waitForTimeout(350);
};
const setLocale = async (locale) => {
  await page.evaluate((next) => window.ShavinApp.setLocale(next), locale);
  await page.waitForTimeout(450);
};
const setView = async (view) => {
  await openView(page, view);
  await page.waitForTimeout(300);
};
const iconTransform = (selector) => page.evaluate((sel) => {
  const btn = document.querySelector(sel);
  return btn ? getComputedStyle(btn.querySelector('.icon')).transform : 'missing';
}, selector);
const glyph = (selector) => page.evaluate((sel) => {
  const use = document.querySelector(`${sel} use`);
  return use ? use.getAttribute('href') : 'missing';
}, selector);
const monthIndex = () => page.evaluate(() => window.ShavinApp.viewYear * 12 + window.ShavinApp.viewMonth);
const selectedISO = () => page.evaluate(() => window.ShavinApp.selectedISO);
const addDays = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const MIRRORED = 'matrix(-1, 0, 0, 1, 0, 0)';

const assertMirrored = async (selector, locale) => {
  assert.equal(await iconTransform(selector), MIRRORED, `${selector} is mirrored in ${locale}`);
};
const assertNotMirrored = async (selector, locale) => {
  assert.equal(await iconTransform(selector), 'none', `${selector} is not mirrored in ${locale}`);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

// ---------- RTL: popup month navigation ----------
await setMode('popup');
assert.equal(await page.evaluate(() => document.body.dir), 'rtl', 'the popup is RTL');
assert.equal(await glyph('#popupPrev'), '#icon-chevron-left', 'Previous keeps its LTR glyph');
assert.equal(await glyph('#popupNext'), '#icon-chevron-right', 'Next keeps its LTR glyph');
await assertMirrored('#popupPrev', 'RTL');
await assertMirrored('#popupNext', 'RTL');
const prevLabel = await page.locator('#popupPrev').getAttribute('aria-label');
assert.ok(prevLabel && prevLabel.length > 0, 'Previous keeps an accessible label');

const popupStart = await monthIndex();
await page.locator('#popupPrev').click();
await page.waitForTimeout(220);
assert.equal(await monthIndex(), popupStart - 1, 'Popup Previous still moves one month back');
await page.locator('#popupNext').click();
await page.waitForTimeout(220);
assert.equal(await monthIndex(), popupStart, 'Popup Next still moves one month forward');
await page.screenshot({ path: path.join(OUT, 'nav-chevrons-popup-rtl.png') });

// ---------- RTL: full month navigation ----------
await setMode('full');
await setView('month');
assert.equal(await page.evaluate(() => document.body.dir), 'rtl', 'the full surface is RTL');
await assertMirrored('#fullPrev', 'RTL');
await assertMirrored('#fullNext', 'RTL');
assert.equal(await glyph('#fullPrev'), '#icon-chevron-left');
assert.equal(await glyph('#fullNext'), '#icon-chevron-right');
const fullStart = await monthIndex();
await page.locator('#fullPrev').click();
await page.waitForTimeout(250);
assert.equal(await monthIndex(), fullStart - 1, 'Full Previous still moves one month back');
await page.locator('#fullNext').click();
await page.waitForTimeout(250);
assert.equal(await monthIndex(), fullStart, 'Full Next still moves one month forward');
// In RTL the Previous control sits to the right of Next, so the mirrored
// chevrons read "back on the right, forward on the left".
const boxes = await page.evaluate(() => {
  const a = document.querySelector('#fullPrev').getBoundingClientRect();
  const b = document.querySelector('#fullNext').getBoundingClientRect();
  return { prevLeft: a.left, nextLeft: b.left };
});
assert.ok(boxes.prevLeft > boxes.nextLeft, 'RTL places Previous to the right of Next');
await page.screenshot({ path: path.join(OUT, 'nav-chevrons-full-month-rtl.png') });

// ---------- RTL: full week and day navigation ----------
await setView('week');
await assertMirrored('#fullPrev', 'RTL');
await assertMirrored('#fullNext', 'RTL');
const weekStart = await selectedISO();
await page.locator('#fullPrev').click();
await page.waitForTimeout(250);
assert.equal(await selectedISO(), addDays(weekStart, -7), 'Week Previous still moves seven days back');
await page.locator('#fullNext').click();
await page.waitForTimeout(250);
assert.equal(await selectedISO(), weekStart, 'Week Next still moves seven days forward');
await page.screenshot({ path: path.join(OUT, 'nav-chevrons-full-week-rtl.png') });

await setView('day');
await assertMirrored('#fullPrev', 'RTL');
await assertMirrored('#fullNext', 'RTL');
const dayStart = await selectedISO();
await page.locator('#fullPrev').click();
await page.waitForTimeout(250);
assert.equal(await selectedISO(), addDays(dayStart, -1), 'Day Previous still moves one day back');
await page.locator('#fullNext').click();
await page.waitForTimeout(250);
assert.equal(await selectedISO(), dayStart, 'Day Next still moves one day forward');
await page.screenshot({ path: path.join(OUT, 'nav-chevrons-full-day-rtl.png') });

// ---------- RTL: dynamically rendered review/report navigation ----------
await setView('review');
await assertMirrored('#reviewPrev', 'RTL');
await assertMirrored('#reviewNext', 'RTL');
assert.equal(await glyph('#reviewPrev'), '#icon-chevron-left');
await setView('reports');
await assertMirrored('#reportPrev', 'RTL');
await assertMirrored('#reportNext', 'RTL');

// ---------- RTL: a non-navigation chevron is never flipped ----------
await page.evaluate(() => {
  const decoy = document.createElement('button');
  decoy.id = 'decoyChevron';
  decoy.innerHTML = '<svg class="icon" aria-hidden="true" focusable="false"><use href="#icon-chevron-left"></use></svg>';
  document.body.appendChild(decoy);
});
await assertNotMirrored('#decoyChevron', 'RTL');

// ---------- LTR: every control keeps its original direction ----------
await setLocale('en');
assert.equal(await page.evaluate(() => document.body.dir), 'ltr', 'English switches to LTR');
for (const selector of ['#fullPrev', '#fullNext']) {
  await assertNotMirrored(selector, 'LTR');
}
await setView('review');
await assertNotMirrored('#reviewPrev', 'LTR');
await assertNotMirrored('#reviewNext', 'LTR');
await setView('reports');
await assertNotMirrored('#reportPrev', 'LTR');
await assertNotMirrored('#reportNext', 'LTR');
await assertNotMirrored('#decoyChevron', 'LTR');
await setView('month');
await setMode('popup');
await assertNotMirrored('#popupPrev', 'LTR');
await assertNotMirrored('#popupNext', 'LTR');
assert.equal(await glyph('#popupPrev'), '#icon-chevron-left', 'the LTR glyph is unchanged');

const ltrPopupStart = await monthIndex();
await page.locator('#popupPrev').click();
await page.waitForTimeout(220);
assert.equal(await monthIndex(), ltrPopupStart - 1, 'LTR Popup Previous still moves one month back');
await page.locator('#popupNext').click();
await page.waitForTimeout(220);
assert.equal(await monthIndex(), ltrPopupStart, 'LTR Popup Next still moves one month forward');
await page.screenshot({ path: path.join(OUT, 'nav-chevrons-popup-ltr.png') });

await setMode('full');
await setView('month');
await assertNotMirrored('#fullPrev', 'LTR');
await assertNotMirrored('#fullNext', 'LTR');
await page.screenshot({ path: path.join(OUT, 'nav-chevrons-full-month-ltr.png') });
await setView('week');
await assertNotMirrored('#fullPrev', 'LTR');
await assertNotMirrored('#fullNext', 'LTR');
await page.screenshot({ path: path.join(OUT, 'nav-chevrons-full-week-ltr.png') });
await setView('day');
await assertNotMirrored('#fullPrev', 'LTR');
await assertNotMirrored('#fullNext', 'LTR');
await page.screenshot({ path: path.join(OUT, 'nav-chevrons-full-day-ltr.png') });
const ltrBoxes = await page.evaluate(() => {
  const a = document.querySelector('#fullPrev').getBoundingClientRect();
  const b = document.querySelector('#fullNext').getBoundingClientRect();
  return { prevLeft: a.left, nextLeft: b.left };
});
assert.ok(ltrBoxes.prevLeft < ltrBoxes.nextLeft, 'LTR keeps Previous to the left of Next');

assert.deepEqual(errors, [], `no console errors: ${errors.join(' | ')}`);
await browser.close();
console.log('nav-chevrons browser OK; screenshots: 8');
