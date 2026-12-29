// Trash management (SHV-05): browsing, restoring, permanently deleting and
// ageing out the records that SHV-04 only marked with `deletedAt`.
//
// The module is pure: no DOM, no storage, no clock of its own and no network.
// Every decision below is a value the caller passes in (the document, the
// instant, the retention switch), so a Node test exercises the whole policy
// without a browser or a Windows host.  Nothing here writes a document: each
// planner returns the arrays a caller assigns and one save goes through the
// normal validated path.
//
// Two rules shape the permanent-delete path:
//   1. A trashed record is the only thing a purge may remove.  An active record
//      is never touched, even when its id is named in the request.
//   2. A stored attachment file is deleted only when it is *proven*
//      unreferenced: the reference scan has to be complete, and the id must not
//      survive in any remaining record of any section.  When the scan cannot be
//      complete (an unknown top-level key, a damaged section, an unreadable
//      attachment entry) the file is retained and reported as an orphan
//      candidate instead of being deleted.
import { ATTACHMENT_STORE_ID } from './attachments.js';
import { isDeletionTimestamp, restoreRecord } from './record-lifecycle.js';
import { measureDocumentBytes, DOCUMENT_KEYS } from './storage.js';
import { wallParts } from './timezone.js';
import { restoreInboxItem } from './inbox.js';
import { restoreTradeEntry } from './trade-journal.js';

/** Retention window documented in docs/TRASH_FA.md and the settings hint. */
export const TRASH_RETENTION_DAYS = 30;
export const TRASH_KINDS = Object.freeze(['event', 'task', 'trade', 'inbox']);
export const TRASH_TITLE_MAX = 120;
export const TRASH_PREVIEW_MAX = 160;

/** The document section each kind lives in.  One table, no per-kind branching. */
export const TRASH_SECTIONS = Object.freeze({
  event: 'events',
  task: 'tasks',
  trade: 'trades',
  inbox: 'inbox'
});

export const TRASH_KIND_LABEL_KEYS = Object.freeze({
  event: 'trashKindEvent',
  task: 'trashKindTask',
  trade: 'trashKindTrade',
  inbox: 'trashKindInbox'
});

const DAY_MS = 24 * 60 * 60 * 1000;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === 'string' ? value : '');

function clip(value, max) {
  const source = text(value).replace(/\s+/g, ' ').trim();
  return source.length > max ? `${source.slice(0, max - 1)}…` : source;
}

/** First non-empty line of a capture, so a multi-line note keeps a short title. */
function firstLine(value) {
  const source = text(value);
  const index = source.indexOf('\n');
  return index >= 0 ? source.slice(0, index) : source;
}

/**
 * The instant a record entered the Trash, or `null` when it is active.  The
 * Inbox keeps its own `state: 'deleted'` machine, so both the state and the
 * timestamp have to agree before an item counts as deleted.
 */
export function trashDeletedAt(kind, record) {
  if (!isObject(record)) return null;
  if (kind === 'inbox' && record.state !== 'deleted') return null;
  return isDeletionTimestamp(record.deletedAt) ? record.deletedAt : null;
}

export function isTrashed(kind, record) {
  return trashDeletedAt(kind, record) !== null;
}

/** Short, human title of a trashed record.  Never the whole record. */
export function trashTitle(kind, record) {
  if (!isObject(record)) return '';
  if (kind === 'trade') return clip(record.setup, TRASH_TITLE_MAX);
  if (kind === 'inbox') return clip(firstLine(record.rawText), TRASH_TITLE_MAX);
  return clip(record.title, TRASH_TITLE_MAX);
}

