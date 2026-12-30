// Chromium regression for SHV-10: the clipped selected-day ring and the
// selected-tab edge.
//
// The selected week/day header used to draw its ring with a positive outline
// offset while the header sits flush against `.calendar-stage`, which clips its
// overflow (and scrolls at a short height).  The top edge, and in the day view
// both inline edges, of the ring were cut off.  The active tab had the same
// problem in Windows forced-colors mode, where its selection is an external
// system outline inside a horizontal tab scroller below 720px.
//
// This suite measures the painted result, not the rule text:
//   - the ring of the selected week/day header is inside every clipping
//     ancestor and inside the viewport, at the top row and at the inline-start
//     edge, in both directions, at full, short and narrow sizes, in every theme
//     and in forced-colors mode;
//   - the ring is inset, so it never changes the header (row) geometry: the
//     selected header keeps the row height and the same column tracks as the
//     all-day row that shares its template;
//   - today's filled marker and the selection ring are visible together, and a
//     keyboard focus ring is painted on top of the selection instead of being
//     replaced by it;
//   - the active tab keeps its themed inset selection ring and, in forced
//     colours, a system ring that is fully visible inside the tab scroller.
//
// Screenshots land in docs/screenshots/ui-polish.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { parseColor } from '../../src/ShavinCalendar.App/Web/js/core/a11y.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('docs/screenshots/ui-polish');
fs.mkdirSync(OUT, { recursive: true });

const THEMES = ['dark', 'light', 'high-contrast', 'obsidian', 'midnight', 'nordic'];
const LOCALES = [['fa-IR', 'fa', 'rtl'], ['en-US', 'en', 'ltr']];
const SIZES = [[1366, 768], [1100, 640], [960, 700], [700, 700]];
const RING_MIN_PX = 2;
/** The spread of the `0 0 0 Npx` focus ring, read after its short transition. */
function focusRingWidth(shadow) {
  const match = /0px 0px 0px ([\d.]+)px/.exec(shadow || '');
  return match ? Number(match[1]) : 0;
}

const browser = await chromium.launch();
const failures = [];
const pass = (message) => console.log(`  ok ${message}`);
const fail = (message) => { failures.push(message); console.error(`  not ok ${message}`); };

function seedDocument() {
  const data = createDefaultData();
  const day = (offset) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  data.events = [-1, 0, 1].map((offset) => ({
    id: `evt_ring_${offset}`,
    title: `Selection ${offset}`,
    date: day(offset),
    start: '09:00',
    end: '10:00',
    allDay: false,
    calendar: 'jalali',
    category: 'work',
    color: '',
    notes: '',
    reminders: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    recurrence: null
  }));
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
          default:
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
}

function sameColor(first, second) {
  const a = parseColor(first);
  const b = parseColor(second);
  if (!a || !b) return false;
  return Math.abs(a.r - b.r) < 1 && Math.abs(a.g - b.g) < 1 && Math.abs(a.b - b.b) < 1
    && Math.abs(a.a - b.a) < 0.01;
}

function opaque(color) {
  const parsed = parseColor(color);
  return Boolean(parsed) && parsed.a === 1;
}

async function shot(page, name, selector) {
  if (!selector) {
    await page.screenshot({ path: path.join(OUT, name) });
    return;
  }
  const box = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      x: Math.max(0, rect.left - 8),
      y: Math.max(0, rect.top - 8),
      width: Math.min(innerWidth, rect.width + 16),
      height: Math.min(innerHeight, rect.height + 16)
    };
  }, selector);
  if (box) await page.screenshot({ path: path.join(OUT, name), clip: box });
  else await page.screenshot({ path: path.join(OUT, name) });
}

