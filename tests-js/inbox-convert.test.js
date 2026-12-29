// Inbox → Event/Task/Note conversion (P4-05 / CAP-05).
//
// The contract under test: one conversion writes the target and the source trace
// together (atomicity), the source keeps its raw text and a reference to the
// target instead of a copy (ADR-002), the target id is derived from the source
// id so a repeat cannot duplicate a record, and the conversion can be undone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  INBOX_CONVERSION_ERRORS, INBOX_CONVERSION_ERROR_KEYS,
  inboxConversionTargetId, inboxNoteKey, inboxConversionErrorKey,
  buildInboxConversion, applyInboxConversion, buildInboxConversionRevert, applyInboxConversionRevert
} from '../src/ShavinCalendar.App/Web/js/core/inbox-convert.js';
import { createInboxItem, reopenInboxItem, inboxCounts } from '../src/ShavinCalendar.App/Web/js/core/inbox.js';
import { isRecordDeleted } from '../src/ShavinCalendar.App/Web/js/core/record-lifecycle.js';
import {
  SCHEMA_VERSION, createDefaultData, validateData, serializeData, parseDataJson
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { buildCaptureReview, captureReviewEventInput, captureReviewTaskInput } from '../src/ShavinCalendar.App/Web/js/core/capture-review.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const clone = (value) => JSON.parse(JSON.stringify(value));
const NOW = '2026-12-16T09:00:00.000Z';
const CONVERTED_AT = '2026-12-16T09:30:00.000Z';

function eventReview(overrides = {}) {
  return {
    rawText: 'جلسه با تیم فردا ساعت ۱۰',
    title: 'جلسه با تیم',
    kind: 'event',
    date: '2026-12-17',
    time: '10:00',
    allDay: false,
    timeZoneId: 'Asia/Tehran',
    reminderMinutes: 15,
    dateCandidates: [],
    timeCandidates: [],
    dateAmbiguous: false,
    timeAmbiguous: false,
    issues: [],
    ...overrides
  };
}

function taskReview(overrides = {}) {
  return eventReview({ title: 'زنگ به دکتر', kind: 'task', reminderMinutes: null, ...overrides });
}

function documentWith(...items) {
  const data = createDefaultData();
  data.inbox = items;
  return data;
}

function capture(rawText, kind = 'unsure', now = NOW) {
  return createInboxItem({ rawText, kind }, { now });
}

test('an event conversion writes the record and the source trace in one step', () => {
  const item = capture('جلسه با تیم فردا ساعت ۱۰', 'event');
  const data = documentWith(item);

  const plan = applyInboxConversion(data, item.id, {
    type: 'event', input: captureReviewEventInput(eventReview()), now: CONVERTED_AT
  });

  assert.equal(plan.type, 'event');
  assert.equal(plan.id, `evt_${item.id}`, 'the target id is derived from the source id');
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].id, plan.id);
  assert.equal(data.events[0].title, 'جلسه با تیم');
  assert.equal(data.events[0].start.date, '2026-12-17');
  assert.equal(data.events[0].start.time, '10:00');
  assert.equal(data.events[0].start.tz, 'Asia/Tehran');

  assert.equal(data.inbox[0].state, 'converted');
  assert.deepEqual(data.inbox[0].convertedTo, { type: 'event', id: plan.id, at: CONVERTED_AT });
  assert.equal(data.inbox[0].rawText, item.rawText, 'the raw text is kept byte for byte');
  assert.equal('event' in data.inbox[0], false, 'no copy of the created event lives in the inbox');
  assert.equal(data.inbox[0].id, item.id, 'the source id is stable');
  assert.equal(data.inbox[0].kind, 'event', 'the conversion is the kind confirmation');

  assert.equal(data.schemaVersion, SCHEMA_VERSION, 'no schema bump');
  assert.equal(validateData(data).ok, true);
  assert.equal(inboxCounts(data.inbox).converted, 1);
});

