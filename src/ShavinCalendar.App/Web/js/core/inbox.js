// Inbox domain model (P4-01): raw capture that is never forced to completion.
//
// An inbox item is the smallest durable record the product keeps: the text the
// user typed, a suggested kind, the kind the user confirmed (null while it is
// still only a suggestion), a timestamp and a state.  Nothing here parses
// language, converts to an event/task/note or writes to the document; those
// steps are separate work items and must call the transitions below so the
// conversion/deletion trace stays in the shared data core (ADR "one core").
import { generateId } from './model.js';
import { normalizeAttachments } from './attachments.js';

/** Suggested/confirmed kinds.  `unsure` is the honest default: no parser ran. */
export const INBOX_KINDS = Object.freeze(['idea', 'note', 'task', 'event', 'unsure']);
export const INBOX_DEFAULT_KIND = 'unsure';
/** States: a captured draft, a reviewed item, a converted one and a soft-deleted one. */
export const INBOX_STATES = Object.freeze(['draft', 'open', 'converted', 'deleted']);
export const INBOX_CONVERSION_TYPES = Object.freeze(['event', 'task', 'note']);
export const INBOX_ID_PREFIX = 'inbox';

// A capture is bounded so the 5 MB document cap stays reachable in practice.
// Text longer than the limit is rejected (and quarantined by the storage layer)
// instead of being silently truncated: a cut-off capture is lost content.
export const INBOX_RAW_TEXT_MAX = 2000;
export const INBOX_MAX_ITEMS = 300;

export const INBOX_KIND_KEYS = Object.freeze({
  idea: 'inboxKindIdea',
  note: 'inboxKindNote',
  task: 'inboxKindTask',
  event: 'inboxKindEvent',
  unsure: 'inboxKindUnsure'
});

export const INBOX_STATE_KEYS = Object.freeze({
  draft: 'inboxStateDraft',
  open: 'inboxStateOpen',
  converted: 'inboxStateConverted',
  deleted: 'inboxStateDeleted'
});

export const INBOX_CONVERSION_KEYS = Object.freeze({
  event: 'inboxTargetEvent',
  task: 'inboxTargetTask',
  note: 'inboxTargetNote'
});

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTimestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
}

export function normalizeInboxKind(value) {
  return INBOX_KINDS.includes(value) ? value : undefined;
}

function normalizeConversion(value) {
  if (!isObject(value)) return null;
  if (!INBOX_CONVERSION_TYPES.includes(value.type)) return null;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  if (!id) return null;
  return { type: value.type, id: id.slice(0, 120), at: isTimestamp(value.at) ? value.at : null };
}

function normalizeId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return id && id.length <= 120 ? id : generateId(INBOX_ID_PREFIX);
}

/**
 * Normalises one stored item without ever inventing content.
 *
 * - `id` is kept when it is usable, so a reload cannot break a reference.
 * - `rawText` is kept byte for byte (Persian, ZWNJ, emoji); too long is an
 *   error, never a silent cut.
 * - `kind` stays null until a user confirms a kind; `suggestedKind` always has
 *   a value so the UI can always label the item.
 * - a `converted` state without a conversion target is downgraded to
 *   `open`/`draft` rather than shown as a fake trace.
 */
export function normalizeInboxItem(input, context = {}) {
  if (!isObject(input)) throw new TypeError('Inbox item must be an object');
  const now = context.now || new Date().toISOString();
  const rawText = typeof input.rawText === 'string' ? input.rawText : '';
  if (rawText.length > INBOX_RAW_TEXT_MAX) throw new RangeError('Inbox raw text is too long');
  const suggestedKind = normalizeInboxKind(input.suggestedKind) || INBOX_DEFAULT_KIND;
  const kind = normalizeInboxKind(input.kind) || null;
  const convertedTo = normalizeConversion(input.convertedTo);

  let state;
  if (input.state === 'deleted') state = 'deleted';
  else if (convertedTo) state = 'converted';
  else if (input.state === 'open' || input.state === 'draft') state = input.state;
  else state = kind ? 'open' : 'draft';

  const createdAt = isTimestamp(input.createdAt) ? input.createdAt : now;
  return {
    id: normalizeId(input.id),
    rawText,
    suggestedKind,
    kind,
    state,
    createdAt,
    updatedAt: isTimestamp(input.updatedAt) ? input.updatedAt : createdAt,
    convertedTo,
    deletedAt: state === 'deleted' && isTimestamp(input.deletedAt) ? input.deletedAt : null,
    // Additive and optional: a capture can reference a local file or a link
    // without changing its state machine or the schema version.
    attachments: normalizeAttachments(input.attachments)
  };
}

/** The kind to display: the confirmed one, otherwise the suggestion. */
export function inboxEffectiveKind(item) {
  return normalizeInboxKind(item?.kind) || normalizeInboxKind(item?.suggestedKind) || INBOX_DEFAULT_KIND;
}

export function isInboxItemConfirmed(item) {
  return Boolean(normalizeInboxKind(item?.kind));
}

/**
 * Creates a new capture.  Only text is required, and only because an empty
 * capture is nothing to keep; no kind, date, duration or title is demanded.
 */
