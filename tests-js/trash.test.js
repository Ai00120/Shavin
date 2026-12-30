// SHV-05 — Trash management, restore, permanent delete and 30-day retention.
//
// The Trash is a derived view over the same schema-v4 document, so every rule
// that matters is a pure decision and is tested here without a browser: what
// the view lists, what a restore keeps, what a permanent delete may remove
// (records only when they are trashed, attachment files only when they are
// proven unreferenced) and which records the date-controlled cleanup takes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTrashModel, planTrashRestore, planTrashPurge, planTrashRetention,
  trashRetentionCutoff, trashDeletedAt, attachmentReferences, referenceIntegrity,
  TRASH_RETENTION_DAYS, TRASH_TITLE_MAX
} from '../src/ShavinCalendar.App/Web/js/core/trash.js';
import {
  normalizeEvent, normalizeTask, markRecordDeleted, isTaskOpen, isRecordDeleted
} from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { createInboxItem, markInboxDeleted, restoreInboxItem, activeInboxItems } from '../src/ShavinCalendar.App/Web/js/core/inbox.js';
import { createTradeEntry, markTradeDeleted, tradeEntries } from '../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import { createDefaultData, serializeData, parseDataJson, SCHEMA_VERSION } from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { expandOccurrences } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const NOW = '2026-03-01T12:00:00.000Z';
const TZ = 'Asia/Tehran';

function attachment(id, storedId, extra = {}) {
  return {
    id,
    type: 'file',
    name: `file-${id}.pdf`,
    storedId,
    extension: '.pdf',
    mime: 'application/pdf',
    sizeBytes: 2048,
    sha256: 'a'.repeat(64),
    url: '',
    addedAt: NOW,
    ...extra
  };
}

function event(overrides = {}) {
  return normalizeEvent({
    id: 'evt_1',
    title: 'جلسهٔ تیم',
    start: { date: '2026-02-20', time: '09:00', tz: TZ },
    durationMinutes: 60,
    description: 'بررسی هفتگی',
    ...overrides
  }, { now: NOW, defaultTimeZone: TZ });
}

function task(overrides = {}) {
  return normalizeTask({ id: 'task_1', title: 'گزارش', dueDate: '2026-02-21', ...overrides }, { now: NOW });
}

function inbox(text = 'یادداشت خام', overrides = {}) {
  return { ...createInboxItem({ rawText: text }, { now: NOW }), ...overrides };
}

function trade(overrides = {}) {
  return createTradeEntry({ date: '2026-02-19', setup: 'ستاپ تست', rationale: 'دلیل ورود', ...overrides }, { now: NOW });
}

function documentWith(parts = {}) {
  const data = createDefaultData();
  return { ...data, ...parts };
}

// ---- the view model -------------------------------------------------------

test('the Trash lists a deleted record of every kind and keeps active records out', () => {
  const data = documentWith({
    events: [event(), markRecordDeleted(event({ id: 'evt_deleted', title: 'حذف‌شده' }), { now: '2026-02-25T08:00:00.000Z' })],
    tasks: [task(), markRecordDeleted(task({ id: 'task_deleted', title: 'کار حذف‌شده' }), { now: '2026-02-24T08:00:00.000Z' })],
    trades: [trade(), markTradeDeleted(trade({ date: '2026-02-18', setup: 'معاملهٔ حذف‌شده' }), { now: '2026-02-23T08:00:00.000Z' })],
    inbox: [inbox('فعال'), markInboxDeleted(inbox('صندوق حذف‌شده'), { now: '2026-02-22T08:00:00.000Z' })]
  });

  const model = buildTrashModel({ ...data, timeZoneId: TZ, now: NOW });

  assert.equal(model.counts.total, 4);
  assert.deepEqual(
    model.items.map((item) => item.kind),
    ['event', 'task', 'trade', 'inbox'],
    'newest deletion first, one row per kind'
  );
  assert.equal(model.items[0].title, 'حذف‌شده');
  assert.equal(model.items[1].title, 'کار حذف‌شده');
  assert.equal(model.items[2].title, 'معاملهٔ حذف‌شده');
  assert.equal(model.items[3].title, 'صندوق حذف‌شده');
  assert.equal(model.items[0].deletedDay, '2026-02-25', 'the row carries the reference-zone deletion day');
  assert.ok(model.bytes.records > 0, 'the record bytes are measured, not guessed');
  assert.equal(model.retentionDays, TRASH_RETENTION_DAYS);
});

