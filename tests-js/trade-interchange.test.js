// Trade journal interchange (P6-06 / TRD-06).  The portable JSON file carries
// its own metadata, format version and document schema; importing it twice adds
// nothing; the size cap and the entry cap are reported instead of exceeded; and
// the shared references survive the round-trip without ever becoming a copy of
// the calendar record.  The trade section needs no migration of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRADE_JOURNAL_FORMAT, TRADE_JOURNAL_VERSION, TRADE_JOURNAL_MAX_BYTES, TRADE_JOURNAL_FILE_NAME,
  TRADE_JOURNAL_ERROR_KEYS, buildTradeJournalExport, serializeTradeJournal, parseTradeJournal,
  mergeTradeJournal, serializeTradeJournalCsv, tradeJournalErrorKey
} from '../src/ShavinCalendar.App/Web/js/core/trade-interchange.js';
import {
  createTradeEntry, updateTradeEntry, updateTradeLinks, approveTradePlan, recordTradeOutcome,
  normalizeTradeEntry, tradeLinkErrors, tradeLinkLabelKey, TRADE_LINKS_MAX, TRADE_LINK_ID_MAX,
  TRADE_ENTRIES_MAX, TRADE_LINK_KINDS, TRADE_LINK_LABEL_KEYS
} from '../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import {
  SCHEMA_VERSION, APP_VERSION, createDefaultData, upgradeData, validateData, serializeData,
  parseDataJson, mergeEvents
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const NOW = '2026-12-16T09:00:00.000Z';
const LATER = '2026-12-16T10:30:00.000Z';
const TODAY = '2026-12-16';

const clone = (value) => JSON.parse(JSON.stringify(value));

function draft(overrides = {}) {
  let entry = createTradeEntry({ date: TODAY }, { now: NOW });
  entry = updateTradeEntry(entry, {
    setup: 'شکست ساختار در ناحیه‌ی تقاضا',
    rationale: 'دو بار تست شده و بازگشته است.',
    invalidation: 'بسته شدن روزانه زیر کف ناحیه.',
    plannedRisk: { mode: 'percent', value: 1.5 },
    checklist: entry.checklist.map((item) => ({ ...item, checked: true })),
    ...overrides
  }, { now: NOW });
  return entry;
}

function approved(overrides = {}) {
  const entry = approveTradePlan(draft(overrides), { now: NOW });
  return recordTradeOutcome(entry, {
    outcome: 'win',
    pnl: { unit: 'r', value: 2.5 },
    exitReason: 'رسیدن به هدف',
    adherence: 'full',
    lessons: 'صبوری جواب داد'
  }, { now: LATER });
}

test('the export carries its format, format version, document schema and app version', () => {
  const payload = buildTradeJournalExport([draft()], {
    exportedAt: '2026-12-17T08:00:00.000Z',
    timeZone: 'Asia/Tehran'
  });
  assert.equal(payload.format, TRADE_JOURNAL_FORMAT);
  assert.equal(payload.version, TRADE_JOURNAL_VERSION);
  assert.equal(payload.schemaVersion, SCHEMA_VERSION);
  assert.equal(payload.schemaVersion, SCHEMA_VERSION, 'the payload carries the current document schema');
  assert.equal(payload.appVersion, APP_VERSION);
  assert.equal(payload.exportedAt, '2026-12-17T08:00:00.000Z');
  assert.equal(payload.timeZone, 'Asia/Tehran');
  assert.equal(payload.count, 1);
  assert.equal(payload.trades.length, 1);
  assert.equal(TRADE_JOURNAL_FILE_NAME, 'ShavinTrades');
});

test('a journal round-trip keeps every field, the links and the recorded outcome', () => {
  const entry = updateTradeLinks(approved(), [
    { kind: 'event', id: 'evt_session' },
    { kind: 'task', id: 'task_review' },
    { kind: 'note', id: '1405/09/25' }
  ], { now: LATER });
  const json = serializeTradeJournal([entry], { exportedAt: NOW, timeZone: 'UTC' });
  const parsed = parseTradeJournal(json);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rejected.length, 0);
  assert.deepEqual(parsed.trades, [entry], 'the record comes back byte-for-byte');
  assert.deepEqual(parsed.trades[0].links, entry.links, 'references survive the round-trip');
  assert.equal(parsed.trades[0].postTrade.outcome, 'win');
  assert.equal(parsed.trades[0].postTrade.pnl.unit, 'r');
  assert.equal(parsed.metadata.schemaVersion, SCHEMA_VERSION);
  assert.equal(parsed.metadata.count, 1);
});

