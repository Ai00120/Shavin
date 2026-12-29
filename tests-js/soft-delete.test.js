// Reversible record deletion (SHV-04): a deleted event, task or trade stays in
// the document with a `deletedAt` marker and disappears from every derived
// query.  These tests assert the query results themselves — occurrences,
// report metrics, search hits, review rows, Now & Next items, trade rows and
// the exported document — not just that a helper exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDeletionTimestamp, normalizeDeletedAt, isRecordDeleted, activeRecords,
  markRecordDeleted, restoreRecord, UNDO_WINDOW_MS
} from '../src/ShavinCalendar.App/Web/js/core/record-lifecycle.js';
import {
  normalizeEvent, normalizeTask, validateEvent, validateTask, isTaskOpen
} from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { expandOccurrences } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';
import { buildPersonalReport } from '../src/ShavinCalendar.App/Web/js/core/reports.js';
import { buildActivityMemory } from '../src/ShavinCalendar.App/Web/js/core/activity.js';
import { buildReview } from '../src/ShavinCalendar.App/Web/js/core/review.js';
import { buildSearchIndex, searchIndex } from '../src/ShavinCalendar.App/Web/js/core/search.js';
import { selectNowNext } from '../src/ShavinCalendar.App/Web/js/core/now-next.js';
import {
  taskWorkState, validateTaskDependencyGraph, detachTaskDependencies
} from '../src/ShavinCalendar.App/Web/js/core/task-graph.js';
import {
  normalizeTradeEntry, markTradeDeleted, restoreTradeEntry, tradeEntries, tradeEntryCounts
} from '../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import { serializeTradeJournal } from '../src/ShavinCalendar.App/Web/js/core/trade-interchange.js';
import { buildTradeReport } from '../src/ShavinCalendar.App/Web/js/core/trade-report.js';
import {
  createDefaultData, validateData, exportDocument, parseDataJson
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  createInboxItem, markInboxDeleted, normalizeInboxItem, inboxCounts
} from '../src/ShavinCalendar.App/Web/js/core/inbox.js';
import { normalizeAttachment } from '../src/ShavinCalendar.App/Web/js/core/attachments.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const TZ = 'Asia/Tehran';
const NOW = new Date('2026-12-16T09:00:00.000Z');
const NOW_ISO = NOW.toISOString();
const DELETED_AT = '2026-12-16T09:05:00.000Z';

const event = (input) => normalizeEvent({ timeZoneId: TZ, ...input }, { now: NOW_ISO });
const task = (input) => normalizeTask(input, { now: NOW_ISO });

// ---------- the marker itself ----------

test('a missing deletedAt means active, and only an ISO instant is a deletion', () => {
  assert.equal(isRecordDeleted({ id: 'x' }), false);
  assert.equal(isRecordDeleted({ id: 'x', deletedAt: null }), false);
  assert.equal(isRecordDeleted({ id: 'x', deletedAt: '' }), false);
  assert.equal(isRecordDeleted({ id: 'x', deletedAt: 'not-a-date' }), false);
  assert.equal(isRecordDeleted({ id: 'x', deletedAt: DELETED_AT }), true);
  assert.equal(isRecordDeleted(null), false, 'a missing record is not a deleted record');
  assert.equal(isDeletionTimestamp(DELETED_AT), true);
  assert.equal(normalizeDeletedAt('2026-12-16'), null, 'a date-only value is not a deletion instant');
  assert.equal(UNDO_WINDOW_MS, 15000);
});

test('deleting marks a copy, is idempotent, and restoring only drops the marker', () => {
  const active = { id: 'evt_1', title: 'جلسه', tag: 'keep' };
  const deleted = markRecordDeleted(active, { now: DELETED_AT });
  assert.equal(deleted.deletedAt, DELETED_AT);
  assert.equal(active.deletedAt, undefined, 'the caller keeps the active snapshot for Undo');
  assert.equal(deleted.tag, 'keep', 'no other field changes');
  const again = markRecordDeleted(deleted, { now: '2026-12-17T00:00:00.000Z' });
  assert.equal(again.deletedAt, DELETED_AT, 'a record is deleted once');
  const restored = restoreRecord(deleted);
  assert.deepEqual(restored, active);
  assert.equal(activeRecords([active, deleted, { id: 'evt_2', deletedAt: 'nope' }]).length, 2);
  assert.equal(activeRecords(undefined).length, 0);
});

