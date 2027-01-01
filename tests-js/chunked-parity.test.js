// Parity of the sliced builds (ADR-018, hard rule 3): slicing must not change a
// single computed value.  Every sliced builder is compared with its own
// synchronous builder on the same input, on the real modules — the search index
// over 5,000 records, the iCalendar report, the personal report and the daily
// review.  A difference here is a bug in the slicing, never an accepted
// trade-off.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSearchIndex, buildSearchIndexFromSources, createSearchIndex, searchIndexSources,
  upsertSearchRecord, indexedCount, searchIndex
} from '../src/ShavinCalendar.App/Web/js/core/search.js';
import { parseICS } from '../src/ShavinCalendar.App/Web/js/core/ics.js';
import { buildPersonalReport } from '../src/ShavinCalendar.App/Web/js/core/reports.js';
import { buildReview } from '../src/ShavinCalendar.App/Web/js/core/review.js';
import {
  buildSearchIndexChunked, buildPersonalReportChunked, buildReviewChunked, parseICSChunked
} from '../src/ShavinCalendar.App/Web/js/ui/chunked-work.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const TZ = 'Asia/Tehran';
const NOW = new Date('2026-12-20T09:30:00.000Z');

/** A scheduler whose clock advances on every read: the slice count is fixed. */
function countingScheduler({ advanceMs = 0.5 } = {}) {
  let clock = 0;
  return {
    now: () => {
      clock += advanceMs;
      return clock;
    },
    schedule: (callback) => setTimeout(callback, 0)
  };
}

/** A 5,000-record document across all five indexed kinds. */
function syntheticDocument(count = 5000) {
  const document = { events: [], tasks: [], notes: {}, inbox: [], trades: [] };
  let notes = 0;
  for (let index = 0; index < count; index += 1) {
    const day = `2026-12-${String((index % 28) + 1).padStart(2, '0')}`;
    const body = `متن آزمایشی شماره ${index} دربارهٔ گزارش، جلسه و برنامهٔ هفتگی`;
    switch (index % 5) {
      case 0:
        document.events.push({
          id: `evt_${index}`, title: `رویداد ${index}`, description: body,
          location: `اتاق ${index}`, start: { date: day }
        });
        break;
      case 1:
        document.tasks.push({ id: `task_${index}`, title: `کار ${index}`, notes: body, dueDate: day });
        break;
      case 2: {
        const n = notes;
        notes += 1;
        const jy = 1404 + Math.floor(n / 372);
        const jm = 1 + Math.floor((n % 372) / 31);
        const jd = 1 + (n % 31);
        document.notes[`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`] = `${body} یادداشت روز`;
        break;
      }
      case 3:
        document.inbox.push({
          id: `inbox_${index}`, rawText: `${body} ثبت سریع`, createdAt: `${day}T08:00:00.000Z`, state: 'open'
        });
        break;
      default:
        document.trades.push({
          id: `trade_${index}`, date: day, setup: `برنامهٔ معامله ${index}`, rationale: body, state: 'draft'
        });
    }
  }
  return document;
}