export function createInboxItem(input = {}, context = {}) {
  const rawText = typeof input.rawText === 'string' ? input.rawText.trim() : '';
  if (!rawText) throw new RangeError('Inbox raw text is empty');
  return normalizeInboxItem({
    rawText,
    suggestedKind: normalizeInboxKind(input.kind) || INBOX_DEFAULT_KIND,
    kind: null,
    state: 'draft'
  }, context);
}

function assertEditable(item) {
  if (!isObject(item)) throw new TypeError('Inbox item must be an object');
  if (item.state === 'converted' || item.state === 'deleted') {
    throw new Error(`Inbox item is not editable in state "${item.state}"`);
  }
}

/** Confirms the kind the user picked; a draft becomes an open item. */
export function confirmInboxKind(item, kind, context = {}) {
  assertEditable(item);
  const confirmed = normalizeInboxKind(kind);
  if (!confirmed) throw new RangeError(`Unknown inbox kind: ${kind}`);
  const now = context.now || new Date().toISOString();
  return normalizeInboxItem({
    ...item,
    kind: confirmed,
    state: item.state === 'draft' ? 'open' : item.state,
    updatedAt: now
  }, { ...context, now });
}

/**
 * Records that the item became an event, task or note.  The target id is the
 * trace: the created record is not copied into the inbox, so there is still one
 * source of truth for that data.
 */
export function markInboxConverted(item, target = {}, context = {}) {
  assertEditable(item);
  if (!INBOX_CONVERSION_TYPES.includes(target.type)) throw new RangeError(`Unknown inbox conversion type: ${target.type}`);
  const id = typeof target.id === 'string' ? target.id.trim() : '';
  if (!id) throw new RangeError('Inbox conversion target id is required');
  const now = context.now || new Date().toISOString();
  return normalizeInboxItem({
    ...item,
    state: 'converted',
    convertedTo: { type: target.type, id, at: now },
    updatedAt: now
  }, { ...context, now });
}

/**
 * Undoes a conversion trace: the item returns to an editable state and keeps its
 * raw text, so a conversion can be taken back without losing what the user
 * typed.  Only a converted item can be reopened; a deleted item stays deleted.
 */
export function reopenInboxItem(item, context = {}) {
  if (!isObject(item)) throw new TypeError('Inbox item must be an object');
  if (item.state !== 'converted') throw new Error(`Inbox item is not converted (state "${item.state}")`);
  const now = context.now || new Date().toISOString();
  return normalizeInboxItem({
    ...item,
    state: normalizeInboxKind(item.kind) ? 'open' : 'draft',
    convertedTo: null,
    updatedAt: now
  }, { ...context, now });
}

/**
 * Soft delete: the record stays in the document with a state and a timestamp,
 * so a removal is traceable instead of a silent disappearance.  A conversion
 * trace is preserved when it exists.
 */
export function markInboxDeleted(item, context = {}) {
  if (!isObject(item)) throw new TypeError('Inbox item must be an object');
  if (item.state === 'deleted') return normalizeInboxItem(item, context);
  const now = context.now || new Date().toISOString();
  return normalizeInboxItem({ ...item, state: 'deleted', deletedAt: now, updatedAt: now }, { ...context, now });
}

/**
 * Takes an item out of the Trash (SHV-05).  Only the deletion state changes:
 * the raw text, the confirmed kind, the attachments and a conversion trace are
 * the stored ones.  An item that was converted before it was deleted returns to
 * `converted`, so the trace stays visible instead of turning into a duplicate
 * capture.  A restored item with no conversion trace is editable again.
 */
export function restoreInboxItem(item, context = {}) {
  if (!isObject(item)) throw new TypeError('Inbox item must be an object');
  if (item.state !== 'deleted') return normalizeInboxItem(item, context);
  const now = context.now || new Date().toISOString();
  const state = isObject(item.convertedTo)
    ? 'converted'
    : (normalizeInboxKind(item.kind) ? 'open' : 'draft');
  return normalizeInboxItem({
    ...item,
    state,
    deletedAt: null,
    updatedAt: now
  }, { ...context, now });
}

export function activeInboxItems(items = []) {
  return (Array.isArray(items) ? items : []).filter((item) => isObject(item) && item.state !== 'deleted');
}

/** Newest first; the id breaks ties so the order is stable across reloads. */
export function sortedInboxItems(items = [], { includeDeleted = false } = {}) {
  const list = includeDeleted ? (Array.isArray(items) ? items : []).filter(isObject) : activeInboxItems(items);
  return [...list].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    || String(b.id || '').localeCompare(String(a.id || '')));
}

export function inboxCounts(items = []) {
  const counts = { total: 0, draft: 0, open: 0, converted: 0, deleted: 0, active: 0 };
  for (const item of Array.isArray(items) ? items : []) {
    if (!isObject(item)) continue;
    counts.total += 1;
    if (INBOX_STATES.includes(item.state)) counts[item.state] += 1;
    if (item.state !== 'deleted') counts.active += 1;
  }
  return counts;
}

export function inboxKindLabelKey(kind) {
  return INBOX_KIND_KEYS[normalizeInboxKind(kind) || INBOX_DEFAULT_KIND];
}

export function inboxStateLabelKey(state) {
  return INBOX_STATE_KEYS[state] || INBOX_STATE_KEYS.draft;
}

export function inboxConversionLabelKey(type) {
  return INBOX_CONVERSION_KEYS[type] || INBOX_CONVERSION_KEYS.note;
}
