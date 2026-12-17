// Chromium validation for attachments (P4-06 / CAP-06 / DAT-09).
//
// The native picker cannot run here, so the host is mocked: the test proves the
// UI contract around it — a stored file is a reference with metadata, a missing
// copy is shown as recoverable, removing an attachment only drops the reference,
// a link is never rendered as markup, and the saved document keeps schema v3.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const MISSING_ID = `att_${'0'.repeat(32)}`;
const GOOD_ID = `att_${'1'.repeat(32)}`;
const NEW_ID = `att_${'a'.repeat(32)}`;
const SHA = 'b'.repeat(64);

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1200, height: 900 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.addInitScript(({ missingId, goodId, newId, sha }) => {
  localStorage.clear();
  window.__saved = [];
  window.__attachmentStatusCalls = [];
  const fileEntry = (id, storedId, name, sizeBytes, extension) => ({
    id, type: 'file', name, storedId, extension, mime: 'application/pdf',
    sizeBytes, sha256: sha, url: null, addedAt: '2026-12-15T10:00:00.000Z'
  });
  window.__mockData = {
    schemaVersion: 3,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali', timeZoneId: 'Asia/Tehran' },
    notes: {},
    events: [{
      id: 'evt_attach', uid: 'evt_attach@shavin.calendar', title: 'رویداد با پیوست',
      allDay: false, start: { date: '2026-12-16', time: '10:00', tz: 'Asia/Tehran' },
      durationMinutes: 60, reminders: [], recurrence: null, exdates: [], rdates: [], overrides: [],
      category: null, priority: 'normal', status: 'confirmed', description: '', location: '', url: '',
      attachments: [
        fileEntry('att_missing', missingId, 'گم‌شده.pdf', 4096, '.pdf'),
        {
          id: 'att_link', type: 'link', name: 'سند بیرونی', storedId: null, extension: '',
          mime: '', sizeBytes: 0, sha256: null, url: 'https://example.com/doc',
          addedAt: '2026-12-15T10:00:00.000Z'
        }
      ]
    }],
    tasks: [{
      id: 'task_attach', title: 'کار با پیوست', status: 'todo', done: false, completedAt: null,
      dueDate: '2026-12-16', dueTime: null, priority: 'normal', category: null, estimateMinutes: null,
      nextAction: '', links: [], reminderMinutes: null, createdAt: '2026-12-15T10:00:00.000Z',
      updatedAt: '2026-12-15T10:00:00.000Z',
      attachments: [fileEntry('att_good', goodId, 'نمودار.png', 2048, '.png')]
    }],
    inbox: [{
      id: 'inbox_attach', rawText: 'ثبت خام با پیوست', suggestedKind: 'note', kind: null,
      state: 'draft', createdAt: '2026-12-16T08:00:00.000Z', updatedAt: '2026-12-16T08:00:00.000Z',
      convertedTo: null, deletedAt: null, attachments: []
    }],
    meta: {}
  };
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(window.__mockData, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'save':
            window.__saved.push(JSON.parse(JSON.stringify(message.data)));
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true, info: 'mock-saved' });
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'attachFile':
            host.hostEvent({
              requestId: message.requestId,
              ok: true,
              attachment: {
                storedId: newId, name: 'photo.png', extension: '.png',
                mime: 'image/png', sizeBytes: 2048, sha256: sha
              }
            });
            break;
          case 'attachmentStatus':
            window.__attachmentStatusCalls.push(JSON.parse(JSON.stringify(message)));
            host.hostEvent({
              requestId: message.requestId,
              ok: true,
              statuses: (message.items || []).map((item) => ({
                storedId: item.storedId,
                state: item.storedId === missingId ? 'missing' : 'ok'
              }))
            });
            break;
          case 'openAttachment':
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'uiState':
          case 'theme':
          case 'dockSize':
          case 'dockSnap':
            break;
          default:
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
}, { missingId: MISSING_ID, goodId: GOOD_ID, newId: NEW_ID, sha: SHA });

const waitForApp = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};

