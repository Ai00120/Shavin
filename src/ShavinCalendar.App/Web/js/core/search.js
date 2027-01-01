// Unified exact local search (P4-07 / CAP-07).  One query over the shared
// document: events, tasks, daily notes, inbox captures and trade plans.
//
// Three rules shape the module:
//   1. Exact, not semantic.  A record matches when every query token appears in
//      one of its own text fields after Persian/Arabic normalisation.  No
//      stemming, no fuzzy matching, no model and no network (ADR-004, ADR-008
//      keeps a semantic index for a later, separately benchmarked task).
//   2. The index is derived, never stored.  It lives in memory, is rebuilt from
//      the document on demand and can be updated or removed per record, so the
//      document, the schema version and the 5 MB data file are untouched.
//   3. Nothing is invented.  A result carries the record's kind, its own date
//      and a reference back to the record (`source: { kind, id }`); a record
//      without a date is reported as excluded when a date filter is applied
//      instead of being given a made-up day.
//
// The module is pure: no DOM, no storage import, no clock and no logging, so a
// query can never leak record text into the diagnostic log (SEC-02).
import { compareISO, isValidISO } from './civil.js';
import { isValidTimeZone, wallParts } from './timezone.js';
import { jalaliToISO, parseJalaliDateKey } from './jalali.js';
import { isRecordDeleted } from './record-lifecycle.js';

/** Every record kind the index covers. */
export const SEARCH_KINDS = Object.freeze(['event', 'task', 'note', 'inbox', 'trade']);

/** The text fields a record can match on. */
export const SEARCH_FIELDS = Object.freeze(['title', 'description', 'location', 'note', 'task', 'inbox', 'trade']);

export const SEARCH_SORT_MODES = Object.freeze(['relevance', 'date-desc', 'date-asc', 'title']);

/** A query longer than this is refused, never silently truncated. */
export const SEARCH_QUERY_MAX = 200;
/** Rendered results per query; the real total is always reported. */
export const SEARCH_MAX_RESULTS = 500;
export const SEARCH_PREVIEW_MAX = 160;
export const SEARCH_TITLE_MAX = 120;

export const SEARCH_KIND_LABEL_KEYS = Object.freeze({
  event: 'searchKindEvent',
  task: 'searchKindTask',
  note: 'searchKindNote',
  inbox: 'searchKindInbox',
  trade: 'searchKindTrade'
});

export const SEARCH_FIELD_LABEL_KEYS = Object.freeze({
  title: 'searchFieldTitle',
  description: 'searchFieldDescription',
  location: 'searchFieldLocation',
  note: 'searchFieldNote',
  task: 'searchFieldTask',
  inbox: 'searchFieldInbox',
  trade: 'searchFieldTrade'
});

export const SEARCH_SORT_LABEL_KEYS = Object.freeze({
  relevance: 'searchSortRelevance',
  'date-desc': 'searchSortDateDesc',
  'date-asc': 'searchSortDateAsc',
  title: 'searchSortTitle'
});

/** Statements the page makes out loud; each one has a UI string. */
export const SEARCH_LIMITATION_KEYS = Object.freeze({
  'exact-only': 'searchLimitExactOnly',
  'undated-excluded': 'searchLimitUndated'
});

const FIELD_WEIGHTS = Object.freeze({
  title: 6,
  location: 3,
  description: 2,
  note: 3,
  task: 3,
  inbox: 4,
  trade: 3
});

// Arabic/Persian letters that Persian readers treat as the same letter.  The
// fold is one-way (towards the Persian form) so an index and a query built from
// different keyboards still meet.
const CHAR_FOLD = new Map([
  ['\u064A', '\u06CC'], // ي → ی
  ['\u0649', '\u06CC'], // ى → ی
  ['\u0626', '\u06CC'], // ئ → ی
  ['\u06D2', '\u06CC'], // ے → ی
  ['\u0643', '\u06A9'], // ك → ک
  ['\u0623', '\u0627'], // أ → ا
  ['\u0625', '\u0627'], // إ → ا
  ['\u0622', '\u0627'], // آ → ا
  ['\u0671', '\u0627'], // ٱ → ا
  ['\u0672', '\u0627'],
  ['\u0673', '\u0627'],
  ['\u0629', '\u0647'], // ة → ه
  ['\u06C0', '\u0647'], // ۀ → ه
  ['\u0624', '\u0648'], // ؤ → و
  ['\u066B', '.'],      // Arabic decimal separator
  ['\u066C', '']        // Arabic thousands separator
]);

// Harakat, Quranic marks, the tatweel and bidi/zero-width controls that carry
// no searchable text.  ZWNJ/ZWJ are *separators* (below), not ignored, because
// "نیم‌فاصله" and "نیم فاصله" must find each other.
const IGNORED_CHAR = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;
const SEPARATOR_CHAR = /[\s\u00A0\u2000-\u200A\u200C\u200D\u2028\u2029\u202F\u205F]/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : '');

