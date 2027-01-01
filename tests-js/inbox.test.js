// Inbox contract (P4-01): every item keeps a stable id, the raw text, a
// suggested and a confirmed kind, a timestamp and a state; an incomplete draft
// is stored without being forced to completion; conversion and deletion leave a
// trace.  Storage stays additive: a v3 document without an inbox keeps loading,
// the inbox needs no migration step of its own (P8-02 later raised the version for all of them).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  INBOX_KINDS, INBOX_STATES, INBOX_RAW_TEXT_MAX, INBOX_MAX_ITEMS, INBOX_DEFAULT_KIND,
  INBOX_KIND_KEYS, INBOX_STATE_KEYS, INBOX_CONVERSION_KEYS,
  normalizeInboxItem, createInboxItem, confirmInboxKind, markInboxConverted, markInboxDeleted,
  activeInboxItems, sortedInboxItems, inboxCounts,
  inboxEffectiveKind, isInboxItemConfirmed, inboxKindLabelKey, inboxStateLabelKey
} from '../src/ShavinCalendar.App/Web/js/core/inbox.js';
import {
  SCHEMA_VERSION, createDefaultData, upgradeData, validateData, serializeData,
  parseDataJson, importDocument, mergeEvents
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { normalizeEvent } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { ALL_VIEWS, isPrimary, viewForShortcut } from '../src/ShavinCalendar.App/Web/js/core/view-nav.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const FIXTURE_DIR = path.join(ROOT, 'tests-js', 'fixtures', 'inbox');
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));
const NOW = '2026-12-16T09:00:00.000Z';

test('a capture keeps a stable id, raw text, suggested kind, timestamp and draft state', () => {
  const item = createInboxItem({ rawText: '  زنگ به دکتر  ', kind: 'idea' }, { now: NOW });

  assert.match(item.id, /^inbox_/);
  assert.equal(item.rawText, 'زنگ به دکتر', 'only the surrounding whitespace is dropped');
  assert.equal(item.suggestedKind, 'idea');
  assert.equal(item.kind, null, 'nothing is confirmed without the user');
  assert.equal(item.state, 'draft');
  assert.equal(item.createdAt, NOW);
  assert.equal(item.updatedAt, NOW);
  assert.equal(item.convertedTo, null);
  assert.equal(item.deletedAt, null);

  // The id survives normalisation, so a reload cannot break a reference.
  const reloaded = normalizeInboxItem(item, { now: '2026-12-17T00:00:00.000Z' });
  assert.equal(reloaded.id, item.id);
  assert.equal(reloaded.rawText, item.rawText);
  assert.equal(reloaded.state, 'draft');
});

test('an item without a kind defaults to "unsure" and keeps that choice through storage', () => {
  const item = createInboxItem({ rawText: 'فقط یک فکر خام' }, { now: NOW });
  assert.equal(item.suggestedKind, INBOX_DEFAULT_KIND);
  assert.equal(isInboxItemConfirmed(item), false);
  assert.equal(inboxEffectiveKind(item), INBOX_DEFAULT_KIND);
  assert.deepEqual(INBOX_KINDS, ['idea', 'note', 'task', 'event', 'unsure']);
  assert.deepEqual(INBOX_STATES, ['draft', 'open', 'converted', 'deleted']);
});

test('an empty capture is refused and nothing is invented', () => {
  assert.throws(() => createInboxItem({ rawText: '   ' }, { now: NOW }), /empty/);
  assert.throws(() => createInboxItem({}, { now: NOW }), /empty/);
});

test('Persian, ZWNJ, Arabic digits and emoji survive a full save/load round-trip', () => {
  const rawText = 'سلام دنیا؛ نان\u200cو\u200cپنیر 🥖 ۱۲۳\nخط دوم — ایده‌ی خام';
  const data = createDefaultData();
  data.inbox = [createInboxItem({ rawText, kind: 'note' }, { now: NOW })];

  const saved = serializeData(data);
  const restored = parseDataJson(saved);
  assert.equal(restored.inbox.length, 1);
  assert.equal(restored.inbox[0].rawText, rawText, 'the raw text is byte-identical after the round-trip');
  assert.equal(Buffer.from(restored.inbox[0].rawText, 'utf8').equals(Buffer.from(rawText, 'utf8')), true);
  assert.equal(restored.inbox[0].id, data.inbox[0].id);
  assert.equal(validateData(restored).ok, true);
});

