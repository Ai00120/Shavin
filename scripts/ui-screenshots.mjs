#!/usr/bin/env node
// Captures the visual identity of every theme and locale for docs/screenshots/ui-polish.
// --core-only writes the focused matrix to ui-polish/theme-identities/.
//
// Starts its own static server, boots the app with the mock host used by the
// browser suites, seeds a small document and screenshots the dock edge island,
// the popup (today and a selected day), the full month and the settings dialog
// in all six identities, in Persian RTL and English LTR.
//
// Usage:
//   node scripts/ui-screenshots.mjs [--out <dir>] [--themes dark,light,high-contrast,obsidian,midnight,nordic] [--locales fa,en] [--core-only]
import { chromium } from 'playwright';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDefaultData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_ROOT = path.join(ROOT, 'src', 'ShavinCalendar.App', 'Web');
const HOST = '127.0.0.1';
const PORT = 8098;
const BASE = `http://${HOST}:${PORT}/index.html`;
// Freeze both the seeded records and the painted clock so a later regeneration
// changes only when the UI changes, not when a minute or day passes.
const REFERENCE_NOW = new Date('2026-12-26T16:15:00Z');

const outIndex = process.argv.indexOf('--out');
// The historical edge/size captures remain in the default reference set; the
// focused identity matrix lives in its own subdirectory without overwriting it.
const CORE_ONLY = process.argv.includes('--core-only');
const OUT = path.resolve(outIndex > 0 ? process.argv[outIndex + 1] : path.join(
  ROOT, 'docs', 'screenshots', 'ui-polish', ...(CORE_ONLY ? ['theme-identities'] : [])
));
fs.mkdirSync(OUT, { recursive: true });
const themeIndex = process.argv.indexOf('--themes');
// The six existing preference IDs are the reference matrix; the optional flag
// is only for targeted regeneration, never for dropping a default identity.
const THEMES = themeIndex > 0 ? process.argv[themeIndex + 1].split(',') : ['dark', 'light', 'high-contrast', 'obsidian', 'midnight', 'nordic'];
const localeIndex = process.argv.indexOf('--locales');
const LOCALES = localeIndex > 0 ? process.argv[localeIndex + 1].split(',') : ['fa', 'en'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2'
};

const server = http.createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, `http://${HOST}`).pathname);
  const target = path.resolve(WEB_ROOT, `.${pathname}`);
  if (path.relative(WEB_ROOT, target).startsWith('..')) {
    response.writeHead(403).end();
    return;
  }
  fs.readFile(target, (error, body) => {
    if (error) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': MIME[path.extname(target)] || 'application/octet-stream' });
    response.end(body);
  });
});
await new Promise((resolve) => server.listen(PORT, HOST, resolve));

const iso = (date) => date.toISOString().slice(0, 10);
const today = iso(REFERENCE_NOW);
const shift = (days) => {
  const date = new Date(REFERENCE_NOW);
  date.setUTCDate(date.getUTCDate() + days);
  return iso(date);
};