function clip(value, max) {
  const source = text(value).trim();
  return source.length > max ? `${source.slice(0, max - 1)}…` : source;
}

function foldChar(ch) {
  const code = ch.codePointAt(0);
  if (code >= 0x06F0 && code <= 0x06F9) return String(code - 0x06F0); // Persian digits
  if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660); // Arabic-Indic digits
  return CHAR_FOLD.get(ch) ?? ch;
}

/**
 * Normalises text and keeps the map from every normalised character back to
 * its source index, so a preview can be cut from the user's own text instead of
 * from the folded copy.
 */
function normalizeMapped(value) {
  const source = text(value);
  let normalized = '';
  const map = [];
  let spacePending = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (IGNORED_CHAR.test(ch)) continue;
    if (SEPARATOR_CHAR.test(ch)) {
      spacePending = normalized.length > 0;
      continue;
    }
    const folded = foldChar(ch).toLowerCase();
    if (spacePending) {
      normalized += ' ';
      map.push(i);
      spacePending = false;
    }
    for (const piece of folded) {
      normalized += piece;
      map.push(i);
    }
  }
  return { text: normalized, map };
}

/**
 * The one normalisation used for both the index and the query: Arabic letter
 * variants folded to Persian, harakat/tatweel/bidi marks dropped, Persian and
 * Arabic-Indic digits mapped to Latin, ZWNJ/ZWJ and whitespace collapsed to one
 * space, Latin text lower-cased.
 */
export function normalizeSearchText(value) {
  return normalizeMapped(value).text;
}

function queryTokens(query) {
  const source = text(query);
  if (source.length > SEARCH_QUERY_MAX) throw new RangeError(`Search query exceeds ${SEARCH_QUERY_MAX} characters`);
  const normalized = normalizeSearchText(source);
  return normalized ? normalized.split(' ').filter(Boolean) : [];
}

function normalizeKinds(kinds) {
  if (kinds == null) return [...SEARCH_KINDS];
  if (!Array.isArray(kinds) || !kinds.length) throw new RangeError('Search kinds must be a non-empty list');
  const out = [];
  for (const kind of kinds) {
    if (!SEARCH_KINDS.includes(kind)) throw new RangeError(`Unknown search kind: ${kind}`);
    if (!out.includes(kind)) out.push(kind);
  }
  return out;
}

function normalizeRange(from, to) {
  if (from != null && !isValidISO(from)) throw new RangeError('Search range start is invalid');
  if (to != null && !isValidISO(to)) throw new RangeError('Search range end is invalid');
  if (from && to && compareISO(from, to) > 0) throw new RangeError('Search range start is after its end');
  return { from: from || null, to: to || null };
}

function normalizeLimit(limit) {
  if (limit == null) return SEARCH_MAX_RESULTS;
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('Search limit must be a positive integer');
  return Math.min(limit, SEARCH_MAX_RESULTS);
}

function noteISO(key) {
  try {
    const { jy, jm, jd } = parseJalaliDateKey(key);
    const iso = jalaliToISO(jy, jm, jd);
    return isValidISO(iso) ? iso : null;
  } catch {
    return null;
  }
}

function instantDate(value, timeZoneId) {
  if (typeof value !== 'string' || !value) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  return wallParts(at, timeZoneId).date;
}

function field(name, value, weight = FIELD_WEIGHTS[name]) {
  const raw = text(value);
  return raw.trim() ? { field: name, text: raw, weight } : null;
}

function fieldsOf(list) {
  return list.filter(Boolean);
}