test('an incomplete draft is saved and restored without any completion step', () => {
  const data = createDefaultData();
  data.inbox = [createInboxItem({ rawText: 'ناقص: بدون نوع و بدون تاریخ' }, { now: NOW })];

  const first = parseDataJson(serializeData(data));
  assert.deepEqual(first.inbox[0], data.inbox[0], 'every field is preserved');

  // A second pass is idempotent: normalisation cannot drift the record.
  const second = parseDataJson(serializeData(first));
  assert.deepEqual(second.inbox[0], first.inbox[0]);
  assert.equal(second.inbox[0].state, 'draft');
});

test('the composer buffer is a validated preference and cannot hold an oversized draft', () => {
  const data = createDefaultData();
  assert.equal(data.preferences.inboxDraftText, '', 'the buffer defaults to empty');
  const restored = upgradeData({ ...data, preferences: { ...data.preferences, inboxDraftText: 'یادداشت نیمه‌کاره' } });
  assert.equal(restored.preferences.inboxDraftText, 'یادداشت نیمه‌کاره');

  const tooLong = upgradeData({
    ...data,
    preferences: { ...data.preferences, inboxDraftText: 'x'.repeat(INBOX_RAW_TEXT_MAX + 1) }
  });
  assert.equal(tooLong.preferences.inboxDraftText, '', 'an unusable buffer falls back to the default');
  assert.deepEqual(tooLong.meta.preferenceIssues.invalid, ['inboxDraftText']);
});

test('a v3 document written before the inbox existed still loads unchanged', () => {
  const before = fixture('v3-without-inbox.json');
  const upgraded = upgradeData(clone(before));

  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION, 'the document claims the current contract');
  assert.equal(SCHEMA_VERSION, 5, 'SHV-07 bumped the document to the sharded contract');
  assert.deepEqual(upgraded.inbox, [], 'the missing section becomes an empty list');
  assert.deepEqual(upgraded.events.map((event) => event.id), ['evt-fixture-1', 'evt-fixture-2']);
  assert.deepEqual(upgraded.tasks.map((task) => task.id), ['task-fixture-1']);
  assert.equal(upgraded.notes['2026-12-13'], 'یادداشت نمونه');
  assert.equal(upgraded.meta.migratedFrom, undefined, 'no migration ran');
  assert.equal(upgraded.meta.invalidInboxItems, undefined);
  assert.equal(validateData(upgraded).ok, true);
  assert.doesNotThrow(() => serializeData(upgraded));
});

