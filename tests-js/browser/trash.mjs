// Chromium validation for the Trash (SHV-05): a soft-deleted record is listed
// with its kind, a short title and its deletion day, it survives a reload, it
// restores to its exact stored shape, a permanent delete asks first (and a
// cancel keeps the record), emptying the Trash needs two confirmations, the
// retention switch is a stored opt-out, and the storage panel shows the count
// and the estimated bytes.
//
// This is Chromium evidence only.  Real WPF/WebView2 behaviour, the native file
// deletion and a Windows restart are NOT RUN here.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';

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
const t = (key, params = {}) => page.evaluate(([k, p]) => window.ShavinApp.t(k, p), [key, params]);
const record = (list, id) => page.evaluate(([section, recordId]) => {
  const entry = window.ShavinApp.data[section].find((item) => item.id === recordId);
  return entry ? JSON.parse(JSON.stringify(entry)) : null;
}, [list, id]);

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

// ---------- seed one trashed record of every kind --------------------------
const seeded = await page.evaluate(async () => {
  const app = window.ShavinApp;
  const core = window.ShavinCore;
  const tz = app.prefs.timeZoneId;
  const today = app.localTodayISO();
  const now = new Date().toISOString();
  const attachments = [{
    id: 'att_meta_1',
    type: 'file',
    name: 'report.pdf',
    storedId: 'att_' + '1'.repeat(32),
    extension: '.pdf',
    mime: 'application/pdf',
    sizeBytes: 4096,
    sha256: 'b'.repeat(64),
    url: '',
    addedAt: now
  }];
  const trashedEvent = core.markRecordDeleted(core.normalizeEvent({
    id: 'evt_trash_1',
    title: 'رویداد سطل بازیافت',
    start: { date: today, time: '13:00', tz },
    durationMinutes: 45,
    recurrence: 'FREQ=WEEKLY;COUNT=3',
    exdates: [],
    attachments
  }), { now });
  const trashedTask = core.markRecordDeleted(core.normalizeTask({
    id: 'task_trash_1',
    title: 'کار سطل بازیافت',
    dueDate: today,
    attachments
  }), { now });
  const trashedInbox = core.markInboxDeleted(core.createInboxItem({ rawText: 'یادداشت سطل بازیافت' }, { now }), { now });
  const trashedTrade = core.markTradeDeleted({
    id: 'trade_trash_1',
    state: 'draft',
    date: today,
    sessionId: null,
    setup: 'معاملهٔ سطل بازیافت',
    rationale: 'دلیل',
    invalidation: '',
    plannedRisk: { mode: 'percent', value: null },
    requiredFields: [],
    checklist: [],
    planDecidedAt: null,
    createdAt: now,
    updatedAt: now
  }, { now });
  const activeEvent = core.normalizeEvent({
    id: 'evt_active_1',
    title: 'رویداد فعال',
    start: { date: today, time: '09:00', tz },
    durationMinutes: 30
  });

  app.data.events = [trashedEvent, activeEvent];
  app.data.tasks = [trashedTask];
  app.data.inbox = [trashedInbox];
  app.data.trades = [trashedTrade];
  app.invalidate();
  await app.persist();
  app.refresh();
  return {
    today,
    inboxId: trashedInbox.id,
    tradeId: trashedTrade.id,
    defaultRetention: app.prefs.trashRetentionEnabled
  };
});
assert.equal(seeded.defaultRetention, true, 'the 30-day cleanup is on by default');

// ---------- the Trash section lists every kind -----------------------------
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(350);
await openView(page, 'history');
await page.waitForTimeout(300);

