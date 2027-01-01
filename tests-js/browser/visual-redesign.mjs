#!/usr/bin/env node
// Visual redesign acceptance (VISUAL-QA-01): the painted half of the contract.
//
// The suite drives the shipped page in Chromium at the boxes the Windows host
// produces and measures what a person would see: the dock island proportions,
// the popup and full month grids, the settings dialog, and the theme the
// surfaces actually paint.  It runs in Persian (RTL) and English (LTR) across
// all six existing identities.
//
// Chromium is not Windows runtime evidence: WPF/WebView2 window states, system
// DPI, snapping and native chrome remain NOT RUN (docs/WINDOWS_VALIDATION_CHECKLIST_FA.md).
// The reference images for review come from scripts/ui-screenshots.mjs.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

const LOCALES = [
  { id: 'fa', browserLocale: 'fa-IR' },
  { id: 'en', browserLocale: 'en-US' }
];
const THEMES = ['dark', 'light', 'high-contrast', 'obsidian', 'midnight', 'nordic'];
const DOCK_SIZES = ['small', 'medium', 'large'];
const POPUP_BOX = { width: 400, height: 650 };
const POPUP_SIZES = [
  { size: 'small', width: 360, height: 600 },
  { size: 'medium', width: 400, height: 650 },
  { size: 'large', width: 460, height: 720 }
];
const FULL_BOX = { width: 1366, height: 768 };
const FULL_DIMENSIONS = [
  { label: '1366x768', width: 1366, height: 768 },
  { label: '1100x712', width: 1100, height: 712 },
  { label: '984x528-snap125', width: 984, height: 528 },
  { label: '895x469-snap150', width: 895, height: 469 },
  { label: '960x700', width: 960, height: 700 },
  { label: '720x600-narrow', width: 720, height: 600 }
];
const TEXT_SIZES = ['small', 'medium', 'large'];
const DENSITIES = ['comfortable', 'compact'];
const DOCK_BOX = { width: 180, height: 180 };

const intersects = (first, second) => first.left < second.right - 0.5 && first.right > second.left + 0.5
  && first.top < second.bottom - 0.5 && first.bottom > second.top + 0.5;

// Live WCAG 2.1 contrast maths evaluated in the browser from getComputedStyle.
// Compositing translucent rgba() fills over the active theme's --bg matches
// scripts/contrast-audit.mjs and verifies actual rendered colours, not tokens.
async function measureContrast(page, pairs) {
  return page.evaluate((specs) => {
    const parse = (raw) => {
      const value = String(raw || '').trim();
      const hex = value.match(/^#([0-9a-f]{6})$/i);
      if (hex) {
        const n = Number.parseInt(hex[1], 16);
        return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
      }
      const rgb = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i);
      if (rgb) {
        return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: rgb[4] === undefined ? 1 : Number(rgb[4]) };
      }
      return null;
    };
    const over = (fg, bg) => {
      const a = fg.a + bg.a * (1 - fg.a);
      if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
        g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
        b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
        a
      };
    };
    const lum = (c) => {
      const ch = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
    };
    const base = parse(getComputedStyle(document.body).getPropertyValue('--bg')) || { r: 0, g: 0, b: 0, a: 1 };
    return specs.map((spec) => {
      const fgEl = document.querySelector(spec.fg);
      const bgEl = document.querySelector(spec.bg || spec.fg);
      if (!fgEl || !bgEl) return { name: spec.name, ratio: 0, missing: true };
      const fgRaw = parse(spec.fgProp === 'var' ? getComputedStyle(document.body).getPropertyValue(spec.fgVar) : getComputedStyle(fgEl).color);
      const bgRaw = parse(getComputedStyle(bgEl).backgroundColor);
      if (!fgRaw || !bgRaw) return { name: spec.name, ratio: 0, missing: true };
      const bg = bgRaw.a < 1 ? over(bgRaw, base) : bgRaw;
      const fg = fgRaw.a < 1 ? over(fgRaw, bg) : fgRaw;
      const l1 = lum(fg);
      const l2 = lum(bg);
      return { name: spec.name, ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), missing: false };
    });
  }, pairs);
}

const browser = await chromium.launch();
const pageErrors = [];
let checks = 0;

function expect(condition, message) {
  checks += 1;
  assert.ok(condition, message);
}

async function openPage(browserLocale) {
  const context = await browser.newContext({
    viewport: { width: FULL_BOX.width, height: FULL_BOX.height },
    locale: browserLocale,
    timezoneId: 'Asia/Tehran',
    reducedMotion: 'reduce'
  });
  const page = await context.newPage();
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  // The native windows are transparent; the browser build paints the ambient
  // palette, which is the surface these measurements sit on.
  await page.evaluate(() => {
    document.body.classList.add('web');
    window.ShavinApp.runReminderCheck = async () => 0;
  });
  await page.waitForTimeout(300);
  return { context, page };
}

async function seed(page) {
  await page.evaluate(() => {
    const app = window.ShavinApp;
    const today = app.todayISO;
    const tz = app.prefs.timeZoneId;
    const event = (title, time, category) => window.ShavinCore.normalizeEvent({
      title,
      category,
      start: { date: today, time, tz },
      durationMinutes: 45
    });
    app.data.events = [
      event('بازبینی طراحی', '09:30', 'work'),
      event('هم‌اندیشی تیم', '12:00', 'work'),
      event('پیاده‌روی', '17:30', 'health')
    ];
    app.data.tasks = [
      window.ShavinCore.normalizeTask({ title: 'برنامهٔ هفته', dueDate: today, priority: 'high', status: 'in_progress' }),
      window.ShavinCore.normalizeTask({ title: 'بررسی فاکتورها', dueDate: today, status: 'todo' })
    ];
    app.data.notes = {};
    app.data.notes[app.noteKey(today)] = 'امروز وقت بگذاریم برای مرور هفته.';
    app.selectedISO = today;
    app.invalidate();
    app.refresh();
  });
  await page.waitForTimeout(250);
}

async function setTheme(page, theme) {
  await page.evaluate((value) => window.ShavinApp.updatePrefs({ theme: value }), theme);
  await page.waitForTimeout(220);
}