test('a task conversion uses the task model, including its lifecycle defaults', () => {
  const item = capture('زنگ به دکتر', 'task');
  const data = documentWith(item);

  const plan = applyInboxConversion(data, item.id, {
    type: 'task', input: captureReviewTaskInput(taskReview()), now: CONVERTED_AT
  });

  assert.equal(plan.id, `task_${item.id}`);
  assert.equal(data.tasks.length, 1);
  assert.equal(data.tasks[0].status, 'todo');
  assert.equal(data.tasks[0].done, false);
  assert.equal(data.tasks[0].completedAt, null);
  assert.equal(data.tasks[0].dueDate, '2026-12-17');
  assert.equal(data.tasks[0].dueTime, '10:00');
  assert.equal(data.inbox[0].convertedTo.type, 'task');
  assert.equal(validateData(data).ok, true);
});

test('a note conversion appends the capture to that day note as its own paragraph', () => {
  const item = capture('خرید نان و پنیر 🥖', 'note');
  const data = documentWith(item);
  const key = inboxNoteKey('2026-12-16');
  data.notes[key] = 'یادداشت موجود روز';

  const plan = applyInboxConversion(data, item.id, { type: 'note', dateISO: '2026-12-16', now: CONVERTED_AT });

  assert.equal(plan.id, key, 'the note trace id is the day key');
  assert.equal(data.notes[key], `یادداشت موجود روز\n\n${item.rawText}`);
  assert.equal(data.inbox[0].convertedTo.type, 'note');
  assert.equal(data.inbox[0].convertedTo.id, key);
  assert.equal(data.events.length, 0, 'a note conversion creates no event');
  assert.equal(data.tasks.length, 0, 'a note conversion creates no task');
  assert.equal(validateData(data).ok, true);

  // A day without a note starts one, and a second item appends to the same day.
  const second = capture('تماس با مشتری', 'note');
  data.inbox.push(second);
  applyInboxConversion(data, second.id, { type: 'note', dateISO: '2026-12-16', now: CONVERTED_AT });
  assert.equal(data.notes[key], `یادداشت موجود روز\n\n${item.rawText}\n\n${second.rawText}`);
});

test('converting the same item twice is refused and creates no duplicate', () => {
  const item = capture('جلسه با تیم', 'event');
  const data = documentWith(item);
  applyInboxConversion(data, item.id, {
    type: 'event', input: captureReviewEventInput(eventReview()), now: CONVERTED_AT
  });
  const afterFirst = clone(data);

  assert.throws(
    () => applyInboxConversion(data, item.id, {
      type: 'event', input: captureReviewEventInput(eventReview()), now: '2026-12-16T10:00:00.000Z'
    }),
    (error) => error.code === INBOX_CONVERSION_ERRORS.terminal
  );
  assert.throws(() => buildInboxConversion(data.inbox[0], { type: 'task', input: captureReviewTaskInput(taskReview()) }),
    (error) => error.code === INBOX_CONVERSION_ERRORS.terminal);

  assert.deepEqual(data, afterFirst, 'a refused repeat changes nothing');
  assert.equal(data.events.length, 1, 'no second event');
  assert.equal(data.inbox.length, 1, 'no second inbox item');

  // The derived id is stable, so even a stale reference cannot insert a second
  // record with the same source: the write replaces the record instead.
  const stale = clone(item);
  const plan = buildInboxConversion(stale, { type: 'event', input: captureReviewEventInput(eventReview()) });
  assert.equal(plan.id, data.events[0].id);
});