/** Optional secondary line: still a short preview, never a full record dump. */
export function trashPreview(kind, record) {
  if (!isObject(record)) return '';
  let value = '';
  if (kind === 'event') value = record.description || record.location || '';
  else if (kind === 'task') value = record.nextAction || record.notes || '';
  else if (kind === 'trade') value = record.rationale || '';
  else if (kind === 'inbox') {
    const raw = text(record.rawText);
    const index = raw.indexOf('\n');
    value = index >= 0 ? raw.slice(index + 1) : '';
  }
  const preview = clip(value, TRASH_PREVIEW_MAX);
  return preview && preview !== trashTitle(kind, record) ? preview : '';
}

/** The day a deletion happened, in the reference zone, for the row label. */
export function trashDeletedDay(deletedAt, timeZoneId) {
  if (!isDeletionTimestamp(deletedAt)) return null;
  try {
    return wallParts(new Date(deletedAt), timeZoneId).date;
  } catch {
    return null;
  }
}

/** Raw stored ids of one record's attachment list, without normalising them away. */
function rawStoredIds(record) {
  const ids = [];
  for (const entry of list(record?.attachments)) {
    if (!isObject(entry)) continue;
    if (typeof entry.storedId === 'string' && ATTACHMENT_STORE_ID.test(entry.storedId)) ids.push(entry.storedId);
  }
  return ids;
}

/**
 * `storedId -> { active, trashed }` for the whole document.  This is the one
 * reference index the purge decisions use; it reads the raw attachment entries
 * so a damaged entry is counted as a reference instead of being normalised
 * away (which would make a referenced file look unreferenced).
 */
export function attachmentReferences(data = {}) {
  const map = new Map();
  for (const kind of TRASH_KINDS) {
    for (const record of list(data?.[TRASH_SECTIONS[kind]])) {
      if (!isObject(record)) continue;
      const deleted = isTrashed(kind, record);
      for (const storedId of rawStoredIds(record)) {
        const entry = map.get(storedId) || { active: 0, trashed: 0 };
        if (deleted) entry.trashed += 1;
        else entry.active += 1;
        map.set(storedId, entry);
      }
    }
  }
  return map;
}

/**
 * Whether the document can be scanned completely.  A `false` answer never
 * blocks the UI: it only downgrades a would-be deletion into "retain and
 * report", which is the safe side of an uncertain reference.
 */
export function referenceIntegrity(data = {}) {
  if (!isObject(data)) return { complete: false, reasons: ['document-not-an-object'] };
  const reasons = [];
  for (const key of Object.keys(data)) {
    // A key this build does not know is carried through verbatim (ADR-014), so
    // it could hold a reference this scan cannot see.
    if (!DOCUMENT_KEYS.includes(key)) reasons.push(`unknown-key:${key}`);
  }
  for (const kind of TRASH_KINDS) {
    const key = TRASH_SECTIONS[kind];
    const section = data[key];
    if (section === undefined || section === null) continue;
    if (!Array.isArray(section)) {
      reasons.push(`damaged-section:${key}`);
      continue;
    }
    section.forEach((record, index) => {
      if (!isObject(record)) {
        reasons.push(`damaged-record:${key}:${index}`);
        return;
      }
      const attachments = record.attachments;
      if (attachments === undefined || attachments === null) return;
      if (!Array.isArray(attachments)) {
        reasons.push(`damaged-attachments:${key}:${index}`);
        return;
      }
      attachments.forEach((entry, entryIndex) => {
        if (!isObject(entry)) {
          reasons.push(`damaged-attachment:${key}:${index}:${entryIndex}`);
          return;
        }
        // A link attachment has no stored file; anything else must carry a
        // resolvable store id or the file cannot be proven unreferenced.
        if (entry.type === 'link') return;
        if (typeof entry.storedId !== 'string' || !ATTACHMENT_STORE_ID.test(entry.storedId)) {
          reasons.push(`unresolved-attachment:${key}:${index}:${entryIndex}`);
        }
      });
    });
  }
  return { complete: reasons.length === 0, reasons };
}

/** Bytes of the trashed slice, measured in the same canonical form as the cap. */
function measureSlice(slice) {
  try {
    return measureDocumentBytes(slice);
  } catch {
    return 0;
  }
}