test('damaged inbox entries are quarantined per item while the rest of the document survives', () => {
  const upgraded = upgradeData(fixture('v3-damaged-inbox.json'));

  assert.equal(upgraded.events.length, 1, 'events are untouched');
  assert.equal(upgraded.notes['2026-12-13'], 'یادداشت نمونه');
  assert.equal(upgraded.inbox.length, 7, 'every object entry is kept');
  assert.equal(upgraded.meta.invalidInboxItems.length, 1, 'the string entry is quarantined, not deleted');
  assert.equal(upgraded.meta.invalidInboxItems[0].raw, 'فقط یک رشته، نه یک آیتم');
  assert.match(upgraded.meta.invalidInboxItems[0].reason, /object/);

  const byText = new Map(upgraded.inbox.map((item) => [item.rawText, item]));
  const draft = byText.get('ایده: بازطراحی صندوق ورودی');
  assert.equal(draft.id, 'inbox-fixture-1', 'the first id is stable');
  assert.equal(draft.state, 'draft');
  assert.equal(draft.kind, null);

  const confirmed = byText.get('خرید نان\u200cو\u200cپنیر 🥖');
  assert.equal(confirmed.state, 'open');
  assert.equal(confirmed.kind, 'task');
  assert.equal(isInboxItemConfirmed(confirmed), true);

  const duplicate = byText.get('مورد دوم با شناسه تکراری');
  assert.notEqual(duplicate.id, 'inbox-fixture-1', 'a duplicate id is replaced');
  assert.match(duplicate.id, /^inbox_/);

  const lostTarget = byText.get('تبدیل‌شده بدون مقصد');
  assert.equal(lostTarget.state, 'open', 'a converted state without a target is not a fake trace');
  assert.equal(lostTarget.convertedTo, null);

  const deleted = byText.get('مورد حذف‌شده');
  assert.equal(deleted.state, 'deleted');
  assert.equal(deleted.deletedAt, '2026-12-14T12:30:00.000Z');

  const unknownState = byText.get('وضعیت ناشناخته');
  assert.equal(unknownState.state, 'draft');
  assert.equal(unknownState.suggestedKind, INBOX_DEFAULT_KIND);

  const badTarget = byText.get('مقصد نامعتبر');
  assert.equal(badTarget.state, 'draft');
  assert.equal(badTarget.convertedTo, null);

  assert.equal(validateData(upgraded).ok, true);
  assert.doesNotThrow(() => serializeData(upgraded));
});

test('an oversized capture is quarantined with its raw text instead of being truncated', () => {
  const long = 'ی'.repeat(INBOX_RAW_TEXT_MAX + 1);
  const upgraded = upgradeData({ ...createDefaultData(), inbox: [{ rawText: long }] });

  assert.deepEqual(upgraded.inbox, []);
  assert.equal(upgraded.meta.invalidInboxItems.length, 1);
  assert.equal(upgraded.meta.invalidInboxItems[0].raw.rawText, long, 'the raw record is kept for recovery');
  assert.match(upgraded.meta.invalidInboxItems[0].reason, /too long/);
});

test('the item cap keeps the document bounded and reports what it moved aside', () => {
  const items = Array.from({ length: INBOX_MAX_ITEMS + 2 }, (_, index) => createInboxItem(
    { rawText: `مورد ${index + 1}` },
    { now: new Date(Date.UTC(2026, 11, 16, 9, 0, index)).toISOString() }
  ));
  const upgraded = upgradeData({ ...createDefaultData(), inbox: items });

  assert.equal(upgraded.inbox.length, INBOX_MAX_ITEMS);
  assert.equal(upgraded.meta.invalidInboxItems.length, 2);
  assert.ok(upgraded.meta.invalidInboxItems.every((entry) => entry.reason === 'inbox-over-limit'));
});

test('confirming a kind opens the item and keeps the suggestion as history', () => {
  const draft = createInboxItem({ rawText: 'خرید کتاب', kind: 'task' }, { now: NOW });
  const confirmed = confirmInboxKind(draft, 'event', { now: '2026-12-16T10:00:00.000Z' });

  assert.equal(confirmed.kind, 'event');
  assert.equal(confirmed.suggestedKind, 'task', 'the suggestion is not rewritten');
  assert.equal(confirmed.state, 'open');
  assert.equal(confirmed.id, draft.id);
  assert.equal(confirmed.updatedAt, '2026-12-16T10:00:00.000Z');
  assert.equal(inboxEffectiveKind(confirmed), 'event');
  assert.equal(confirmed.rawText, draft.rawText);
  assert.throws(() => confirmInboxKind(draft, 'nonsense'), /Unknown inbox kind/);
});