// The painted ring of the selected header plus the rectangle the browser may
// actually paint into: the intersection of every clipping ancestor and the
// viewport.
async function readSelection(page, selector, gridSelector) {
  return page.evaluate(({ sel, grid }) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const width = parseFloat(style.outlineWidth) || 0;
    const offset = parseFloat(style.outlineOffset) || 0;
    const ring = {
      left: box.left - offset - width,
      right: box.right + offset + width,
      top: box.top - offset - width,
      bottom: box.bottom + offset + width
    };
    let clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight, from: 'the viewport' };
    for (let node = el.parentElement; node; node = node.parentElement) {
      const ancestor = getComputedStyle(node);
      if (ancestor.overflowX === 'visible' && ancestor.overflowY === 'visible') continue;
      const rect = node.getBoundingClientRect();
      const edges = {
        left: rect.left + (parseFloat(ancestor.borderLeftWidth) || 0),
        top: rect.top + (parseFloat(ancestor.borderTopWidth) || 0),
        right: rect.right - (parseFloat(ancestor.borderRightWidth) || 0),
        bottom: rect.bottom - (parseFloat(ancestor.borderBottomWidth) || 0)
      };
      if (edges.left > clip.left) { clip.left = edges.left; clip.from = node.className || node.tagName; }
      if (edges.top > clip.top) { clip.top = edges.top; clip.from = node.className || node.tagName; }
      if (edges.right < clip.right) clip.right = edges.right;
      if (edges.bottom < clip.bottom) clip.bottom = edges.bottom;
    }
    const dnum = el.querySelector('.dnum');
    const dnumStyle = dnum ? getComputedStyle(dnum) : null;
    const head = el.parentElement;
    const siblings = head ? [...head.children].map((child) => Math.round(child.getBoundingClientRect().height * 100) / 100) : [];
    const gridEl = grid ? document.querySelector(grid) : null;
    return {
      outline: { style: style.outlineStyle, width, offset, color: style.outlineColor },
      box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom, height: box.height },
      ring,
      clip,
      clipped: {
        left: ring.left < clip.left - 0.5,
        top: ring.top < clip.top - 0.5,
        right: ring.right > clip.right + 0.5,
        bottom: ring.bottom > clip.bottom + 0.5
      },
      today: el.classList.contains('today'),
      marker: dnumStyle ? { background: dnumStyle.backgroundColor } : null,
      accent: style.getPropertyValue('--accent').trim(),
      siblingHeights: siblings,
      headTracks: head ? getComputedStyle(head).gridTemplateColumns : null,
      rowTracks: gridEl ? getComputedStyle(gridEl).gridTemplateColumns : null,
      documentOverflow: document.documentElement.scrollWidth > innerWidth
    };
  }, { sel: selector, grid: gridSelector });
}

async function readTab(page) {
  return page.evaluate(() => {
    const el = document.querySelector('.tab.active');
    if (!el) return null;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const strip = el.parentElement;
    const stripStyle = getComputedStyle(strip);
    const stripRect = strip.getBoundingClientRect();
    const width = parseFloat(style.outlineWidth) || 0;
    const offset = parseFloat(style.outlineOffset) || 0;
    return {
      outline: { style: style.outlineStyle, width, offset, color: style.outlineColor },
      shadow: style.boxShadow,
      background: style.backgroundColor,
      accent: style.getPropertyValue('--accent').trim(),
      clipped: {
        top: box.top - offset - width < stripRect.top - 0.5,
        bottom: box.bottom + offset + width > stripRect.bottom + 0.5,
        left: box.left - offset - width < stripRect.left - 0.5,
        right: box.right + offset + width > stripRect.right + 0.5
      },
      stripOverflow: `${stripStyle.overflowX}/${stripStyle.overflowY}`
    };
  });
}

function clippedSides(entry) {
  return Object.entries(entry.clipped).filter(([, value]) => value).map(([side]) => side);
}

async function open(context, language) {
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(300);
  if (language !== 'fa') {
    await page.evaluate((value) => window.ShavinApp.setLocale(value), language);
    await page.waitForTimeout(250);
  }
  return { page, errors };
}

async function ready(page, { view, width, height, theme }) {
  await page.setViewportSize({ width, height });
  await page.evaluate(({ view, theme }) => {
    window.ShavinApp.updatePrefs({ theme });
    window.ShavinApp.applyMode('full');
    window.ShavinApp.setView(view);
    window.ShavinApp.paintActiveSurface();
  }, { view, theme });
  await page.waitForTimeout(220);
}