/** A calendar with `count` events, so the reader really has to slice. */
function syntheticICS(count = 1200) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Shavin//Test//FA',
    'X-WR-CALNAME:آزمون',
    'METHOD:PUBLISH'
  ];
  for (let index = 0; index < count; index += 1) {
    const day = String((index % 28) + 1).padStart(2, '0');
    lines.push(
      'BEGIN:VEVENT',
      `UID:synth-${index}@shavin.test`,
      'DTSTAMP:20261201T080000Z',
      `DTSTART;TZID=Asia/Tehran:202612${day}T090000`,
      'DURATION:PT1H',
      `SUMMARY:رویداد آزمایشی ${index}`,
      'ATTENDEE:mailto:someone@example.com',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT15M',
      'END:VALARM',
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

const indexEntries = (index) => [...index.entries.entries()];

/**
 * The ICS reader stamps a fresh record id and a creation/update clock on every
 * event; those are the only fields that differ between two runs of the same
 * parser, so parity is compared on everything else.
 */
const GENERATED_FIELDS = new Set(['id', 'createdAt', 'updatedAt']);

function withoutGeneratedFields(value) {
  if (Array.isArray(value)) return value.map(withoutGeneratedFields);
  if (value && typeof value === 'object') {
    const copy = {};
    for (const [key, item] of Object.entries(value)) {
      if (GENERATED_FIELDS.has(key)) continue;
      copy[key] = withoutGeneratedFields(item);
    }
    return copy;
  }
  return value;
}

test('the sliced search index equals the synchronous index over 5,000 records', async () => {
  const document = syntheticDocument(5000);
  const sync = buildSearchIndex(document, { timeZoneId: TZ });
  const sliced = await buildSearchIndexChunked(document, {
    timeZoneId: TZ, scheduler: countingScheduler()
  });

  assert.equal(indexedCount(sync), 5000, 'the fixture indexes 5,000 records');
  assert.equal(sliced.aborted, false);
  assert.ok(sliced.chunks > 1, `the build must really be sliced (got ${sliced.chunks} slices)`);
  assert.equal(indexedCount(sliced.index), indexedCount(sync));
  assert.deepEqual(indexEntries(sliced.index), indexEntries(sync), 'the same entries, in the same order');

  // The same query answers identically over both indexes.
  for (const query of ['گزارش', 'جلسه هفتگی', 'رویداد 12', 'کار 4']) {
    assert.deepEqual(
      searchIndex(sliced.index, query, { timeZoneId: TZ }),
      searchIndex(sync, query, { timeZoneId: TZ }),
      `query ${query}`
    );
  }
});

test('the source list is the one the synchronous builder walks', () => {
  const document = syntheticDocument(50);
  const sources = searchIndexSources(document);
  const manual = createSearchIndex({ timeZoneId: TZ });
  for (const source of sources) upsertSearchRecord(manual, source.kind, source.record);
  assert.deepEqual(
    indexEntries(buildSearchIndexFromSources(sources, { timeZoneId: TZ })),
    indexEntries(buildSearchIndex(document, { timeZoneId: TZ }))
  );
  assert.deepEqual(indexEntries(manual), indexEntries(buildSearchIndex(document, { timeZoneId: TZ })));
  assert.equal(sources.length, document.events.length + document.tasks.length
    + Object.keys(document.notes).length + document.inbox.length + document.trades.length);
});

test('an aborted sliced build produces no index at all', async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await buildSearchIndexChunked(syntheticDocument(2000), { signal: controller.signal });
  assert.equal(result.aborted, true);
  assert.equal(result.index, null, 'a cancelled build never hands back a partial index');
});

test('the sliced iCalendar read equals the synchronous read', async () => {
  const text = syntheticICS(1200);
  const sync = parseICS(text, { defaultTimeZone: TZ });
  const sliced = await parseICSChunked(text, {
    defaultTimeZone: TZ, stepLines: 50, scheduler: countingScheduler()
  });

  assert.equal(sync.events.length, 1200);
  assert.equal(sliced.aborted, false);
  assert.ok(sliced.chunks > 1, `the read must really be sliced (got ${sliced.chunks} slices)`);
  assert.deepEqual(withoutGeneratedFields(sliced.parsed), withoutGeneratedFields(sync));
  assert.equal(sliced.parsed.events.length, sync.events.length);
  assert.equal(typeof sliced.parsed.events[0].createdAt, 'string', 'the sliced read still stamps the record');
  assert.deepEqual(sliced.parsed.unsupported, sync.unsupported, 'the report names the same unsupported properties');
  assert.deepEqual(sliced.parsed.warnings, sync.warnings);
  assert.deepEqual(sliced.parsed.errors, sync.errors);
});

test('a small unfold window reads the same as the whole-text unfold', () => {
  // The reader unfolds 64 KB at a time.  A window may only end on a real line
  // break: a break followed by a space or a tab is a fold, and cutting there
  // would silently change the text.  A tiny window forces the boundary onto
  // folded lines, so this fails if that rule is ever dropped.
  const folded = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shavin//Test//FA', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', 'UID:folded-1@shavin.test', 'DTSTAMP:20261201T080000Z',
    'DTSTART;TZID=Asia/Tehran:20261220T090000', 'DURATION:PT1H',
    'SUMMARY:عنوان طولانی که در چند خط تا',
    ' شده و ادامه دارد', 'DESCRIPTION:توضیح بسیار طولانی که شکسته',
    '\tشده است و با تب ادامه پیدا می‌کند', 'LOCATION:اتاق',
    'END:VEVENT', 'END:VCALENDAR'
  ].join('\r\n');
  const whole = parseICS(folded, { defaultTimeZone: TZ });
  for (const windowChars of [1, 8, 40, 64, 128, 200]) {
    const sliced = parseICS(folded, { defaultTimeZone: TZ, windowChars });
    assert.deepEqual(withoutGeneratedFields(sliced), withoutGeneratedFields(whole), `windowChars ${windowChars}`);
  }
  assert.equal(whole.events.length, 1);
  // The fold drops its own leading space, so "تا" and "شده" join.
  assert.equal(whole.events[0].title, 'عنوان طولانی که در چند خط تاشده و ادامه دارد');
});