async function setLocale(page, locale) {
  await page.evaluate((value) => window.ShavinApp.setLocale(value), locale);
  await page.waitForTimeout(260);
}

async function setMode(page, mode, viewport) {
  if (viewport) await page.setViewportSize(viewport);
  await page.evaluate((next) => window.ShavinBridge.mode(next), mode);
  await page.waitForTimeout(320);
}

async function assertNoPageOverflow(page, label) {
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth > innerWidth + 1 || document.body.scrollWidth > innerWidth + 1,
    y: document.documentElement.scrollHeight > innerHeight + 1 || document.body.scrollHeight > innerHeight + 1
  }));
  expect(overflow.x === false, `${label}: no horizontal page overflow`);
  expect(overflow.y === false, `${label}: no vertical page overflow`);
}

// ---------- dock ----------
// The native dock window is the painted capsule plus a 4 DIP transparent frame
// (MainWindow.DockWidth*/DockHeight*). The island is measured inside its real
// window box, so a badge that sat in the window corner instead of on the
// capsule, or a capsule that overflowed its frame, would be visible here.
//
// Chromium proves the painted geometry only: the native box, its DPI scaling
// and the work-area clamp are Core contracts (WindowSurfaceTests,
// DockGeometryTests, tests-js/dock-readability.test.js). Real WPF/WebView2
// placement, snapping and taskbar interaction are NOT RUN.
const DOCK_WINDOW = {
  small: { width: 126, height: 66 },
  medium: { width: 148, height: 72 },
  large: { width: 164, height: 80 }
};
const DOCK_ISLAND = {
  small: { width: 118, height: 58 },
  medium: { width: 140, height: 64 },
  large: { width: 156, height: 72 }
};
const DOCK_FRAME_DIP = 4;
// A capsule is noticeably wider than it is tall; the medium island is 2.2:1.
const CAPSULE_MIN_RATIO = 1.8;
const CAPSULE_MAX_RATIO = 2.4;

async function checkDock(page, label) {
  await page.setViewportSize(DOCK_BOX);
  await setMode(page, 'dock');
  for (const size of DOCK_SIZES) {
    await page.evaluate((value) => window.ShavinApp.updatePrefs({ dockSize: value }), size);
    await page.waitForTimeout(250);
    await page.setViewportSize(DOCK_WINDOW[size]);
    await page.waitForTimeout(200);
    const dock = await page.evaluate(() => {
      const box = (element) => element.getBoundingClientRect().toJSON();
      const orbElement = document.getElementById('dockBtn');
      const orbStyle = getComputedStyle(orbElement);
      const line = (selector) => {
        const element = document.querySelector(selector);
        const rect = element.getBoundingClientRect();
        return {
          top: rect.top,
          width: rect.width,
          height: rect.height,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          fontSize: Number.parseFloat(getComputedStyle(element).fontSize)
        };
      };
      const badge = document.getElementById('dockBadge');
      const badgeVisible = badge && !badge.classList.contains('hidden');
      return {
        viewport: { width: innerWidth, height: innerHeight },
        orb: {
          ...box(orbElement),
          radius: Number.parseFloat(orbStyle.borderTopLeftRadius),
          transitionDuration: orbStyle.transitionDuration,
          animationName: orbStyle.animationName,
          boxShadow: orbStyle.boxShadow
        },
        mark: box(document.querySelector('.dock-mark')),
        indicator: box(document.querySelector('.dock-indicator')),
        badge: badgeVisible ? box(badge) : null,
        clock: line('.dock-clock'),
        day: line('.dock-day'),
        month: line('.dock-month')
      };
    });
    const tag = `${label} dock ${size}`;
    const island = DOCK_ISLAND[size];
    const native = DOCK_WINDOW[size];
    // 1/2: the painted capsule and its native box are the approved pair.
    expect(Math.abs(dock.orb.width - island.width) <= 0.5 && Math.abs(dock.orb.height - island.height) <= 0.5,
      `${tag}: the painted island is ${island.width}x${island.height} (measured ${dock.orb.width}x${dock.orb.height})`);
    expect(dock.viewport.width === native.width && dock.viewport.height === native.height,
      `${tag}: the measurement box is the native ${native.width}x${native.height} DIP window`);
    // 5: the 4 DIP transparent frame is on all four sides, so the island is
    // centred inside the window the host places at the desktop edge.
    expect(Math.abs(dock.orb.left - DOCK_FRAME_DIP) <= 0.5 && Math.abs(dock.orb.top - DOCK_FRAME_DIP) <= 0.5,
      `${tag}: the island starts one 4 DIP frame inside the window (${dock.orb.left},${dock.orb.top})`);
    expect(Math.abs((dock.viewport.width - dock.orb.right) - DOCK_FRAME_DIP) <= 0.5
      && Math.abs((dock.viewport.height - dock.orb.bottom) - DOCK_FRAME_DIP) <= 0.5,
      `${tag}: the island keeps the frame on the inline and block end`);
    // 3: horizontal capsule proportions.
    const ratio = dock.orb.width / dock.orb.height;
    expect(ratio >= CAPSULE_MIN_RATIO && ratio <= CAPSULE_MAX_RATIO,
      `${tag}: the island is a wide capsule (${ratio.toFixed(2)}:1)`);
    // 4: the capsule keeps its full pill radius (half the painted height).
    expect(Math.abs(dock.orb.radius - dock.orb.height / 2) <= 1,
      `${tag}: the corner radius is a full pill (${dock.orb.radius})`);
    expect(Math.abs(dock.orb.radius - dock.orb.width * 0.33) > 1,
      `${tag}: the radius is not the old 33% square-dock proportion (${dock.orb.radius})`);
    expect(dock.orb.boxShadow !== 'none', `${tag}: the island keeps a themed surface depth`);
    for (const line of ['clock', 'day', 'month']) {
      expect(dock[line].scrollWidth <= dock[line].clientWidth + 1, `${tag}: the ${line} line is not clipped (${dock[line].scrollWidth}/${dock[line].clientWidth})`);
      expect(dock[line].width > 0 && dock[line].height > 0, `${tag}: the ${line} line paints a real box`);
    }
    // 8: clock > date > month.
    expect(dock.clock.fontSize > dock.day.fontSize && dock.day.fontSize > dock.month.fontSize,
      `${tag}: the clock > day > month hierarchy survives painting`);
    // The identity mark and the accent indicator stay inside the pill.
    for (const [name, rect] of [['mark', dock.mark], ['indicator', dock.indicator]]) {
      expect(rect.left >= dock.orb.left - 0.5 && rect.right <= dock.orb.right + 0.5
        && rect.top >= dock.orb.top - 0.5 && rect.bottom <= dock.orb.bottom + 0.5,
        `${tag}: the ${name} stays inside the capsule`);
    }
    // 7: the badge is not clipped and never covers the clock.
    if (dock.badge) {
      expect(dock.badge.left >= dock.orb.left - 0.5 && dock.badge.top >= dock.orb.top - 0.5
        && dock.badge.right <= dock.orb.right + 0.5 && dock.badge.bottom <= dock.orb.bottom + 0.5,
        `${tag}: the event badge stays inside the painted capsule`);
      expect(dock.badge.width <= dock.orb.width * 0.35, `${tag}: the badge does not swamp the capsule`);
      // The badge sits on the identity coin at the inline end of the capsule,
      // so it must not reach the clock/day block at all.
      expect(!intersects(dock.badge, dock.clock), `${tag}: the badge never covers the clock line`);
      expect(!intersects(dock.badge, dock.day) && !intersects(dock.badge, dock.month),
        `${tag}: the badge never covers the day or the month`);
    } else {
      expect(false, `${tag}: the seeded day must show an event badge`);
    }
    // 11: this context runs with prefers-reduced-motion, so the capsule paints
    // no transition and no entrance animation.
    expect(/^0s/.test(dock.orb.transitionDuration), `${tag}: reduced motion cancels the capsule transition (${dock.orb.transitionDuration})`);
    expect(dock.orb.animationName === 'none', `${tag}: reduced motion cancels the capsule animation`);
  }
  const dockContrast = await measureContrast(page, [
    { name: 'clock-on-island', fg: '.dock-clock', bg: '#dockBtn' },
    { name: 'day-on-island', fg: '.dock-day', bg: '#dockBtn' },
    { name: 'month-on-island', fg: '.dock-month', bg: '#dockBtn' }
  ]);
  for (const item of dockContrast) {
    expect(!item.missing && item.ratio >= 4.5,
      `${label} dock: ${item.name} contrast >= 4.5:1 (measured ${item.ratio.toFixed(2)}:1)`);
  }
  await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'medium' }));
  await page.waitForTimeout(200);
}

