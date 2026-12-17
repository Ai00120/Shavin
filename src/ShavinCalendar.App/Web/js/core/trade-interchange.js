// Trade journal interchange (P6-06 / TRD-06).  A portable copy of the journal
// that the user owns: the JSON file is the restore format and carries its own
// metadata, format version and the document schema it was written from; the CSV
// file is a readable copy for spreadsheets and is never an import format.
//
// This module is pure: it reads no clock beyond the `exportedAt` it is given,
// touches no DOM, storage or network, and writes nothing.  It is deliberately
// not the application backup (P8-03 owns the whole-document restore with
// attachments); a journal export is a subset of the shared document (ADR-002)
// and keeps references, never copies of the calendar records.
import { APP_VERSION, SCHEMA_VERSION, utf8ByteLength } from './storage.js';
import {
  normalizeTradeEntry, tradeOutcomeStatus, evaluateTradeRules, TRADE_ENTRIES_MAX
} from './trade-journal.js';

export const TRADE_JOURNAL_FORMAT = 'shavin-trade-journal';
export const TRADE_JOURNAL_VERSION = 1;
// A journal export is a subset of a document capped at 5 MB, so the same
// ceiling applies to the portable copy; an over-cap export is refused with the
// limit instead of being written in half.
export const TRADE_JOURNAL_MAX_BYTES = 5 * 1024 * 1024;
export const TRADE_JOURNAL_FILE_NAME = 'ShavinTrades';
export const TRADE_JOURNAL_CSV_NOTE = 'read-only copy; restore from the JSON export';

