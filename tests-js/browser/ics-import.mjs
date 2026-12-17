// Chromium validation for the iCalendar import preview and export report
// (P8-01 / ICAL-01, DAT-08, CAL-03).  The preview must show what was read,
// what was reported as unsupported and what failed; an unusable file must not
// change the document, and an export that cannot write an imported property
// must say so.  Windows/WebView2 behaviour is NOT exercised here.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const google = fs.readFileSync('tests-js/fixtures/ics/google-weekly.ics', 'utf8');
const malformed = fs.readFileSync('tests-js/fixtures/ics/malformed.ics', 'utf8');

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 460, height: 780 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.addInitScript(() => {
  window.__hostMessages = [];
  window.__pick = null;
  window.__saved = null;
  window.__hotkeyAnswer = { ok: true, enabled: true, registered: true, gesture: 'Ctrl+Alt+S', status: 'Registered', reason: 'None', errorCode: 0 };
  window.__mockData = {
    // The host now delivers a v4 document (ADR-014); the v3 -> v4 upgrade path
    // has its own coverage in preferences-recovery.mjs and schema-migration.test.js.
    schemaVersion: 4,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali', timeZoneId: 'Asia/Tehran' },
    notes: {},
    events: [],
    tasks: [],
    inbox: [],
    // A steady-state v4 document: its migration is already backed up, so the
    // page has nothing to migrate and must not schedule a save on its own.
    meta: {
      schemaMigrations: [{
        key: 'v3-to-v4', from: 3, to: 4, at: '2026-12-17T09:00:00.000Z', backup: 'verified',
        unknownTopLevelKeys: [], unknownRecordKeys: { events: [], tasks: [], inbox: [], trades: [] }
      }]
    }
  };
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(window.__mockData, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'hotkey':
          case 'hotkeyState':
            host.hostEvent({ requestId: message.requestId, ...window.__hotkeyAnswer });
            break;
          case 'pickFile':
            host.hostEvent({ requestId: message.requestId, ...window.__pick });
            break;
          case 'saveFile':
            window.__saved = { name: message.name, content: message.content };
            host.hostEvent({ requestId: message.requestId, ok: true, path: `C:\\mock\\${message.name}` });
            break;
          case 'backup':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock\\backup.bak' });
            break;
          default:
            if (message.requestId) host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
});

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

// A document with one existing event proves that a refused import changes nothing.
await page.evaluate(() => {
  const app = window.ShavinApp;
  app.data.events.push(window.ShavinCore.normalizeEvent({
    title: 'رویداد موجود', start: { date: '2026-12-20', time: '10:00', tz: 'Asia/Tehran' }, durationMinutes: 60
  }));
  app.refresh();
});
await page.waitForTimeout(300);

const snapshot = () => page.evaluate(() => JSON.stringify({
  events: window.ShavinApp.data.events,
  tasks: window.ShavinApp.data.tasks,
  notes: window.ShavinApp.data.notes
}));
const previewState = () => page.evaluate(() => {
  const card = document.querySelector('#modalRoot .modal-card');
  if (!card) return null;
  const confirm = [...card.querySelectorAll('button')].find((button) => button.classList.contains('primary-btn'));
  return {
    text: card.querySelector('.report-box')?.textContent || '',
    warning: card.querySelector('.warning-box')?.textContent || '',
    confirmDisabled: Boolean(confirm?.disabled),
    confirmLabel: confirm?.textContent?.trim() || ''
  };
});
const closeModal = async () => {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
};

// 1. A file with no usable event is reported and cannot be imported.
const before = await snapshot();
await page.evaluate((content) => { window.__pick = { ok: true, name: 'malformed.ics', content }; }, malformed);
await page.evaluate(() => window.ShavinApp.importICS());
await page.waitForSelector('#modalRoot .modal-card');
await page.waitForTimeout(200);
let preview = await previewState();
assert.ok(preview.text.includes('0'), 'the preview must report zero events');
assert.ok(preview.text.includes('DTSTART'), 'the missing DTSTART must be reported');
assert.ok(preview.text.includes('Mars/Olympus'), 'the unknown TZID must be reported');
assert.ok(preview.warning.includes('DTSTART'), 'the failure is repeated in the warning box');
assert.equal(preview.confirmDisabled, true, 'an unusable file cannot be confirmed');
await page.screenshot({ path: path.join(OUT, 'P8-01-ics-invalid-preview.png') });
await closeModal();
assert.equal(await snapshot(), before, 'an invalid import must not touch the document');
assert.equal(
  await page.evaluate(() => window.__hostMessages.filter((m) => m.action === 'save' && m.reason !== 'migration' && m.reason !== 'startup').length),
  0,
  'an invalid import must not schedule a save'
);

// 2. A valid file shows its event count and its unsupported properties.
await page.evaluate((content) => { window.__pick = { ok: true, name: 'google-weekly.ics', content }; }, google);
await page.evaluate(() => window.ShavinApp.importICS());
await page.waitForSelector('#modalRoot .modal-card');
await page.waitForTimeout(200);
preview = await previewState();
assert.ok(preview.text.includes('1'), 'one event is reported');
assert.ok(preview.text.includes('ATTENDEE'), 'ATTENDEE is reported as unsupported');
assert.ok(preview.text.includes('X-GOOGLE-CONFERENCE'), 'the vendor property is reported');
assert.ok(preview.text.includes('SEQUENCE'), 'a property the model cannot store is reported');
assert.ok(preview.text.includes('X-WR-TIMEZONE'), 'calendar-level metadata is reported, not dropped');
assert.equal(preview.confirmDisabled, false, 'a usable file can be confirmed');
await page.screenshot({ path: path.join(OUT, 'P8-01-ics-import-preview.png') });

// 3. Confirming imports exactly the reported subset and keeps the report.
await page.locator('#modalRoot .modal-card .primary-btn').click();
await page.waitForTimeout(600);
const imported = await page.evaluate(() => {
  const event = window.ShavinApp.data.events.find((item) => item.uid === 'google-weekly-1@google.com');
  return event && {
    title: event.title,
    allDay: event.allDay,
    date: event.start.date,
    time: event.start.time,
    tz: event.start.tz,
    duration: event.durationMinutes,
    freq: event.recurrence?.freq,
    reminders: event.reminders,
    exdates: event.exdates,
    unsupported: [...(event.unsupportedProperties || [])].sort()
  };
});
assert.deepEqual(imported, {
  title: 'جلسه هفتگی تیم محصول',
  allDay: false,
  date: '2024-03-25',
  time: '09:00',
  tz: 'Europe/Amsterdam',
  duration: 60,
  freq: 'WEEKLY',
  reminders: [{ minutesBefore: 15, method: 'popup' }],
  exdates: ['2024-04-01T09:00'],
  unsupported: ['ATTENDEE', 'LAST-MODIFIED', 'SEQUENCE', 'TRANSP', 'X-GOOGLE-CONFERENCE']
});
assert.equal(await page.evaluate(() => document.querySelector('#modalRoot .modal-card') === null), true);

// 4. Export writes the supported subset and warns about what it cannot write.
await page.evaluate(() => window.ShavinApp.exportICS());
await page.waitForTimeout(600);
const saved = await page.evaluate(() => window.__saved);
assert.equal(saved.name, 'ShavinCalendar.ics');
assert.match(saved.content, /BEGIN:VCALENDAR/);
assert.match(saved.content, /BEGIN:VTIMEZONE/);
assert.match(saved.content, /DTSTART;TZID=Europe\/Amsterdam:20240325T090000/);
assert.match(saved.content, /SUMMARY:جلسه هفتگی تیم محصول/);
assert.ok(!saved.content.includes('\r\nATTENDEE'), 'an unsupported property is never invented on export');
const toast = await page.evaluate(() => {
  const el = document.getElementById('toast');
  return { text: el?.textContent || '', className: el?.className || '' };
});
assert.ok(toast.text.includes('ATTENDEE'), 'the export toast names the property it could not write');
assert.ok(toast.text.includes('SEQUENCE'), 'every reported property is named');
assert.match(toast.className, /warning/);
await page.screenshot({ path: path.join(OUT, 'P8-01-ics-export-report.png') });

// 5. A clean export keeps the ordinary success message.
await page.evaluate(() => {
  const app = window.ShavinApp;
  app.data.events = app.data.events.filter((event) => event.uid !== 'google-weekly-1@google.com');
  app.data.events.push(window.ShavinCore.normalizeEvent({
    title: 'بدون ویژگی ناشناخته', start: { date: '2026-12-21', time: '09:00', tz: 'Asia/Tehran' }, durationMinutes: 30
  }));
});
await page.evaluate(() => window.ShavinApp.exportICS());
await page.waitForTimeout(600);
const cleanToast = await page.evaluate(() => document.getElementById('toast').textContent);
assert.ok(!cleanToast.includes('ATTENDEE'));
assert.match(cleanToast, /ذخیره|saved/i);

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);
await browser.close();
console.log('iCalendar import preview + export report browser validation OK');