/**
 * The Trash view model: one row per deleted record, newest deletion first, plus
 * the counts and the estimated bytes the storage panel shows.  A record whose
 * marker is damaged is not shown as trashed (it never was deleted) and the
 * active views keep treating it as a normal record.
 */
export function buildTrashModel({ events, tasks, trades, inbox, timeZoneId, now } = {}) {
  const sections = { events, tasks, trades, inbox };
  const references = attachmentReferences(sections);
  const items = [];
  const slice = { events: [], tasks: [], trades: [], inbox: [] };
  const counts = { total: 0, event: 0, task: 0, trade: 0, inbox: 0 };
  let attachmentBytes = 0;
  const seenStoredIds = new Set();

  for (const kind of TRASH_KINDS) {
    const key = TRASH_SECTIONS[kind];
    for (const record of list(sections[key])) {
      if (!isObject(record)) continue;
      const deletedAt = trashDeletedAt(kind, record);
      if (!deletedAt) continue;
      const storedIds = rawStoredIds(record);
      let itemBytes = 0;
      for (const storedId of storedIds) {
        if (seenStoredIds.has(storedId)) continue;
        seenStoredIds.add(storedId);
        // Only a file no active record references can be freed by the Trash.
        if ((references.get(storedId)?.active || 0) > 0) continue;
        const entry = list(record.attachments).find((candidate) => candidate?.storedId === storedId);
        const size = Number(entry?.sizeBytes);
        if (Number.isFinite(size) && size > 0) itemBytes += size;
      }
      attachmentBytes += itemBytes;
      counts[kind] += 1;
      counts.total += 1;
      items.push({
        kind,
        id: typeof record.id === 'string' ? record.id : '',
        title: trashTitle(kind, record),
        preview: trashPreview(kind, record),
        deletedAt,
        deletedDay: trashDeletedDay(deletedAt, timeZoneId),
        recurring: kind === 'event' && Boolean(record.recurrence),
        attachmentCount: storedIds.length,
        attachmentBytes: itemBytes
      });
      slice[key].push(record);
    }
  }

  items.sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt))
    || TRASH_KINDS.indexOf(a.kind) - TRASH_KINDS.indexOf(b.kind)
    || String(a.id).localeCompare(String(b.id)));

  const recordBytes = measureSlice(slice);
  return {
    items,
    counts,
    retentionDays: TRASH_RETENTION_DAYS,
    generatedAt: typeof now === 'string' && now ? now : null,
    bytes: {
      records: recordBytes,
      attachments: attachmentBytes,
      total: recordBytes + attachmentBytes
    }
  };
}

/** `{ ok, section, records, record }` for one restore, or a reason code. */
export function planTrashRestore(data = {}, target = {}, context = {}) {
  const kind = target?.kind;
  const id = target?.id;
  if (!TRASH_KINDS.includes(kind) || typeof id !== 'string' || !id) {
    return { ok: false, reason: 'invalid-target' };
  }
  const key = TRASH_SECTIONS[kind];
  const records = list(data[key]);
  const index = records.findIndex((record) => record?.id === id);
  if (index < 0) return { ok: false, reason: 'missing' };
  if (!isTrashed(kind, records[index])) return { ok: false, reason: 'not-trashed' };

  let restored;
  try {
    // Restoring only drops the deletion marker: the id, the recurrence rule,
    // its overrides/exdates, the task dependencies, the trade relations, the
    // Inbox conversion trace and every attachment reference are the stored ones.
    restored = kind === 'inbox'
      ? restoreInboxItem(records[index], context)
      : kind === 'trade'
        ? restoreTradeEntry(records[index], context)
        : restoreRecord(records[index]);
  } catch {
    return { ok: false, reason: 'damaged' };
  }
  const next = [...records];
  next[index] = restored;
  return { ok: true, kind, section: key, records: next, record: restored };
}

