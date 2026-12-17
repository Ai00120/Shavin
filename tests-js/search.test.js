// Unified exact local search contract (P4-07 / CAP-07): one normalisation for
// index and query, exact fixtures over a Persian corpus, filters and sorting,
// an index that stays consistent through update/remove and a rebuild, a
// responsive query on 5k and 50k records, and no record text in any log.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeSearchText, createSearchIndex, buildSearchIndex, rebuildSearchIndex, searchIndex,
  searchDocument, upsertSearchRecord, removeSearchRecord, indexedCount,
  SEARCH_KINDS, SEARCH_FIELDS, SEARCH_SORT_MODES, SEARCH_MAX_RESULTS, SEARCH_QUERY_MAX,
  SEARCH_KIND_LABEL_KEYS, SEARCH_FIELD_LABEL_KEYS, SEARCH_SORT_LABEL_KEYS, SEARCH_LIMITATION_KEYS
} from '../src/ShavinCalendar.App/Web/js/core/search.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const FIXTURE = JSON.parse(read('tests-js/fixtures/search/corpus.json'));
const TZ = 'Asia/Tehran';
const keys = (model) => model.results.map((result) => `${result.kind}:${result.id}`);

const fixtureIndex = () => buildSearchIndex(FIXTURE.document, { timeZoneId: TZ });
const query = (text, options = {}) => searchIndex(fixtureIndex(), text, options);

test('one normalisation folds Persian and Arabic forms, harakat, digits and spacing', () => {
  const pairs = [
    ['كتاب', 'کتاب'],
    ['يادداشت', 'یادداشت'],
    ['أحمد', 'احمد'],
    ['إيران', 'ایران'],
    ['آب', 'اب'],
    ['مدرسة', 'مدرسه'],
    ['مؤمن', 'مومن'],
    ['جلسه\u200Cی', 'جلسه ی'],
    ['نیم\u200Cفاصله', 'نیم فاصله'],
    ['مُحَمَّد', 'محمد'],
    ['ســـلام', 'سلام'],
    ['۱۲۳', '123'],
    ['١٢٣', '123'],
    ['Dentist', 'dentist'],
    ['  چند   فاصله  ', 'چند فاصله']
  ];
  for (const [input, expected] of pairs) {
    assert.equal(normalizeSearchText(input), expected, `${input} → ${expected}`);
  }
  assert.equal(normalizeSearchText(''), '');
  assert.equal(normalizeSearchText(null), '');
});

test('exact fixtures: every corpus query returns the records it should', () => {
  const index = fixtureIndex();
  for (const item of FIXTURE.queries) {
    const model = searchIndex(index, item.query, {
      kinds: item.kinds, from: item.from, to: item.to, sort: item.sort
    });
    assert.deepEqual(keys(model), item.expect, `query ${item.id} (${item.query})`);
  }
});

test('a result names its kind, its own date and the record it came from', () => {
  const model = query('جست‌وجو');
  const byKey = new Map(model.results.map((result) => [`${result.kind}:${result.id}`, result]));
  const event = byKey.get('event:evt_search');
  assert.equal(event.kind, 'event');
  assert.equal(event.date, '2026-12-18');
  assert.deepEqual(event.source, { kind: 'event', id: 'evt_search' });
  assert.equal(event.title, 'کدگذاری ماژول جست‌وجو');
  assert.ok(event.matchedFields.includes('title'), 'the title matched');
  assert.deepEqual(event.preview, { field: 'title', text: 'کدگذاری ماژول جست‌وجو' });

  const note = byKey.get('note:1405/09/27');
  assert.equal(note.date, '2026-12-18', 'the Jalali note key is dated in ISO');
  assert.deepEqual(note.source, { kind: 'note', id: '1405/09/27' });

  const inbox = byKey.get('inbox:inbox_semantic');
  assert.equal(inbox.date, '2026-12-16', 'the capture date is its wall date in the reference zone');

  const task = query('منتظر پاسخ').results[0];
  assert.equal(task.kind, 'task');
  assert.equal(task.date, null, 'an undated task keeps its missing date instead of inventing one');
  assert.deepEqual(task.source, { kind: 'task', id: 'task_vendor' });
  assert.equal(task.preview.field, 'task');
  assert.ok(task.preview.text.includes('منتظر پاسخ'), 'the preview comes from the task body');
});

