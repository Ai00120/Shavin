// Reversible record deletion (SHV-04).
//
// Deleting a user record is a state change, not a removal: an event, task or
// trade keeps its place in the shared document with a `deletedAt` timestamp, so
// Undo can restore the exact record and a full-document export still carries
// what the user deleted.  The predicate lives here, without imports, so every
// consumer (views, search, reports, reminders, task graph) can agree on one
// definition without a circular module graph; `model.js` re-exports it.
//
// The Inbox is deliberately not part of this flag: it already owns a
// `state: 'deleted'` + `deletedAt` machine (see inbox.js), and a second flag on
// the same record would be two conflicting sources of truth.
export const UNDO_WINDOW_MS = 15000;

/** A deletion timestamp is an ISO instant; anything else is not a deletion. */
export function isDeletionTimestamp(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T/.test(value)
    && !Number.isNaN(Date.parse(value));
}

/** Keeps a valid timestamp and turns anything else into `null` (active). */
export function normalizeDeletedAt(value) {
  return isDeletionTimestamp(value) ? value : null;
}

/** Missing `deletedAt` means active, which is every record written before SHV-04. */
export function isRecordDeleted(record) {
  return isDeletionTimestamp(record?.deletedAt);
}

/** The records a view may show; a damaged or missing list is empty, not an error. */
export function activeRecords(list) {
  return (Array.isArray(list) ? list : []).filter((record) => !isRecordDeleted(record));
}

/**
 * Marks one record deleted.  The returned object is a copy, so a caller that
 * keeps the previous value (the Undo snapshot) still holds the active record.
 * A second delete keeps the first timestamp: the record was deleted once.
 */
export function markRecordDeleted(record, context = {}) {
  if (!record || typeof record !== 'object') throw new TypeError('Record must be an object');
  if (isRecordDeleted(record)) return { ...record };
  const now = context.now || new Date().toISOString();
  return { ...record, deletedAt: now };
}

/** Restores a record by dropping the marker; the record itself never changed. */
export function restoreRecord(record) {
  if (!record || typeof record !== 'object') throw new TypeError('Record must be an object');
  if (!isRecordDeleted(record)) return { ...record };
  const { deletedAt: _deletedAt, ...rest } = record;
  return rest;
}
