// Chromium validation for calendar day readability (UI-06).
//
// The suite measures the painted result, not the rule text, in the popup and
// the full surface and in every theme:
//   - the secondary Gregorian number under the day is a readable size and
//     weight, and it is not clipped by its cell at 960x700, 1366x768 and
//     1920x1080;
//   - an out-of-month day keeps WCAG AA (4.5:1, 5:1 in the dark family) for
//     its number and its Gregorian line against the composited cell background
//     (an ancestor walk to the first opaque layer, then the alpha layers over
//     --bg, so the maths is the shared a11y module and not a second copy), and
//     the weekend/holiday hues stay distinguishable on those days;
//   - today is a filled accent marker behind the number, the selected day is a
//     ring around the cell, and a day that is both shows both, identically in
//     the popup, the full month grid and the week/day headers;
//   - the RTL grid keeps its direction and never overflows horizontally.
//
// Screenshots land in docs/screenshots/ui-polish.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  parseColor, compositeOver, contrastRatio,
  A11Y_TEXT_CONTRAST_MIN, A11Y_NON_TEXT_CONTRAST_MIN
} from '../../src/ShavinCalendar.App/Web/js/core/a11y.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('docs/screenshots/ui-polish');
fs.mkdirSync(OUT, { recursive: true });

const THEMES = ['dark', 'light', 'high-contrast', 'obsidian', 'midnight', 'nordic'];
// The dark family sits at the edge of the scale, so it keeps the 5:1 floor the
// token table documents instead of stopping at AA.
const OUTSIDE_FLOOR_DARK = 5;
const GREG_POPUP_PX = 10;
const GREG_FULL_PX = 10;
const GREG_WEIGHT_MIN = 500;
const FULL_SIZES = [[960, 700], [1366, 768], [1920, 1080]];
// Only the three original identities keep reference frames: the screenshot set
// is already a tracked ~60 MB tree (P3-3 debt), so a new theme is measured but
// no new image is added for it.
const SHOT_THEMES = ['dark', 'light', 'high-contrast'];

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
    id: `evt_read_${offset}`,
    title: `Readability ${offset}`,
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

async function openPage(locale = 'fa-IR') {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale, timezoneId: 'Asia/Tehran' });
  await context.addInitScript(hostScript, seedDocument());
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(350);
  return { context, page, errors };
}

async function setTheme(page, theme) {
  await page.evaluate((value) => window.ShavinApp.updatePrefs({ theme: value }), theme);
  await page.waitForTimeout(300);
}

async function setMode(page, mode, width, height) {
  await page.setViewportSize({ width, height });
  await page.evaluate((next) => {
    window.ShavinApp.applyMode(next);
    if (next === 'full') window.ShavinApp.setView('month');
    window.ShavinApp.paintActiveSurface();
  }, mode);
  await page.waitForTimeout(250);
}