// 12: the capsule still opens the popup and returns to the dock in one step.
async function checkDockToPopup(page, label) {
  await page.setViewportSize(DOCK_WINDOW.medium);
  await setMode(page, 'dock');
  await page.click('#dockBtn');
  await page.waitForTimeout(320);
  const opened = await page.evaluate(() => {
    const popup = document.getElementById('popupView');
    const dock = document.getElementById('dockView');
    return {
      popupVisible: !popup.classList.contains('hidden'),
      dockHidden: dock.classList.contains('hidden')
    };
  });
  expect(opened.popupVisible && opened.dockHidden, `${label}: a click on the capsule opens the popup`);
  await page.setViewportSize(POPUP_BOX);
  await page.evaluate(() => window.ShavinBridge.close());
  await page.waitForTimeout(320);
  const closed = await page.evaluate(() => {
    const popup = document.getElementById('popupView');
    const dock = document.getElementById('dockView');
    return {
      dockVisible: !dock.classList.contains('hidden'),
      popupHidden: popup.classList.contains('hidden')
    };
  });
  expect(closed.dockVisible && closed.popupHidden, `${label}: closing the popup returns to the capsule`);
}

// ---------- popup ----------
async function gridMetrics(page, gridSelector) {
  return page.evaluate((selector) => {
    const grid = document.querySelector(selector);
    const cells = [...grid.querySelectorAll('.day')];
    const firstRow = cells.slice(0, 7).map((cell) => cell.getBoundingClientRect());
    const rowHeight = (index) => {
      const row = cells.slice(index * 7, index * 7 + 7).map((cell) => cell.getBoundingClientRect());
      return Math.max(...row.map((rect) => rect.height)) - Math.min(...row.map((rect) => rect.height));
    };
    return {
      count: cells.length,
      columns: firstRow.map((rect) => rect.width),
      rows: Array.from({ length: Math.min(6, Math.floor(cells.length / 7)) }, (_, index) => rowHeight(index)),
      cellHeight: firstRow[0]?.height ?? 0,
      cellWidth: firstRow[0]?.width ?? 0,
      gridBox: grid.getBoundingClientRect().toJSON()
    };
  }, gridSelector);
}

async function weekdayAligned(page) {
  return page.evaluate(() => {
    const labels = [...document.querySelectorAll('#popupWeekdays span')].map((label) => label.getBoundingClientRect());
    const cells = [...document.querySelectorAll('#popupGrid .day')].slice(0, 7).map((cell) => cell.getBoundingClientRect());
    const drift = labels.map((label, index) => Math.abs((label.left + label.right) / 2 - (cells[index].left + cells[index].right) / 2));
    return { labels: labels.length, cells: cells.length, drift: Math.max(...drift) };
  });
}