test('a refused conversion leaves the document byte-identical (atomicity)', () => {
  const converted = capture('قبلاً تبدیل شده', 'task');
  const convertedData = documentWith(converted);
  applyInboxConversion(convertedData, converted.id, {
    type: 'task', input: captureReviewTaskInput(taskReview()), now: CONVERTED_AT
  });
  const deleted = { ...capture('حذف‌شده', 'note'), state: 'deleted', deletedAt: NOW };
  const empty = { ...capture('متن', 'note'), rawText: '   ' };

  const cases = [
    // The target input is invalid: normalizeEvent refuses the time.
    { data: documentWith(capture('جلسه', 'event')), options: { type: 'event', input: { ...captureReviewEventInput(eventReview()), start: { date: '2026-12-17', time: '99:99', tz: 'Asia/Tehran' } } }, code: undefined },
    // An event needs a confirmed review input.
    { data: documentWith(capture('جلسه', 'event')), options: { type: 'event' }, code: INBOX_CONVERSION_ERRORS.input },
    // An unknown target type.
    { data: documentWith(capture('چیز', 'note')), options: { type: 'trade-note' }, code: INBOX_CONVERSION_ERRORS.type },
    // An empty capture has nothing to convert.
    { data: documentWith(empty), options: { type: 'note', dateISO: '2026-12-16' }, code: INBOX_CONVERSION_ERRORS.empty },
    // A deleted item is not convertible.
    { data: documentWith(deleted), options: { type: 'note', dateISO: '2026-12-16' }, code: INBOX_CONVERSION_ERRORS.deleted },
    // A converted item is terminal.
    { data: convertedData, options: { type: 'note', dateISO: '2026-12-16' }, code: INBOX_CONVERSION_ERRORS.terminal },
    // A missing item is refused, not created.
    { data: documentWith(capture('چیز', 'note')), options: { type: 'note', itemId: 'inbox_missing' }, code: INBOX_CONVERSION_ERRORS.missing },
    // A damaged document container is refused before any write.
    { data: { ...documentWith(capture('چیز', 'note')), notes: null }, options: { type: 'note', dateISO: '2026-12-16' }, code: INBOX_CONVERSION_ERRORS.document }
  ];

  for (const { data, options, code } of cases) {
    const before = clone(data);
    const itemId = options.itemId || data.inbox[0]?.id;
    assert.throws(() => applyInboxConversion(data, itemId, { ...options, now: CONVERTED_AT }),
      (error) => (code ? error.code === code : Boolean(error)), `expected a refusal for ${JSON.stringify(options)}`);
    assert.deepEqual(data, before, 'nothing is written when the conversion is refused');
  }
});

test('a converted item and its target survive a save/load round-trip', () => {
  const item = capture('جلسه با تیم', 'event');
  const data = documentWith(item);
  applyInboxConversion(data, item.id, {
    type: 'event', input: captureReviewEventInput(eventReview()), now: CONVERTED_AT
  });

  const restored = parseDataJson(serializeData(data));
  assert.equal(restored.events.length, 1);
  assert.equal(restored.inbox[0].state, 'converted');
  assert.deepEqual(restored.inbox[0].convertedTo, { type: 'event', id: restored.events[0].id, at: CONVERTED_AT });
  assert.equal(restored.inbox[0].rawText, item.rawText);
  assert.equal(validateData(restored).ok, true);

  // After a reload the item is still terminal: a second conversion is refused.
  const reloaded = clone(restored);
  assert.throws(() => applyInboxConversion(reloaded, restored.inbox[0].id, {
    type: 'event', input: captureReviewEventInput(eventReview())
  }), (error) => error.code === INBOX_CONVERSION_ERRORS.terminal);
  assert.equal(reloaded.events.length, 1);
});

test('undo soft-deletes the created record and reopens the source item', () => {
  const item = capture('جلسه با تیم', 'event');
  const data = documentWith(item);
  applyInboxConversion(data, item.id, {
    type: 'event', input: captureReviewEventInput(eventReview()), now: CONVERTED_AT
  });

  const plan = applyInboxConversionRevert(data, item.id, { now: '2026-12-16T10:00:00.000Z' });

  assert.equal(plan.type, 'event');
  assert.equal(plan.remove.id, data.events[0]?.id ?? plan.remove.id);
  assert.equal(data.events.length, 1, 'the created event stays in the document (SHV-04)');
  assert.equal(isRecordDeleted(data.events[0]), true, 'undo marks it deleted instead of destroying it');
  assert.equal(data.inbox[0].state, 'open', 'a confirmed kind reopens as open');
  assert.equal(data.inbox[0].convertedTo, null, 'the trace is cleared');
  assert.equal(data.inbox[0].rawText, item.rawText, 'the raw text is kept');
  assert.equal(validateData(data).ok, true);

  // The item is convertible again, and it reuses the same target id.
  const again = applyInboxConversion(data, item.id, {
    type: 'event', input: captureReviewEventInput(eventReview()), now: '2026-12-16T11:00:00.000Z'
  });
  assert.equal(again.id, `evt_${item.id}`);
  assert.equal(data.events.length, 1, 'the soft-deleted target is revived, not duplicated');
  assert.equal(isRecordDeleted(data.events[0]), false);
});