test('a title is a short preview, never the whole record', () => {
  const long = 'x'.repeat(400);
  const data = documentWith({
    events: [markRecordDeleted(event({ title: long }), { now: '2026-02-25T08:00:00.000Z' })]
  });
  const [item] = buildTrashModel({ ...data, timeZoneId: TZ }).items;
  assert.ok(item.title.length <= TRASH_TITLE_MAX);
});

test('an Inbox capture keeps a short first-line title and a separate preview', () => {
  const data = documentWith({
    inbox: [markInboxDeleted(inbox('خرید نان\nو شیر و پنیر'), { now: '2026-02-25T08:00:00.000Z' })]
  });
  const [item] = buildTrashModel({ ...data, timeZoneId: TZ }).items;
  assert.equal(item.title, 'خرید نان');
  assert.equal(item.preview, 'و شیر و پنیر');
});

test('an Inbox item is trashed only when its state and its marker agree', () => {
  const deleted = markInboxDeleted(inbox('x'), { now: NOW });
  assert.equal(trashDeletedAt('inbox', deleted), NOW);
  assert.equal(trashDeletedAt('inbox', { ...deleted, state: 'open' }), null);
  assert.equal(trashDeletedAt('inbox', { ...deleted, deletedAt: 'yesterday' }), null);
});

test('a deleted record stays out of every active view', () => {
  const series = event({
    id: 'evt_series',
    recurrence: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=TH;COUNT=4',
    exdates: ['2026-02-27'],
    overrides: [{
      recurrenceId: '2026-03-06',
      start: { date: '2026-03-06', time: '11:00', tz: TZ },
      title: 'جابه‌جا'
    }]
  });
  const deletedSeries = markRecordDeleted(series, { now: NOW });
  const data = documentWith({
    events: [deletedSeries],
    tasks: [markRecordDeleted(task(), { now: NOW })],
    trades: [markTradeDeleted(trade(), { now: NOW })],
    inbox: [markInboxDeleted(inbox('x'), { now: NOW })]
  });

  assert.deepEqual(expandOccurrences(deletedSeries, '2026-02-01', '2026-03-31'), []);
  assert.equal(isTaskOpen(data.tasks[0]), false);
  assert.equal(tradeEntries(data.trades).length, 0);
  assert.equal(activeInboxItems(data.inbox).length, 0);
});

// ---- restore --------------------------------------------------------------

test('restoring an event keeps its id, rule, overrides, exdates and attachments', () => {
  const stored = markRecordDeleted(event({
    id: 'evt_series',
    attachments: [attachment('att_1', 'att_' + '1'.repeat(32))],
    recurrence: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=6',
    exdates: ['2026-03-04'],
    overrides: [{
      recurrenceId: '2026-03-11',
      start: { date: '2026-03-11', time: '10:30', tz: TZ },
      title: 'جلسهٔ ویژه'
    }]
  }), { now: NOW });
  const data = documentWith({ events: [stored] });

  const plan = planTrashRestore(data, { kind: 'event', id: 'evt_series' }, { now: '2026-03-02T00:00:00.000Z' });

  assert.equal(plan.ok, true);
  assert.equal(plan.section, 'events');
  const restored = plan.records[0];
  assert.equal(restored.id, 'evt_series');
  assert.equal(isRecordDeleted(restored), false);
  assert.deepEqual(restored.recurrence, stored.recurrence);
  assert.deepEqual(restored.exdates, stored.exdates);
  assert.deepEqual(restored.overrides, stored.overrides);
  assert.deepEqual(restored.attachments, stored.attachments);
  assert.ok(expandOccurrences(restored, '2026-03-01', '2026-03-31').length > 0);
});

test('restoring a task keeps its dependency edges and postpone history', () => {
  const dependency = task({ id: 'task_dependency', title: 'پیش‌نیاز' });
  const stored = markRecordDeleted(task({
    id: 'task_blocked',
    dependsOn: ['task_dependency'],
    waitingReason: 'منتظر پاسخ',
    dueHistory: [{ from: '2026-02-10', to: '2026-02-21', at: '2026-02-11T09:00:00.000Z' }],
    attachments: [attachment('att_2', 'att_' + '2'.repeat(32))]
  }), { now: NOW });
  const data = documentWith({ tasks: [dependency, stored] });

  const plan = planTrashRestore(data, { kind: 'task', id: 'task_blocked' });

  assert.equal(plan.ok, true);
  const restored = plan.records[1];
  assert.deepEqual(restored.dependsOn, ['task_dependency']);
  assert.equal(restored.waitingReason, 'منتظر پاسخ');
  assert.equal(restored.dueHistory.length, 1);
  assert.equal(restored.attachments.length, 1);
  assert.equal(isTaskOpen(restored), true);
});