function assertRingVisible(label, entry, { forced = false } = {}) {
  if (!entry) { fail(`${label}: the selected header was not rendered`); return false; }
  if (entry.outline.style !== 'solid' || entry.outline.width < RING_MIN_PX) {
    fail(`${label}: the selected header has no ring (${entry.outline.style} ${entry.outline.width}px)`);
  } else {
    pass(`${label}: the selected header keeps a ${entry.outline.width}px ring`);
  }
  if (entry.outline.offset > 0) fail(`${label}: the ring is drawn ${entry.outline.offset}px outside the header`);
  else pass(`${label}: the ring is inset by ${entry.outline.offset}px`);
  const sides = clippedSides(entry);
  if (sides.length === 0) pass(`${label}: the ring is fully visible inside ${entry.clip.from}`);
  else fail(`${label}: the ring is clipped on ${sides.join(' and ')} by ${entry.clip.from}`);
  if (forced) {
    if (sameColor(entry.outline.color, entry.accent)) fail(`${label}: the forced-colours ring fell back to the app accent`);
    else pass(`${label}: the forced-colours ring keeps a system colour`);
  } else if (sameColor(entry.outline.color, entry.accent)) {
    pass(`${label}: the ring uses the theme accent`);
  } else {
    fail(`${label}: the ring is ${entry.outline.color}, accent ${entry.accent}`);
  }
  if (entry.documentOverflow) fail(`${label}: the document overflows horizontally`);
  return true;
}

// The ring must not buy its visibility with padding, so the selected header
// keeps the row height of its siblings and the same column tracks as the
// all-day row built from the same template.
function assertGeometry(label, entry) {
  const heights = [...new Set(entry.siblingHeights)];
  if (heights.length === 1) pass(`${label}: every header keeps the row height (${heights[0]}px)`);
  else fail(`${label}: the header row heights are ${entry.siblingHeights.join(', ')}`);
  if (entry.headTracks && entry.headTracks === entry.rowTracks) {
    pass(`${label}: the header keeps the shared column tracks`);
  } else {
    fail(`${label}: the header tracks ${entry.headTracks} differ from ${entry.rowTracks}`);
  }
}