async function checkPopup(page, label) {
  await setMode(page, 'popup', POPUP_BOX);
  await assertNoPageOverflow(page, `${label} popup`);

  const chrome = await page.evaluate(() => {
    const popup = document.getElementById('popupView');
    const popupBox = popup.getBoundingClientRect();
    const headerButtons = [...document.querySelectorAll('.popup-head button')].map((button) => button.getBoundingClientRect().toJSON());
    const footer = document.querySelector('.popup-foot');
    const footerButtons = [...footer.querySelectorAll('button')].map((button) => button.getBoundingClientRect().toJSON());
    const note = document.getElementById('popupNote');
    const noteRect = note.getBoundingClientRect();
    const list = document.getElementById('popupEvents');
    return {
      popup: popupBox.toJSON(),
      headerButtons,
      footerButtons,
      footer: footer.getBoundingClientRect().toJSON(),
      footerScrolls: footer.scrollWidth > footer.clientWidth + 1,
      list: list.getBoundingClientRect().toJSON(),
      note: { top: noteRect.top, bottom: noteRect.bottom, height: noteRect.height },
      noteGrows: getComputedStyle(note).maxHeight
    };
  });
  expect(chrome.popup.width > 0 && chrome.popup.height > 0, `${label} popup: the surface paints a box`);
  for (const button of chrome.headerButtons) {
    expect(button.width > 0 && button.height > 0, `${label} popup: a header button keeps a real box`);
    expect(button.left >= chrome.popup.left - 1 && button.right <= chrome.popup.right + 1,
      `${label} popup: a header button stays inside the surface`);
  }
  for (let first = 0; first < chrome.headerButtons.length; first += 1) {
    for (let second = first + 1; second < chrome.headerButtons.length; second += 1) {
      expect(!intersects(chrome.headerButtons[first], chrome.headerButtons[second]),
        `${label} popup: header buttons ${first} and ${second} do not overlap`);
    }
  }
  expect(chrome.footerScrolls === false, `${label} popup: the footer fits its own row`);
  for (const button of chrome.footerButtons) {
    expect(button.height >= 30, `${label} popup: a footer button keeps a usable target (${button.height})`);
    expect(button.bottom <= chrome.popup.bottom + 1, `${label} popup: a footer button stays above the window edge`);
  }
  expect(chrome.footer.top >= chrome.popup.top, `${label} popup: the footer sits below the content`);
  expect(chrome.list.bottom <= chrome.footer.top + 1, `${label} popup: the event list never overlaps the footer`);
  expect(chrome.note.height >= 43 && chrome.note.height <= 133,
    `${label} popup: the day note stays compact (${chrome.note.height}px, max ${chrome.noteGrows})`);
  expect(chrome.note.top >= chrome.popup.top - 1 && chrome.note.bottom <= chrome.popup.bottom + 1,
    `${label} popup: the note stays inside the surface`);

  const grid = await gridMetrics(page, '#popupGrid');
  expect(grid.count === 42, `${label} popup: the grid paints six weeks (${grid.count})`);
  expect(Math.max(...grid.columns) - Math.min(...grid.columns) <= 1,
    `${label} popup: the seven columns are equal (${grid.columns.map((value) => value.toFixed(1)).join(', ')})`);
  expect(Math.max(...grid.rows) <= 1, `${label} popup: every row is the same height (${grid.rows.join(', ')})`);
  expect(grid.cellHeight >= 30, `${label} popup: a day cell keeps a readable height (${grid.cellHeight})`);
  expect(grid.cellWidth >= 30, `${label} popup: a day cell keeps a readable width (${grid.cellWidth})`);

  const weekdays = await weekdayAligned(page);
  expect(weekdays.labels === 7 && weekdays.cells === 7, `${label} popup: seven weekday labels meet seven cells`);
  expect(weekdays.drift <= 2, `${label} popup: the weekday header sits over its column (${weekdays.drift.toFixed(2)}px)`);

  const states = await page.evaluate(() => {
    const today = document.querySelector('#popupGrid .day.today .num');
    const todayRect = today ? today.getBoundingClientRect().toJSON() : null;
    const selected = document.querySelector('#popupGrid .day.selected');
    const note = document.getElementById('popupNote');
    return {
      today: today ? getComputedStyle(today).backgroundColor : null,
      todayText: today ? getComputedStyle(today).color : null,
      todayRect,
      ring: selected ? getComputedStyle(selected).outline : null,
      selectedIsToday: Boolean(document.querySelector('#popupGrid .day.selected.today')),
      noteBidi: note ? getComputedStyle(note).unicodeBidi : null
    };
  });
  expect(states.today && states.today !== 'rgba(0, 0, 0, 0)', `${label} popup: today paints a filled marker (${states.today})`);
  if (states.todayRect) {
    expect(states.todayRect.width >= states.todayRect.height * 0.85,
      `${label} popup: today marker keeps balanced pill proportions (${states.todayRect.width.toFixed(1)}x${states.todayRect.height.toFixed(1)})`);
  }
  expect(/solid/.test(states.ring || ''), `${label} popup: the selected day paints a ring (${states.ring})`);
  expect(states.selectedIsToday === false || states.ring !== null, `${label} popup: both states can read at once`);
  expect(states.noteBidi === 'plaintext', `${label} popup: mixed-direction note uses plaintext bidi (${states.noteBidi})`);
}