/** The searchable text of one record, per kind.  Nothing is derived or added. */
function entrySource(kind, record, timeZoneId) {
  if (kind === 'event') {
    if (!record.id || isRecordDeleted(record)) return null;
    return {
      id: record.id,
      title: clip(record.title, SEARCH_TITLE_MAX),
      date: isValidISO(record.start?.date) ? record.start.date : null,
      fields: fieldsOf([
        field('title', record.title),
        field('description', record.description),
        field('location', record.location)
      ])
    };
  }
  if (kind === 'task') {
    if (!record.id || isRecordDeleted(record)) return null;
    const body = [record.notes, record.nextAction, record.waitingReason].filter((part) => text(part).trim()).join('\n');
    return {
      id: record.id,
      title: clip(record.title, SEARCH_TITLE_MAX),
      date: isValidISO(record.dueDate) ? record.dueDate : null,
      fields: fieldsOf([
        field('title', record.title),
        field('task', body)
      ])
    };
  }
  if (kind === 'note') {
    if (!record.id) return null;
    return {
      id: record.id,
      title: clip(record.text, SEARCH_TITLE_MAX),
      date: noteISO(record.id),
      fields: fieldsOf([field('note', record.text)])
    };
  }
  if (kind === 'inbox') {
    if (!record.id || record.state === 'deleted') return null;
    return {
      id: record.id,
      title: clip(record.rawText, SEARCH_TITLE_MAX),
      date: instantDate(record.createdAt, timeZoneId),
      fields: fieldsOf([field('inbox', record.rawText)])
    };
  }
  if (kind === 'trade') {
    if (!record.id || isRecordDeleted(record)) return null;
    const post = isObject(record.postTrade) ? record.postTrade : {};
    const checklist = Array.isArray(record.checklist)
      ? record.checklist.map((item) => text(item?.label)).filter((label) => label.trim())
      : [];
    const rules = Array.isArray(record.rules) ? record.rules.map((rule) => text(rule?.text)) : [];
    const body = [
      record.rationale, record.invalidation, post.lessons, post.exitReason,
      ...checklist, ...rules
    ].filter((part) => text(part).trim()).join('\n');
    const heading = text(record.setup).trim() || text(record.rationale).trim() || record.id;
    return {
      id: record.id,
      title: clip(heading, SEARCH_TITLE_MAX),
      date: isValidISO(record.date) ? record.date : null,
      fields: fieldsOf([
        field('title', record.setup),
        field('trade', body)
      ])
    };
  }
  return null;
}

function createEntry(kind, source) {
  const fields = [];
  for (const item of source.fields) {
    const mapped = normalizeMapped(item.text);
    if (!mapped.text) continue;
    fields.push({ field: item.field, weight: item.weight, text: mapped.text, raw: item.text, map: mapped.map });
  }
  if (!fields.length) return null;
  return {
    key: `${kind}:${source.id}`,
    kind,
    id: source.id,
    title: source.title,
    date: source.date,
    fields,
    haystack: fields.map((item) => item.text).join('\n')
  };
}

/**
 * A search index is a plain in-memory map keyed by `kind:id`.  It is never
 * serialised, so a query cannot change the document and the data file keeps its
 * exact size and shape.
 */
export function createSearchIndex({ timeZoneId = 'UTC' } = {}) {
  if (!isValidTimeZone(timeZoneId)) throw new RangeError(`Invalid time zone: ${timeZoneId}`);
  return { timeZoneId, entries: new Map() };
}

export function indexedCount(index) {
  return index?.entries?.size || 0;
}

/**
 * Adds or replaces one record.  The key is `kind:id`, so re-indexing an edited
 * record overwrites its old text instead of leaving a second, stale copy.
 */
export function upsertSearchRecord(index, kind, record) {
  if (!SEARCH_KINDS.includes(kind)) throw new RangeError(`Unknown search kind: ${kind}`);
  const id = isObject(record) && record.id ? record.id : null;
  const source = id ? entrySource(kind, record, index.timeZoneId) : null;
  const entry = source ? createEntry(kind, source) : null;
  if (!entry) {
    // A record that lost its last text must not keep matching its old words.
    if (id) index.entries.delete(`${kind}:${id}`);
    return null;
  }
  index.entries.set(entry.key, entry);
  return entry;
}

/** Drops one record; an id that was never indexed is a no-op, not an error. */
export function removeSearchRecord(index, kind, id) {
  if (!SEARCH_KINDS.includes(kind)) throw new RangeError(`Unknown search kind: ${kind}`);
  return index.entries.delete(`${kind}:${id}`);
}

/**
 * The records the index covers, in the order `buildSearchIndex` visits them.
 *
 * The list is derived and never stored; it exists so the same walk can be run
 * whole (here) or one item at a time by the page's slicing driver (ADR-018),
 * and both produce the same index because both upsert the same items in the
 * same order.
 */
export function searchIndexSources(document = {}) {
  const source = isObject(document) ? document : {};
  const items = [];
  for (const event of Array.isArray(source.events) ? source.events : []) items.push({ kind: 'event', record: event });
  for (const task of Array.isArray(source.tasks) ? source.tasks : []) items.push({ kind: 'task', record: task });
  if (isObject(source.notes)) {
    for (const [key, value] of Object.entries(source.notes)) {
      items.push({ kind: 'note', record: { id: key, text: value } });
    }
  }
  for (const item of Array.isArray(source.inbox) ? source.inbox : []) items.push({ kind: 'inbox', record: item });
  for (const trade of Array.isArray(source.trades) ? source.trades : []) items.push({ kind: 'trade', record: trade });
  return items;
}

/** Builds an index from a prepared `searchIndexSources` list. */
export function buildSearchIndexFromSources(sources, { timeZoneId = 'UTC' } = {}) {
  const index = createSearchIndex({ timeZoneId });
  for (const source of sources) upsertSearchRecord(index, source.kind, source.record);
  return index;
}