test('conversion records the target instead of copying the record', () => {
  const draft = createInboxItem({ rawText: 'جلسه با تیم', kind: 'event' }, { now: NOW });
  const converted = markInboxConverted(draft, { type: 'event', id: 'evt_123' }, { now: '2026-12-16T11:00:00.000Z' });

  assert.equal(converted.state, 'converted');
  assert.deepEqual(converted.convertedTo, { type: 'event', id: 'evt_123', at: '2026-12-16T11:00:00.000Z' });
  assert.equal(converted.rawText, draft.rawText, 'the source text stays readable');
  assert.equal('event' in converted, false, 'no copy of the created event lives in the inbox');
  assert.throws(() => markInboxConverted(draft, { type: 'memo', id: 'x' }), /conversion type/);
  assert.throws(() => markInboxConverted(draft, { type: 'task', id: '   ' }), /target id/);

  // A terminal item cannot be re-opened or converted twice.
  assert.throws(() => confirmInboxKind(converted, 'task'), /not editable/);
  assert.throws(() => markInboxConverted(converted, { type: 'task', id: 't1' }), /not editable/);
});

test('deletion is a soft delete with a timestamp and keeps the conversion trace', () => {
  const converted = markInboxConverted(
    createInboxItem({ rawText: 'تماس با مشتری', kind: 'task' }, { now: NOW }),
    { type: 'task', id: 'task_9' },
    { now: '2026-12-16T11:00:00.000Z' }
  );
  const deleted = markInboxDeleted(converted, { now: '2026-12-16T12:00:00.000Z' });

  assert.equal(deleted.state, 'deleted');
  assert.equal(deleted.deletedAt, '2026-12-16T12:00:00.000Z');
  assert.deepEqual(deleted.convertedTo, converted.convertedTo, 'the conversion trace survives the deletion');
  assert.equal(deleted.id, converted.id);

  // Deleting twice is idempotent and does not move the timestamp.
  const again = markInboxDeleted(deleted, { now: '2026-12-16T13:00:00.000Z' });
  assert.deepEqual(again, deleted);
});

test('active items exclude deleted ones and the order is newest first and stable', () => {
  const older = createInboxItem({ rawText: 'قدیمی' }, { now: '2026-12-16T08:00:00.000Z' });
  const newer = createInboxItem({ rawText: 'جدید' }, { now: '2026-12-16T09:00:00.000Z' });
  const removed = markInboxDeleted(
    createInboxItem({ rawText: 'حذف‌شده' }, { now: '2026-12-16T08:30:00.000Z' }),
    { now: '2026-12-16T08:45:00.000Z' }
  );
  const items = [older, newer, removed];

  assert.deepEqual(activeInboxItems(items).map((item) => item.rawText), ['قدیمی', 'جدید']);
  assert.deepEqual(sortedInboxItems(items).map((item) => item.rawText), ['جدید', 'قدیمی']);
  assert.deepEqual(sortedInboxItems(items, { includeDeleted: true }).map((item) => item.rawText), ['جدید', 'حذف‌شده', 'قدیمی']);

  const counts = inboxCounts(items);
  assert.equal(counts.total, 3);
  assert.equal(counts.active, 2);
  assert.equal(counts.draft, 2);
  assert.equal(counts.deleted, 1);
  assert.deepEqual(inboxCounts([]), { total: 0, draft: 0, open: 0, converted: 0, deleted: 0, active: 0 });
});

test('the document validator rejects a non-array inbox', () => {
  const data = createDefaultData();
  assert.equal(validateData(data).ok, true);
  const broken = { ...data, inbox: 'nope' };
  const result = validateData(broken);
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('inbox'));
});