// ---------- full calendar ----------
async function checkFull(page, label) {
  await setMode(page, 'full', FULL_BOX);
  await assertNoPageOverflow(page, `${label} full`);

  const chrome = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('.full-toolbar > *')].map((group) => group.getBoundingClientRect().toJSON());
    const tabs = document.querySelector('.view-tabs');
    const stage = document.getElementById('calendarStage');
    const panel = document.getElementById('dayPanel');
    return {
      groups,
      tabs: tabs.getBoundingClientRect().toJSON(),
      tabsOverflow: tabs.scrollWidth > tabs.clientWidth + 1,
      stage: stage.getBoundingClientRect().toJSON(),
      stageOverflowY: getComputedStyle(stage).overflowY,
      stageScrolls: stage.scrollHeight > stage.clientHeight + 1,
      panel: panel.getBoundingClientRect().toJSON(),
      viewport: { width: innerWidth, height: innerHeight },
      month: document.querySelector('.month-view')?.getBoundingClientRect().toJSON() ?? null
    };
  });
  expect(chrome.groups.length === 3, `${label} full: the toolbar keeps its three groups`);
  for (const group of chrome.groups) {
    expect(group.left >= -1 && group.right <= chrome.viewport.width + 1, `${label} full: a toolbar group stays inside the window`);
    expect(group.width > 0 && group.height > 0, `${label} full: a toolbar group keeps a real box`);
  }
  for (let first = 0; first < chrome.groups.length; first += 1) {
    for (let second = first + 1; second < chrome.groups.length; second += 1) {
      expect(!intersects(chrome.groups[first], chrome.groups[second]),
        `${label} full: toolbar groups ${first} and ${second} do not overlap`);
    }
  }
  expect(chrome.tabsOverflow === false, `${label} full: the tab strip fits at 1366px`);
  expect(chrome.tabs.bottom <= chrome.groups[0].top + 1, `${label} full: the tabs sit above the toolbar without overlap`);
  expect(chrome.panel.width >= 260, `${label} full: the day panel keeps a usable width (${chrome.panel.width})`);
  expect(chrome.panel.right <= chrome.viewport.width + 1, `${label} full: the day panel stays inside the window`);
  expect(!intersects(chrome.stage, chrome.panel), `${label} full: the stage and the panel do not overlap`);
  expect(chrome.stage.width > chrome.panel.width, `${label} full: the calendar keeps the wider column`);
  expect(['auto', 'scroll'].includes(chrome.stageOverflowY) || chrome.stageScrolls === false,
    `${label} full: a taller month scrolls instead of being clipped (${chrome.stageOverflowY})`);

  const grid = await gridMetrics(page, '.month-view .days-grid');
  expect(grid.count === 42, `${label} full: the month paints six weeks (${grid.count})`);
  expect(Math.max(...grid.columns) - Math.min(...grid.columns) <= 1,
    `${label} full: the seven columns are equal (${grid.columns.map((value) => value.toFixed(1)).join(', ')})`);
  expect(Math.max(...grid.rows) <= 1, `${label} full: every week row has one height (${grid.rows.join(', ')})`);
  const ratio = grid.cellHeight / grid.cellWidth;
  expect(grid.cellHeight >= 54, `${label} full: a day cell keeps its 54px readable row (${grid.cellHeight})`);
  expect(ratio >= 0.45 && ratio <= 1.6, `${label} full: the day cells keep calendar proportions (${ratio.toFixed(2)})`);
  expect(grid.gridBox.left >= chrome.stage.left - 1 && grid.gridBox.right <= chrome.stage.right + 1,
    `${label} full: the grid stays inside the calendar stage`);

  const header = await page.evaluate(() => {
    const labels = [...document.querySelectorAll('.month-view .weekdays span')].map((label) => label.getBoundingClientRect());
    const cells = [...document.querySelectorAll('.month-view .days-grid .day')].slice(0, 7).map((cell) => cell.getBoundingClientRect());
    const todayCell = document.querySelector('.month-view .day.today');
    const todayStyle = todayCell ? getComputedStyle(todayCell) : null;
    const chip = document.querySelector('.month-view .event-chip .chip-text');
    const chipStyle = chip ? getComputedStyle(chip) : null;
    const kicker = document.getElementById('panelKicker');
    const note = document.getElementById('fullNote');
    return {
      count: labels.length,
      drift: Math.max(...labels.map((label, index) => Math.abs((label.left + label.right) / 2 - (cells[index].left + cells[index].right) / 2))),
      cellColumnGap: todayStyle ? Number.parseFloat(todayStyle.columnGap) : 0,
      hasChipText: Boolean(chip),
      chipOverflow: chipStyle ? chipStyle.textOverflow : null,
      chipBidi: chipStyle ? chipStyle.unicodeBidi : null,
      kickerText: kicker ? kicker.textContent.trim() : '',
      noteBidi: note ? getComputedStyle(note).unicodeBidi : null
    };
  });
  expect(header.count === 7, `${label} full: seven weekday labels`);
  expect(header.drift <= 2, `${label} full: the weekday header sits over its column (${header.drift.toFixed(2)}px)`);
  expect(header.cellColumnGap >= 4, `${label} full: month day cell header keeps horizontal gap (${header.cellColumnGap}px)`);
  if (header.hasChipText) {
    expect(header.chipOverflow === 'ellipsis', `${label} full: event chip text truncates with ellipsis (${header.chipOverflow})`);
    expect(header.chipBidi === 'plaintext', `${label} full: event chip text uses plaintext bidi (${header.chipBidi})`);
  }
  expect(header.noteBidi === 'plaintext', `${label} full: full note textarea uses plaintext bidi (${header.noteBidi})`);
  if (label.startsWith('en/')) {
    expect(!/[\u0600-\u06FF]/.test(header.kickerText), `${label} full: English selected-day kicker has no Persian text (${header.kickerText})`);
  } else if (label.startsWith('fa/')) {
    expect(/[\u0600-\u06FF]/.test(header.kickerText), `${label} full: Persian selected-day kicker is localized (${header.kickerText})`);
  }
}