/**
 * Permanent removal of the named records.  Only a trashed record can be
 * removed; an active id is reported in `skipped` and left exactly as it was.
 */
export function planTrashPurge(data = {}, targets = []) {
  const wanted = new Map();
  for (const target of list(targets)) {
    const kind = target?.kind;
    const id = target?.id;
    if (!TRASH_KINDS.includes(kind) || typeof id !== 'string' || !id) continue;
    if (!wanted.has(kind)) wanted.set(kind, new Set());
    wanted.get(kind).add(id);
  }

  const integrity = referenceIntegrity(data);
  const sections = {};
  const removed = { total: 0, event: 0, task: 0, trade: 0, inbox: 0 };
  const skipped = [];

  for (const kind of TRASH_KINDS) {
    const ids = wanted.get(kind);
    if (!ids?.size) continue;
    const key = TRASH_SECTIONS[kind];
    const records = list(data[key]);
    const kept = [];
    let changed = false;
    for (const record of records) {
      const id = typeof record?.id === 'string' ? record.id : '';
      if (id && ids.has(id)) {
        if (isTrashed(kind, record)) {
          removed[kind] += 1;
          removed.total += 1;
          changed = true;
          continue;
        }
        // An active record is never removed by a Trash purge.
        skipped.push({ kind, id, reason: 'active' });
      }
      kept.push(record);
    }
    if (changed) sections[key] = kept;
  }

  const before = attachmentReferences(data);
  const after = attachmentReferences({ ...data, ...sections });
  const freedStoredIds = [];
  const retainedStoredIds = [];
  const orphanCandidates = [];
  for (const [storedId, counts] of before) {
    if (counts.active > 0) {
      // An active record still points at the file, so the purge keeps it.
      retainedStoredIds.push(storedId);
      continue;
    }
    if ((after.get(storedId)?.trashed || 0) > 0) {
      // Another trashed record still points at the same file: it stays.
      retainedStoredIds.push(storedId);
      continue;
    }
    if (integrity.complete) freedStoredIds.push(storedId);
    else {
      retainedStoredIds.push(storedId);
      orphanCandidates.push(storedId);
    }
  }

  return {
    ok: removed.total > 0,
    sections,
    removed,
    skipped,
    freedStoredIds,
    retainedStoredIds,
    orphanCandidates,
    integrity
  };
}

/** The oldest instant a retained record may still carry. */
export function trashRetentionCutoff(now, retentionDays = TRASH_RETENTION_DAYS) {
  const base = now instanceof Date ? now.getTime() : Date.parse(String(now ?? ''));
  if (!Number.isFinite(base)) throw new TypeError('Trash retention needs a valid instant');
  const days = Number.isFinite(retentionDays) && retentionDays > 0 ? Math.trunc(retentionDays) : TRASH_RETENTION_DAYS;
  return new Date(base - days * DAY_MS).toISOString();
}

/**
 * Which records the automatic cleanup removes.  Deterministic: the caller owns
 * `now`, so a date-controlled test can move the clock instead of waiting.  A
 * disabled policy returns no target at all, which is the documented opt-out.
 */
export function planTrashRetention(data = {}, { now, retentionDays = TRASH_RETENTION_DAYS, enabled = true } = {}) {
  if (!enabled) return { enabled: false, cutoff: null, due: [], kept: 0, damaged: 0 };
  const cutoff = trashRetentionCutoff(now, retentionDays);
  const cutoffMs = Date.parse(cutoff);
  const model = buildTrashModel({ ...data, now: typeof now === 'string' ? now : new Date(now).toISOString() });
  const due = [];
  let damaged = 0;
  for (const item of model.items) {
    const at = Date.parse(item.deletedAt);
    if (!Number.isFinite(at)) {
      damaged += 1;
      continue;
    }
    if (at <= cutoffMs) due.push({ kind: item.kind, id: item.id });
  }
  return { enabled: true, cutoff, due, kept: model.items.length - due.length - damaged, damaged };
}