const CSV_COLUMNS = Object.freeze([
  'id', 'state', 'date', 'sessionId', 'setup', 'rationale', 'invalidation',
  'riskMode', 'riskValue', 'checklistChecked', 'checklistTotal', 'templateVersion',
  'rules', 'outcome', 'pnlUnit', 'pnlValue', 'exitReason', 'adherence', 'lessons',
  'rulesFollowed', 'rulesViolated', 'rulesNotCompleted', 'links', 'attachmentCount',
  'closedAt', 'createdAt', 'updatedAt'
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(code, message, extra = {}) {
  return { ok: false, code, message, ...extra };
}

function tooLargeError() {
  const error = new Error('Trade journal is too large');
  error.code = 'too-large';
  error.limit = TRADE_JOURNAL_MAX_BYTES;
  return error;
}

/**
 * The portable payload: every entry is normalised first, so a damaged record is
 * refused at export time rather than written into a file the user believes is a
 * faithful copy.  Metadata names the format, the format version and the
 * document schema the records came from.
 */
export function buildTradeJournalExport(entries, options = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const trades = list.map((entry) => normalizeTradeEntry(entry));
  const payload = {
    format: TRADE_JOURNAL_FORMAT,
    version: TRADE_JOURNAL_VERSION,
    schemaVersion: SCHEMA_VERSION,
    appVersion: typeof options.appVersion === 'string' && options.appVersion ? options.appVersion : APP_VERSION,
    exportedAt: typeof options.exportedAt === 'string' && options.exportedAt
      ? options.exportedAt
      : new Date().toISOString(),
    count: trades.length,
    trades
  };
  if (typeof options.timeZone === 'string' && options.timeZone) payload.timeZone = options.timeZone;
  return payload;
}

export function serializeTradeJournal(entries, options = {}) {
  const json = JSON.stringify(buildTradeJournalExport(entries, options), null, 2);
  if (utf8ByteLength(json) > TRADE_JOURNAL_MAX_BYTES) throw tooLargeError();
  return json;
}

/**
 * Reads a journal file.  A wrong format, an unsupported format version or a
 * document schema newer than this build is refused outright instead of being
 * half-read; a single damaged record is reported in `rejected` while the rest of
 * the file still imports, so nothing is dropped silently.
 */
export function parseTradeJournal(text, options = {}) {
  if (typeof text !== 'string') return fail('invalid-type', 'Trade journal must be text');
  if (utf8ByteLength(text) > TRADE_JOURNAL_MAX_BYTES) {
    return fail('too-large', 'Trade journal is too large', { limit: TRADE_JOURNAL_MAX_BYTES });
  }
  let root;
  try {
    root = JSON.parse(text);
  } catch {
    return fail('invalid-json', 'Trade journal is not valid JSON');
  }
  if (!isObject(root)) return fail('invalid-format', 'Trade journal root must be an object');
  if (root.format !== TRADE_JOURNAL_FORMAT) return fail('wrong-format', 'Not a Shavin trade journal');
  if (!Number.isInteger(root.version) || root.version < 1) {
    return fail('invalid-format', 'Trade journal version is invalid');
  }
  if (root.version > TRADE_JOURNAL_VERSION) {
    return fail('unsupported-version', 'Trade journal version is newer than this build', { version: root.version });
  }
  const schema = options.schemaVersion ?? SCHEMA_VERSION;
  if (!Number.isInteger(root.schemaVersion) || root.schemaVersion < 1) {
    return fail('invalid-schema', 'Trade journal schema version is invalid');
  }
  if (root.schemaVersion > schema) {
    return fail('unsupported-schema', 'Trade journal schema is newer than this build', {
      schemaVersion: root.schemaVersion
    });
  }
  if (!Array.isArray(root.trades)) return fail('invalid-format', 'Trade journal has no records');
  const trades = [];
  const rejected = [];
  root.trades.forEach((raw, index) => {
    try {
      trades.push(normalizeTradeEntry(raw));
    } catch (error) {
      rejected.push({ index, reason: String(error?.message || error) });
    }
  });
  return {
    ok: true,
    metadata: {
      format: root.format,
      version: root.version,
      schemaVersion: root.schemaVersion,
      appVersion: typeof root.appVersion === 'string' ? root.appVersion : null,
      exportedAt: typeof root.exportedAt === 'string' ? root.exportedAt : null,
      timeZone: typeof root.timeZone === 'string' ? root.timeZone : null,
      count: root.trades.length
    },
    trades,
    rejected
  };
}

/**
 * Merges a parsed journal into the stored list.  The stable record id is the
 * key, so importing the same file twice adds nothing and an existing record is
 * never rewritten.  The entry cap is enforced here and reported, never exceeded
 * silently.  `exists(link)` is optional and only counts references whose target
 * is no longer in the document; the reference itself is preserved.
 */
export function mergeTradeJournal(existing, incoming, options = {}) {
  const max = Number.isInteger(options.max) && options.max >= 0 ? options.max : TRADE_ENTRIES_MAX;
  const exists = typeof options.exists === 'function' ? options.exists : null;
  const trades = (Array.isArray(existing) ? existing : []).filter(isObject).slice();
  const ids = new Set(trades.map((entry) => entry.id));
  const rejected = [];
  let added = 0;
  let skipped = 0;
  let danglingLinks = 0;
  (Array.isArray(incoming) ? incoming : []).forEach((raw, index) => {
    let entry;
    try {
      entry = normalizeTradeEntry(raw);
    } catch (error) {
      rejected.push({ index, reason: String(error?.message || error) });
      return;
    }
    if (ids.has(entry.id)) {
      skipped += 1;
      return;
    }
    if (trades.length >= max) {
      rejected.push({ index, reason: 'trade-over-limit', id: entry.id });
      return;
    }
    ids.add(entry.id);
    trades.push(entry);
    added += 1;
    for (const link of entry.links || []) {
      if (exists && !exists(link)) danglingLinks += 1;
    }
  });
  return { trades, added, skipped, rejected, danglingLinks };
}

function csvCell(value) {
  const text = value == null ? '' : String(value);
  // RFC 4180: quote a value that carries a delimiter, a quote or a newline, and
  // keep a leading/trailing space inside quotes so the cell survives a re-open.
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvRow(values) {
  return values.map(csvCell).join(',');
}

function tradeCsvValues(entry) {
  const outcome = tradeOutcomeStatus(entry);
  const rules = evaluateTradeRules(entry);
  const checklist = Array.isArray(entry.checklist) ? entry.checklist : [];
  return [
    entry.id,
    entry.state,
    entry.date,
    entry.sessionId,
    entry.setup,
    entry.rationale,
    entry.invalidation,
    entry.plannedRisk?.mode ?? '',
    entry.plannedRisk?.value,
    checklist.filter((item) => item.checked).length,
    checklist.length,
    entry.templateVersion,
    (Array.isArray(entry.rules) ? entry.rules : []).map((rule) => rule.text).join(' | '),
    outcome.outcome,
    outcome.pnl?.unit ?? '',
    outcome.pnl?.value,
    outcome.exitReason,
    outcome.adherence,
    outcome.lessons,
    rules.counts.followed,
    rules.counts.violated,
    rules.counts.notCompleted,
    (entry.links || []).map((link) => `${link.kind}:${link.id}`).join(' | '),
    outcome.attachments.length,
    outcome.closedAt,
    entry.createdAt,
    entry.updatedAt
  ];
}

/**
 * A readable copy of the same records.  The metadata travels in `#` comment
 * lines above the header row, so a spreadsheet shows the source and version
 * without a second file.  This is an export only: the JSON file is the restore
 * format, because a flat table cannot carry the checklist, rules and references
 * back without loss.
 */
export function serializeTradeJournalCsv(entries, options = {}) {
  const payload = buildTradeJournalExport(entries, options);
  const lines = [
    `# format=${payload.format}`,
    `# version=${payload.version}`,
    `# schemaVersion=${payload.schemaVersion}`,
    `# appVersion=${payload.appVersion}`,
    `# exportedAt=${payload.exportedAt}`,
    ...(payload.timeZone ? [`# timeZone=${payload.timeZone}`] : []),
    `# count=${payload.count}`,
    `# note=${TRADE_JOURNAL_CSV_NOTE}`,
    csvRow(CSV_COLUMNS)
  ];
  for (const entry of payload.trades) lines.push(csvRow(tradeCsvValues(entry)));
  // A trailing newline keeps the file a well-formed text file on every editor.
  const csv = `${lines.join('\r\n')}\r\n`;
  if (utf8ByteLength(csv) > TRADE_JOURNAL_MAX_BYTES) throw tooLargeError();
  return csv;
}

export const TRADE_JOURNAL_ERROR_KEYS = Object.freeze({
  'invalid-type': 'tradeImportInvalid',
  'invalid-json': 'tradeImportInvalid',
  'invalid-format': 'tradeImportInvalid',
  'wrong-format': 'tradeImportWrongFormat',
  'unsupported-version': 'tradeImportNewerVersion',
  'invalid-schema': 'tradeImportInvalid',
  'unsupported-schema': 'tradeImportNewerSchema',
  'too-large': 'fileTooLarge'
});

export function tradeJournalErrorKey(code) {
  return TRADE_JOURNAL_ERROR_KEYS[code] || 'tradeImportInvalid';
}