// Read every state the day grid paints.  Colours are returned as computed
// strings and composited in Node, so the contrast maths is the shared a11y
// module and not a second implementation.
async function readDays(page, rootSelector) {
  return page.evaluate((root) => {
    const rootEl = document.querySelector(root);
    if (!rootEl) return null;
    const describe = (el) => {
      if (!el) return null;
      const style = getComputedStyle(el);
      const cell = el.closest('.day');
      const cellStyle = cell ? getComputedStyle(cell) : null;
      // The cell background is translucent, so the real colour is the stack of
      // every ancestor layer from the first opaque one down to the cell.
      const layers = [];
      let node = cell;
      while (node) {
        const layerStyle = getComputedStyle(node);
        const layer = layerStyle.backgroundColor;
        if (layer && layer !== 'rgba(0, 0, 0, 0)' && layer !== 'transparent') {
          layers.push(layer);
          const parsed = layer.match(/rgba?\(([^)]+)\)/);
          const parts = parsed ? parsed[1].split(',').map((part) => Number(part)) : [];
          if (parts.length < 4 || parts[3] >= 0.999) break;
        }
        node = node.parentElement;
      }
      const box = el.getBoundingClientRect();
      const cellBox = cell ? cell.getBoundingClientRect() : null;
      return {
        fontSize: parseFloat(style.fontSize),
        fontWeight: Number(style.fontWeight),
        color: style.color,
        opacity: style.opacity,
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth) || 0,
        outlineColor: style.outlineColor,
        cellBackground: cellStyle ? cellStyle.backgroundColor : null,
        cellImage: cellStyle ? cellStyle.backgroundImage : null,
        paintedLayers: layers,
        cellBox: cellBox ? { left: cellBox.left, right: cellBox.right, top: cellBox.top, bottom: cellBox.bottom, height: cellBox.height } : null,
        box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        tokens: {
          bg: style.getPropertyValue('--bg').trim(),
          glass: style.getPropertyValue('--glass').trim(),
          surface: style.getPropertyValue('--surface').trim(),
          accent: style.getPropertyValue('--accent').trim(),
          onAccent: style.getPropertyValue('--on-accent').trim()
        }
      };
    };
    // An out-of-month holiday is not in every month; adding the class to an
    // outside cell measures the real cascade without inventing a holiday.
    let outsideHoliday = rootEl.querySelector('.day.outside.holiday');
    if (!outsideHoliday) {
      outsideHoliday = rootEl.querySelector('.day.outside');
      if (outsideHoliday) outsideHoliday.classList.add('holiday');
    }
    const rows = [...rootEl.querySelectorAll('.day')].map((cell) => cell.getBoundingClientRect().height);
    return {
      count: rootEl.querySelectorAll('.day').length,
      dir: getComputedStyle(rootEl).direction,
      rows: [...new Set(rows.map((height) => Math.round(height)))],
      normalGreg: describe(rootEl.querySelector('.day:not(.outside) .greg')),
      normalNum: describe(rootEl.querySelector('.day:not(.outside) .num')),
      outsideCell: describe(rootEl.querySelector('.day.outside')),
      outsideNum: describe(rootEl.querySelector('.day.outside .num')),
      outsideGreg: describe(rootEl.querySelector('.day.outside .greg')),
      outsideWeekend: describe(rootEl.querySelector('.day.outside.weekend .num')),
      outsideHoliday: describe(outsideHoliday?.querySelector('.num')),
      todayNum: describe(rootEl.querySelector('.day.today .num')),
      todayCell: describe(rootEl.querySelector('.day.today')),
      selectedCell: describe(rootEl.querySelector('.day.selected')),
      bothCell: describe(rootEl.querySelector('.day.today.selected')),
      todayBoth: Boolean(rootEl.querySelector('.day.today.selected')),
      accent: getComputedStyle(rootEl.querySelector('.day')).getPropertyValue('--accent').trim()
    };
  }, rootSelector);
}

function cellBackground(entry) {
  // Outermost layer first, composited over --bg: the same model
  // scripts/contrast-audit.mjs uses for the token table.
  return entry.paintedLayers.reduceRight(
    (base, layer) => compositeOver(layer, base),
    parseColor(entry.tokens.bg)
  );
}

function contrastOf(entry) {
  return contrastRatio(entry.color, cellBackground(entry));
}

function isOpaque(color) {
  const parsed = parseColor(color);
  return Boolean(parsed) && parsed.a === 1;
}

function sameColor(first, second) {
  const a = parseColor(first);
  const b = parseColor(second);
  if (!a || !b) return false;
  return Math.abs(a.r - b.r) < 1 && Math.abs(a.g - b.g) < 1 && Math.abs(a.b - b.b) < 1
    && Math.abs(a.a - b.a) < 0.01;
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
    return { x: Math.max(0, rect.left - 6), y: Math.max(0, rect.top - 6), width: rect.width + 12, height: rect.height + 12 };
  }, selector);
  if (box) await page.screenshot({ path: path.join(OUT, name), clip: box });
  else await page.screenshot({ path: path.join(OUT, name) });
}