// ---------- storage contract ----------

test('a soft-deleted record round-trips through export and import unchanged', () => {
  const deletedEvent = markRecordDeleted(event({
    id: 'evt_soft',
    title: 'رویداد حذف‌شده',
    start: { date: '2026-12-16', time: '09:00' },
    exdates: ['2026-12-17'],
    attachments: [normalizeAttachment({
      id: 'att_ref_1', type: 'file', name: 'گزارش.pdf',
      storedId: 'att_0123456789abcdef0123456789abcdef', extension: '.pdf',
      mime: 'application/pdf', sizeBytes: 4096, sha256: 'a'.repeat(64), addedAt: NOW_ISO
    })]
  }), { now: DELETED_AT });
  const deletedTask = markRecordDeleted(task({ id: 'task_soft', title: 'وظیفه حذف‌شده', dueDate: '2026-12-16' }), { now: DELETED_AT });
  const deletedTrade = markTradeDeleted(normalizeTradeEntry({
    id: 'trade_soft', date: '2026-12-16', state: 'draft', setup: 'شکست مقاومت'
  }, { now: NOW_ISO }), { now: DELETED_AT });

  const document = {
    ...createDefaultData(),
    events: [deletedEvent],
    tasks: [deletedTask],
    trades: [deletedTrade]
  };
  const validation = validateData(document);
  assert.equal(validation.ok, true, `a deleted record is a valid document: ${validation.errors.join(', ')}`);
  assert.equal(validateEvent(deletedEvent).ok, true);
  assert.equal(validateTask(deletedTask).ok, true);

  // The export is the documented envelope; the import parser reads the wrapped
  // document back, so this is the real round trip.
  const exported = JSON.parse(exportDocument(document));
  assert.equal(exported.data.events.length, 1, 'the full-document export never omits a deleted record');
  const roundTrip = parseDataJson(JSON.stringify(exported.data));
  assert.equal(roundTrip.events.length, 1);
  assert.equal(roundTrip.events[0].deletedAt, DELETED_AT);
  assert.deepEqual(roundTrip.events[0].exdates, ['2026-12-17']);
  assert.equal(roundTrip.events[0].attachments.length, 1, 'the attachment reference is kept');
  assert.equal(roundTrip.tasks[0].deletedAt, DELETED_AT);
  assert.equal(roundTrip.trades[0].deletedAt, DELETED_AT);
  assert.equal(roundTrip.trades[0].setup, 'شکست مقاومت');
});

test('a deletedAt that is not an instant is refused by both validators', () => {
  const badEvent = { ...event({ id: 'evt_bad', title: 'x', start: { date: '2026-12-16', time: '09:00' } }), deletedAt: 'yesterday' };
  const badTask = { ...task({ id: 'task_bad', title: 'x', dueDate: '2026-12-16' }), deletedAt: 42 };
  assert.equal(validateEvent(badEvent).ok, false);
  assert.ok(validateEvent(badEvent).errors.includes('deletedAt'));
  assert.equal(validateTask(badTask).ok, false);
  assert.ok(validateTask(badTask).errors.includes('deletedAt'));
  assert.equal(normalizeEvent(badEvent).deletedAt, undefined, 'normalisation drops the damaged marker');
  assert.equal(normalizeTask(badTask).deletedAt, undefined);
  const document = { ...createDefaultData(), events: [badEvent], tasks: [badTask] };
  const errors = validateData(document).errors;
  assert.ok(errors.some((entry) => entry.startsWith('events[0].deletedAt')), errors.join(', '));
  assert.ok(errors.some((entry) => entry.startsWith('tasks[0].deletedAt')), errors.join(', '));
});

// ---------- calendar queries and recurrence ----------