test('a preview is cut from the user text, not from the folded copy', () => {
  const long = 'مقدمه‌ی طولانی برای جابه‌جایی پنجره‌ی نمایش '.repeat(6);
  const index = buildSearchIndex({
    events: [{ id: 'evt_long', title: 'بلند', description: `${long}کلیدواژهٔ پایانی`, start: { date: '2026-12-18' } }]
  }, { timeZoneId: TZ });
  const result = searchIndex(index, 'کلیدواژه').results[0];
  assert.equal(result.preview.field, 'description');
  assert.ok(result.preview.text.includes('کلیدواژهٔ پایانی'), 'the raw spelling survives in the preview');
  assert.ok(result.preview.text.startsWith('…'), 'a cut in the middle is marked');
});

test('an empty query lists what the filters allow, and the real total is reported', () => {
  const model = query('');
  assert.equal(model.total, 12, 'every indexed record: 3 events, 3 tasks, 2 notes, 2 live inbox items, 2 trades');
  assert.equal(model.results.length, 12);
  assert.deepEqual(model.tokens, []);
  assert.equal(model.truncated, false);
  assert.deepEqual(query('', { kinds: ['note'] }).results.map((result) => result.id), ['1405/09/28', '1405/09/27']);
  assert.deepEqual(query('', { kinds: ['trade'] }).results.map((result) => result.id), ['trade_flag', 'trade_breakout']);
});

test('a date filter keeps dated records and reports the undated ones it left out', () => {
  const model = query('', { from: '2026-12-16', to: '2026-12-31' });
  assert.ok(!keys(model).includes('task:task_vendor'), 'the undated task is not given a date');
  assert.equal(model.excludedUndated, 1);
  assert.deepEqual(model.from, '2026-12-16');
  assert.deepEqual(model.to, '2026-12-31');
  assert.equal(query('', { from: '2026-12-20', to: '2026-12-22' }).excludedUndated, 1);
});

test('sorting: relevance, date both ways and title, with stable ties', () => {
  const relevance = query('جلسه');
  assert.equal(relevance.sort, 'relevance');
  assert.deepEqual(keys(relevance), ['event:evt_meeting']);
  assert.deepEqual(keys(query('گزارش')), ['task:task_report'], 'the title hit outranks a body hit');

  const descending = query('', { kinds: ['event'], sort: 'date-desc' });
  assert.deepEqual(keys(descending), ['event:evt_dentist', 'event:evt_meeting', 'event:evt_search']);
  const ascending = query('', { kinds: ['event'], sort: 'date-asc' });
  assert.deepEqual(keys(ascending), ['event:evt_search', 'event:evt_meeting', 'event:evt_dentist']);

  const byTitle = query('', { kinds: ['task'], sort: 'title' });
  assert.deepEqual(byTitle.results.map((result) => result.title), ['ارسال گزارش ماهانه', 'تماس با فروشنده', 'خرید نان']);

  const ties = query('', { kinds: ['note'], sort: 'date-desc' });
  assert.deepEqual(keys(ties), ['note:1405/09/28', 'note:1405/09/27']);
});

test('invalid input is refused instead of being silently repaired', () => {
  const index = fixtureIndex();
  assert.throws(() => searchIndex(index, 'x'.repeat(SEARCH_QUERY_MAX + 1)), RangeError);
  assert.throws(() => searchIndex(index, '', { kinds: ['email'] }), RangeError);
  assert.throws(() => searchIndex(index, '', { kinds: [] }), RangeError);
  assert.throws(() => searchIndex(index, '', { from: '2026-13-01' }), RangeError);
  assert.throws(() => searchIndex(index, '', { from: '2026-12-20', to: '2026-12-10' }), RangeError);
  assert.throws(() => searchIndex(index, '', { sort: 'random' }), RangeError);
  assert.throws(() => searchIndex(index, '', { limit: 0 }), RangeError);
  assert.throws(() => upsertSearchRecord(index, 'calendar', { id: 'x' }), RangeError);
  assert.throws(() => createSearchIndex({ timeZoneId: 'Mars/Olympus' }), RangeError);
  assert.equal(searchIndex(index, '', { limit: SEARCH_MAX_RESULTS + 50 }).limit, SEARCH_MAX_RESULTS);
  assert.equal(searchIndex(index, '', { limit: 2 }).results.length, 2);
  assert.equal(searchIndex(index, '', { limit: 2 }).total, 12);
  assert.equal(searchIndex(index, '', { limit: 2 }).truncated, true);
});