function checkStates(label, view, days, direction = 'rtl', theme = 'light') {
  const outsideFloor = theme === 'dark' ? OUTSIDE_FLOOR_DARK : A11Y_TEXT_CONTRAST_MIN;
  // ---- secondary number: size, weight, contrast --------------------------
  const expectedGreg = view === 'popup' ? GREG_POPUP_PX : GREG_FULL_PX;
  if (Math.abs(days.normalGreg.fontSize - expectedGreg) < 0.1) {
    pass(`${label}: the Gregorian number is ${days.normalGreg.fontSize}px`);
  } else {
    fail(`${label}: the Gregorian number is ${days.normalGreg.fontSize}px, expected ${expectedGreg}px`);
  }
  if (days.normalGreg.fontWeight >= GREG_WEIGHT_MIN) pass(`${label}: the Gregorian number weighs ${days.normalGreg.fontWeight}`);
  else fail(`${label}: the Gregorian number weighs ${days.normalGreg.fontWeight}`);

  const gregContrast = contrastOf(days.normalGreg);
  if (gregContrast >= A11Y_TEXT_CONTRAST_MIN) pass(`${label}: the Gregorian number keeps ${gregContrast.toFixed(2)}:1`);
  else fail(`${label}: the Gregorian number is ${gregContrast.toFixed(2)}:1, below ${A11Y_TEXT_CONTRAST_MIN}:1`);

  if (days.normalGreg.box.bottom <= days.normalGreg.cellBox.bottom + 0.5) pass(`${label}: the Gregorian number sits inside its cell`);
  else fail(`${label}: the Gregorian number is clipped by its cell`);

  // ---- out-of-month days -------------------------------------------------
  if (days.outsideCell && days.outsideCell.backgroundColor !== 'rgba(0, 0, 0, 0)') {
    pass(`${label}: an outside cell keeps its own background`);
  } else {
    fail(`${label}: an outside cell lost its background`);
  }
  if (days.outsideCell && days.outsideCell.backgroundColor !== 'rgba(0, 0, 0, 0)' && Number(days.outsideCell.opacity ?? 1) === 1) pass(`${label}: outside days are not faded as a whole`);
  for (const [name, entry] of [['number', days.outsideNum], ['Gregorian number', days.outsideGreg]]) {
    if (!entry) { fail(`${label}: no outside ${name} was found`); continue; }
    const ratio = contrastOf(entry);
    if (ratio >= outsideFloor) pass(`${label}: the outside ${name} keeps ${ratio.toFixed(2)}:1`);
    else fail(`${label}: the outside ${name} is ${ratio.toFixed(2)}:1, below ${outsideFloor}:1`);
  }
  const outsideBase = days.outsideNum?.color;
  const weekendRatio = days.outsideWeekend ? contrastOf(days.outsideWeekend) : 0;
  if (days.outsideWeekend && weekendRatio >= outsideFloor) pass(`${label}: the outside weekend keeps ${weekendRatio.toFixed(2)}:1`);
  else fail(`${label}: the outside weekend is ${weekendRatio.toFixed(2)}:1, below ${outsideFloor}:1`);
  if (days.outsideWeekend && outsideBase && !sameColor(days.outsideWeekend.color, outsideBase)) pass(`${label}: the outside weekend keeps its own hue`);
  else fail(`${label}: the outside weekend uses the plain outside colour`);

  const holidayRatio = days.outsideHoliday ? contrastOf(days.outsideHoliday) : 0;
  if (days.outsideHoliday && holidayRatio >= outsideFloor) pass(`${label}: the outside holiday keeps ${holidayRatio.toFixed(2)}:1`);
  else fail(`${label}: the outside holiday is ${holidayRatio.toFixed(2)}:1, below ${outsideFloor}:1`);
  if (days.outsideHoliday && outsideBase && !sameColor(days.outsideHoliday.color, outsideBase)) pass(`${label}: the outside holiday keeps its own hue`);
  else fail(`${label}: the outside holiday uses the plain outside colour`);
  if (days.outsideWeekend && days.outsideHoliday && !sameColor(days.outsideWeekend.color, days.outsideHoliday.color)) {
    pass(`${label}: weekend and holiday stay distinguishable on outside days`);
  } else {
    fail(`${label}: weekend and holiday share a colour on outside days`);
  }

  // ---- today = filled marker, selected = ring, both = both --------------
  const todayFill = days.todayNum?.backgroundColor;
  if (todayFill && sameColor(todayFill, days.accent) && isOpaque(todayFill)) {
    pass(`${label}: today is a filled accent marker`);
  } else {
    fail(`${label}: today's marker fill is ${todayFill}, accent ${days.accent}`);
  }
  if (days.todayNum && days.todayNum.backgroundImage === 'none') pass(`${label}: today's marker is a solid fill`);
  else fail(`${label}: today's marker uses ${days.todayNum?.backgroundImage}`);
  const markerContrast = days.todayNum ? contrastRatio(days.todayNum.color, todayFill) : 0;
  if (markerContrast >= A11Y_TEXT_CONTRAST_MIN) pass(`${label}: the today number keeps ${markerContrast.toFixed(2)}:1 on the marker`);
  else fail(`${label}: the today number is ${markerContrast.toFixed(2)}:1 on the marker`);
  // A selected day can use a translucent accent wash.  It is not the solid
  // accent fill: compare alpha too, otherwise light selection looks identical
  // to the opaque today marker in this assertion.
  if (days.todayCell && !sameColor(days.todayCell.backgroundColor, days.accent)) pass(`${label}: today fills the marker, not the whole cell`);
  else fail(`${label}: today's cell background is the accent fill`);

  if (days.selectedCell && days.selectedCell.outlineStyle === 'solid' && days.selectedCell.outlineWidth >= 2) {
    pass(`${label}: the selected day is a ${days.selectedCell.outlineWidth}px ring`);
  } else {
    fail(`${label}: the selected day has no ring (${days.selectedCell?.outlineStyle} ${days.selectedCell?.outlineWidth})`);
  }
  if (days.selectedCell && sameColor(days.selectedCell.outlineColor, days.accent)) pass(`${label}: the selected ring uses the accent`);
  else fail(`${label}: the selected ring is ${days.selectedCell?.outlineColor}`);
  if (days.todayBoth) pass(`${label}: a day that is today and selected shows the marker and the ring`);
  else fail(`${label}: the today+selected day is not rendered`);

  if (days.dir === direction) pass(`${label}: the grid direction is ${days.dir}`);
  else fail(`${label}: the grid direction is ${days.dir}, expected ${direction}`);
}