test('restoring a trade keeps its plan content, links and post-trade record', () => {
  const stored = markTradeDeleted(trade({
    links: [{ kind: 'event', id: 'evt_1' }]
  }), { now: NOW });
  const data = documentWith({ trades: [stored] });

  const plan = planTrashRestore(data, { kind: 'trade', id: stored.id });

  assert.equal(plan.ok, true);
  const restored = plan.records[0];
  assert.equal(restored.id, stored.id);
  assert.equal(restored.setup, stored.setup);
  assert.deepEqual(restored.links, stored.links);
  assert.equal(isRecordDeleted(restored), false);
});

test('restoring an Inbox capture keeps its conversion trace', () => {
  const converted = markInboxDeleted(inbox('خرید', {
    state: 'converted',
    kind: 'task',
    convertedTo: { type: 'task', id: 'task_inbox_1', at: NOW }
  }), { now: NOW });
  const data = documentWith({ inbox: [converted] });

  const plan = planTrashRestore(data, { kind: 'inbox', id: converted.id });

  assert.equal(plan.ok, true);
  const restored = plan.records[0];
  assert.equal(restored.state, 'converted', 'a converted capture never returns as a duplicate draft');
  assert.equal(restored.convertedTo.type, 'task');
  assert.equal(restored.convertedTo.id, 'task_inbox_1');
  assert.equal(restored.deletedAt, null);
});

test('restoring an unconfirmed Inbox capture returns it to draft and an open one to open', () => {
  const draft = markInboxDeleted(inbox('خام'), { now: NOW });
  const open = markInboxDeleted(inbox('تأییدشده', { state: 'open', kind: 'event' }), { now: NOW });

  assert.equal(restoreInboxItem(draft, { now: NOW }).state, 'draft');
  assert.equal(restoreInboxItem(open, { now: NOW }).state, 'open');
});

test('a restore refuses an active record and a missing id', () => {
  const data = documentWith({ events: [event()] });
  assert.deepEqual(planTrashRestore(data, { kind: 'event', id: 'evt_1' }), { ok: false, reason: 'not-trashed' });
  assert.deepEqual(planTrashRestore(data, { kind: 'event', id: 'evt_none' }), { ok: false, reason: 'missing' });
  assert.deepEqual(planTrashRestore(data, { kind: 'note', id: 'x' }), { ok: false, reason: 'invalid-target' });
});

test('a restore survives a serialise/parse round trip (closing and reopening Shavin)', () => {
  const stored = markRecordDeleted(event({ id: 'evt_roundtrip' }), { now: NOW });
  const data = documentWith({ events: [stored] });

  const reopened = parseDataJson(serializeData(data));
  assert.equal(reopened.events[0].deletedAt, NOW, 'a deleted record survives a reload');

  const plan = planTrashRestore(reopened, { kind: 'event', id: 'evt_roundtrip' });
  assert.equal(plan.ok, true);
  assert.equal(isRecordDeleted(plan.records[0]), false);
});

test('the export keeps deleted records by default', () => {
  const data = documentWith({
    events: [markRecordDeleted(event({ id: 'evt_export' }), { now: NOW })],
    inbox: [markInboxDeleted(inbox('صندوق'), { now: NOW })]
  });

  const text = serializeData(data);
  const parsed = JSON.parse(text);
  assert.equal(parsed.schemaVersion, SCHEMA_VERSION);
  assert.equal(parsed.events[0].deletedAt, NOW);
  assert.equal(parsed.inbox[0].state, 'deleted');
});

// ---- permanent delete -----------------------------------------------------

const SHARED = 'att_' + 'a'.repeat(32);
const ONLY_TRASHED = 'att_' + 'b'.repeat(32);
const ACTIVE_ONLY = 'att_' + 'c'.repeat(32);

function purgeFixture(overrides = {}) {
  return documentWith({
    events: [
      event({ id: 'evt_active', attachments: [attachment('att_active', ACTIVE_ONLY)] }),
      markRecordDeleted(event({ id: 'evt_trash', attachments: [attachment('att_shared', SHARED)] }), { now: NOW })
    ],
    tasks: [
      task({ id: 'task_active', attachments: [attachment('att_shared_task', SHARED)] }),
      markRecordDeleted(task({ id: 'task_trash', attachments: [attachment('att_only', ONLY_TRASHED)] }), { now: NOW })
    ],
    ...overrides
  });
}