test('the bundled iCalendar fixtures read the same sliced and whole', async () => {
  for (const name of fs.readdirSync(path.join(ROOT, 'tests-js/fixtures/ics')).filter((file) => file.endsWith('.ics'))) {
    const text = fs.readFileSync(path.join(ROOT, 'tests-js/fixtures/ics', name), 'utf8');
    const sync = parseICS(text, { defaultTimeZone: TZ });
    const sliced = await parseICSChunked(text, { defaultTimeZone: TZ, stepLines: 1, scheduler: countingScheduler() });
    assert.deepEqual(withoutGeneratedFields(sliced.parsed), withoutGeneratedFields(sync), `fixture ${name}`);
  }
});

test('a cancelled iCalendar read reports nothing, so nothing can be written', async () => {
  const controller = new AbortController();
  const text = syntheticICS(1200);
  const run = await parseICSChunked(text, {
    defaultTimeZone: TZ, stepLines: 20, signal: controller.signal,
    scheduler: {
      now: (() => { let clock = 0; return () => { clock += 1; return clock; }; })(),
      schedule: (callback) => {
        controller.abort();
        setTimeout(callback, 0);
      }
    }
  });
  assert.equal(run.aborted, true);
  assert.equal(run.parsed, null, 'an aborted read hands back no report');
});

test('the sliced personal report equals the synchronous report', async () => {
  const document = syntheticDocument(500);
  const options = {
    period: 'month', anchorISO: '2026-12-20', now: NOW, timeZoneId: TZ,
    weekStartsOn: 6, calendar: 'jalali',
    events: document.events, tasks: document.tasks,
    focus: { targetMinutes: 120, sessions: [], active: null },
    trades: document.trades
  };
  const sync = buildPersonalReport(options);
  const sliced = await buildPersonalReportChunked(options, { scheduler: countingScheduler() });
  assert.equal(sliced.aborted, false);
  assert.deepEqual(sliced.model, sync);
  assert.deepEqual(Object.keys(sliced.model.metrics), Object.keys(sync.metrics), 'the metric order is the same');
});

test('the sliced daily review equals the synchronous review', async () => {
  const document = syntheticDocument(500);
  const options = {
    period: 'week', anchorISO: '2026-12-20', now: NOW, timeZoneId: TZ, weekStartsOn: 6,
    tasks: document.tasks.map((task, index) => ({
      ...task, status: index % 3 === 0 ? 'done' : 'todo',
      completedAt: index % 3 === 0 ? '2026-12-19T10:00:00.000Z' : null
    })),
    notes: document.notes,
    focus: { targetMinutes: 120, sessions: [], active: null }
  };
  const sync = buildReview(options);
  const sliced = await buildReviewChunked(options, { scheduler: countingScheduler() });
  assert.equal(sliced.aborted, false);
  assert.deepEqual(sliced.model, sync);
});

test('a report and a review that are cancelled hand back no model', async () => {
  const controller = new AbortController();
  controller.abort();
  const report = await buildPersonalReportChunked({ anchorISO: '2026-12-20', timeZoneId: TZ, events: [] }, {
    signal: controller.signal
  });
  const review = await buildReviewChunked({ anchorISO: '2026-12-20', timeZoneId: TZ, tasks: [] }, {
    signal: controller.signal
  });
  assert.equal(report.aborted, true);
  assert.equal(report.model, null);
  assert.equal(review.aborted, true);
  assert.equal(review.model, null);
});