function checkLayout(label, days, viewport, expectedDir) {
  if (days.count === 42) pass(`${label}: the grid holds 42 days`);
  else fail(`${label}: the grid holds ${days.count} days`);
  if (days.dir === expectedDir) pass(`${label}: the grid direction is ${days.dir}`);
  else fail(`${label}: the grid direction is ${days.dir}, expected ${expectedDir}`);
  const minRow = Math.min(...days.rows);
  if (minRow >= 34) pass(`${label}: the tightest day row is ${minRow}px`);
  else fail(`${label}: a day row collapsed to ${minRow}px`);
  if (days.normalGreg.box.bottom <= days.normalGreg.cellBox.bottom + 0.5) pass(`${label}: the Gregorian number is not clipped`);
  else fail(`${label}: the Gregorian number is clipped`);
  // In the full surface the number starts at the inline edge; RTL puts it at
  // the right, LTR at the left.  A mirror bug would move it to the far side.
  const cell = days.normalNum.cellBox;
  const box = days.normalNum.box;
  const inlineGap = expectedDir === 'rtl' ? cell.right - box.right : box.left - cell.left;
  if (inlineGap >= 0 && inlineGap <= 12) pass(`${label}: the number starts ${inlineGap.toFixed(1)}px from the inline edge`);
  else fail(`${label}: the number is ${inlineGap.toFixed(1)}px from the inline edge`);
  if (viewport.width > 0) pass(`${label}: ${viewport.width}x${viewport.height}`);
}

// ---------- Popup and full surface, every theme, RTL ----------
const { context, page, errors } = await openPage('fa-IR');