test('a link is a reference, not a copy: the export holds ids only', () => {
  const entry = updateTradeLinks(draft(), [{ kind: 'event', id: 'evt_1' }], { now: NOW });
  const payload = buildTradeJournalExport([entry]);
  const serialised = JSON.stringify(payload);
  assert.equal(serialised.includes('"links":[{"kind":"event","id":"evt_1"}]'), true);
  assert.equal(/"path"|"storedPath"|file:\/\//.test(serialised), false, 'no filesystem path is written');
});

test('importing the same file twice adds nothing and never rewrites a stored record', () => {
  const first = draft();
  const parsed = parseTradeJournal(serializeTradeJournal([first], { exportedAt: NOW }));

  const once = mergeTradeJournal([], parsed.trades);
  assert.equal(once.added, 1);
  assert.equal(once.skipped, 0);
  assert.deepEqual(once.trades, [first]);

  const twice = mergeTradeJournal(once.trades, parsed.trades);
  assert.equal(twice.added, 0, 'a second import of the same file adds nothing');
  assert.equal(twice.skipped, 1);
  assert.equal(twice.trades.length, 1);

  // A record edited after the export is not replaced by the older copy.
  const edited = updateTradeEntry(once.trades[0], { setup: 'ستاپ ویرایش‌شده' }, { now: LATER });
  const third = mergeTradeJournal([edited], parsed.trades);
  assert.equal(third.added, 0);
  assert.equal(third.trades[0].setup, 'ستاپ ویرایش‌شده');
});

test('the entry cap is enforced and reported, never exceeded silently', () => {
  const entries = Array.from({ length: 3 }, (_, index) => draft({ setup: `طرح ${index}` }));
  const parsed = parseTradeJournal(serializeTradeJournal(entries, { exportedAt: NOW }));
  const result = mergeTradeJournal([], parsed.trades, { max: 2 });
  assert.equal(result.added, 2);
  assert.equal(result.trades.length, 2);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].reason, 'trade-over-limit');
  assert.equal(TRADE_ENTRIES_MAX, 200);
});

test('the file cap is refused with its limit and an explicit error code', () => {
  const tooBig = `{"format":"${TRADE_JOURNAL_FORMAT}"}${' '.repeat(TRADE_JOURNAL_MAX_BYTES)}`;
  const parsed = parseTradeJournal(tooBig);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.code, 'too-large');
  assert.equal(parsed.limit, TRADE_JOURNAL_MAX_BYTES);
  assert.equal(tradeJournalErrorKey('too-large'), 'fileTooLarge');
});

test('a wrong format, a newer file version or a newer schema is refused whole', () => {
  const good = JSON.parse(serializeTradeJournal([draft()], { exportedAt: NOW }));

  const wrongFormat = parseTradeJournal(JSON.stringify({ ...good, format: 'other-app' }));
  assert.equal(wrongFormat.ok, false);
  assert.equal(wrongFormat.code, 'wrong-format');

  const newerVersion = parseTradeJournal(JSON.stringify({ ...good, version: TRADE_JOURNAL_VERSION + 1 }));
  assert.equal(newerVersion.ok, false);
  assert.equal(newerVersion.code, 'unsupported-version');

  const newerSchema = parseTradeJournal(JSON.stringify({ ...good, schemaVersion: SCHEMA_VERSION + 1 }));
  assert.equal(newerSchema.ok, false);
  assert.equal(newerSchema.code, 'unsupported-schema');

  assert.equal(parseTradeJournal('not json').code, 'invalid-json');
  assert.equal(parseTradeJournal(JSON.stringify({ ...good, trades: 'nope' })).code, 'invalid-format');
});

test('one damaged record is reported while the rest of the file still imports', () => {
  const good = draft();
  const payload = {
    format: TRADE_JOURNAL_FORMAT,
    version: TRADE_JOURNAL_VERSION,
    schemaVersion: SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: NOW,
    count: 2,
    trades: [good, { ...good, id: 'trade_bad', date: 'not-a-date' }]
  };
  const parsed = parseTradeJournal(JSON.stringify(payload));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.trades.length, 1);
  assert.equal(parsed.rejected.length, 1);
  assert.equal(parsed.rejected[0].index, 1);
  assert.equal(parsed.rejected[0].reason, 'Trade entry date is invalid');

  const merged = mergeTradeJournal([], parsed.trades);
  assert.equal(merged.added, 1);
  assert.equal(merged.rejected.length, 0);
});

test('an imported reference whose target is gone is counted, not dropped', () => {
  const entry = updateTradeLinks(draft(), [
    { kind: 'event', id: 'evt_known' },
    { kind: 'task', id: 'task_missing' }
  ], { now: NOW });
  const parsed = parseTradeJournal(serializeTradeJournal([entry], { exportedAt: NOW }));
  const result = mergeTradeJournal([], parsed.trades, {
    exists: (link) => link.kind === 'event' && link.id === 'evt_known'
  });
  assert.equal(result.added, 1);
  assert.equal(result.danglingLinks, 1);
  assert.equal(result.trades[0].links.length, 2, 'the reference itself is preserved');
});

