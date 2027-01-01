// Chromium validation for the Inbox (P4-01): a raw capture with no kind, date
// or title is stored and comes back after a reload, the composer keeps a
// half-typed draft, a deletion is a traceable soft delete, a conversion trace is
// rendered, the raw text is never interpreted as HTML, and the rest of the
// document is untouched.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';
import { openView, activeViewName } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1200, height: 800 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

const openInbox = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'inbox');
  await page.waitForTimeout(250);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await openInbox();

// ---------- empty state ----------
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'inbox');
assert.equal(await page.locator('#periodLabel').textContent(), 'صندوق ورودی');
assert.equal(await page.locator('.inbox-empty strong').textContent(), 'صندوق ورودی خالی است');
assert.equal(await page.locator('.inbox-item').count(), 0);
assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl', 'RTL is preserved');
assert.equal(await page.locator('#viewMore').getAttribute('aria-haspopup'), 'menu');
assert.equal(await page.locator('#viewMore').getAttribute('aria-current'), 'true', 'the twin button marks the open supporting view');

// The tab label is localised, not hard-coded in the markup.
assert.equal(await activeViewName(page), 'صندوق ورودی');

// ---------- capture without completing anything ----------
const first = 'ایده‌ی خام: بازطراحی صندوق ورودی 🥖';
await page.fill('#inboxRawText', first);
await page.locator('.inbox-kind-chip[data-kind="task"]').click();
assert.equal(await page.locator('.inbox-kind-chip[data-kind="task"]').getAttribute('aria-pressed'), 'true');
await page.locator('.inbox-composer .primary-btn').click();
await page.waitForTimeout(250);

assert.equal(await page.locator('.inbox-item').count(), 1);
assert.equal(await page.locator('.inbox-item .inbox-text').textContent(), first, 'the raw text is stored verbatim');
assert.match(await page.locator('.inbox-item .inbox-kind').textContent(), /کار/, 'the picked kind is shown');
assert.match(await page.locator('.inbox-item .inbox-kind').textContent(), /پیشنهادی/, 'an unconfirmed kind is labelled as a suggestion');
assert.equal(await page.locator('.inbox-item .inbox-state').textContent(), 'پیش‌نویس');
assert.equal(await page.locator('#inboxRawText').inputValue(), '', 'the composer is cleared after a capture');

// The item really is in the shared document with the documented shape.
const firstStored = await page.evaluate(() => {
  const item = window.ShavinApp.data.inbox[0];
  return {
    id: item.id, rawText: item.rawText, suggestedKind: item.suggestedKind, kind: item.kind,
    state: item.state, createdAt: item.createdAt, convertedTo: item.convertedTo, deletedAt: item.deletedAt,
    schemaVersion: window.ShavinApp.data.schemaVersion
  };
});
assert.match(firstStored.id, /^inbox_/);
assert.equal(firstStored.rawText, first);
assert.equal(firstStored.suggestedKind, 'task');
assert.equal(firstStored.kind, null, 'nothing is confirmed without the user');
assert.equal(firstStored.state, 'draft');
assert.match(firstStored.createdAt, /^\d{4}-\d{2}-\d{2}T/);
assert.equal(firstStored.convertedTo, null);
assert.equal(firstStored.deletedAt, null);
assert.equal(firstStored.schemaVersion, SCHEMA_VERSION, 'the schema version is unchanged');

// ---------- a second capture with no kind at all, added with Enter ----------
const second = 'فقط یک یادداشت ناقص';
await page.fill('#inboxRawText', second);
await page.press('#inboxRawText', 'Enter');
await page.waitForTimeout(250);

assert.equal(await page.locator('.inbox-item').count(), 2);
assert.equal(await page.locator('.inbox-item').first().locator('.inbox-text').textContent(), second, 'newest first');
assert.match(await page.locator('.inbox-item').first().locator('.inbox-kind').textContent(), /نامشخص/, 'no kind is forced');

// ---------- the raw text is never interpreted as HTML ----------
const injection = '<img src=x onerror="window.__inboxInjected=true"><b>متن</b>';
await page.fill('#inboxRawText', injection);
await page.locator('.inbox-composer .primary-btn').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.inbox-item').count(), 3);
assert.equal(await page.locator('.inbox-item .inbox-text').first().textContent(), injection, 'markup stays text');
assert.equal(await page.locator('.inbox-item .inbox-text img, .inbox-item .inbox-text b').count(), 0);
assert.equal(await page.evaluate(() => window.__inboxInjected === true), false, 'no script ran');

// ---------- a half-typed draft survives a reload ----------
const halfTyped = 'نیمه‌کاره: زنگ به دکتر';
await page.fill('#inboxRawText', halfTyped);
await page.waitForTimeout(700);

const before = await page.evaluate(() => JSON.stringify({
  events: window.ShavinApp.data.events,
  tasks: window.ShavinApp.data.tasks,
  notes: window.ShavinApp.data.notes,
  inbox: window.ShavinApp.data.inbox
}));
await page.reload({ waitUntil: 'networkidle' });
await openInbox();