function seedDocument() {
  const data = createDefaultData();
  const event = (id, title, day, time, durationMinutes, category, color, extra = {}) => ({
    id,
    uid: `${id}@ui-polish`,
    title,
    allDay: false,
    start: { date: day, time, tz: 'Asia/Tehran' },
    durationMinutes,
    category,
    color,
    ...extra
  });
  data.events = [
    event('evt-design', 'بازبینی طراحی محصول', today, '09:30', 75, 'work', '#f0a35e', { location: 'اتاق جلسات' }),
    event('evt-sync', 'هم‌اندیشی تیم', today, '12:00', 60, 'work', '#c98bff'),
    event('evt-walk', 'پیاده‌روی عصرگاهی', today, '17:30', 45, 'health', '#7fcf9f'),
    event('evt-study', 'مطالعهٔ فصل تازه', shift(1), '20:00', 90, 'study', '#8fb8ff'),
    { id: 'evt-trip', uid: 'evt-trip@ui-polish', title: 'سفر کوتاه به شیراز', allDay: true, start: { date: shift(3), tz: 'Asia/Tehran' }, durationMinutes: 1440, category: 'personal', color: '#f2c14e' },
    event('evt-review', 'مرور هفتگی', shift(-2), '18:00', 60, 'personal', '#e58b8b')
  ];
  data.tasks = [
    { id: 'task-plan', title: 'نوشتن برنامهٔ هفته', status: 'in_progress', dueDate: today, dueTime: '11:00', priority: 'high', category: 'work', estimateMinutes: 30, nextAction: 'سه اولویت اصلی را بنویس' },
    { id: 'task-invoice', title: 'بررسی فاکتورها', status: 'todo', dueDate: today, priority: 'normal', category: 'work' },
    { id: 'task-call', title: 'تماس با دفتر', status: 'done', dueDate: shift(-1), category: 'personal', completedAt: REFERENCE_NOW.toISOString() }
  ];
  return data;
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, locale: 'fa-IR', deviceScaleFactor: 2 });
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
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\Users\\Shavin\\AppData\\Local\\ShavinCalendar' });
            break;
          default:
            // Any other host-owned request (hotkey, backup health, …) is
            // answered so the page does not paint a "not available" toast over
            // a reference shot.
            if (message.requestId) host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
}, seedDocument());

const page = await context.newPage();
await page.clock.setFixedTime(REFERENCE_NOW);
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
// The native windows are transparent; the browser build paints the ambient
// palette, which is what these reference shots should show.
await page.evaluate(() => document.body.classList.add('web'));

async function setTheme(theme) {
  await page.evaluate((value) => window.ShavinApp.updatePrefs({ theme: value }), theme);
  await page.waitForFunction(() => !document.documentElement.classList.contains('theme-switching'));
  await page.waitForTimeout(250);
}

// The browser context stays Persian; the app's own locale drives the RTL/LTR
// direction and the numbering system, which is what a Windows user sees.
async function setLocale(locale) {
  await page.evaluate((value) => window.ShavinApp.setLocale(value), locale);
  await page.waitForTimeout(320);
}

async function setMode(mode) {
  await page.evaluate((value) => {
    window.ShavinApp.applyMode(value);
    window.ShavinApp.paintActiveSurface();
  }, mode);
  await page.waitForTimeout(350);
}

async function shot(name, options = {}) {
  // A transient notice (an unavailable host feature, a save hint) is not part
  // of the visual identity this script documents.
  await page.evaluate(() => document.getElementById('toast')?.classList.add('hidden'));
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, ...options });
  const shown = path.relative(ROOT, file);
  console.log(`saved ${shown.startsWith('..') ? file : shown}`);
}