test('the CSV copy carries the same metadata and escapes user text', () => {
  const entry = draft({ setup: 'setup, with comma', rationale: 'first line\nsecond "quoted" line' });
  const csv = serializeTradeJournalCsv([entry], { exportedAt: NOW, timeZone: 'UTC' });
  const lines = csv.split('\r\n');
  assert.equal(lines[0], `# format=${TRADE_JOURNAL_FORMAT}`);
  assert.equal(lines[1], `# version=${TRADE_JOURNAL_VERSION}`);
  assert.equal(lines[2], `# schemaVersion=${SCHEMA_VERSION}`);
  assert.equal(lines[3], `# appVersion=${APP_VERSION}`);
  assert.equal(lines[4], `# exportedAt=${NOW}`);
  assert.equal(lines[5], '# timeZone=UTC');
  assert.equal(lines[6], '# count=1');
  assert.match(lines[7], /^# note=/);
  assert.match(lines[8], /^id,state,date,sessionId,setup,/);
  assert.equal(csv.includes('"setup, with comma"'), true, 'a comma keeps the cell quoted');
  assert.equal(csv.includes('"first line\nsecond ""quoted"" line"'), true, 'a quote is doubled and a newline is kept');
  assert.equal(csv.endsWith('\r\n'), true, 'the file ends with one line break');
  assert.equal(csv.includes('evt_'), false, 'an entry without links writes an empty links cell');

  const persian = serializeTradeJournalCsv([draft({ setup: 'ستاپ، با ویرگول' })], { exportedAt: NOW });
  assert.equal(persian.includes('ستاپ، با ویرگول'), true, 'the Persian comma is not a CSV delimiter');
});

test('the CSV copy includes the links and never a path', () => {
  const entry = updateTradeLinks(approved(), [{ kind: 'note', id: '1405/09/25' }], { now: LATER });
  const csv = serializeTradeJournalCsv([entry], { exportedAt: NOW });
  assert.equal(csv.includes('note:1405/09/25'), true);
  assert.equal(csv.includes('path'), false);
  assert.equal(csv.includes('storedId'), false);
});

test('links are bounded, deduplicated and only of a known kind', () => {
  const many = Array.from({ length: TRADE_LINKS_MAX + 4 }, (_, index) => ({ kind: 'event', id: `evt_${index}` }));
  const entry = normalizeTradeEntry({
    date: TODAY,
    links: [
      ...many,
      { kind: 'event', id: 'evt_0' },
      { kind: 'trade', id: 'trade_1' },
      { kind: 'task', id: '   ' },
      { kind: 'note', id: 'x'.repeat(TRADE_LINK_ID_MAX + 20) }
    ]
  });
  assert.equal(entry.links.length, TRADE_LINKS_MAX);
  assert.equal(new Set(entry.links.map((link) => `${link.kind}:${link.id}`)).size, entry.links.length);
  assert.equal(entry.links.some((link) => link.kind === 'trade'), false, 'an unknown kind is dropped');
  assert.equal(entry.links.some((link) => link.id.trim() === ''), false, 'a blank id is dropped');
  assert.equal(entry.links.every((link) => TRADE_LINK_KINDS.includes(link.kind)), true);

  const legacy = normalizeTradeEntry({ date: TODAY });
  assert.equal(Object.hasOwn(legacy, 'links'), false, 'an empty list is omitted, so an older record keeps its shape');
});

test('linking a decided record does not rewrite the plan it kept', () => {
  const entry = approved();
  const linked = updateTradeLinks(entry, [{ kind: 'task', id: 'task_1' }], { now: LATER });
  assert.equal(linked.state, 'approved');
  assert.equal(linked.planDecidedAt, entry.planDecidedAt);
  assert.deepEqual(linked.postTrade, entry.postTrade);
  for (const key of ['setup', 'rationale', 'invalidation', 'plannedRisk', 'checklist', 'rules']) {
    assert.deepEqual(linked[key], entry[key], `${key} is untouched`);
  }
  assert.deepEqual(linked.links, [{ kind: 'task', id: 'task_1' }]);
});

test('a malformed link list is a document error and a missing target is a warning', () => {
  const data = createDefaultData();
  data.events = [{
    id: 'evt_1',
    uid: 'uid-1',
    title: 'جلسه',
    start: { date: TODAY, time: '09:00', tz: 'UTC' },
    end: { date: TODAY, time: '10:00', tz: 'UTC' },
    allDay: false,
    calendarId: 'personal',
    reminders: [],
    recurrence: null
  }];
  data.tasks = [];
  data.trades = [updateTradeLinks(draft(), [
    { kind: 'event', id: 'evt_1' },
    { kind: 'task', id: 'task_gone' },
    { kind: 'note', id: '1405/09/25' }
  ], { now: NOW })];
  const valid = validateData(data);
  assert.equal(valid.ok, true, valid.errors.join(','));
  assert.equal(valid.warnings.some((warning) => warning.startsWith('trade-link-missing:')), true);
  assert.equal(valid.warnings.some((warning) => warning.includes('task_gone')), true);

  const broken = clone(data);
  broken.trades[0].links = [{ kind: 'trade', id: 'trade_1' }, { kind: 'event', id: '' }];
  const invalid = validateData(broken);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.errors.includes('trades[0].links[0].kind'), true);
  assert.equal(invalid.errors.includes('trades[0].links[1].id'), true);

  const duplicated = clone(data);
  duplicated.trades[0].links = [{ kind: 'event', id: 'evt_1' }, { kind: 'event', id: 'evt_1' }];
  assert.equal(validateData(duplicated).errors.includes('trades[0].links[1].id'), true);
  assert.deepEqual(tradeLinkErrors({ links: 'nope' }), ['trade.links']);
});

