// Inbox → Event/Task/Note conversion (P4-05 / CAP-05).
//
// One conversion is one plan: the target record and the marked source are built
// together before anything is written, so a refused conversion leaves the
// document exactly as it was (atomicity).  The target id is derived from the
// source id, so the same item can never produce a second record (idempotency).
// The source is neither copied into the target nor deleted: it keeps
// `convertedTo` as the reference and its raw text (ADR-002, one data core).
import { normalizeEvent, normalizeTask } from './model.js';
import { markRecordDeleted } from './record-lifecycle.js';
import { isValidISO } from './civil.js';
import { isoToJalali, jalaliDateKey } from './jalali.js';
import {
  INBOX_CONVERSION_TYPES, markInboxConverted, reopenInboxItem
} from './inbox.js';

/** Refusal codes.  The UI maps them to localized text; nothing is silent. */
export const INBOX_CONVERSION_ERRORS = Object.freeze({
  document: 'document-invalid',
  missing: 'item-missing',
  deleted: 'item-deleted',
  terminal: 'item-terminal',
  empty: 'item-empty',
  type: 'type-invalid',
  input: 'target-invalid',
  notConverted: 'not-converted',
  targetMissing: 'target-missing',
  targetModified: 'target-modified'
});

export const INBOX_CONVERSION_ERROR_KEYS = Object.freeze({
  'document-invalid': 'inboxConvertFailed',
  'item-missing': 'inboxConvertMissing',
  'item-deleted': 'inboxConvertDeleted',
  'item-terminal': 'inboxConvertAlready',
  'item-empty': 'inboxConvertEmpty',
  'type-invalid': 'inboxConvertFailed',
  'target-invalid': 'inboxConvertFailed',
  'not-converted': 'inboxConvertNotConverted',
  'target-missing': 'inboxConvertTargetMissing',
  'target-modified': 'inboxConvertTargetModified'
});

const TARGET_ID_PREFIX = Object.freeze({ event: 'evt_', task: 'task_' });

function conversionError(code, message) {
  const error = new Error(message || `Inbox conversion refused: ${code}`);
  error.code = code;
  return error;
}

export function inboxConversionErrorKey(code) {
  return INBOX_CONVERSION_ERROR_KEYS[code] || 'inboxConvertFailed';
}

/** The id of the record a conversion will create; stable for one source item. */
export function inboxConversionTargetId(itemId, type) {
  const source = typeof itemId === 'string' ? itemId.trim() : '';
  if (!source) throw conversionError(INBOX_CONVERSION_ERRORS.missing, 'Inbox item id is required');
  if (!Object.prototype.hasOwnProperty.call(TARGET_ID_PREFIX, type)) {
    throw conversionError(INBOX_CONVERSION_ERRORS.type, `Unknown inbox conversion type: ${type}`);
  }
  return `${TARGET_ID_PREFIX[type]}${source}`;
}

/** The day-note key (Jalali `YYYY/MM/DD`) an inbox item is appended to. */
export function inboxNoteKey(dateISO) {
  if (!isValidISO(dateISO)) throw conversionError(INBOX_CONVERSION_ERRORS.input, 'Note date is invalid');
  const { jy, jm, jd } = isoToJalali(dateISO);
  return jalaliDateKey(jy, jm, jd);
}

function assertConvertible(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw conversionError(INBOX_CONVERSION_ERRORS.missing, 'Inbox item must be an object');
  }
  if (item.state === 'deleted') throw conversionError(INBOX_CONVERSION_ERRORS.deleted);
  if (item.state === 'converted' || item.convertedTo) throw conversionError(INBOX_CONVERSION_ERRORS.terminal);
  if (!String(item.rawText ?? '').trim()) throw conversionError(INBOX_CONVERSION_ERRORS.empty);
}

/** Appends one capture to a day note as its own paragraph, never rewriting it. */
function appendToNote(previous, rawText) {
  const text = String(rawText ?? '');
  const existing = typeof previous === 'string' ? previous.replace(/\s+$/, '') : '';
  return existing ? `${existing}\n\n${text}` : text;
}

/**
 * Builds the whole conversion without touching any document.
 *
 * @param {object} item inbox item as stored
 * @param {{ type: 'event'|'task'|'note', input?: object, notes?: object,
 *   dateISO?: string, now?: string }} [options] `input` is the reviewed
 *   event/task input from the confirmation UI (P4-04); a note needs `dateISO`.
 * @returns {{ type: string, id: string, item: object, event?: object,
 *   task?: object, note?: { key: string, text: string, previous: string } }}
 */
export function buildInboxConversion(item, options = {}) {
  assertConvertible(item);
  const type = options.type;
  if (!INBOX_CONVERSION_TYPES.includes(type)) {
    throw conversionError(INBOX_CONVERSION_ERRORS.type, `Unknown inbox conversion type: ${type}`);
  }
  const now = options.now || new Date().toISOString();

  if (type === 'note') {
    const dateISO = options.dateISO || now.slice(0, 10);
    const key = inboxNoteKey(dateISO);
    const previous = options.notes && typeof options.notes[key] === 'string' ? options.notes[key] : '';
    const text = appendToNote(previous, item.rawText);
    return {
      type,
      id: key,
      // Choosing the target is the user confirming the kind (ADR-007), so the
      // trace and the confirmed kind are written in the same step.
      item: markInboxConverted({ ...item, kind: type }, { type, id: key }, { now }),
      note: { key, text, previous }
    };
  }

  const input = options.input;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw conversionError(INBOX_CONVERSION_ERRORS.input, 'A confirmed review input is required');
  }
  const id = inboxConversionTargetId(item.id, type);
  const record = type === 'event'
    ? normalizeEvent({ ...input, id }, { now })
    : normalizeTask({ ...input, id }, { now });
  return {
    type,
    id,
    item: markInboxConverted({ ...item, kind: type }, { type, id }, { now }),
    [type]: record
  };
}