for (const [locale, language, direction] of LOCALES) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale, timezoneId: 'Asia/Tehran' });
  await context.addInitScript(hostScript, seedDocument());
  const { page, errors } = await open(context, language);

  for (const theme of THEMES) {
    // The day view has one header, so its ring touches both inline edges.
    for (const [width, height] of SIZES) {
      await ready(page, { view: 'day', width, height, theme });
      const day = await readSelection(page, '.day-head .col-head.selected', '.day-view .all-day-row');
      const label = `${direction} ${theme} day ${width}x${height}`;
      if (assertRingVisible(label, day)) {
        assertGeometry(label, day);
        if (day.today && day.marker && sameColor(day.marker.background, day.accent) && opaque(day.marker.background)) {
          pass(`${label}: today's marker and the selection ring are both painted`);
        } else {
          fail(`${label}: today's marker is ${day.marker?.background} (today=${day.today})`);
        }
      }
      if (theme === 'dark' && (width === 1366 || width === 700)) {
        await shot(page, `selection-rings-day-${direction}-${theme}-${width}.png`, '.day-head');
      }
    }

    // The week view puts the selected header in the top row; selecting the
    // first day of the week moves it to the inline-start edge as well.
    for (const [width, height] of SIZES) {
      await ready(page, { view: 'week', width, height, theme });
      const week = await readSelection(page, '.week-head .col-head.selected', '.all-day-row');
      const label = `${direction} ${theme} week ${width}x${height} (today)`;
      if (assertRingVisible(label, week)) assertGeometry(label, week);

      await page.evaluate(() => {
        const app = window.ShavinApp;
        app.select(app.weekStartISO(app.selectedISO));
        app.paintActiveSurface();
      });
      await page.waitForTimeout(180);
      const edge = await readSelection(page, '.week-head .col-head.selected', '.all-day-row');
      const edgeLabel = `${direction} ${theme} week ${width}x${height} (inline start)`;
      if (assertRingVisible(edgeLabel, edge)) {
        assertGeometry(edgeLabel, edge);
        if (edge.today) fail(`${edgeLabel}: the inline-start day is still today`);
      }
      // The grid returns the week in reading order, so the same DOM header is
      // painted at the right in RTL and at the left in LTR.
      const placement = await page.evaluate(() => {
        const heads = [...document.querySelectorAll('.week-head .col-head')].filter((head) => head.textContent.trim());
        const boxes = heads.map((head) => ({ selected: head.classList.contains('selected'), box: head.getBoundingClientRect() }));
        const selected = boxes.find((entry) => entry.selected);
        const others = boxes.filter((entry) => !entry.selected);
        return {
          selected: selected ? { left: selected.box.left, right: selected.box.right } : null,
          leftmost: Math.min(...others.map((entry) => entry.box.left)),
          rightmost: Math.max(...others.map((entry) => entry.box.right))
        };
      });
      const atStart = direction === 'rtl'
        ? placement.selected && placement.selected.left >= placement.rightmost - 0.5
        : placement.selected && placement.selected.right <= placement.leftmost + 0.5;
      if (atStart) pass(`${edgeLabel}: the selected header sits on the inline-start edge`);
      else fail(`${edgeLabel}: the selected header is ${direction === 'rtl' ? 'left of' : 'right of'} its neighbours`);
      if (theme === 'dark' && (width === 1366 || width === 700)) {
        await shot(page, `selection-rings-week-${direction}-${theme}-${width}.png`, '.week-head');
      } else if (width === 1366) {
        await shot(page, `selection-rings-week-${direction}-${theme}.png`, '.week-head');
      }
      await page.evaluate(() => window.ShavinApp.select(window.ShavinApp.todayISO));
      await page.waitForTimeout(120);
    }
  }

  // ---------- keyboard focus on the selected header ----------
  await ready(page, { view: 'day', width: 960, height: 700, theme: 'dark' });
  await page.evaluate(() => document.querySelector('.day-head .col-head.selected').focus());
  await page.waitForTimeout(320);
  const focused = await page.evaluate(() => {
    const el = document.querySelector('.day-head .col-head.selected');
    const style = getComputedStyle(el);
    return {
      focusVisible: el.matches(':focus-visible'),
      shadow: style.boxShadow,
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth) || 0,
      outlineColor: style.outlineColor,
      accent: style.getPropertyValue('--accent').trim()
    };
  });
  if (focused.focusVisible) pass(`${direction}: the selected header takes keyboard focus`);
  else fail(`${direction}: the selected header cannot take keyboard focus`);
  const focusRing = focusRingWidth(focused.shadow);
  if (focusRing >= 2.5) pass(`${direction}: the keyboard focus ring is painted (${focusRing.toFixed(1)}px)`);
  else fail(`${direction}: no keyboard focus ring (${focused.shadow})`);
  if (focused.outlineStyle === 'solid' && focused.outlineWidth >= RING_MIN_PX && sameColor(focused.outlineColor, focused.accent)) {
    pass(`${direction}: the selection ring survives while the header is focused`);
  } else {
    fail(`${direction}: focusing replaced the selection ring (${focused.outlineStyle} ${focused.outlineWidth})`);
  }
  await shot(page, `selection-rings-focus-${direction}.png`, '.day-head');
  await page.evaluate(() => document.activeElement?.blur());

  // ---------- the active tab ----------
  for (const [width, height] of [[1366, 768], [700, 700]]) {
    await ready(page, { view: 'month', width, height, theme: 'dark' });
    // The strip scrolls on a narrow window; centre the tab so the shot shows
    // the whole ring rather than a half-scrolled tab.
    await page.evaluate(() => document.querySelector('.tab.active')
      ?.scrollIntoView({ inline: 'center', block: 'nearest' }));
    await page.waitForTimeout(120);
    const tab = await readTab(page);
    const label = `${direction} tab ${width}x${height}`;
    if (!tab) { fail(`${label}: the active tab was not rendered`); continue; }
    if (tab.outline.style === 'none' && /inset/.test(tab.shadow)) pass(`${label}: the themed selection stays an inset shadow`);
    else fail(`${label}: the themed selection is ${tab.outline.style} ${tab.outline.width}px / ${tab.shadow}`);
    const sides = clippedSides(tab);
    if (sides.length === 0) pass(`${label}: the active tab is fully inside its strip (${tab.stripOverflow})`);
    else fail(`${label}: the active tab is clipped on ${sides.join(' and ')} (${tab.stripOverflow})`);
    if (!sameColor(tab.background, 'rgba(0, 0, 0, 0)')) pass(`${label}: the active tab keeps its fill`);
    else fail(`${label}: the active tab has no fill`);
    if (width === 700) await shot(page, `selection-rings-tabs-${direction}.png`, '.view-tabs');
  }

  if (errors.length) fail(`${direction}: page errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- Windows forced-colors: the system ring must stay visible ----------
for (const [locale, language, direction] of LOCALES) {
  const context = await browser.newContext({
    viewport: { width: 700, height: 700 },
    locale,
    timezoneId: 'Asia/Tehran',
    forcedColors: 'active'
  });
  await context.addInitScript(hostScript, seedDocument());
  const { page, errors } = await open(context, language);

  // Below 720px the tab strip is a horizontal scroller, which clipped the
  // outward system outline of the active tab at its top and bottom edges.
  for (const [width, height] of [[700, 700], [1366, 768]]) {
    await ready(page, { view: 'month', width, height, theme: 'dark' });
    await page.evaluate(() => document.querySelector('.tab.active')
      ?.scrollIntoView({ inline: 'center', block: 'nearest' }));
    await page.waitForTimeout(120);
    const tab = await readTab(page);
    const label = `forced ${direction} tab ${width}x${height}`;
    if (!tab) { fail(`${label}: the active tab was not rendered`); continue; }
    if (tab.outline.style === 'solid' && tab.outline.width >= RING_MIN_PX) pass(`${label}: the active tab keeps a ${tab.outline.width}px system ring`);
    else fail(`${label}: the active tab has no system ring (${tab.outline.style} ${tab.outline.width}px)`);
    if (tab.outline.offset > 0) fail(`${label}: the system ring is drawn ${tab.outline.offset}px outside the tab`);
    else pass(`${label}: the system ring is inset by ${tab.outline.offset}px`);
    const sides = clippedSides(tab);
    if (sides.length === 0) pass(`${label}: the system ring is fully visible inside the strip (${tab.stripOverflow})`);
    else fail(`${label}: the system ring is clipped on ${sides.join(' and ')} (${tab.stripOverflow})`);
    if (sameColor(tab.outline.color, tab.accent)) fail(`${label}: the ring fell back to the app accent`);
    else pass(`${label}: the ring keeps the system colour`);
    if (width === 700) await shot(page, `selection-rings-tabs-forced-${direction}.png`, '.view-tabs');
  }

  for (const [view, grid] of [['week', '.all-day-row'], ['day', '.day-view .all-day-row']]) {
    await ready(page, { view, width: 700, height: 700, theme: 'dark' });
    const entry = await readSelection(page, `.${view}-head .col-head.selected`, grid);
    const label = `forced ${direction} ${view} 700x700`;
    if (assertRingVisible(label, entry, { forced: true })) {
      assertGeometry(label, entry);
      if (view === 'day') {
        if (entry.today && entry.marker && parseColor(entry.marker.background)?.a > 0) pass(`${label}: today keeps its system fill beside the ring`);
        else fail(`${label}: today's system fill is ${entry.marker?.background}`);
        await shot(page, `selection-rings-day-forced-${direction}.png`, '.day-head');
      }
    }
  }

  // The keyboard ring must win in forced colours and stay a system ring.
  await page.evaluate(() => document.querySelector('.day-head .col-head.selected').focus());
  await page.waitForTimeout(150);
  const focused = await page.evaluate(() => {
    const el = document.querySelector('.day-head .col-head.selected');
    const style = getComputedStyle(el);
    return {
      focusVisible: el.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: parseFloat(style.outlineWidth) || 0
    };
  });
  if (focused.focusVisible && focused.outlineStyle === 'solid' && focused.outlineWidth >= 3) {
    pass(`forced ${direction}: the keyboard ring stays a ${focused.outlineWidth}px system ring`);
  } else {
    fail(`forced ${direction}: the keyboard ring is ${focused.outlineStyle} ${focused.outlineWidth}px`);
  }
  await page.evaluate(() => document.activeElement?.blur());

  if (errors.length) fail(`forced ${direction}: page errors: ${errors.join(' | ')}`);
  await context.close();
}

await browser.close();

if (failures.length) {
  console.error(`\nselection ring validation FAILED (${failures.length})`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('\nselection ring validation OK');