test('the document stays on the current schema and a v3 document without links keeps loading', () => {
  const data = createDefaultData();
  data.trades = [updateTradeLinks(draft(), [{ kind: 'event', id: 'evt_1' }], { now: NOW })];
  const saved = serializeData(data);
  const reloaded = parseDataJson(saved);
  assert.equal(reloaded.schemaVersion, SCHEMA_VERSION);
  assert.equal(reloaded.trades[0].links[0].id, 'evt_1');

  const legacy = createDefaultData();
  legacy.trades = [draft()];
  const upgraded = upgradeData(clone(legacy));
  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION);
  assert.equal(Object.hasOwn(upgraded.trades[0], 'links'), false);

  const withoutTrades = createDefaultData();
  delete withoutTrades.trades;
  assert.equal(validateData(withoutTrades).ok, true);
});

test('a whole-document import keeps the journal links and never duplicates a plan', () => {
  const source = createDefaultData();
  source.trades = [updateTradeLinks(draft(), [{ kind: 'event', id: 'evt_1' }], { now: NOW })];
  const target = createDefaultData();
  const incoming = JSON.parse(JSON.stringify({ events: [], tasks: [], notes: {}, trades: source.trades }));
  mergeEvents(target, incoming, 'skip');
  mergeEvents(target, incoming, 'skip');
  assert.equal(target.trades.length, 1);
  assert.deepEqual(target.trades[0].links, [{ kind: 'event', id: 'evt_1' }]);
});

test('no advice field survives the export and import', () => {
  const entry = { ...draft(), signal: 'buy', recommendation: 'long', side: 'buy' };
  const parsed = parseTradeJournal(serializeTradeJournal([entry], { exportedAt: NOW }));
  const imported = parsed.trades[0];
  for (const key of ['signal', 'recommendation', 'side', 'action', 'direction']) {
    assert.equal(Object.hasOwn(imported, key), false, `${key} cannot survive an interchange file`);
  }
});

test('every new string exists in both locales and names no direction', () => {
  const keys = [
    ...Object.values(TRADE_LINK_LABEL_KEYS),
    ...Object.values(TRADE_JOURNAL_ERROR_KEYS).filter((key) => key !== 'fileTooLarge'),
    'tradeLinksTitle', 'tradeLinksEmpty', 'tradeLinkPick', 'tradeLinkRemove', 'tradeLinkMissing',
    'tradeLinksFull', 'tradeTransferTitle', 'tradeTransferIntro', 'tradeExportJson', 'tradeExportCsv',
    'tradeImportJson', 'tradeTransferNote', 'tradeExportEmpty', 'tradeExportSaved', 'tradeCsvSaved',
    'tradeImportNothing', 'tradeImportDone', 'tradeImportRejected', 'tradeImportDangling',
    'tradeImportEmpty', 'tradeImportInvalid', 'tradeImportWrongFormat', 'tradeImportNewerVersion',
    'tradeImportNewerSchema'
  ];
  const forbidden = ['خرید', 'فروش', 'buy', 'sell'];
  for (const key of keys) {
    for (const locale of ['fa', 'en']) {
      assert.equal(typeof STRINGS[locale][key], 'string', `${locale}.${key} exists`);
      for (const term of forbidden) {
        assert.equal(STRINGS[locale][key].toLowerCase().includes(term), false, `${locale}.${key} has no "${term}"`);
      }
    }
  }
  assert.equal(tradeLinkLabelKey('event'), 'tradeLinkEvent');
  assert.equal(tradeLinkLabelKey('unknown'), null);
});