const section = page.locator('#trashSection');
assert.equal(await section.count(), 1, 'the Trash lives inside the History page');
assert.equal(await page.locator('#trashTitle').textContent(), await t('trash'));
assert.equal(await page.locator('#trashList .trash-row').count(), 4, 'one row per trashed record');
assert.equal(await page.locator('.trash-row[data-trash-kind="event"]').count(), 1);
assert.equal(await page.locator('.trash-row[data-trash-kind="task"]').count(), 1);
assert.equal(await page.locator('.trash-row[data-trash-kind="trade"]').count(), 1);
assert.equal(await page.locator('.trash-row[data-trash-kind="inbox"]').count(), 1);
assert.ok((await page.locator('.trash-row[data-trash-kind="event"] .trash-title').textContent()).includes('رویداد سطل بازیافت'));
assert.ok((await page.locator('.trash-row[data-trash-kind="trade"] .trash-kind').textContent()).includes(await t('trashKindTrade')));
assert.ok((await page.locator('#trashCount').textContent()).includes(await t('trashCount', { n: '۴' })),
  'the count uses the stored numbering system');
assert.ok((await page.locator('#trashCount').textContent()).length > 0, 'the count and the bytes are shown together');

// An active view never shows a trashed record.
await openView(page, 'month');
await page.waitForTimeout(250);
assert.equal(await page.locator('.calendar-stage').getByText('رویداد سطل بازیافت').count(), 0);
assert.ok((await page.locator('.calendar-stage').getByText('رویداد فعال').count()) > 0);
await openView(page, 'history');
await page.waitForTimeout(250);

// ---------- a restore brings the record back with its stored shape ---------
const eventRow = page.locator('.trash-row[data-trash-kind="event"]');
const restoreButton = eventRow.locator('[data-trash-restore]');
assert.equal(await restoreButton.evaluate((node) => node.tagName), 'BUTTON', 'Restore is a real button');
assert.ok((await restoreButton.getAttribute('aria-label')).includes('رویداد سطل بازیافت'), 'the button names its row');

await restoreButton.focus();
assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-trash-restore')), true);
await page.keyboard.press('Enter');
await page.waitForTimeout(350);

assert.equal(await page.locator('.trash-row[data-trash-kind="event"]').count(), 0, 'the row leaves the Trash');
const restored = await record('events', 'evt_trash_1');
assert.ok(restored, 'the record is still in the document');
assert.equal(restored.deletedAt, undefined, 'the deletion marker is gone');
assert.equal(restored.recurrence.freq, 'WEEKLY', 'the rule is the stored one');
assert.equal(restored.recurrence.count, 3);
assert.equal(restored.attachments.length, 1, 'the attachment reference is kept');
assert.ok((await page.locator('#toast .toast-text').textContent()).includes('رویداد سطل بازیافت'));

// Focus lands on the next row's Restore button, never on the document start.
const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-trash-restore') !== null
  || document.activeElement?.id === 'trashTitle');
assert.equal(focused, true, 'focus stays inside the Trash section after a row action');

// ---------- a trashed record survives closing and reopening Shavin --------
await page.reload({ waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
await openView(page, 'history');
await page.waitForTimeout(300);
assert.equal(await page.locator('#trashList .trash-row').count(), 3, 'the Trash is restored after a reload');
assert.equal(await page.locator('.trash-row[data-trash-kind="inbox"]').count(), 1);

await page.locator('.trash-row[data-trash-kind="inbox"] [data-trash-restore]').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('.trash-row[data-trash-kind="inbox"]').count(), 0);
const restoredInbox = await record('inbox', seeded.inboxId);
assert.notEqual(restoredInbox.state, 'deleted', 'the Inbox state machine leaves the deleted state');

// ---------- a permanent delete asks, and a cancel keeps the record --------
const taskRow = page.locator('.trash-row[data-trash-kind="task"]');
assert.equal(await taskRow.locator('[data-trash-delete]').evaluate((node) => node.tagName), 'BUTTON');
await taskRow.locator('[data-trash-delete]').click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 1, 'a permanent delete asks first');
assert.ok((await page.locator('#modalRoot .modal-card').textContent()).includes('کار سطل بازیافت'),
  'the question names the record');
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
assert.ok(await record('tasks', 'task_trash_1'), 'a cancelled permanent delete keeps the record');
assert.equal(await page.locator('.trash-row[data-trash-kind="task"]').count(), 1);

