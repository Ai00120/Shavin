// Persian natural date/time parser contract (P4-03 / CAP-03).
//
// The parser is rule-based and local: it turns one Persian phrase into title,
// date, time and reminder candidates against an explicit reference instant and
// IANA time zone.  These tests pin the golden corpus, the ambiguity policy (a
// candidate is never resolved silently), Persian/Latin digit parity, the
// timezone/DST boundaries and malformed input, and they prove the module has
// no side effects: no storage import, no DOM, no network, no save.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parsePersianText, normalizePersianText, MAX_INPUT_LENGTH, REMINDER_MAX_MINUTES,
  PARSER_RULES, CONFIDENCE
} from '../src/ShavinCalendar.App/Web/js/core/natural-time.js';
import { wallParts } from '../src/ShavinCalendar.App/Web/js/core/timezone.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const MODULE_PATH = path.join(ROOT, 'src/ShavinCalendar.App/Web/js/core/natural-time.js');
const SOURCE = fs.readFileSync(MODULE_PATH, 'utf8');
const CORPUS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests-js/fixtures/natural-time/corpus.json'), 'utf8'));

const referenceOf = (expect) => ({
  now: expect.now ?? CORPUS.defaults.now,
  timeZone: expect.timeZone ?? CORPUS.defaults.timeZone
});