// ---------- settings ----------
async function checkSettings(page, label) {
  await setMode(page, 'full', FULL_BOX);
  await page.evaluate(() => document.getElementById('fullSettings').click());
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'appearance');
  await page.evaluate(() => document.getElementById('appearanceSection').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);

  // The dialog paints one section at a time; the look group is split over the
  // appearance and dock sections, so both are measured.
  const readPanel = () => page.evaluate(() => {
    const card = document.querySelector('.modal-backdrop .modal-card');
    const panel = document.querySelector('[data-settings-panel]:not([hidden])');
    const boxOf = (element) => (element ? element.getBoundingClientRect().toJSON() : null);
    const rows = [...panel.querySelectorAll('.form-row')].map((row) => {
      const rowLabel = row.querySelector(':scope > label, :scope > .form-label');
      const control = row.querySelector(':scope > :not(label):not(.form-label):not(.hint)');
      // A check row (SHV-11) is one labelled control: the wrapping label holds
      // the input and the visible name, so there is no separate control box.
      return { label: boxOf(rowLabel), control: boxOf(control), checkRow: Boolean(row.querySelector(':scope > .check-row')) };
    });
    return {
      card: card.getBoundingClientRect().toJSON(),
      cardScrollWidth: card.scrollWidth,
      cardClientWidth: card.clientWidth,
      panel: panel.getBoundingClientRect().toJSON(),
      panelId: panel.dataset.settingsPanel,
      rows,
      checkboxes: [...panel.querySelectorAll('input[type="checkbox"]')].map((input) => input.getBoundingClientRect().toJSON()),
      sectionTitle: boxOf(panel.querySelector('h4, .settings-section-title, [data-settings-heading]')),
      firstRow: rows[0]
    };
  });

  const appearance = await readPanel();
  await selectSettingsSection(page, 'dock');
  await page.waitForTimeout(150);
  const dock = await readPanel();
  await selectSettingsSection(page, 'appearance');
  await page.waitForTimeout(150);

  const dialog = appearance;
  expect(dialog.card.width > 0 && dialog.card.height > 0, `${label} settings: the dialog paints a box`);
  expect(dialog.card.left >= -1 && dialog.card.right <= FULL_BOX.width + 1, `${label} settings: the dialog stays inside the window`);
  expect(dialog.cardScrollWidth <= dialog.cardClientWidth + 1, `${label} settings: the dialog never scrolls sideways`);
  const lookRows = appearance.rows.length + dock.rows.length;
  expect(lookRows >= 7, `${label} settings: the appearance and dock sections keep one row per key (${lookRows})`);
  for (const panel of [appearance, dock]) {
    for (const [index, row] of panel.rows.entries()) {
      const where = `${label} settings: ${panel.panelId} row ${index}`;
      if (row.checkRow) {
        expect(row.label && row.label.width > 0, `${where} keeps its labelled control`);
        continue;
      }
      expect(row.label && row.control, `${where} keeps its label and control`);
      if (!row.label || !row.control) continue;
      expect(!intersects(row.label, row.control), `${where} never overlaps its own control`);
      expect(row.label.width > 0 && row.control.width > 0, `${where} paints both parts`);
    }
    // A painted section is one column inside the card's padding box.
    expect(panel.panel.left >= panel.card.left + 8 && panel.panel.right <= panel.card.right - 8,
      `${label} settings: ${panel.panelId} stays inside the card padding`);
    expect(panel.panel.width >= panel.card.width * 0.5,
      `${label} settings: ${panel.panelId} fills its column (${panel.panel.width} of ${panel.card.width})`);
    for (const checkbox of panel.checkboxes) {
      expect(Math.abs(checkbox.width - 20) <= 1 && Math.abs(checkbox.height - 20) <= 1,
        `${label} settings: a checkbox paints the 20px box (${checkbox.width}x${checkbox.height})`);
    }
  }
  expect(appearance.sectionTitle && appearance.firstRow.label
    && appearance.sectionTitle.bottom <= appearance.firstRow.label.top + 1,
  `${label} settings: the heading clears the first row`);
  const consistency = await page.evaluate(() => {
    const controls = [...document.querySelectorAll('#appearanceSection .appearance-control > select, #appearanceSection .appearance-reset, #appearanceSection .accent-input')];
    const heights = controls.map((el) => el.getBoundingClientRect().height);
    const segmentedGaps = [...document.querySelectorAll('#appearanceSection .appearance-control')].map((wrap) => {
      const seg = wrap.querySelector('.appearance-segmented');
      const reset = wrap.querySelector('.appearance-reset');
      if (!seg || !reset) return 0;
      const sr = seg.getBoundingClientRect();
      const rr = reset.getBoundingClientRect();
      return Math.max(rr.left - sr.right, sr.left - rr.right);
    });
    const dupProfiles = [...document.querySelectorAll('.profile-row')].filter((row) => {
      const name = row.querySelector('.profile-name')?.textContent?.trim();
      const kind = row.querySelector('.profile-kind')?.textContent?.trim();
      return Boolean(name && kind && name === kind);
    }).length;
    // Only the painted section and the footer are measured; a hidden section
    // keeps its action rows in the DOM with a zero box.
    const actionHeights = [...document.querySelectorAll('.modal-backdrop .modal-actions button')]
      .map((btn) => btn.getBoundingClientRect().height)
      .filter((height) => height > 0);
    return {
      controlHeightSpread: heights.length ? Math.max(...heights) - Math.min(...heights) : 0,
      actionHeightSpread: actionHeights.length > 1 ? Math.max(...actionHeights) - Math.min(...actionHeights) : 0,
      maxSegmentedGap: segmentedGaps.length ? Math.max(...segmentedGaps) : 0,
      dupProfiles
    };
  });
  expect(consistency.controlHeightSpread <= 2,
    `${label} settings: appearance controls share consistent height (spread ${consistency.controlHeightSpread.toFixed(1)}px)`);
  expect(consistency.actionHeightSpread <= 2,
    `${label} settings: dialog action buttons share consistent height (spread ${consistency.actionHeightSpread.toFixed(1)}px)`);
  expect(consistency.maxSegmentedGap <= 20,
    `${label} settings: segmented reset button stays paired with its control (gap ${consistency.maxSegmentedGap.toFixed(1)}px)`);
  expect(consistency.dupProfiles === 0,
    `${label} settings: profile rows do not duplicate name and kind`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
}