test('an update rewrites the indexed text and a remove drops it', () => {
  const index = createSearchIndex({ timeZoneId: TZ });
  upsertSearchRecord(index, 'task', { id: 'task_1', title: 'عنوان قدیمی', notes: 'متن قدیمی', dueDate: '2026-12-18' });
  upsertSearchRecord(index, 'task', { id: 'task_2', title: 'کار دوم', notes: '', dueDate: null });
  assert.equal(indexedCount(index), 2);
  assert.deepEqual(keys(searchIndex(index, 'قدیمی')), ['task:task_1']);

  // AC-3: the same id replaces its own entry, so the old text stops matching
  // and no second copy is left behind.
  upsertSearchRecord(index, 'task', { id: 'task_1', title: 'عنوان تازه', notes: 'متن تازه', dueDate: '2026-12-19' });
  assert.equal(indexedCount(index), 2, 'an update does not grow the index');
  assert.deepEqual(keys(searchIndex(index, 'قدیمی')), []);
  assert.deepEqual(keys(searchIndex(index, 'تازه')), ['task:task_1']);
  assert.equal(searchIndex(index, 'تازه').results[0].date, '2026-12-19', 'the new date is indexed');

  assert.equal(removeSearchRecord(index, 'task', 'task_1'), true);
  assert.equal(indexedCount(index), 1);
  assert.deepEqual(keys(searchIndex(index, 'تازه')), []);
  assert.equal(removeSearchRecord(index, 'task', 'task_1'), false, 'removing twice is a no-op');
  assert.equal(removeSearchRecord(index, 'note', '1405/09/27'), false, 'an unknown id is a no-op');
});

test('a record that is emptied or damaged leaves no stale entry', () => {
  const index = createSearchIndex({ timeZoneId: TZ });
  upsertSearchRecord(index, 'event', { id: 'evt_1', title: 'جلسه', start: { date: '2026-12-18' } });
  assert.equal(indexedCount(index), 1);
  assert.equal(upsertSearchRecord(index, 'event', { id: 'evt_1', title: '', description: '  ', start: {} }), null);
  assert.equal(indexedCount(index), 0, 'an emptied record is not searchable');
  assert.equal(upsertSearchRecord(index, 'event', null), null);
  assert.equal(upsertSearchRecord(index, 'note', { id: '1405/09/27', text: '' }), null);
  assert.equal(upsertSearchRecord(index, 'inbox', { id: 'inbox_1', rawText: 'حذف‌شده', state: 'deleted' }), null);
  assert.equal(indexedCount(index), 0);
});

test('the index rebuilds identically after a restore, without touching the document', () => {
  const before = fixtureIndex();
  const baseline = keys(searchIndex(before, ''));
  const snapshot = JSON.parse(JSON.stringify(FIXTURE.document));
  const restored = rebuildSearchIndex(snapshot, { timeZoneId: TZ });
  assert.deepEqual(keys(searchIndex(restored, '')), baseline);
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), FIXTURE.document, 'building an index never edits the document');
  assert.equal(JSON.stringify(snapshot).includes('haystack'), false, 'nothing of the index is written into the data');
});

test('the covered kinds and fields are the documented ones', () => {
  assert.deepEqual([...SEARCH_KINDS], ['event', 'task', 'note', 'inbox', 'trade']);
  assert.deepEqual([...SEARCH_FIELDS], ['title', 'description', 'location', 'note', 'task', 'inbox', 'trade']);
  assert.deepEqual([...SEARCH_SORT_MODES], ['relevance', 'date-desc', 'date-asc', 'title']);
  const covered = new Set(FIXTURE.queries.flatMap((item) => item.expect.map((key) => key.split(':')[0])));
  assert.deepEqual([...covered].sort(), [...SEARCH_KINDS].sort(), 'the fixtures cover every kind');
});

function syntheticDocument(count) {
  const events = [];
  const tasks = [];
  const notes = {};
  const inbox = [];
  const trades = [];
  let noteCounter = 0;
  for (let i = 0; i < count; i += 1) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const bucket = i % 5;
    const body = `متن آزمایشی شماره ${i} دربارهٔ گزارش، جلسه و برنامهٔ هفتگی`;
    if (bucket === 0) {
      events.push({ id: `evt_${i}`, title: `رویداد ${i}`, description: body, location: `اتاق ${i}`, start: { date: `2026-12-${day}` } });
    } else if (bucket === 1) {
      tasks.push({ id: `task_${i}`, title: `کار ${i}`, notes: body, dueDate: `2026-12-${day}` });
    } else if (bucket === 2) {
      const n = noteCounter;
      noteCounter += 1;
      const jy = 1300 + Math.floor(n / 372);
      const jm = 1 + Math.floor((n % 372) / 31);
      const jd = 1 + (n % 31);
      notes[`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`] = `${body} یادداشت روز`;
    } else if (bucket === 3) {
      inbox.push({ id: `inbox_${i}`, rawText: `${body} ثبت سریع`, createdAt: `2026-12-${day}T08:00:00.000Z`, state: 'open' });
    } else {
      trades.push({ id: `trade_${i}`, date: `2026-12-${day}`, setup: `برنامهٔ معامله ${i}`, rationale: body, state: 'draft' });
    }
  }
  return { events, tasks, notes, inbox, trades };
}