function assertDate(actual, expected) {
  if (expected === null) {
    assert.equal(actual, null, 'no date expected');
    return;
  }
  assert.ok(actual, 'a date candidate is expected');
  assert.equal(actual.value, expected.value, 'date value');
  assert.equal(actual.ambiguous, expected.ambiguous, 'date ambiguity flag');
  assert.deepEqual(actual.candidates.map((item) => item.value), expected.candidates, 'date candidates');
  for (const candidate of actual.candidates) {
    assert.match(candidate.value, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(candidate.confidence > 0 && candidate.confidence <= 1, 'candidate confidence');
    assert.equal(typeof candidate.reason, 'string');
  }
}

function assertTime(actual, expected) {
  if (expected === null) {
    assert.equal(actual, null, 'no time expected');
    return;
  }
  assert.ok(actual, 'a time candidate is expected');
  assert.equal(actual.value, expected.value, 'time value');
  assert.equal(actual.ambiguous, expected.ambiguous, 'time ambiguity flag');
  assert.deepEqual(actual.candidates.map((item) => item.value), expected.candidates, 'time candidates');
}

function assertStart(actual, expected) {
  if (expected === null) {
    assert.equal(actual, null, 'no start expected');
    return;
  }
  assert.ok(actual, 'a start is expected');
  assert.equal(actual.date, expected.date);
  assert.equal(actual.time, expected.time);
  assert.equal(actual.allDay, expected.allDay);
  assert.equal(actual.instant, expected.instant);
  assert.equal(actual.status, expected.status);
  assert.deepEqual(actual.instantCandidates, expected.instantCandidates);
}

for (const item of CORPUS.cases) {
  test(`golden: ${item.id} — «${item.text}»`, () => {
    const expected = item.expect;
    const result = parsePersianText(item.text, referenceOf(expected));

    assert.equal(result.title?.value ?? null, expected.title, 'title');
    assertDate(result.date, expected.date);
    assertTime(result.time, expected.time);
    assert.equal(result.reminder?.minutesBefore ?? null, expected.reminderMinutes, 'reminder');
    assertStart(result.start, expected.start);
    assert.deepEqual([...result.issues].sort(), expected.issues, 'issues');

    if (expected.referenceDate) assert.equal(result.reference.date, expected.referenceDate);
    if (expected.referenceWeekday !== undefined) {
      assert.equal(result.reference.weekday, expected.referenceWeekday);
    }
  });
}

test('the corpus covers the required phrase families and is not tiny', () => {
  assert.ok(CORPUS.cases.length >= 50, `corpus has ${CORPUS.cases.length} cases`);
  const texts = CORPUS.cases.map((item) => item.text);
  for (const sample of ['فردا', 'پس‌فردا', 'نیم ساعت قبل', 'جمعه', 'هفته بعد', 'ساعت ۸ صبح']) {
    assert.ok(texts.some((text) => text.includes(sample)), `corpus mentions ${sample}`);
  }
  const ids = new Set(CORPUS.cases.map((item) => item.id));
  assert.equal(ids.size, CORPUS.cases.length, 'case ids are unique');
});

test('Persian, Latin and Arabic-Indic digits parse to the same result', () => {
  const options = { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone };
  const persian = parsePersianText('فردا ساعت ۸:۳۰ جلسه', options);
  const latin = parsePersianText('فردا ساعت 8:30 جلسه', options);
  const arabic = parsePersianText('فردا ساعت ٨:٣٠ جلسه', options);

  for (const result of [latin, arabic]) {
    assert.deepEqual(result.date.candidates, persian.date.candidates);
    assert.deepEqual(result.time.candidates, persian.time.candidates);
    assert.equal(result.title.value, persian.title.value);
  }
  assert.equal(persian.time.value, null, '8:30 without a meridiem stays ambiguous');
});

test('normalisation folds digits, ZWNJ, Arabic yeh/kaf and harakat without touching the input', () => {
  assert.equal(normalizePersianText('۱۲۳ ٤٥٦ 789'), '123 456 789');
  assert.equal(normalizePersianText('سه\u200cشنبه'), 'سه شنبه');
  assert.equal(normalizePersianText('نیم\u200cساعت'), 'نیم ساعت');
  assert.equal(normalizePersianText('علي كريم'), 'علی کریم');
  assert.equal(normalizePersianText('فَرْدا'), 'فردا');
  assert.equal(normalizePersianText('  چند   فاصله  '), 'چند فاصله');

  const input = 'فردا ساعت ۸ صبح';
  const before = input;
  parsePersianText(input, { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone });
  assert.equal(input, before, 'the input string is never rewritten');
});

test('a bare weekday is a candidate pair, never a silent guess', () => {
  const result = parsePersianText('جمعه', { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone });
  assert.equal(result.date.value, null);
  assert.equal(result.date.ambiguous, true);
  assert.equal(result.date.candidates.length, 2);
  assert.deepEqual(result.date.candidates.map((item) => item.reason).sort(), ['weekday-past', 'weekday-upcoming']);
  assert.ok(result.issues.includes('date-ambiguous'));
  assert.equal(result.start, null, 'an ambiguous date cannot become a start');
});

test('a bare hour is a candidate pair, never a silent guess', () => {
  const result = parsePersianText('ساعت ۸', { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone });
  assert.equal(result.time.value, null);
  assert.equal(result.time.ambiguous, true);
  assert.deepEqual(result.time.candidates.map((item) => item.value), ['08:00', '20:00']);
  assert.deepEqual(result.time.candidates.map((item) => item.reason).sort(), ['meridiem-missing-am', 'meridiem-missing-pm']);
  assert.ok(result.issues.includes('time-ambiguous'));
});

test('a week without a day stays a seven-candidate window', () => {
  const result = parsePersianText('هفته بعد', { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone });
  assert.equal(result.date.value, null);
  assert.equal(result.date.precision, 'week');
  assert.equal(result.date.candidates.length, 7);
  assert.equal(new Set(result.date.candidates.map((item) => item.value)).size, 7);
});

test('every extraction exposes a confidence, a rule and a span that maps back to the input', () => {
  const options = { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone };
  for (const text of [
    'فردا ساعت ۸ صبح جلسه با تیم',
    'جمعه ناهار',
    'یادآور نیم ساعت قبل جلسه',
    'ساعت ۸ ورزش',
    'هفته بعد سفر',
    'خرید نان'
  ]) {
    const result = parsePersianText(text, options);
    for (const field of ['date', 'time', 'reminder']) {
      if (result[field]) assert.ok(!('normalizedSpan' in result[field]), `${field} hides internal offsets`);
    }
    for (const extraction of result.extractions) {
      assert.ok(PARSER_RULES.includes(extraction.rule), `known rule: ${extraction.rule}`);
      assert.ok(!('normalizedSpan' in extraction), 'extractions hide internal offsets');
      assert.ok(extraction.confidence > 0 && extraction.confidence <= 1);
      assert.equal(extraction.matched, text.slice(extraction.span.start, extraction.span.end));
      assert.ok(extraction.span.start >= 0 && extraction.span.end <= text.length);
    }
    if (result.title) {
      assert.ok(result.title.confidence > 0 && result.title.confidence <= 1);
      assert.equal(result.title.value, result.title.value.trim());
    }
    assert.ok(Object.values(CONFIDENCE).every((value) => value > 0 && value <= 1));
  }
});

test('the parser reports the reference instant and zone it resolved against', () => {
  const options = { now: '2026-12-16T21:00:00.000Z', timeZone: 'Asia/Tehran' };
  const result = parsePersianText('امروز ساعت ۸ صبح', options);
  assert.equal(result.reference.instant, '2026-12-16T21:00:00.000Z');
  assert.equal(result.reference.timeZone, 'Asia/Tehran');
  assert.equal(result.reference.date, '2026-12-17', 'the local date is taken in the reference zone');
  assert.equal(result.reference.weekStart, '2026-12-12');
  assert.equal(result.date.value, '2026-12-17');
  assert.equal(result.start.instant, '2026-12-17T04:30:00.000Z');
});

test('a non-UTC reference zone shifts the resolved day', () => {
  const text = 'فردا';
  const tehran = parsePersianText(text, { now: '2026-12-16T21:00:00.000Z', timeZone: 'Asia/Tehran' });
  const utc = parsePersianText(text, { now: '2026-12-16T21:00:00.000Z', timeZone: 'UTC' });
  assert.equal(tehran.date.value, '2026-12-18');
  assert.equal(utc.date.value, '2026-12-17');
});

test('a spring-forward gap is reported as nonexistent instead of being guessed silently', () => {
  const result = parsePersianText('فردا ساعت ۲:۳۰ صبح', {
    now: '2026-03-07T12:00:00.000Z',
    timeZone: 'America/New_York'
  });
  assert.equal(result.start.status, 'nonexistent');
  assert.ok(result.issues.includes('dst-gap'));
  const wall = wallParts(new Date(result.start.instant), 'America/New_York');
  assert.equal(wall.time, '03:30', 'the documented gap resolution maps 02:30 to 03:30');
});

test('an autumn overlap keeps both instants', () => {
  const result = parsePersianText('فردا ساعت ۱:۳۰ صبح', {
    now: '2026-10-31T12:00:00.000Z',
    timeZone: 'America/New_York'
  });
  assert.equal(result.start.status, 'ambiguous');
  assert.equal(result.start.instantCandidates.length, 2);
  assert.ok(result.issues.includes('dst-overlap'));
  for (const iso of result.start.instantCandidates) {
    const wall = wallParts(new Date(iso), 'America/New_York');
    assert.equal(wall.time, '01:30', 'both instants show the same wall clock');
  }
});

test('a date without a time stays a date-only (all-day) candidate', () => {
  const result = parsePersianText('فردا', { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone });
  assert.equal(result.start.allDay, true);
  assert.equal(result.start.time, null);
  assert.equal(result.start.instant, null);
  assert.ok(result.issues.includes('all-day-candidate'));
});

test('a time without a date never invents a date', () => {
  const result = parsePersianText('ساعت ۹ صبح', { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone });
  assert.equal(result.date, null);
  assert.equal(result.start, null);
  assert.ok(result.issues.includes('date-missing'));
});

test('the reminder candidate is bounded by the event model limit', () => {
  const options = { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone };
  const atLimit = parsePersianText('۳۰ روز قبل', options);
  assert.equal(atLimit.reminder.minutesBefore, REMINDER_MAX_MINUTES);
  for (const text of ['۳۱ روز قبل', '۹۹۹ روز قبل']) {
    const tooLong = parsePersianText(text, options);
    assert.equal(tooLong.reminder, null, `${text} exceeds the model limit`);
    assert.ok(tooLong.issues.includes('reminder-out-of-range'));
  }
});

test('invalid reference options are rejected instead of falling back', () => {
  assert.throws(() => parsePersianText('فردا', { timeZone: 'Mars/Olympus' }), RangeError);
  assert.throws(() => parsePersianText('فردا', { now: 'not-a-date' }), RangeError);
  assert.throws(() => parsePersianText(null), TypeError);
  assert.throws(() => parsePersianText(42), TypeError);
  assert.throws(() => parsePersianText({ text: 'فردا' }), TypeError);

  const fromDate = parsePersianText('فردا', { now: new Date('2026-12-16T06:30:00.000Z'), timeZone: 'Asia/Tehran' });
  const fromNumber = parsePersianText('فردا', { now: Date.parse('2026-12-16T06:30:00.000Z'), timeZone: 'Asia/Tehran' });
  assert.deepEqual(fromDate.date, fromNumber.date);
});

test('input longer than the inbox cap is rejected, not truncated', () => {
  const atLimit = parsePersianText('ف'.repeat(MAX_INPUT_LENGTH), { timeZone: 'UTC' });
  assert.equal(atLimit.title.value.length, MAX_INPUT_LENGTH);
  assert.throws(() => parsePersianText('ف'.repeat(MAX_INPUT_LENGTH + 1), { timeZone: 'UTC' }), RangeError);
});

test('malformed and pathological input never throws and never hangs', () => {
  const options = { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone };
  const samples = [
    '', ' ', '\n\t', '\u200c\u200c\u200c', 'ساعت', 'ساعت ساعت ساعت', 'فردا فردا فردا',
    'ساعت : : ۸', '۸۸:۸۸:۸۸', '::', '...', '۱۲', '۰', 'هفته هفته', 'قبل قبل',
    'یادآور', 'یادآور قبل', 'جمعه جمعه جمعه', '\u0000\u0001\u0002', '💥 ساعت ۸ صبح',
    'a'.repeat(500), 'فردا'.repeat(400), 'ساعت ۸ '.repeat(200)
  ];
  for (const sample of samples) {
    const result = parsePersianText(sample, options);
    assert.equal(result.input, sample);
    assert.equal(typeof result.hasStructure, 'boolean');
    assert.ok(Array.isArray(result.issues));
    assert.ok(Array.isArray(result.extractions));
  }

  let seed = 20261216;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const alphabet = 'ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی۰۱۲۳۴۵۶۷۸۹0123456789 :.،-\u200c\n';
  const started = Date.now();
  for (let round = 0; round < 200; round += 1) {
    let text = '';
    const length = Math.floor(random() * 60);
    for (let i = 0; i < length; i += 1) text += alphabet[Math.floor(random() * alphabet.length)];
    const result = parsePersianText(text, options);
    assert.equal(result.input, text);
    if (result.date) assert.match(result.date.value ?? result.date.candidates[0].value, /^\d{4}-\d{2}-\d{2}$/);
    if (result.time) assert.match(result.time.value ?? result.time.candidates[0].value, /^\d{2}:\d{2}$/);
  }
  assert.ok(Date.now() - started < 2000, 'fuzz round stays fast');
});

test('parsing is deterministic and returns fresh objects', () => {
  const options = { now: CORPUS.defaults.now, timeZone: CORPUS.defaults.timeZone };
  const first = parsePersianText('فردا ساعت ۸ صبح جلسه', options);
  const second = parsePersianText('فردا ساعت ۸ صبح جلسه', options);
  assert.deepEqual(first, second);
  first.date.candidates[0].value = '1999-01-01';
  const third = parsePersianText('فردا ساعت ۸ صبح جلسه', options);
  assert.equal(third.date.candidates[0].value, '2026-12-17', 'results are not shared between calls');
});

test('the module has no storage, DOM, network or LLM side effects', () => {
  const imports = [...SOURCE.matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]);
  assert.deepEqual(imports.sort(), ['./civil.js', './timezone.js'],
    'the parser only imports the read-only calendar/timezone domain');

  assert.ok(!imports.some((specifier) => /storage|model|inbox|ui\//.test(specifier)),
    'no data-store, model or UI import');

  for (const forbidden of [
    'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage',
    'sessionStorage', 'document.', 'window.', 'innerHTML', 'eval(', 'new Function',
    'bridge', 'dispatch(', 'localStorage.setItem'
  ]) {
    assert.ok(!SOURCE.includes(forbidden), `no ${forbidden} in the parser`);
  }
  assert.ok(!/writeFile|appendFile|save\(/i.test(SOURCE), 'no save path in the parser');
});

test('the parser returns candidates only: no record ids and no event/task shape', () => {
  const result = parsePersianText('فردا ساعت ۸ صبح جلسه', {
    now: CORPUS.defaults.now,
    timeZone: CORPUS.defaults.timeZone
  });
  assert.deepEqual(Object.keys(result).sort(), [
    'date', 'extractions', 'hasStructure', 'input', 'issues', 'normalized',
    'reference', 'reminder', 'start', 'time', 'title', 'version'
  ]);
  assert.ok(!('id' in result));
  assert.ok(!('reminders' in result));
  assert.equal(typeof result.version, 'number');
});