// ---------- responsive matrix (sizes, text scales, densities) ----------
async function checkResponsiveMatrix(page, label) {
  for (const popupSize of POPUP_SIZES) {
    await page.evaluate((value) => window.ShavinApp.updatePrefs({ popupSize: value }), popupSize.size);
    await page.waitForTimeout(160);
    await setMode(page, 'popup', { width: popupSize.width, height: popupSize.height });
    await assertNoPageOverflow(page, `${label} popup-${popupSize.size}`);
    const fits = await page.evaluate(() => {
      const popup = document.getElementById('popupView').getBoundingClientRect();
      const content = document.querySelector('.popup-content');
      const headButtons = [...document.querySelectorAll('.popup-head button')].map((b) => b.getBoundingClientRect().toJSON());
      const foot = document.querySelector('.popup-foot').getBoundingClientRect();
      const footButtons = [...document.querySelectorAll('.popup-foot button')].map((b) => b.getBoundingClientRect().toJSON());
      const labels = [...document.querySelectorAll('#popupWeekdays span')].map((el) => el.getBoundingClientRect());
      const cells = [...document.querySelectorAll('#popupGrid .day')].slice(0, 7).map((el) => el.getBoundingClientRect());
      const weekdayDrift = labels.length === 7 && cells.length === 7
        ? Math.max(...labels.map((el, i) => Math.abs((el.left + el.right) / 2 - (cells[i].left + cells[i].right) / 2)))
        : 999;
      const todayNum = document.querySelector('#popupGrid .day.today .num')?.getBoundingClientRect().toJSON() ?? null;
      return {
        popup: popup.toJSON(),
        headButtons,
        footButtons,
        footInside: foot.bottom <= popup.bottom + 1 && foot.left >= popup.left - 1 && foot.right <= popup.right + 1,
        contentOverflowX: content ? content.scrollWidth > content.clientWidth + 1 : false,
        gridCount: document.querySelectorAll('#popupGrid .day').length,
        weekdayDrift,
        todayNum
      };
    });
    expect(fits.footInside, `${label} popup-${popupSize.size}: footer stays inside popup`);
    expect(fits.contentOverflowX === false, `${label} popup-${popupSize.size}: popup content has no horizontal overflow`);
    expect(fits.gridCount === 42, `${label} popup-${popupSize.size}: grid paints 42 cells`);
    expect(fits.weekdayDrift <= 2, `${label} popup-${popupSize.size}: weekday headers align (${fits.weekdayDrift.toFixed(2)}px)`);
    if (fits.todayNum) {
      expect(fits.todayNum.width >= fits.todayNum.height * 0.85,
        `${label} popup-${popupSize.size}: today pill stays balanced (${fits.todayNum.width.toFixed(1)}x${fits.todayNum.height.toFixed(1)})`);
    }
    for (const [groupName, buttons] of [['header', fits.headButtons], ['footer', fits.footButtons]]) {
      for (const btn of buttons) {
        expect(btn.left >= fits.popup.left - 1 && btn.right <= fits.popup.right + 1 && btn.bottom <= fits.popup.bottom + 1,
          `${label} popup-${popupSize.size}: ${groupName} button stays inside popup`);
      }
      for (let i = 0; i < buttons.length; i += 1) {
        for (let j = i + 1; j < buttons.length; j += 1) {
          expect(!intersects(buttons[i], buttons[j]),
            `${label} popup-${popupSize.size}: ${groupName} buttons ${i} and ${j} do not overlap`);
        }
      }
    }
  }
  await page.evaluate(() => window.ShavinApp.updatePrefs({ popupSize: 'medium' }));
  await page.waitForTimeout(140);

  for (const box of FULL_DIMENSIONS) {
    await setMode(page, 'full', { width: box.width, height: box.height });
    await assertNoPageOverflow(page, `${label} full-${box.label}`);
    const layout = await page.evaluate(() => {
      const stage = document.getElementById('calendarStage');
      const panel = document.getElementById('dayPanel');
      const sr = stage.getBoundingClientRect().toJSON();
      const pr = panel.getBoundingClientRect().toJSON();
      const cells = [...document.querySelectorAll('.month-view .days-grid .day')];
      const firstRow = cells.slice(0, 7).map((el) => el.getBoundingClientRect());
      const widths = firstRow.map((r) => r.width);
      const labels = [...document.querySelectorAll('.month-view .weekdays span')].map((el) => el.getBoundingClientRect());
      const weekdayDrift = labels.length === 7 && firstRow.length === 7
        ? Math.max(...labels.map((el, i) => Math.abs((el.left + el.right) / 2 - (firstRow[i].left + firstRow[i].right) / 2)))
        : 999;
      return {
        sr,
        pr,
        stageVisible: sr.width > 120 && sr.height > 120,
        panelVisible: pr.width > 120 && pr.height > 80,
        insideWindow: sr.right <= innerWidth + 1 && pr.right <= innerWidth + 1,
        stageScrolls: stage.scrollHeight > stage.clientHeight + 1,
        stageOverflowY: getComputedStyle(stage).overflowY,
        cellCount: cells.length,
        columnSpread: widths.length ? Math.max(...widths) - Math.min(...widths) : 999,
        weekdayDrift
      };
    });
    expect(layout.stageVisible && layout.panelVisible,
      `${label} full-${box.label}: stage and day panel keep visible boxes`);
    expect(layout.insideWindow, `${label} full-${box.label}: stage and panel stay within viewport width`);
    expect(!intersects(layout.sr, layout.pr), `${label} full-${box.label}: stage and day panel do not intersect`);
    expect(layout.cellCount === 42, `${label} full-${box.label}: month grid paints 42 cells`);
    expect(layout.columnSpread <= 1, `${label} full-${box.label}: month columns stay equal (spread ${layout.columnSpread.toFixed(2)}px)`);
    expect(layout.weekdayDrift <= 2, `${label} full-${box.label}: weekday headers align (${layout.weekdayDrift.toFixed(2)}px)`);
    expect(!layout.stageScrolls || ['auto', 'scroll'].includes(layout.stageOverflowY),
      `${label} full-${box.label}: taller calendar stage scrolls instead of clipping (${layout.stageOverflowY})`);
  }

  for (const textSize of TEXT_SIZES) {
    for (const density of DENSITIES) {
      await page.evaluate(({ t, d }) => window.ShavinApp.updatePrefs({ textSize: t, density: d }), { t: textSize, d: density });
      await page.waitForTimeout(140);
      await setMode(page, 'popup', POPUP_BOX);
      await assertNoPageOverflow(page, `${label} popup-${textSize}-${density}`);
      const scaled = await page.evaluate(() => {
        const popup = document.getElementById('popupView').getBoundingClientRect();
        const foot = document.querySelector('.popup-foot').getBoundingClientRect();
        const content = document.querySelector('.popup-content');
        const cell = document.querySelector('#popupGrid .day')?.getBoundingClientRect();
        return {
          footInside: foot.bottom <= popup.bottom + 1 && foot.left >= popup.left - 1 && foot.right <= popup.right + 1,
          contentOverflowX: content ? content.scrollWidth > content.clientWidth + 1 : false,
          cellHeight: cell ? cell.height : 0
        };
      });
      expect(scaled.footInside, `${label} popup-${textSize}-${density}: footer stays inside popup`);
      expect(scaled.contentOverflowX === false, `${label} popup-${textSize}-${density}: popup content has no horizontal overflow`);
      expect(scaled.cellHeight >= 30, `${label} popup-${textSize}-${density}: day cells stay >= 30px (${scaled.cellHeight.toFixed(1)}px)`);
      await setMode(page, 'full', FULL_BOX);
      await assertNoPageOverflow(page, `${label} full-${textSize}-${density}`);
    }
  }
  await page.evaluate(() => window.ShavinApp.updatePrefs({ textSize: 'medium', density: 'comfortable' }));
  await page.waitForTimeout(160);
}