/**
 * Builds the whole index from a document.  This is also the rebuild path: the
 * index holds no state a restored document could not reproduce.
 */
export function buildSearchIndex(document = {}, { timeZoneId = 'UTC' } = {}) {
  return buildSearchIndexFromSources(searchIndexSources(document), { timeZoneId });
}

export const rebuildSearchIndex = buildSearchIndex;

function previewFor(item, tokens) {
  let anchor = -1;
  for (const token of tokens) {
    const at = item.text.indexOf(token);
    if (at >= 0 && (anchor < 0 || at < anchor)) anchor = at;
  }
  if (anchor < 0) return { field: item.field, text: clip(item.raw, SEARCH_PREVIEW_MAX) };
  const rawIndex = item.map[anchor] ?? 0;
  const start = Math.max(0, rawIndex - 40);
  const body = item.raw.slice(start, start + SEARCH_PREVIEW_MAX).trim();
  const prefix = start > 0 ? '…' : '';
  const suffix = start + SEARCH_PREVIEW_MAX < item.raw.length ? '…' : '';
  return { field: item.field, text: `${prefix}${body}${suffix}` };
}

function scoreEntry(entry, tokens) {
  let score = 0;
  const matchedFields = [];
  let preview = null;
  for (const item of entry.fields) {
    let hits = 0;
    for (const token of tokens) if (item.text.includes(token)) hits += 1;
    if (!hits) continue;
    matchedFields.push(item.field);
    score += item.weight * hits;
    if (!preview) preview = previewFor(item, tokens);
  }
  if (!preview && entry.fields.length) preview = previewFor(entry.fields[0], []);
  return { score, matchedFields, preview };
}

const byDateDesc = (a, b) => (a.date && b.date ? compareISO(b.date, a.date) : a.date ? -1 : b.date ? 1 : 0);
const byDateAsc = (a, b) => (a.date && b.date ? compareISO(a.date, b.date) : a.date ? -1 : b.date ? 1 : 0);
const byTitle = (a, b) => a.title.localeCompare(b.title, 'fa');
const byKey = (a, b) => (a.kind === b.kind ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : (a.kind < b.kind ? -1 : 1));

function comparator(sort) {
  const byScore = (a, b) => b.score - a.score;
  if (sort === 'date-desc') return (a, b) => byDateDesc(a, b) || byScore(a, b) || byTitle(a, b) || byKey(a, b);
  if (sort === 'date-asc') return (a, b) => byDateAsc(a, b) || byScore(a, b) || byTitle(a, b) || byKey(a, b);
  if (sort === 'title') return (a, b) => byTitle(a, b) || byDateDesc(a, b) || byKey(a, b);
  return (a, b) => byScore(a, b) || byDateDesc(a, b) || byTitle(a, b) || byKey(a, b);
}

/**
 * Runs one exact query.
 *
 * Every query token must appear in the record (AND), a token may appear in any
 * of its fields, and an empty query lists what the filters allow.  A date filter
 * only keeps records that have a date, and the count of undated records it left
 * out is reported so the page can say so.
 */
export function searchIndex(index, query = '', options = {}) {
  const tokens = queryTokens(query);
  const kinds = normalizeKinds(options.kinds);
  const { from, to } = normalizeRange(options.from, options.to);
  const sort = options.sort ?? 'relevance';
  if (!SEARCH_SORT_MODES.includes(sort)) throw new RangeError(`Unknown search sort: ${sort}`);
  const limit = normalizeLimit(options.limit);

  const results = [];
  let total = 0;
  let excludedUndated = 0;
  for (const entry of index.entries.values()) {
    if (!kinds.includes(entry.kind)) continue;
    if (from || to) {
      if (!entry.date) {
        excludedUndated += 1;
        continue;
      }
      if (from && compareISO(entry.date, from) < 0) continue;
      if (to && compareISO(entry.date, to) > 0) continue;
    }
    if (tokens.length && !tokens.every((token) => entry.haystack.includes(token))) continue;
    total += 1;
    const { score, matchedFields, preview } = scoreEntry(entry, tokens);
    results.push({
      kind: entry.kind,
      id: entry.id,
      title: entry.title,
      date: entry.date,
      source: { kind: entry.kind, id: entry.id },
      score,
      matchedFields,
      preview
    });
  }
  results.sort(comparator(sort));
  return {
    query: text(query),
    tokens,
    kinds,
    from,
    to,
    sort,
    limit,
    total,
    truncated: total > limit,
    excludedUndated,
    results: results.slice(0, limit)
  };
}

/** Convenience for a one-off query; the UI keeps its index between queries. */
export function searchDocument(document = {}, query = '', options = {}) {
  return searchIndex(buildSearchIndex(document, { timeZoneId: options.timeZoneId }), query, options);
}