test('a permanent delete removes only the trashed record and reports its freed files', () => {
  const data = purgeFixture();
  const plan = planTrashPurge(data, [{ kind: 'task', id: 'task_trash' }]);

  assert.equal(plan.ok, true);
  assert.equal(plan.removed.total, 1);
  assert.equal(plan.sections.tasks.length, 1, 'the active task is untouched');
  assert.deepEqual(plan.freedStoredIds, [ONLY_TRASHED], 'only the file no record references is freed');
  assert.deepEqual(plan.orphanCandidates, []);
  assert.equal(plan.integrity.complete, true);
});

test('a file a trashed record shares with an active record is never freed', () => {
  const data = purgeFixture();
  const plan = planTrashPurge(data, [
    { kind: 'event', id: 'evt_trash' },
    { kind: 'task', id: 'task_trash' }
  ]);

  assert.equal(plan.removed.total, 2);
  assert.deepEqual(plan.freedStoredIds, [ONLY_TRASHED]);
  assert.ok(plan.retainedStoredIds.includes(SHARED), 'a shared file stays while the active record needs it');
});

test('a file shared by two trashed records is freed only after the second is removed', () => {
  const data = documentWith({
    events: [markRecordDeleted(event({ id: 'evt_a', attachments: [attachment('att_1', SHARED)] }), { now: NOW })],
    tasks: [markRecordDeleted(task({ id: 'task_a', attachments: [attachment('att_2', SHARED)] }), { now: NOW })]
  });

  const first = planTrashPurge(data, [{ kind: 'event', id: 'evt_a' }]);
  assert.deepEqual(first.freedStoredIds, []);
  assert.ok(first.retainedStoredIds.includes(SHARED));

  const afterFirst = { ...data, ...first.sections };
  const second = planTrashPurge(afterFirst, [{ kind: 'task', id: 'task_a' }]);
  assert.deepEqual(second.freedStoredIds, [SHARED]);
});

test('an active record is never removed by a Trash purge', () => {
  const data = purgeFixture();
  const plan = planTrashPurge(data, [{ kind: 'event', id: 'evt_active' }]);

  assert.equal(plan.ok, false);
  assert.equal(plan.removed.total, 0);
  assert.deepEqual(plan.skipped, [{ kind: 'event', id: 'evt_active', reason: 'active' }]);
  assert.equal(plan.sections.events, undefined);
});

test('an incomplete reference scan keeps the file and reports it as an orphan candidate', () => {
  const data = purgeFixture({ vendorFutureKey: { storedIds: [SHARED] } });
  const integrity = referenceIntegrity(data);
  assert.equal(integrity.complete, false);
  assert.ok(integrity.reasons.some((reason) => reason.startsWith('unknown-key:')));

  const plan = planTrashPurge(data, [
    { kind: 'event', id: 'evt_trash' },
    { kind: 'task', id: 'task_trash' }
  ]);

  assert.equal(plan.removed.total, 2, 'the records are still removed');
  assert.deepEqual(plan.freedStoredIds, [], 'no file is deleted without a complete scan');
  assert.ok(plan.orphanCandidates.includes(ONLY_TRASHED));
  assert.ok(plan.retainedStoredIds.includes(ONLY_TRASHED));
});

test('a damaged attachment entry makes the scan incomplete instead of guessing', () => {
  // A hand-edited document can hold an entry the normaliser would drop, so the
  // scan has to see the raw record.
  const data = documentWith({
    events: [markRecordDeleted({
      ...event(),
      id: 'evt_damaged',
      attachments: [{ ...attachment('att_1', ONLY_TRASHED), storedId: '' }]
    }, { now: NOW })]
  });

  const integrity = referenceIntegrity(data);
  assert.equal(integrity.complete, false);
  assert.ok(integrity.reasons.some((reason) => reason.startsWith('unresolved-attachment:')));

  const plan = planTrashPurge(data, [{ kind: 'event', id: 'evt_damaged' }]);
  assert.deepEqual(plan.freedStoredIds, []);
  assert.deepEqual(plan.orphanCandidates, []);
});

test('the reference index counts active and trashed references separately', () => {
  const data = purgeFixture();
  const references = attachmentReferences(data);
  assert.deepEqual(references.get(SHARED), { active: 1, trashed: 1 });
  assert.deepEqual(references.get(ONLY_TRASHED), { active: 0, trashed: 1 });
  assert.deepEqual(references.get(ACTIVE_ONLY), { active: 1, trashed: 0 });
});