// ---------- theme identity ----------
async function themeSnapshot(page) {
  return page.evaluate(() => {
    const style = getComputedStyle(document.body);
    const read = (name) => style.getPropertyValue(name).trim();
    const toRgb = (value) => {
      const match = String(value).trim().match(/^#([0-9a-f]{6})$/i);
      if (!match) return value;
      const number = Number.parseInt(match[1], 16);
      return `rgb(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255})`;
    };
    const painted = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const computed = getComputedStyle(element);
      return `${computed.color}|${computed.backgroundColor}|${computed.backgroundImage}|${computed.borderTopColor}|${computed.outlineColor}`;
    };
    return {
      bg: read('--bg'),
      card: read('--card'),
      field: read('--field'),
      accent: read('--accent'),
      accentRgb: toRgb(read('--accent')),
      onAccent: read('--on-accent'),
      onAccentRgb: toRgb(read('--on-accent')),
      theme: document.body.dataset.theme,
      colorScheme: getComputedStyle(document.documentElement).colorScheme,
      popup: painted('#popupView'),
      day: painted('.month-view .day'),
      today: painted('.month-view .day.today .num'),
      todayColor: document.querySelector('.month-view .day.today .num') ? getComputedStyle(document.querySelector('.month-view .day.today .num')).backgroundColor : null,
      todayTextColor: document.querySelector('.month-view .day.today .num') ? getComputedStyle(document.querySelector('.month-view .day.today .num')).color : null,
      panel: painted('#dayPanel'),
      fieldPainted: painted('#fullNote')
    };
  });
}

async function checkThemes(page, label) {
  await setMode(page, 'full', FULL_BOX);
  const snapshots = {};
  for (const theme of THEMES) {
    await setTheme(page, theme);
    snapshots[theme] = await themeSnapshot(page);
    if (theme === 'dark') {
      expect(['', undefined, 'dark'].includes(snapshots[theme].theme),
        `${label} dark: the body carries no other theme switch (${snapshots[theme].theme})`);
    } else {
      expect(snapshots[theme].theme === theme, `${label} ${theme}: the body carries the theme switch`);
    }
    expect(/^#[0-9a-f]{6}$/.test(snapshots[theme].accent.toLowerCase()), `${label} ${theme}: the accent token resolves`);
    expect(snapshots[theme].onAccent.length > 0, `${label} ${theme}: the accent label colour resolves`);
    expect(snapshots[theme].todayColor === snapshots[theme].accentRgb,
      `${label} ${theme}: today paints the theme accent (${snapshots[theme].todayColor} vs ${snapshots[theme].accentRgb})`);
    expect(snapshots[theme].todayTextColor === snapshots[theme].onAccentRgb,
      `${label} ${theme}: today paints the readable label colour (${snapshots[theme].todayTextColor})`);
    const contrast = await measureContrast(page, [
      { name: 'panel-text', fg: '#dayPanel', bg: '#dayPanel' },
      { name: 'panel-muted', fg: '#dayPanelSub', bg: '#dayPanel' },
      { name: 'note-text', fg: '#fullNote', bg: '#fullNote' },
      { name: 'today-badge', fg: '.month-view .day.today .num', bg: '.month-view .day.today .num' }
    ]);
    for (const item of contrast) {
      expect(!item.missing && item.ratio >= 4.5,
        `${label} ${theme}: live contrast for ${item.name} >= 4.5:1 (measured ${item.ratio.toFixed(2)}:1)`);
    }
  }
  // A hard-coded colour would paint the same pixels in every theme; the
  // redesign's whole point is that every surface follows its token block.
  for (const surface of ['popup', 'day', 'panel', 'fieldPainted']) {
    expect(new Set(THEMES.map((theme) => snapshots[theme][surface])).size === THEMES.length,
      `${label}: ${surface} paints six distinct theme surfaces instead of a literal colour`);
  }
  expect(snapshots.dark.colorScheme.includes('dark'), `${label}: dark declares a dark colour scheme`);
  expect(snapshots.light.colorScheme.includes('light'), `${label}: light declares a light colour scheme`);
  expect(snapshots.nordic.colorScheme.includes('light'), `${label}: Nordic declares a light colour scheme`);
  expect(snapshots.obsidian.colorScheme.includes('dark'), `${label}: Obsidian declares a dark colour scheme`);
  expect(snapshots.midnight.colorScheme.includes('dark'), `${label}: Midnight declares a dark colour scheme`);
  await setTheme(page, 'dark');
}

try {
  for (const locale of LOCALES) {
    const { context, page } = await openPage(locale.browserLocale);
    try {
      if (locale.id === 'en') await setLocale(page, 'en');
      await seed(page);
      for (const theme of THEMES) {
        await setTheme(page, theme);
        const label = `${locale.id}/${theme}`;
        await checkDock(page, label);
        await checkPopup(page, label);
        await checkFull(page, label);
        await checkSettings(page, label);
      }
      await checkThemes(page, locale.id);
      await checkResponsiveMatrix(page, locale.id);
      await checkDockToPopup(page, locale.id);
      expect(pageErrors.length === 0, `${locale.id}: no console or page error (${pageErrors.join(' | ')})`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}

console.log(`visual redesign OK; ${checks} checks across ${LOCALES.length} locales and ${THEMES.length} themes (root ${ROOT})`);