function documentOf(data) {
  if (!data || typeof data !== 'object') throw conversionError(INBOX_CONVERSION_ERRORS.document);
  if (!Array.isArray(data.inbox) || !Array.isArray(data.events) || !Array.isArray(data.tasks)
    || !data.notes || typeof data.notes !== 'object' || Array.isArray(data.notes)) {
    throw conversionError(INBOX_CONVERSION_ERRORS.document);
  }
  return data;
}

function itemIndex(data, itemId) {
  const index = data.inbox.findIndex((entry) => entry && entry.id === itemId);
  if (index < 0) throw conversionError(INBOX_CONVERSION_ERRORS.missing);
  return index;
}

// Replacing by id keeps a repeated write idempotent instead of duplicating.
function upsertRecord(list, record) {
  const index = list.findIndex((entry) => entry && entry.id === record.id);
  if (index >= 0) list[index] = record;
  else list.push(record);
  return record;
}

/**
 * Applies one conversion to a document in place.
 *
 * The plan is built first and every refusal happens before the first write, so
 * an error cannot leave a target without its trace or a trace without its
 * target.  The caller persists the document once afterwards.
 */
export function applyInboxConversion(data, itemId, options = {}) {
  const doc = documentOf(data);
  const index = itemIndex(doc, itemId);
  const plan = buildInboxConversion(doc.inbox[index], { ...options, notes: doc.notes });

  if (plan.event) upsertRecord(doc.events, plan.event);
  if (plan.task) upsertRecord(doc.tasks, plan.task);
  if (plan.note) {
    if (plan.note.text) doc.notes[plan.note.key] = plan.note.text;
    else delete doc.notes[plan.note.key];
  }
  doc.inbox[index] = plan.item;
  return plan;
}

/**
 * Builds the undo of one conversion without touching any document.
 *
 * An event or task is reported for removal and the inbox item is reopened; a
 * day note can only lose the block this conversion appended, so a note that
 * changed after the conversion is refused instead of rewritten (`target-modified`).
 */
export function buildInboxConversionRevert(item, options = {}) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw conversionError(INBOX_CONVERSION_ERRORS.missing, 'Inbox item must be an object');
  }
  const conversion = item.convertedTo;
  if (!conversion || item.state !== 'converted') {
    throw conversionError(INBOX_CONVERSION_ERRORS.notConverted);
  }
  const now = options.now || new Date().toISOString();
  const reopened = reopenInboxItem(item, { now });

  if (conversion.type === 'event' || conversion.type === 'task') {
    const list = conversion.type === 'event'
      ? (Array.isArray(options.events) ? options.events : [])
      : (Array.isArray(options.tasks) ? options.tasks : []);
    const target = list.find((record) => record && record.id === conversion.id) || null;
    return {
      type: conversion.type,
      id: conversion.id,
      item: reopened,
      // A target the user already deleted leaves nothing to remove.
      remove: target ? { type: conversion.type, id: target.id } : null
    };
  }

  const notes = options.notes && typeof options.notes === 'object' ? options.notes : {};
  const key = conversion.id;
  const text = typeof notes[key] === 'string' ? notes[key] : '';
  if (!text) throw conversionError(INBOX_CONVERSION_ERRORS.targetMissing);
  const appended = String(item.rawText ?? '');
  if (!appended) throw conversionError(INBOX_CONVERSION_ERRORS.targetMissing);
  let next;
  if (text === appended) next = '';
  else if (text.endsWith(`\n\n${appended}`)) next = text.slice(0, text.length - appended.length - 2);
  else throw conversionError(INBOX_CONVERSION_ERRORS.targetModified);
  return { type: 'note', id: key, item: reopened, note: { key, text: next, previous: text } };
}

/** Applies one undo to a document in place; the plan is built first. */
export function applyInboxConversionRevert(data, itemId, options = {}) {
  const doc = documentOf(data);
  const index = itemIndex(doc, itemId);
  const plan = buildInboxConversionRevert(doc.inbox[index], {
    now: options.now,
    events: doc.events,
    tasks: doc.tasks,
    notes: doc.notes
  });

  if (plan.remove) {
    // Undoing a conversion is still a record deletion, so the target is marked
    // instead of being spliced out: no user record is destroyed by any path,
    // and a later conversion reuses the same derived id (SHV-04).
    const list = plan.remove.type === 'event' ? doc.events : doc.tasks;
    const removeIndex = list.findIndex((record) => record && record.id === plan.remove.id);
    if (removeIndex >= 0) list[removeIndex] = markRecordDeleted(list[removeIndex], { now: options.now });
  }
  if (plan.note) {
    if (plan.note.text) doc.notes[plan.note.key] = plan.note.text;
    else delete doc.notes[plan.note.key];
  }
  doc.inbox[index] = plan.item;
  return plan;
}