test('converting confirms the kind and undo reopens the item with it', () => {
  const task = capture('زنگ به دکتر', 'task');
  const draft = capture('فقط یک فکر خام');
  const data = documentWith(task, draft);
  applyInboxConversion(data, task.id, {
    type: 'task', input: captureReviewTaskInput(taskReview()), now: CONVERTED_AT
  });
  applyInboxConversion(data, draft.id, { type: 'note', dateISO: '2026-12-16', now: CONVERTED_AT });

  applyInboxConversionRevert(data, task.id);
  applyInboxConversionRevert(data, draft.id);

  assert.equal(data.tasks.length, 1);
  assert.equal(isRecordDeleted(data.tasks[0]), true, 'the created task is soft-deleted');
  assert.equal(data.notes[inboxNoteKey('2026-12-16')], undefined, 'an emptied day note is removed');
  assert.equal(data.inbox[0].state, 'open', 'the confirmed kind reopens as open');
  assert.equal(data.inbox[0].kind, 'task', 'converting confirmed the kind');
  assert.equal(data.inbox[1].state, 'open');
  assert.equal(data.inbox[1].kind, 'note', 'a note conversion confirms the kind too');
  assert.equal(validateData(data).ok, true);
});

test('undo of a note removes only the block this conversion appended', () => {
  const item = capture('خرید نان', 'note');
  const data = documentWith(item);
  const key = inboxNoteKey('2026-12-16');
  data.notes[key] = 'یادداشت روز';
  applyInboxConversion(data, item.id, { type: 'note', dateISO: '2026-12-16', now: CONVERTED_AT });

  applyInboxConversionRevert(data, item.id);
  assert.equal(data.notes[key], 'یادداشت روز', 'the earlier text is untouched');
  assert.equal(data.inbox[0].state, 'open');

  // A note edited after the conversion is refused, not rewritten.
  const second = capture('تماس با مشتری', 'note');
  data.inbox.push(second);
  applyInboxConversion(data, second.id, { type: 'note', dateISO: '2026-12-16', now: CONVERTED_AT });
  data.notes[key] = `${data.notes[key]}\n\nویرایش بعدی کاربر`;
  const before = clone(data);
  assert.throws(() => applyInboxConversionRevert(data, second.id),
    (error) => error.code === INBOX_CONVERSION_ERRORS.targetModified);
  assert.deepEqual(data, before, 'a refused undo changes nothing');

  // A deleted target is not invented back: nothing to undo.
  const third = capture('یادداشت سوم', 'note');
  data.inbox.push(third);
  applyInboxConversion(data, third.id, { type: 'note', dateISO: '2026-12-18', now: CONVERTED_AT });
  delete data.notes[inboxNoteKey('2026-12-18')];
  assert.throws(() => applyInboxConversionRevert(data, third.id),
    (error) => error.code === INBOX_CONVERSION_ERRORS.targetMissing);
});

test('undo needs a conversion and a live target', () => {
  const item = capture('چیز', 'note');
  const data = documentWith(item);
  assert.throws(() => buildInboxConversionRevert(item), (error) => error.code === INBOX_CONVERSION_ERRORS.notConverted);
  assert.throws(() => applyInboxConversionRevert(data, item.id),
    (error) => error.code === INBOX_CONVERSION_ERRORS.notConverted);
  assert.throws(() => reopenInboxItem(item), /not converted/, 'the model refuses to reopen a draft');
  assert.equal(data.inbox[0].state, 'draft');

  // An event deleted by the user leaves nothing to remove; the item still returns.
  const event = capture('جلسه', 'event');
  data.inbox.push(event);
  applyInboxConversion(data, event.id, {
    type: 'event', input: captureReviewEventInput(eventReview()), now: CONVERTED_AT
  });
  data.events = [];
  const plan = applyInboxConversionRevert(data, event.id);
  assert.equal(plan.remove, null, 'no record is reported for removal');
  assert.equal(data.inbox[1].state, 'open');
});