test('a deleted series has no occurrence, and restoring it keeps EXDATE and overrides', () => {
  const series = event({
    id: 'evt_series',
    title: 'سری روزانه',
    start: { date: '2026-12-14', time: '08:00' },
    durationMinutes: 30,
    recurrence: 'FREQ=DAILY;COUNT=3',
    exdates: ['2026-12-15'],
    overrides: [{ recurrenceId: '2026-12-16', start: { date: '2026-12-16', time: '10:00' }, title: 'جلسه جابه‌جا' }]
  });
  const before = expandOccurrences(series, '2026-12-14', '2026-12-17');
  assert.deepEqual(before.map((item) => item.date), ['2026-12-14', '2026-12-16'], 'EXDATE removes the 15th');
  assert.equal(before[1].time, '10:00', 'the override moves the 16th');

  const deleted = markRecordDeleted(series, { now: DELETED_AT });
  assert.deepEqual(expandOccurrences(deleted, '2026-12-14', '2026-12-17'), [],
    'a deleted master expands to nothing, so no view or reminder can see it');
  assert.deepEqual(deleted.exdates, ['2026-12-15'], 'the tombstone is untouched by the delete');
  assert.equal(deleted.overrides.length, 1);

  const restored = restoreRecord(deleted);
  assert.deepEqual(expandOccurrences(restored, '2026-12-14', '2026-12-17').map((item) => item.date),
    ['2026-12-14', '2026-12-16'], 'Undo gives back the exact series');
});

// ---------- consumers ----------