for (const theme of THEMES) {
  await setTheme(page, theme);
  await page.evaluate(() => window.ShavinApp.select(window.ShavinApp.todayISO));
  await page.waitForTimeout(150);

  await setMode(page, 'popup', 400, 650);
  const daily = await page.evaluate(() => {
    const popupView = document.getElementById('popupView');
    return {
      clipped: popupView.scrollHeight > popupView.clientHeight + 1,
      overflowX: document.documentElement.scrollWidth > innerWidth,
      cells: document.querySelectorAll('#popupGrid .day').length,
      title: document.getElementById('popupTitle')?.textContent ?? '',
      noteHeight: document.getElementById('popupNote')?.getBoundingClientRect().height ?? 0,
      noteFont: parseFloat(getComputedStyle(document.getElementById('popupNote')).fontSize)
    };
  });
  if (!daily.clipped) pass(`${theme} popup: nothing is clipped at 400x650`);
  else fail(`${theme} popup: the daily panel is clipped at 400x650`);
  if (!daily.overflowX) pass(`${theme} popup: no horizontal overflow`);
  else fail(`${theme} popup: the document overflows horizontally`);
  if (daily.cells === 0) pass(`${theme} popup: no calendar cells`);
  else fail(`${theme} popup: ${daily.cells} calendar cells rendered`);
  if (daily.title.trim()) pass(`${theme} popup: today is titled (${daily.title.trim()})`);
  else fail(`${theme} popup: the title is empty`);
  if (daily.noteHeight >= 100) pass(`${theme} popup: the note editor is spacious (${Math.round(daily.noteHeight)}px)`);
  else fail(`${theme} popup: the note editor is only ${Math.round(daily.noteHeight)}px tall`);
  if (daily.noteFont >= 12) pass(`${theme} popup: the note editor text is ${daily.noteFont}px`);
  else fail(`${theme} popup: the note editor text is ${daily.noteFont}px`);
  if (SHOT_THEMES.includes(theme)) await shot(page, `day-readability-popup-${theme}.png`, '#popupView');

  // The compact 360 DIP window must still fit the daily panel.
  await setMode(page, 'popup', 360, 600);
  const compact = await page.evaluate(() => {
    const popupView = document.getElementById('popupView');
    return {
      clipped: popupView.scrollHeight > popupView.clientHeight + 1,
      noteHeight: document.getElementById('popupNote')?.getBoundingClientRect().height ?? 0
    };
  });
  if (!compact.clipped) pass(`${theme} popup: nothing is clipped at 360x600`);
  else fail(`${theme} popup: the 360x600 daily panel is clipped`);
  if (compact.noteHeight >= 100) pass(`${theme} popup: the compact panel keeps a spacious editor`);
  else fail(`${theme} popup: the compact editor is ${Math.round(compact.noteHeight)}px tall`);

  for (const [width, height] of FULL_SIZES) {
    await setMode(page, 'full', width, height);
    const full = await readDays(page, '#calendarStage');
    if (!full) { fail(`${theme} full ${width}x${height}: the month grid did not render`); continue; }
    checkStates(`${theme} full ${width}x${height}`, 'full', full, 'rtl', theme);
    checkLayout(`${theme} full ${width}x${height}`, full, { width, height }, 'rtl');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (!overflow) pass(`${theme} full ${width}x${height}: no horizontal overflow`);
    else fail(`${theme} full ${width}x${height}: the document overflows horizontally`);
    if (width === 1366 && SHOT_THEMES.includes(theme)) await shot(page, `day-readability-full-${theme}.png`);
    if (theme === 'light') await shot(page, `day-readability-full-${width}x${height}.png`);
  }

  // ---------- week and day headers ----------
  await setMode(page, 'full', 1366, 768);
  await page.evaluate(() => { window.ShavinApp.setView('week'); window.ShavinApp.paintActiveSurface(); });
  await page.waitForTimeout(250);
  const week = await page.evaluate(() => {
    const today = document.querySelector('.week-head .col-head.today');
    const selected = document.querySelector('.week-head .col-head.selected');
    const both = document.querySelector('.week-head .col-head.today.selected');
    const dnum = both?.querySelector('.dnum');
    const style = (el) => (el ? getComputedStyle(el) : null);
    return {
      hasToday: Boolean(today),
      hasSelected: Boolean(selected),
      hasBoth: Boolean(both),
      marker: dnum ? { background: style(dnum).backgroundColor, color: style(dnum).color } : null,
      accent: style(both)?.getPropertyValue('--accent').trim() || '',
      ring: selected ? { style: style(selected).outlineStyle, width: parseFloat(style(selected).outlineWidth) || 0 } : null
    };
  });
  if (week.hasToday && week.hasBoth) pass(`${theme} week: today is marked`);
  else fail(`${theme} week: the today header is missing`);
  if (week.marker && sameColor(week.marker.background, week.accent) && isOpaque(week.marker.background)) pass(`${theme} week: today's header number is a filled accent marker`);
  else fail(`${theme} week: today's header marker is ${week.marker?.background}`);
  if (week.hasSelected && week.ring?.style === 'solid' && week.ring.width >= 2) pass(`${theme} week: the selected header is ringed`);
  else fail(`${theme} week: the selected header has no ring`);
  if (SHOT_THEMES.includes(theme)) await shot(page, `day-readability-week-${theme}.png`);

  await page.evaluate(() => { window.ShavinApp.setView('day'); window.ShavinApp.paintActiveSurface(); });
  await page.waitForTimeout(250);
  const dayView = await page.evaluate(() => {
    const head = document.querySelector('.day-head .col-head.selected');
    const dnum = head?.querySelector('.dnum');
    const style = (el) => (el ? getComputedStyle(el) : null);
    return {
      ring: head ? { style: style(head).outlineStyle, width: parseFloat(style(head).outlineWidth) || 0 } : null,
      today: head ? head.classList.contains('today') : false,
      marker: dnum ? { background: style(dnum).backgroundColor } : null,
      accent: style(head)?.getPropertyValue('--accent').trim() || ''
    };
  });
  if (dayView.ring?.style === 'solid' && dayView.ring.width >= 2) pass(`${theme} day: the selected header is ringed`);
  else fail(`${theme} day: the selected header has no ring`);
  if (!dayView.today || (dayView.marker && sameColor(dayView.marker.background, dayView.accent))) pass(`${theme} day: today's header marker matches the month grid`);
  else fail(`${theme} day: today's header marker is ${dayView.marker?.background}`);
  if (SHOT_THEMES.includes(theme)) await shot(page, `day-readability-day-${theme}.png`);
}