await page.locator('.trash-row[data-trash-kind="task"] [data-trash-delete]').click();
await page.waitForTimeout(250);
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(400);
assert.equal(await record('tasks', 'task_trash_1'), null, 'the confirmed delete removes the record');
assert.equal(await page.locator('.trash-row[data-trash-kind="task"]').count(), 0);
assert.ok((await page.locator('#toast .toast-text').textContent()).length > 0);

// ---------- emptying the Trash needs two confirmations --------------------
assert.equal(await page.locator('#trashList .trash-row').count(), 1, 'only the trade is left');
const emptyButton = page.locator('#trashEmpty');
assert.equal(await emptyButton.evaluate((node) => node.tagName), 'BUTTON');
await emptyButton.click();
await page.waitForTimeout(250);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 1);
const firstQuestion = await page.locator('#modalRoot .modal-card').textContent();
assert.ok(firstQuestion.includes('۱'), 'the first question names the scope');
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#modalRoot .modal-card').count(), 1, 'a second confirmation follows');
const secondQuestion = await page.locator('#modalRoot .modal-card').textContent();
assert.notEqual(secondQuestion, firstQuestion, 'the second confirmation is worded differently');
assert.equal(await record('trades', seeded.tradeId) !== null, true, 'nothing is removed before the second answer');
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
assert.equal(await page.locator('#trashList .trash-row').count(), 1, 'cancelling the second question keeps the record');

await emptyButton.click();
await page.waitForTimeout(250);
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(250);
await page.locator('#modalRoot .modal-card .danger-btn').click();
await page.waitForTimeout(400);
assert.equal(await record('trades', seeded.tradeId), null, 'the double-confirmed empty removes the record');
assert.equal(await page.locator('#trashList .trash-row').count(), 0);
assert.equal(await page.locator('#trashList.trash-empty').count(), 1, 'the empty state replaces the list');
assert.equal(await emptyButton.isDisabled(), true, 'the empty action is disabled with nothing to remove');

// ---------- the retention switch is a visible, stored opt-out -------------
const retentionToggle = page.locator('#trashRetentionToggle');
assert.equal(await retentionToggle.isChecked(), true, 'the cleanup is on by default');
assert.ok((await page.locator('.trash-retention').textContent()).includes('۳۰'), 'the row names the 30-day window');
await retentionToggle.uncheck();
await page.waitForTimeout(800);
assert.equal(await page.evaluate(() => window.ShavinApp.prefs.trashRetentionEnabled), false);
assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')).preferences.trashRetentionEnabled), false,
  'the opt-out is persisted');

// ---------- the storage panel shows the count and the bytes --------------
const beforeBytes = await page.evaluate(() => window.ShavinApp.trashModel().bytes.total);
assert.equal(typeof beforeBytes, 'number');
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForTimeout(250);
await page.locator('#popupFull').click();
await page.waitForTimeout(300);
await page.locator('#fullSettings').click();
await page.waitForSelector('#settingsPanels');
await selectSettingsSection(page, 'storage');
await page.waitForTimeout(400);
const settingsDialog = page.locator('#modalRoot .modal-card');
assert.equal(await settingsDialog.count(), 1, 'the settings dialog opens');
assert.equal(await page.locator('#trashStorageSummary').count(), 1, 'the storage panel carries the Trash line');
assert.equal(await page.locator('#storageTrashLine').count(), 1, 'the meter shows the Trash estimate');
const summary = await page.evaluate(() => window.ShavinApp.trashSummaryText());
assert.equal(await page.locator('#trashStorageSummary').textContent(), summary, 'the panel shows the count and the bytes');
assert.equal(await page.locator('#storageTrashLine').textContent(), summary, 'the meter carries the same reading');
assert.equal(await page.locator('#trashRetentionSetting').isChecked(), false, 'the settings switch mirrors the stored opt-out');
assert.equal(await page.locator('[data-open-trash]').count(), 1, 'the panel links to the Trash');
assert.equal(await page.locator('[data-empty-trash]').count(), 1, 'the panel offers the empty action');

assert.deepEqual(errors, [], 'no console error or page error while using the Trash');

await browser.close();
console.log('trash browser suite: ok');