async function capture(theme, locale) {
  await setTheme(theme);
  await setLocale(locale);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.mouse.move(0, 0);
  const name = (surface) => `${surface}-${locale}-${theme}.png`;

  // The medium edge island at its real native box (88x88 DIPs): a circle
  // with the identity mark and today's Jalali + Gregorian date lines (P1).
  await page.setViewportSize({ width: 88, height: 88 });
  await setMode('dock');
  await shot(name('dock'));

  // The three sizes and the keyboard focus state are captured once (dark/fa),
  // so the docs show the hierarchy and circle states without duplicating the
  // same extra reference for every locale and identity.
  if (!CORE_ONLY && theme === 'dark' && locale === 'fa') {
    await page.setViewportSize({ width: 76, height: 76 });
    await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'small' }));
    await page.waitForTimeout(200);
    await page.locator('#dockBtn').screenshot({ path: path.join(OUT, 'dock-small-fa-dark.png') });
    await page.setViewportSize({ width: 100, height: 100 });
    await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'large' }));
    await page.waitForTimeout(200);
    await page.locator('#dockBtn').screenshot({ path: path.join(OUT, 'dock-large-fa-dark.png') });
    await page.setViewportSize({ width: 88, height: 88 });
    await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'medium' }));
    await page.waitForTimeout(200);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(120);
    await page.locator('#dockView').screenshot({ path: path.join(OUT, 'dock-focus-fa-dark.png') });
    await page.evaluate(() => document.getElementById('dockBtn')?.blur());
    console.log(`saved ${path.relative(ROOT, OUT)}/dock-small|large|focus-fa-dark.png`);
  }

  // The same island anchored to a screen corner, against the ambient desktop,
  // so the reference shows the edge attachment rather than a floating square.
  if (!CORE_ONLY) {
    await page.setViewportSize({ width: 560, height: 240 });
    await page.evaluate(() => {
      const view = document.getElementById('dockView');
      view.style.inset = '0 0 auto auto';
      view.style.width = '88px';
      view.style.height = '88px';
    });
    await page.waitForTimeout(150);
    await shot(name('dock-edge'));
    await page.evaluate(() => {
      const view = document.getElementById('dockView');
      view.style.inset = '';
      view.style.width = '';
      view.style.height = '';
    });
  }

  await page.setViewportSize({ width: 400, height: 650 });
  await setMode('popup');
  await shot(name('popup'));

  // P1: the daily panel is pinned to today, so selecting another day does not
  // move it; the historical popup-states frame now shows the same today panel.
  await page.evaluate((iso) => window.ShavinApp.select(iso), shift(2));
  await page.waitForTimeout(250);
  await shot(name('popup-states'));
  await page.evaluate(() => window.ShavinApp.today());
  await page.waitForTimeout(250);

  await page.setViewportSize({ width: 1180, height: 820 });
  await setMode('full');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => {
    const panel = document.getElementById('dayPanel');
    const fade = panel.querySelector('.day-panel-fade');
    const expected = panel.classList.contains('is-scrollable') && !panel.classList.contains('at-end') ? '1' : '0';
    return getComputedStyle(fade).opacity === expected;
  });
  await shot(name('full-month'));

  // The dialog is taller than a screen, so it is captured twice: the frame from
  // its top (no unexplained cut) and the appearance group the redesign owns.
  await page.setViewportSize({ width: 1180, height: 1100 });
  await page.evaluate(() => document.getElementById('fullSettings').click());
  await page.waitForSelector('#appearanceSection');
  await page.evaluate(() => { document.querySelector('.modal-card').scrollTop = 0; });
  await page.waitForTimeout(350);
  await shot(name('settings'));
  await page.locator('#themePicker').screenshot({ path: path.join(OUT, name('settings-themes')) });
  console.log(`saved ${path.join(path.relative(ROOT, OUT), name('settings-themes'))}`);
  await page.evaluate(() => document.getElementById('appearanceSection').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(350);
  await shot(name('settings-appearance'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
}

await page.evaluate(() => {
  const key = window.ShavinApp.noteKey(window.ShavinApp.todayISO);
  window.ShavinApp.data.notes[key] = 'امروز وقت بگذاریم برای مرور هفته و نوشتن سه اولویت اصلی.';
  window.ShavinApp.refresh();
});

for (const theme of THEMES) {
  for (const locale of LOCALES) await capture(theme, locale);
}

// Keep the historical standalone high-contrast dock reference when that
// identity is in the requested matrix; --themes can still target other IDs.
if (!CORE_ONLY && THEMES.includes('high-contrast')) {
  await setTheme('high-contrast');
  await page.waitForTimeout(400);
  await page.setViewportSize({ width: 88, height: 88 });
  await setMode('dock');
  await page.locator('#dockBtn').screenshot({ path: path.join(OUT, 'dock-high-contrast.png') });
  console.log(`saved ${path.join(path.relative(ROOT, OUT), 'dock-high-contrast.png')}`);
}

await browser.close();
await new Promise((resolve) => server.close(resolve));
console.log(`\n${fs.readdirSync(OUT).filter((file) => file.endsWith('.png')).length} PNG files in ${path.relative(ROOT, OUT)}`);