test('AC-2: a query over 5000 records answers well inside one second', () => {
  const document = syntheticDocument(5000);
  const startedAt = performance.now();
  const index = buildSearchIndex(document, { timeZoneId: TZ });
  const builtAt = performance.now();
  const model = searchIndex(index, 'گزارش جلسه');
  const finishedAt = performance.now();
  const buildMs = builtAt - startedAt;
  const queryMs = finishedAt - builtAt;
  console.log(`  5000 records: index ${buildMs.toFixed(1)} ms, query ${queryMs.toFixed(1)} ms, ${model.total} hits`);
  assert.equal(indexedCount(index), 5000);
  assert.ok(model.total > 0, 'the synthetic corpus really matches');
  assert.ok(queryMs < 1000, `query took ${queryMs.toFixed(1)} ms, budget 1000 ms`);
  assert.ok(buildMs + queryMs < 1000, `build+query took ${(buildMs + queryMs).toFixed(1)} ms, budget 1000 ms`);
});

test('the same query scales to 50000 records without a separate index format', () => {
  const document = syntheticDocument(50000);
  const startedAt = performance.now();
  const model = searchDocument(document, 'گزارش جلسه', { timeZoneId: TZ });
  const elapsed = performance.now() - startedAt;
  console.log(`  50000 records: build+query ${elapsed.toFixed(1)} ms, ${model.total} hits (limit ${model.limit})`);
  assert.equal(model.total, 50000, 'every synthetic record carries both tokens');
  assert.equal(model.results.length, SEARCH_MAX_RESULTS);
  assert.equal(model.truncated, true);
  assert.ok(elapsed < 5000, `build+query took ${elapsed.toFixed(1)} ms, budget 5000 ms`);
});

test('AC-4: the search module cannot log, store or send record text', () => {
  const source = read('src/ShavinCalendar.App/Web/js/core/search.js');
  for (const forbidden of ['console.', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'sessionStorage', 'import(']) {
    assert.equal(source.includes(forbidden), false, `core/search.js must not use ${forbidden}`);
  }
  assert.equal(/from '\.\/(storage|logger|bridge)\.js'/.test(source), false, 'the search core imports no storage or logging');
  const ui = read('src/ShavinCalendar.App/Web/js/ui/search.js');
  for (const forbidden of ['innerHTML', 'document.write', 'eval(', 'console.', 'fetch(', 'localStorage', 'sessionStorage']) {
    assert.equal(ui.includes(forbidden), false, `ui/search.js must not use ${forbidden}`);
  }
});

test('every search string exists in both locales', () => {
  const keysToCheck = [
    ...Object.values(SEARCH_KIND_LABEL_KEYS),
    ...Object.values(SEARCH_FIELD_LABEL_KEYS),
    ...Object.values(SEARCH_SORT_LABEL_KEYS),
    ...Object.values(SEARCH_LIMITATION_KEYS),
    'search', 'searchTitle', 'searchIntro', 'searchQueryLabel', 'searchQueryPlaceholder', 'searchClear',
    'searchKindsLabel', 'searchRangeLabel', 'searchRangeFrom', 'searchRangeTo', 'searchRangeClear',
    'searchSortLabel', 'searchCount', 'searchTotal', 'searchEmptyTitle', 'searchEmptyBody',
    'searchNoMatch', 'searchNoMatchBody', 'searchNoSource', 'searchNoDate', 'searchUntitled',
    'searchTruncated', 'searchUndatedExcluded', 'searchLimitsTitle', 'searchOpenSource',
    'searchResultsLabel', 'searchSourceLabel', 'searchMatchedIn'
  ];
  for (const key of keysToCheck) {
    for (const locale of ['fa', 'en']) {
      const value = STRINGS[locale][key];
      assert.equal(typeof value, 'string', `${locale}.${key} is missing`);
      assert.ok(value.trim().length > 0, `${locale}.${key} is empty`);
    }
  }
});