test('the personal report and the activity history ignore a deleted record', () => {
  const activeEvent = event({ id: 'evt_active', title: 'فعال', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const deletedEvent = markRecordDeleted(
    event({ id: 'evt_deleted', title: 'حذف‌شده', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 }),
    { now: DELETED_AT }
  );
  const activeTask = task({ id: 'task_active', title: 'فعال', dueDate: '2026-12-16', status: 'done', completedAt: '2026-12-16T06:00:00.000Z' });
  const deletedTask = markRecordDeleted(
    task({ id: 'task_deleted', title: 'حذف‌شده', dueDate: '2026-12-16', status: 'done', completedAt: '2026-12-16T06:30:00.000Z' }),
    { now: DELETED_AT }
  );
  const activeTrade = normalizeTradeEntry({
    id: 'trade_active', date: '2026-12-16', state: 'approved', planDecidedAt: NOW_ISO
  }, { now: NOW_ISO });
  const deletedTrade = markTradeDeleted(
    normalizeTradeEntry({ id: 'trade_deleted', date: '2026-12-16', state: 'approved', planDecidedAt: NOW_ISO }, { now: NOW_ISO }),
    { now: DELETED_AT }
  );

  const report = buildPersonalReport({
    period: 'day', anchorISO: '2026-12-16', now: NOW, timeZoneId: TZ,
    events: [activeEvent, deletedEvent],
    tasks: [activeTask, deletedTask],
    trades: [activeTrade, deletedTrade]
  });
  assert.equal(report.metrics.events.value, 1, 'one active event counts');
  assert.deepEqual(report.metrics.events.drill.map((item) => item.id), ['evt_active']);
  assert.equal(report.metrics.tasksCompleted.value, 1);
  assert.deepEqual(report.metrics.tasksCompleted.drill.map((item) => item.id), ['task_active']);
  assert.equal(report.metrics.tradePlans.value, 1);
  assert.deepEqual(report.metrics.tradePlans.drill.map((item) => item.id), ['trade_active']);

  const memory = buildActivityMemory({
    events: [activeEvent, deletedEvent],
    tasks: [activeTask, deletedTask],
    from: '2026-12-16', to: '2026-12-16', timeZoneId: TZ
  });
  const ids = memory.days.flatMap((day) => day.entries.map((entry) => entry.source.id));
  assert.ok(ids.includes('evt_active'));
  assert.ok(ids.includes('task_active'));
  assert.equal(ids.includes('evt_deleted'), false, 'a deleted event leaves no history row');
  assert.equal(ids.includes('task_deleted'), false, 'a deleted task leaves no history row');
});

test('review sections exclude deleted tasks, and a deleted task is not open work', () => {
  const open = task({ id: 'task_open', title: 'باز', dueDate: '2026-12-14' });
  const done = task({ id: 'task_done', title: 'انجام‌شده', dueDate: '2026-12-16', status: 'done', completedAt: '2026-12-16T07:00:00.000Z' });
  const trashed = markRecordDeleted(task({ id: 'task_trashed', title: 'حذف‌شده', dueDate: '2026-12-14' }), { now: DELETED_AT });
  const trashedDone = markRecordDeleted(
    task({ id: 'task_trashed_done', title: 'حذف‌شده', dueDate: '2026-12-16', status: 'done', completedAt: '2026-12-16T08:00:00.000Z' }),
    { now: DELETED_AT }
  );
  const tasks = [open, done, trashed, trashedDone];
  const review = buildReview({ period: 'day', anchorISO: '2026-12-16', now: NOW, timeZoneId: TZ, tasks });
  const completedIds = review.sections.completed.items.map((item) => item.source.id);
  const overdueIds = review.sections.overdue.items.map((item) => item.source.id);
  assert.deepEqual(completedIds, ['task_done']);
  assert.deepEqual(overdueIds, ['task_open']);
  assert.equal(isTaskOpen(trashed), false, 'a deleted task is never open work');
  assert.equal(selectNowNext({
    tasks: [trashed], occurrences: [], now: NOW, timeZoneId: TZ
  }).openTaskCount, 0);
});

test('search never indexes or returns a deleted record', () => {
  const kept = event({ id: 'evt_keep', title: 'آلفا نگه‌داشته', start: { date: '2026-12-16', time: '09:00' } });
  const gone = markRecordDeleted(
    event({ id: 'evt_gone', title: 'بتا حذف‌شده', start: { date: '2026-12-16', time: '10:00' } }),
    { now: DELETED_AT }
  );
  const keptTask = task({ id: 'task_keep', title: 'گاما نگه‌داشته', dueDate: '2026-12-16' });
  const goneTask = markRecordDeleted(task({ id: 'task_gone', title: 'دلتا حذف‌شده', dueDate: '2026-12-16' }), { now: DELETED_AT });
  const goneTrade = markTradeDeleted(
    normalizeTradeEntry({ id: 'trade_gone', date: '2026-12-16', state: 'draft', setup: 'اپسیلون حذف‌شده' }, { now: NOW_ISO }),
    { now: DELETED_AT }
  );
  const index = buildSearchIndex({ events: [kept, gone], tasks: [keptTask, goneTask], trades: [goneTrade] }, { timeZoneId: TZ });

  const all = searchIndex(index, '');
  assert.deepEqual(all.results.map((row) => row.source.id).sort(), ['evt_keep', 'task_keep']);
  assert.equal(searchIndex(index, 'بتا').results.length, 0, 'the deleted event text is not searchable');
  assert.equal(searchIndex(index, 'دلتا').results.length, 0);
  assert.equal(searchIndex(index, 'اپسیلون').results.length, 0);
  assert.deepEqual(searchIndex(index, 'گاما').results.map((row) => row.source.id), ['task_keep']);
});

test('Now & Next ignores a deleted event and a deleted task', () => {
  // 09:00Z is 12:30 in Tehran, so a 12:00–14:00 event is running "now".
  const running = event({ id: 'evt_run', title: 'در حال اجرا', start: { date: '2026-12-16', time: '12:00' }, durationMinutes: 120 });
  const deletedRunning = markRecordDeleted(
    event({ id: 'evt_run_deleted', title: 'در حال اجرا', start: { date: '2026-12-16', time: '12:00' }, durationMinutes: 120 }),
    { now: DELETED_AT }
  );
  const occurrences = [running, deletedRunning].flatMap((entry) => expandOccurrences(entry, '2026-12-16', '2026-12-16')
    .map((occurrence) => ({ event: entry, occurrence })));
  const deletedTask = markRecordDeleted(task({ id: 'task_deleted', title: 'بعدی', dueDate: '2026-12-16' }), { now: DELETED_AT });
  const selection = selectNowNext({ occurrences, tasks: [deletedTask], now: NOW, timeZoneId: TZ });
  assert.deepEqual(selection.currentEvents.map((item) => item.event.id), ['evt_run']);
  assert.equal(selection.nextTask, null);
  assert.equal(selection.openTaskCount, 0);
});

// ---------- task graph ----------

test('a trashed dependency keeps the edge and is reported, not detached', () => {
  const dependency = markRecordDeleted(task({ id: 'task_dep', title: 'پیش‌نیاز', dueDate: '2026-12-15' }), { now: DELETED_AT });
  const dependent = task({ id: 'task_next', title: 'وابسته', dueDate: '2026-12-16', dependsOn: ['task_dep'] });
  const tasks = [dependency, dependent];

  const work = taskWorkState(dependent, tasks);
  assert.equal(work.state, 'ready', 'a trashed dependency does not block the task');
  assert.deepEqual(work.trashed, ['task_dep']);
  assert.deepEqual(work.missing, [], 'the record still exists, so it is not missing');
  assert.equal(validateTaskDependencyGraph(tasks).ok, true, 'a trashed target is a real record, not a dangling edge');
  assert.deepEqual(dependent.dependsOn, ['task_dep'], 'the edge is still stored');

  const restored = restoreRecord(dependency);
  assert.equal(taskWorkState(dependent, [restored, dependent]).state, 'blocked', 'Undo restores the exact graph');

  // The repair action remains available for a genuinely removed record.
  const repaired = detachTaskDependencies(tasks, 'task_dep');
  assert.deepEqual(repaired.affected, ['task_next']);
});

// ---------- trade journal ----------

test('trade lists, counts and the behaviour report skip a deleted plan', () => {
  const draft = normalizeTradeEntry({
    id: 'trade_draft', date: '2026-12-16', state: 'draft', setup: 'پیش‌نویس',
    checklist: [{ id: 'c1', label: 'هم‌سو با قالب', required: true, checked: true }]
  }, { now: NOW_ISO });
  const approved = normalizeTradeEntry({
    id: 'trade_approved', date: '2026-12-16', state: 'approved', setup: 'تأییدشده', planDecidedAt: NOW_ISO,
    postTrade: { adherence: 'full', pnl: { unit: 'percent', value: 2 } }
  }, { now: NOW_ISO });
  const deleted = markTradeDeleted(draft, { now: DELETED_AT });

  assert.deepEqual(tradeEntries([draft, approved, deleted]).map((entry) => entry.id).sort(), ['trade_approved', 'trade_draft']);
  assert.deepEqual(tradeEntries([draft, approved, deleted], { includeDeleted: true }).map((entry) => entry.id).sort(),
    ['trade_approved', 'trade_draft', 'trade_draft']);
  assert.deepEqual(tradeEntryCounts([draft, approved, deleted]), { total: 2, draft: 1, approved: 1, skipped: 0 });

  const restored = restoreTradeEntry(deleted);
  assert.deepEqual(restored, draft, 'Undo restores the checklist ticks and the setup text');
  assert.equal(restored.deletedAt, undefined);

  const journal = JSON.parse(serializeTradeJournal([draft, approved, deleted], {
    exportedAt: NOW_ISO, timeZone: TZ
  }));
  assert.equal(journal.trades.length, 3, 'the trade journal export keeps the trashed plan');
  assert.equal(journal.trades.filter((entry) => entry.deletedAt === DELETED_AT).length, 1,
    'the export carries the deletion marker');

  const report = buildTradeReport({
    trades: [draft, approved, deleted], period: 'all', now: NOW, timeZoneId: TZ
  });
  assert.equal(report.sample.total, 2, 'the deleted plan is not counted');
  assert.equal(report.sample.draft, 1);
  assert.equal(report.sample.approved, 1);
});

// ---------- inbox keeps its own state machine ----------

test('inbox deletion keeps the conversion trace and a snapshot restores the prior state', () => {
  const converted = normalizeInboxItem({
    ...createInboxItem({ rawText: 'تماس با فروشنده' }, { now: NOW_ISO }),
    state: 'converted',
    kind: 'task',
    convertedTo: { type: 'task', id: 'task_inbox_demo', at: NOW_ISO }
  }, { now: NOW_ISO });
  assert.equal(converted.state, 'converted');
  const deleted = markInboxDeleted(converted, { now: DELETED_AT });
  assert.equal(deleted.state, 'deleted');
  assert.equal(deleted.deletedAt, DELETED_AT);
  assert.deepEqual(deleted.convertedTo, { type: 'task', id: 'task_inbox_demo', at: NOW_ISO }, 'the conversion trace survives');

  const restored = normalizeInboxItem(converted, { now: NOW_ISO });
  assert.equal(restored.state, 'converted', 'Undo restores the state the item had before the delete');
  assert.deepEqual(restored.convertedTo, deleted.convertedTo);
  assert.deepEqual(inboxCounts([restored]), inboxCounts([converted]));
});

// ---------- i18n ----------

test('the Undo affordance is translated in both languages', () => {
  for (const locale of ['fa', 'en']) {
    for (const key of ['taskDeleted', 'undoDelete', 'recordRestored', 'recordRestoreMissing',
      'tradeDeleteAction', 'tradeDeleteTitle', 'tradeDeleteConfirm', 'tradeDeleted',
      'eventOccurrenceRemoved', 'eventFutureRemoved', 'taskDependencyTrashed']) {
      assert.equal(typeof STRINGS[locale][key], 'string', `${locale}.${key} must exist`);
      assert.ok(STRINGS[locale][key].trim().length > 0, `${locale}.${key} must not be empty`);
    }
  }
});