// The app also saves once on startup, so each assertion waits for a save that
// happened after the action under test instead of reading the last document.
const savedCount = () => page.evaluate(() => window.__saved.length);

const waitForNewSave = async (count) => {
  await page.waitForFunction((previous) => window.__saved.length > previous, count);
  return page.evaluate(() => {
    const documents = window.__saved;
    return documents[documents.length - 1];
  });
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await waitForApp();
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(250);

// ---------- event editor: metadata rows and a recoverable missing file ----------
await page.evaluate(() => window.ShavinApp.openEvent(window.ShavinApp.data.events[0]));
await page.waitForSelector('.modal-card .attachment-section');
await page.waitForTimeout(250);

assert.equal(await page.locator('.attachment-item').count(), 2, 'both stored attachments are listed');
const missingRow = page.locator('.attachment-item.state-missing');
assert.equal(await missingRow.count(), 1, 'a missing copy is marked, not hidden');
assert.match(await missingRow.locator('.attachment-status').textContent(), /یافت نشد/);
assert.equal(await missingRow.locator('.attachment-reattach').count(), 1, 'the missing copy offers a re-pick');
assert.equal(await missingRow.locator('.attachment-open').count(), 1, 'a stored file can be opened through the host');

const linkRow = page.locator('.attachment-item.kind-link');
assert.equal(await linkRow.count(), 1);
assert.equal(await linkRow.locator('.attachment-url').textContent(), 'https://example.com/doc');
assert.equal(await linkRow.locator('.attachment-open').count(), 0, 'a link is metadata, not an open action');
assert.equal(await linkRow.locator('.attachment-reattach').count(), 0);
assert.equal(await page.locator('.attachment-toolbar .attachment-count').textContent(), '۲ پیوست');

// The status question carries no path, only the store id and the metadata.
const statusCall = await page.evaluate(() => window.__attachmentStatusCalls[0]);
assert.ok(statusCall, 'the section asks the host about the stored files');
// Only stored files are asked about; a link has no store id to check.
assert.deepEqual(statusCall.items.map((item) => item.storedId), [MISSING_ID]);
assert.equal(JSON.stringify(statusCall).includes('/'), false, 'no path is sent to the host');

await page.locator('.attachment-section').scrollIntoViewIfNeeded();
await page.waitForTimeout(150);
await page.screenshot({ path: path.join(OUT, 'attachments-editor.png') });

// ---------- removing an attachment drops the reference only ----------
await linkRow.locator('.attachment-remove').click();
await page.waitForTimeout(120);
assert.equal(await page.locator('.attachment-item').count(), 1);
assert.equal(await page.locator('.attachment-item.kind-link').count(), 0);
const beforeRemove = await savedCount();
await page.locator('.modal-card .modal-actions .primary-btn').click();
const afterRemove = (await waitForNewSave(beforeRemove)).events.find((event) => event.id === 'evt_attach');
assert.equal(afterRemove.attachments.length, 1, 'the removed reference is gone');
assert.equal(afterRemove.attachments[0].storedId, MISSING_ID, 'the untouched file reference is preserved');
assert.equal(afterRemove.attachments[0].name, 'گم‌شده.pdf');

// ---------- a link is validated and rendered as text ----------
await page.evaluate(() => window.ShavinApp.openEvent(window.ShavinApp.data.events[0]));
await page.waitForSelector('.attachment-add-link');
assert.equal(await page.locator('.attachment-link-form.hidden').count(), 1, 'the link form starts closed');
await page.locator('.attachment-add-link').click();
assert.equal(await page.locator('.attachment-link-form.hidden').count(), 0, 'the link form opens in place');
await page.locator('.attachment-link-form input[type="url"]').fill('javascript:alert(1)');
await page.locator('.attachment-link-actions .primary-btn').click();
await page.waitForTimeout(80);
assert.match(await page.locator('.attachment-error').textContent(), /معتبر نیست/);
assert.equal(await page.locator('.attachment-item').count(), 1, 'an unsafe scheme adds nothing');

const injected = '<img src=x onerror=alert(1)>';
await page.locator('.attachment-link-form input[type="url"]').fill('https://example.com/second');
await page.locator('.attachment-link-form input[type="text"]').fill(injected);
await page.locator('.attachment-link-actions .primary-btn').click();
await page.waitForTimeout(120);
const addedLink = page.locator('.attachment-item.kind-link');
assert.equal(await addedLink.count(), 1);
assert.equal(await addedLink.locator('.attachment-name').textContent(), injected, 'the name is shown verbatim');
assert.equal(await addedLink.locator('img').count(), 0, 'the name is text, never markup');
assert.equal(await page.locator('.attachment-error:not(.hidden)').count(), 0, 'the form error is cleared');

// ---------- a picked file becomes a reference with size and hash ----------
await page.locator('.attachment-add-file').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.attachment-item.kind-image').count(), 1);
assert.match(await page.locator('.attachment-item.kind-image .attachment-meta').textContent(), /تصویر/);
assert.match(await page.locator('.attachment-item.kind-image .attachment-meta').textContent(), /2 KB/);
assert.equal(await page.locator('.attachment-toolbar .attachment-count').textContent(), '۳ پیوست');

const beforeAdd = await savedCount();
await page.locator('.modal-card .modal-actions .primary-btn').click();
const afterAdd = (await waitForNewSave(beforeAdd)).events.find((event) => event.id === 'evt_attach');
assert.equal(afterAdd.attachments.length, 3);
const stored = afterAdd.attachments.find((entry) => entry.storedId === NEW_ID);
assert.ok(stored, 'the picked file is saved as a store reference');
assert.equal(stored.sha256, SHA);
assert.equal(stored.sizeBytes, 2048);
assert.equal(stored.name, 'photo.png');
assert.equal(afterAdd.attachments.filter((entry) => entry.type === 'link').length, 1);

// ---------- task editor reuses the same section ----------
await page.evaluate(() => window.ShavinApp.openTask(window.ShavinApp.data.tasks[0]));
await page.waitForSelector('.modal-card .attachment-section');
await page.waitForTimeout(200);
assert.equal(await page.locator('.attachment-item.state-ok').count(), 1);
assert.equal(await page.locator('.attachment-item .attachment-status').count(), 0, 'an intact file shows no warning');
await page.locator('.modal-card .modal-actions .subtle-btn').click();

// ---------- inbox: its own attachment dialog ----------
await page.evaluate(() => window.ShavinApp.setView('inbox'));
await page.waitForTimeout(250);
assert.equal(await page.locator('.inbox-item').count(), 1);
assert.equal(await page.locator('.inbox-item .inbox-attach').count(), 1, 'an inbox row offers attachments');

const beforeInbox = await savedCount();
await page.locator('.inbox-item .inbox-attach').click();
await page.waitForSelector('.modal-card .attachment-section');
assert.match(await page.locator('.modal-card .attachment-source').textContent(), /ثبت خام با پیوست/);
await page.locator('.modal-card .attachment-add-link').click();
await page.locator('.modal-card .attachment-link-form input[type="url"]').fill('https://example.com/inbox');
await page.locator('.modal-card .attachment-link-actions .primary-btn').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.modal-card .attachment-item').count(), 1);
await page.locator('.modal-card .modal-actions .subtle-btn').click();
await page.waitForTimeout(200);

assert.equal(await page.locator('.inbox-item .attachment-chip').count(), 1, 'the chip is rendered on the row');
assert.match(await page.locator('.inbox-item .attachment-chip').textContent(), /example\.com/);

const lastDocument = await waitForNewSave(beforeInbox);
assert.equal(lastDocument.schemaVersion, SCHEMA_VERSION, 'attachments never change the schema version');
assert.equal(lastDocument.inbox[0].attachments.length, 1);
assert.equal(lastDocument.inbox[0].attachments[0].url, 'https://example.com/inbox');
assert.equal(lastDocument.inbox[0].rawText, 'ثبت خام با پیوست', 'the raw capture is untouched');

await page.screenshot({ path: path.join(OUT, 'attachments-inbox.png') });

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);

await browser.close();
console.log('attachments browser OK; screenshots: 2');