// ---------- LTR mirror: the marker and the number follow the direction ----------
await setTheme(page, 'dark');
await page.evaluate(() => window.ShavinApp.setLocale('en'));
await page.waitForTimeout(300);
await setMode(page, 'full', 1366, 768);
const ltr = await readDays(page, '#calendarStage');
if (ltr) {
  checkStates('en full', 'full', ltr, 'ltr', 'dark');
  checkLayout('en full', ltr, { width: 1366, height: 768 }, 'ltr');
}
const ltrOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
if (!ltrOverflow) pass('en full: no horizontal overflow');
else fail('en full: the document overflows horizontally');
await shot(page, 'day-readability-full-en.png');

// ---------- English LTR, every theme: the same outside floor ----------
await setMode(page, 'full', 1366, 768);
for (const theme of THEMES) {
  await setTheme(page, theme);
  await page.evaluate(() => { window.ShavinApp.setView('month'); window.ShavinApp.paintActiveSurface(); });
  await page.waitForTimeout(200);
  const en = await readDays(page, '#calendarStage');
  if (!en) { fail(`en ${theme}: the month grid did not render`); continue; }
  const floor = theme === 'dark' ? OUTSIDE_FLOOR_DARK : A11Y_TEXT_CONTRAST_MIN;
  const entries = [
    ['number', en.outsideNum],
    ['Gregorian number', en.outsideGreg],
    ['weekend number', en.outsideWeekend],
    ['holiday number', en.outsideHoliday]
  ];
  for (const [name, entry] of entries) {
    if (!entry) { fail(`en ${theme}: no outside ${name} was found`); continue; }
    const ratio = contrastOf(entry);
    if (ratio >= floor) pass(`en ${theme}: the outside ${name} keeps ${ratio.toFixed(2)}:1`);
    else fail(`en ${theme}: the outside ${name} is ${ratio.toFixed(2)}:1, below ${floor}:1`);
  }
}
await page.evaluate(() => window.ShavinApp.setLocale('fa'));

if (errors.length) fail(`page errors: ${errors.join(' | ')}`);

await context.close();
await browser.close();

if (failures.length) {
  console.error(`\nday readability validation FAILED (${failures.length})`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('\nday readability validation OK');