test('the target id and note key are deterministic and validated', () => {
  assert.equal(inboxConversionTargetId('inbox_abc', 'event'), 'evt_inbox_abc');
  assert.equal(inboxConversionTargetId('inbox_abc', 'task'), 'task_inbox_abc');
  assert.equal(inboxConversionTargetId('  inbox_abc  ', 'event'), 'evt_inbox_abc');
  assert.throws(() => inboxConversionTargetId('', 'event'), (error) => error.code === INBOX_CONVERSION_ERRORS.missing);
  assert.throws(() => inboxConversionTargetId('inbox_abc', 'memo'), (error) => error.code === INBOX_CONVERSION_ERRORS.type);
  assert.equal(inboxNoteKey('2026-12-16'), '1405/09/25');
  assert.throws(() => inboxNoteKey('16-12-2026'), (error) => error.code === INBOX_CONVERSION_ERRORS.input);
  assert.equal(inboxConversionErrorKey('item-terminal'), 'inboxConvertAlready');
  assert.equal(inboxConversionErrorKey('unknown-code'), 'inboxConvertFailed');
  assert.equal(INBOX_CONVERSION_ERROR_KEYS['target-modified'], 'inboxConvertTargetModified');
});

test('a confirmed review preselects the conversion target kind', () => {
  const event = buildCaptureReview({ title: { value: 'جلسه' }, hasStructure: true }, { rawText: 'جلسه', timeZoneId: 'Asia/Tehran', kind: 'task' });
  assert.equal(event.kind, 'task', 'the requested kind wins over the parser default');
  const fallback = buildCaptureReview({ title: { value: 'جلسه' }, hasStructure: true }, { rawText: 'جلسه', timeZoneId: 'Asia/Tehran', kind: 'note' });
  assert.equal(fallback.kind, 'event', 'an unsupported kind falls back to the parser default');
});

test('the conversion strings exist in Persian and English', () => {
  const i18nJs = read('src/ShavinCalendar.App/Web/js/core/i18n.js');
  const keys = [
    ...Object.values(INBOX_CONVERSION_ERROR_KEYS),
    'inboxConvertTitle', 'inboxConvertTo', 'inboxConvertSaved', 'inboxConvertNoteSaved',
    'inboxConvertUndo', 'inboxConvertUndoTitle', 'inboxConvertUndoConfirm',
    'inboxConvertUndoNoteConfirm', 'inboxConvertUndone', 'inboxConvertUndoMissing',
    'captureReviewConvertTitle', 'captureReviewConvertHint'
  ];
  for (const key of new Set(keys)) {
    assert.equal((i18nJs.match(new RegExp(`\\n    ${key}: `, 'g')) || []).length, 2, `${key} must exist in fa and en`);
    assert.ok(STRINGS.fa[key] && STRINGS.en[key], `${key} is readable in both locales`);
  }
});

test('the UI wiring exists and the conversion core stays pure', () => {
  const viewsJs = read('src/ShavinCalendar.App/Web/js/ui/views.js');
  const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  const coreJs = read('src/ShavinCalendar.App/Web/js/core/inbox-convert.js');
  const reviewJs = read('src/ShavinCalendar.App/Web/js/ui/capture-review.js');

  assert.match(viewsJs, /state\.convertInboxItem\(item\.id, type\)/, 'the row offers a conversion action');
  assert.match(viewsJs, /state\.confirmRevertInboxItem\(item\.id\)/, 'a converted row offers the undo');
  assert.match(appJs, /async convertInboxItem\(id, type\)/);
  assert.match(appJs, /applyInboxConversionToDocument\(this\.data, id/);
  assert.match(appJs, /confirm: true|convert: true/, 'the dialog is opened in convert mode');
  assert.match(reviewJs, /convert \? 'captureReviewConvertTitle'/, 'the dialog names the conversion');
  // CRLF-tolerant: the Windows CI checkout reads the file with `\r\n`.
  assert.match(reviewJs, /convert\s*\?\s*null/, 'the "to inbox" choice is hidden for a conversion');

  // No unsafe HTML, no network and no storage layer from the pure model.
  assert.doesNotMatch(coreJs, /innerHTML|outerHTML|document\.write|eval\(/);
  assert.doesNotMatch(coreJs, /fetch\(|XMLHttpRequest|localStorage/);
  assert.doesNotMatch(coreJs, /from '\.\/storage\.js'/, 'the model must not depend on the document layer');
});