test('emptying the Trash removes every trashed record and nothing else', () => {
  const data = purgeFixture();
  const model = buildTrashModel({ ...data, timeZoneId: TZ });
  const plan = planTrashPurge(data, model.items.map(({ kind, id }) => ({ kind, id })));

  assert.equal(plan.removed.total, 2);
  assert.deepEqual(plan.sections.events.map((record) => record.id), ['evt_active']);
  assert.deepEqual(plan.sections.tasks.map((record) => record.id), ['task_active']);
  assert.deepEqual(plan.freedStoredIds, [ONLY_TRASHED]);
});

// ---- retention ------------------------------------------------------------

function agedData() {
  return documentWith({
    events: [
      markRecordDeleted(event({ id: 'evt_old' }), { now: '2026-01-01T00:00:00.000Z' }),
      markRecordDeleted(event({ id: 'evt_new' }), { now: '2026-02-20T00:00:00.000Z' })
    ]
  });
}

test('the retention cutoff is exactly 30 days before the given instant', () => {
  assert.equal(trashRetentionCutoff(NOW), '2026-01-30T12:00:00.000Z');
  assert.equal(TRASH_RETENTION_DAYS, 30);
});

test('the 30-day cleanup selects only the records past the cutoff', () => {
  const plan = planTrashRetention(agedData(), { now: NOW });

  assert.equal(plan.enabled, true);
  assert.deepEqual(plan.due, [{ kind: 'event', id: 'evt_old' }]);
  assert.equal(plan.kept, 1);
});

test('a record deleted exactly 30 days ago is due, one minute later it is not', () => {
  const exactly = documentWith({
    events: [markRecordDeleted(event({ id: 'evt_edge' }), { now: '2026-01-30T12:00:00.000Z' })]
  });
  const justInside = documentWith({
    events: [markRecordDeleted(event({ id: 'evt_edge' }), { now: '2026-01-30T12:00:00.001Z' })]
  });

  assert.deepEqual(planTrashRetention(exactly, { now: NOW }).due, [{ kind: 'event', id: 'evt_edge' }]);
  assert.deepEqual(planTrashRetention(justInside, { now: NOW }).due, []);
});

test('the cleanup is disabled by the stored preference and removes nothing', () => {
  const plan = planTrashRetention(agedData(), { now: NOW, enabled: false });
  assert.equal(plan.enabled, false);
  assert.deepEqual(plan.due, []);
  assert.equal(plan.cutoff, null);
});

test('the cleanup is idempotent: a second run on the cleaned document finds nothing', () => {
  const data = agedData();
  const first = planTrashRetention(data, { now: NOW });
  const purge = planTrashPurge(data, first.due);
  const cleaned = { ...data, ...purge.sections };

  assert.equal(purge.removed.total, 1);
  assert.deepEqual(planTrashRetention(cleaned, { now: NOW }).due, []);
  assert.equal(buildTrashModel({ ...cleaned, timeZoneId: TZ }).counts.total, 1);
});

test('the cleanup never bypasses document validation', () => {
  const data = agedData();
  const plan = planTrashRetention(data, { now: NOW });
  const purge = planTrashPurge(data, plan.due);
  const cleaned = { ...data, ...purge.sections };

  assert.equal(cleaned.schemaVersion, SCHEMA_VERSION, 'the schema version is untouched');
  assert.equal(JSON.parse(serializeData(cleaned)).schemaVersion, SCHEMA_VERSION);
  assert.equal(parseDataJson(serializeData(cleaned)).events.length, 1);
});

// ---- strings --------------------------------------------------------------

test('every Trash string exists in Persian and English', () => {
  const keys = Object.keys(STRINGS.fa).filter((key) => key.startsWith('trash'));
  assert.ok(keys.length >= 25, `expected the full Trash set, found ${keys.length}`);
  for (const key of keys) {
    assert.equal(typeof STRINGS.en[key], 'string', `${key} is missing from the English bundle`);
    assert.ok(STRINGS.fa[key].length > 0, `${key} is empty in Persian`);
    assert.ok(STRINGS.en[key].length > 0, `${key} is empty in English`);
  }
  for (const key of ['trash', 'trashRestore', 'trashDeleteForever', 'trashEmptyAction', 'trashRetention']) {
    assert.ok(keys.includes(key), `${key} is required`);
  }
});
