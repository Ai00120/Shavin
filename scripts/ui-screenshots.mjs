#!/usr/bin/env node
// Captures the visual identity of both themes for docs/screenshots/ui-polish.
//
// Starts its own static server, boots the app with the mock host used by the
// browser suites, seeds a small document and screenshots the dock edge island,
// the popup, the full month and the settings dialog in the dark and light themes.
//
// Usage:
//   node scripts/ui-screenshots.mjs [--out <dir>] [--themes dark,light]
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

const outIndex = process.argv.indexOf('--out');
const OUT = path.resolve(outIndex > 0 ? process.argv[outIndex + 1] : path.join(ROOT, 'docs', 'screenshots', 'ui-polish'));
fs.mkdirSync(OUT, { recursive: true });
const themeIndex = process.argv.indexOf('--themes');
const THEMES = themeIndex > 0 ? process.argv[themeIndex + 1].split(',') : ['dark', 'light'];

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

const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const today = iso(new Date());
const shift = (days) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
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
    { id: 'task-call', title: 'تماس با دفتر', status: 'done', dueDate: shift(-1), category: 'personal', completedAt: new Date().toISOString() }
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
            break;
        }
      }, 5);
    }
  };
}, seedDocument());

const page = await context.newPage();
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
// The native windows are transparent; the browser build paints the ambient
// palette, which is what these reference shots should show.
await page.evaluate(() => document.body.classList.add('web'));

async function setTheme(theme) {
  await page.evaluate((value) => window.ShavinApp.updatePrefs({ theme: value }), theme);
  await page.waitForTimeout(250);
}

async function setMode(mode) {
  await page.evaluate((value) => {
    window.ShavinApp.applyMode(value);
    window.ShavinApp.paintActiveSurface();
  }, mode);
  await page.waitForTimeout(350);
}

async function shot(name, options = {}) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, ...options });
  console.log(`saved ${path.relative(ROOT, file)}`);
}

async function capture(theme) {
  await setTheme(theme);

  // The medium edge island at its real native box (148x72 DIPs): a capsule
  // with the identity mark, the clock, the day and the accent indicator.
  await page.setViewportSize({ width: 148, height: 72 });
  await setMode('dock');
  await page.locator('#dockBtn').screenshot({ path: path.join(OUT, `dock-fa-${theme}.png`) });
  console.log(`saved docs/screenshots/ui-polish/dock-fa-${theme}.png`);

  // The three sizes and the keyboard focus state are captured once (dark), so
  // the docs show the hierarchy and the capsule states without duplicating
  // every reference in both themes.
  if (theme === 'dark') {
    await page.setViewportSize({ width: 126, height: 66 });
    await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'small' }));
    await page.waitForTimeout(200);
    await page.locator('#dockBtn').screenshot({ path: path.join(OUT, 'dock-small-fa-dark.png') });
    await page.setViewportSize({ width: 164, height: 80 });
    await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'large' }));
    await page.waitForTimeout(200);
    await page.locator('#dockBtn').screenshot({ path: path.join(OUT, 'dock-large-fa-dark.png') });
    await page.setViewportSize({ width: 148, height: 72 });
    await page.evaluate(() => window.ShavinApp.updatePrefs({ dockSize: 'medium' }));
    await page.waitForTimeout(200);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(120);
    await page.locator('#dockView').screenshot({ path: path.join(OUT, 'dock-focus-fa-dark.png') });
    await page.evaluate(() => document.getElementById('dockBtn')?.blur());
    console.log('saved docs/screenshots/ui-polish/dock-small|large|focus-fa-dark.png');
  }

  // The same island anchored to a screen corner, against the ambient desktop,
  // so the reference shows the edge attachment rather than a floating square.
  await page.setViewportSize({ width: 560, height: 240 });
  await page.evaluate(() => {
    const view = document.getElementById('dockView');
    view.style.inset = '0 0 auto auto';
    view.style.width = '148px';
    view.style.height = '72px';
  });
  await page.waitForTimeout(150);
  await shot(`dock-edge-fa-${theme}.png`);
  await page.evaluate(() => {
    const view = document.getElementById('dockView');
    view.style.inset = '';
    view.style.width = '';
    view.style.height = '';
  });

  await page.setViewportSize({ width: 400, height: 650 });
  await setMode('popup');
  await shot(`popup-fa-${theme}.png`);

  // Today (28) and a selected day (30) in one frame: the two states are
  // separate, so a selected day never hides which day is today.
  await page.evaluate((iso) => window.ShavinApp.select(iso), shift(2));
  await page.waitForTimeout(250);
  await shot(`popup-states-fa-${theme}.png`);
  await page.evaluate(() => window.ShavinApp.today());
  await page.waitForTimeout(250);

  await page.setViewportSize({ width: 1180, height: 820 });
  await setMode('full');
  await shot(`full-month-fa-${theme}.png`);

  await page.evaluate(() => document.getElementById('fullSettings').click());
  await page.waitForSelector('#appearanceSection');
  await page.evaluate(() => document.getElementById('appearanceSection').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(350);
  await shot(`settings-fa-${theme}.png`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
}

await page.evaluate(() => {
  const key = window.ShavinApp.noteKey(window.ShavinApp.todayISO);
  window.ShavinApp.data.notes[key] = 'امروز وقت بگذاریم برای مرور هفته و نوشتن سه اولویت اصلی.';
  window.ShavinApp.refresh();
});

for (const theme of THEMES) await capture(theme);

// High contrast is a palette of its own, so the island reference is captured
// separately instead of repeating every surface in that theme.
await setTheme('high-contrast');
await page.waitForTimeout(400);
await page.setViewportSize({ width: 148, height: 72 });
await setMode('dock');
await page.locator('#dockBtn').screenshot({ path: path.join(OUT, 'dock-high-contrast.png') });
console.log('saved docs/screenshots/ui-polish/dock-high-contrast.png');

await browser.close();
await new Promise((resolve) => server.close(resolve));
console.log(`\n${fs.readdirSync(OUT).length} files in ${path.relative(ROOT, OUT)}`);