test('an import merges inbox items by id without duplicating or rewriting them', () => {
  const target = createDefaultData();
  const kept = createInboxItem({ rawText: 'محلی', kind: 'idea' }, { now: NOW });
  target.inbox = [kept];

  const incoming = createDefaultData();
  const shared = createInboxItem({ rawText: 'مشترک', kind: 'note' }, { now: NOW });
  const fresh = createInboxItem({ rawText: 'از فایل', kind: 'task' }, { now: NOW });
  incoming.inbox = [clone(shared), clone(fresh)];

  const first = mergeEvents(target, incoming);
  assert.equal(first.added, 0, 'the event counter is unchanged by inbox items');
  assert.deepEqual(target.inbox.map((item) => item.rawText).sort(), ['از فایل', 'محلی', 'مشترک']);

  mergeEvents(target, incoming);
  assert.equal(target.inbox.length, 3, 'a second import does not duplicate');
  assert.deepEqual(target.inbox.find((item) => item.id === kept.id), kept, 'an existing item is never rewritten');
  assert.equal(validateData(target).ok, true);

  // A damaged incoming entry is quarantined, not silently dropped.
  mergeEvents(target, { ...createDefaultData(), inbox: ['not-an-item'] });
  assert.equal(target.inbox.length, 3);
  assert.equal(target.meta.invalidInboxItems.length, 1);
  assert.equal(target.meta.invalidInboxItems[0].raw, 'not-an-item');
});

test('the exported document carries the inbox and the import restores it', () => {
  const data = createDefaultData();
  data.events = [normalizeEvent({ title: 'رویداد', start: { date: '2026-12-16', time: '09:00', tz: 'Asia/Tehran' } })];
  data.inbox = [createInboxItem({ rawText: 'ایده برای بعد', kind: 'idea' }, { now: NOW })];

  const exported = JSON.stringify({ format: 'shavin-calendar', data }, null, 2);
  const { data: imported } = importDocument(exported);
  assert.equal(imported.inbox.length, 1);
  assert.equal(imported.inbox[0].rawText, 'ایده برای بعد');
  assert.equal(imported.inbox[0].id, data.inbox[0].id);
  assert.equal(imported.events.length, 1, 'events still import');
});

test('every kind and state has a Persian and an English label', () => {
  const i18nJs = read('src/ShavinCalendar.App/Web/js/core/i18n.js');
  for (const key of [...Object.values(INBOX_KIND_KEYS), ...Object.values(INBOX_STATE_KEYS), ...Object.values(INBOX_CONVERSION_KEYS)]) {
    assert.equal((i18nJs.match(new RegExp(`\\n    ${key}: `, 'g')) || []).length, 2, `${key} must exist in fa and en`);
  }
  assert.equal(inboxKindLabelKey('idea'), 'inboxKindIdea');
  assert.equal(inboxKindLabelKey('nonsense'), 'inboxKindUnsure');
  assert.equal(inboxStateLabelKey('deleted'), 'inboxStateDeleted');
});

test('the inbox view is reachable from the full surface and the model stays pure', () => {
  const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
  const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  const viewsJs = read('src/ShavinCalendar.App/Web/js/ui/views.js');
  const coreJs = read('src/ShavinCalendar.App/Web/js/core/inbox.js');

  // ADR-019: the supporting pages left the flat tab strip for the twin
  // button's grouped menu, and setView still accepts every modelled view.
  assert.ok(ALL_VIEWS.includes('inbox'), 'the model still declares the page');
  assert.equal(isPrimary('inbox'), false, 'the page is a supporting view, never a tab');
  assert.match(indexHtml, /id="viewMenu"/, 'the grouped menu holds the supporting pages');
  assert.match(appJs, /ALL_VIEWS\.includes\(mode\)/, 'setView accepts the mode');
  assert.match(appJs, /this\.viewMode === 'inbox'\) content = renderInbox\(this\)/);
  assert.match(appJs, /addInboxItem\(\)/);
  assert.match(appJs, /confirmDeleteInboxItem\(id\)/);
  assert.match(viewsJs, /export function renderInbox\(state\)/);

  // No unsafe HTML, no network and no storage access from the pure model.
  assert.doesNotMatch(coreJs, /innerHTML|outerHTML|document\.write|eval\(/);
  assert.doesNotMatch(coreJs, /fetch\(|XMLHttpRequest|localStorage|persist\(/);
  assert.doesNotMatch(coreJs, /from '\.\/storage\.js'/, 'the model must not depend on the document layer');
  assert.doesNotMatch(viewsJs, /innerHTML|outerHTML|document\.write|eval\(/);
});