assert.equal(await page.locator('.inbox-item').count(), 3, 'the saved items come back after a reload');
assert.deepEqual(
  await page.locator('.inbox-item .inbox-text').allTextContents(),
  [injection, second, first],
  'order and content are stable across the reload'
);
assert.equal(await page.locator('#inboxRawText').inputValue(), halfTyped, 'the composer keeps the unsubmitted draft');
assert.equal(
  await page.evaluate(() => JSON.stringify({
    events: window.ShavinApp.data.events,
    tasks: window.ShavinApp.data.tasks,
    notes: window.ShavinApp.data.notes,
    inbox: window.ShavinApp.data.inbox
  })),
  before,
  'a reload does not rewrite the stored document'
);

// ---------- deletion is a traceable soft delete ----------
const targetId = await page.evaluate(() => window.ShavinApp.data.inbox.find((item) => item.rawText === 'ایده‌ی خام: بازطراحی صندوق ورودی 🥖').id);
await page.locator(`.inbox-item[data-inbox-id="${targetId}"] .inbox-item-actions .text-btn.danger`).click();
await page.waitForTimeout(200);
assert.equal(await page.locator('#modalRoot .modal-card h3').textContent(), 'حذف مورد صندوق ورودی؟');
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(300);

assert.equal(await page.locator('.inbox-item').count(), 2, 'the deleted item leaves the active list');
const afterDelete = await page.evaluate((id) => {
  const item = window.ShavinApp.data.inbox.find((entry) => entry.id === id);
  return item ? { state: item.state, deletedAt: item.deletedAt, rawText: item.rawText, stillStored: true } : { stillStored: false };
}, targetId);
assert.equal(afterDelete.stillStored, true, 'the record stays in the document');
assert.equal(afterDelete.state, 'deleted');
assert.match(afterDelete.deletedAt, /^\d{4}-\d{2}-\d{2}T/, 'the deletion has a timestamp');
assert.equal(afterDelete.rawText, first, 'the text is kept for the trace');

await page.locator('.inbox-toolbar .text-btn').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('.inbox-item').count(), 3, 'the deleted item can be inspected');
const deletedRow = page.locator(`.inbox-item[data-inbox-id="${targetId}"]`);
assert.equal(await deletedRow.locator('.inbox-state').textContent(), 'حذف‌شده');
assert.match(await deletedRow.locator('.inbox-trace').textContent(), /حذف‌شده در/);
assert.equal(await deletedRow.locator('.inbox-item-actions button').count(), 0, 'a deleted item has no actions');
await page.locator('.inbox-toolbar .text-btn').click();
await page.waitForTimeout(200);

// Cancelling the dialog must not delete: the confirm settles false exactly once.
const keepId = await page.evaluate(() => window.ShavinApp.data.inbox.find((item) => item.rawText === 'فقط یک یادداشت ناقص').id);
await page.locator(`.inbox-item[data-inbox-id="${keepId}"] .inbox-item-actions .text-btn.danger`).click();
await page.waitForTimeout(200);
await page.locator('#modalRoot .modal-card .subtle-btn').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('.inbox-item').count(), 2, 'a cancelled dialog deletes nothing');
assert.equal(
  await page.evaluate((id) => window.ShavinApp.data.inbox.find((item) => item.id === id).state, keepId),
  'draft',
  'the item is still a draft after a cancel'
);

// ---------- a conversion trace is rendered (the conversion action is P4-05) ----------
const convertedId = await page.evaluate(() => {
  const app = window.ShavinApp;
  const index = app.data.inbox.findIndex((item) => item.rawText === 'فقط یک یادداشت ناقص');
  const converted = window.ShavinCore.markInboxConverted(app.data.inbox[index], { type: 'event', id: 'evt_browser_probe' });
  app.data.inbox[index] = converted;
  app.scheduleSave();
  app.refresh();
  return converted.id;
});
await page.waitForTimeout(300);
const convertedRow = page.locator(`.inbox-item[data-inbox-id="${convertedId}"]`);
assert.equal(await convertedRow.locator('.inbox-state').textContent(), 'تبدیل‌شده');
assert.match(await convertedRow.locator('.inbox-trace').textContent(), /تبدیل شد به رویداد/);
assert.equal(
  await page.evaluate((id) => window.ShavinApp.data.inbox.find((item) => item.id === id).convertedTo.id, convertedId),
  'evt_browser_probe',
  'the trace keeps the target id, not a copy of the created record'
);

// ---------- layout and data safety ----------
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'full');
const overflow = await page.evaluate(() => {
  const view = document.querySelector('.inbox-view');
  return { scrollWidth: view.scrollWidth, clientWidth: view.clientWidth };
});
assert.ok(overflow.scrollWidth <= overflow.clientWidth + 1, `the inbox does not overflow horizontally (${overflow.scrollWidth}/${overflow.clientWidth})`);
const counts = await page.evaluate(() => window.ShavinCore.inboxCounts(window.ShavinApp.data.inbox));
assert.deepEqual(counts, { total: 3, draft: 1, open: 0, converted: 1, deleted: 1, active: 2 });
assert.equal(await page.evaluate(() => window.ShavinApp.data.events.length), 0, 'no event was created');
assert.equal(await page.evaluate(() => window.ShavinApp.data.tasks.length), 0, 'no task was created');
assert.deepEqual(await page.evaluate(() => Object.keys(window.ShavinApp.data.notes)), [], 'no note was created');

await page.screenshot({ path: path.join(OUT, '17-inbox-fa-dark.png'), fullPage: false });

assert.deepEqual(errors, [], `no console or page errors: ${errors.join(' | ')}`);
await browser.close();
console.log('inbox browser OK; screenshots: 1');
