// Calendar geometry contract for the Phase A audit items (P2-1, P2-2, P2-3,
// P2-5).  The drawing rules live in the pure day-timeline core, so the numbers
// the browser suite measures can be asserted without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  eventBox, layoutTimedBlocks, timelineScrollTop, occurrenceSpan, buildDayTimeline,
  MIN_EVENT_HEIGHT_PX, MIN_EVENT_HEIGHT_MINUTES, PX_PER_HOUR, TIMELINE_SCROLL_LEAD_PX
} from '../src/ShavinCalendar.App/Web/js/core/day-timeline.js';
import { normalizeEvent } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { buildDayCapacity } from '../src/ShavinCalendar.App/Web/js/core/day-capacity.js';
import { expandOccurrences } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const TZ = 'Asia/Tehran';
const RANGE = ['2026-01-01', '2027-12-31'];

const event = (input) => normalizeEvent(
  { title: 'event', start: { tz: TZ, ...input.start }, ...input },
  { defaultTimeZone: TZ, now: '2026-12-01T00:00:00.000Z' }
);
const occurrences = (...events) => events.flatMap((item) => expandOccurrences(item, RANGE[0], RANGE[1])
  .map((occurrence) => ({ event: item, occurrence })));
const round2 = (value) => Math.round(value * 100) / 100;

test('the hour scale is the same constant the CSS paints', () => {
  assert.match(read('src/ShavinCalendar.App/Web/style.css'), new RegExp(`--hour-h:${PX_PER_HOUR}px`));
});

test('a block keeps its real duration and only its height is floored', () => {
  // 15 minutes at 44px/hour is 11px; the painted floor raises the height to
  // 14px and the real height stays available to the caller.
  const short = eventBox(600, 615);
  assert.equal(short.top, (600 / 60) * PX_PER_HOUR);
  assert.equal(round2(short.real), round2((15 / 60) * PX_PER_HOUR));
  assert.equal(short.height, MIN_EVENT_HEIGHT_PX);

  // An hour is drawn at its real height, not at the floor.
  assert.equal(eventBox(600, 660).height, PX_PER_HOUR);
  assert.equal(eventBox(600, 660).real, PX_PER_HOUR);
  // A zero-length value still has a click target.
  assert.equal(eventBox(600, 600).height, MIN_EVENT_HEIGHT_PX);
});

test('two adjacent short values never cover each other', () => {
  const layout = layoutTimedBlocks([
    { start: 600, end: 615 },
    { start: 615, end: 630 }
  ]);
  assert.deepEqual(layout.map((item) => item.columns), [2, 2], 'the floored boxes need two columns');
  assert.deepEqual(layout.map((item) => item.column), [0, 1]);
  assert.deepEqual(layout.map((item) => item.concurrent), [0, 0], 'they do not overlap in time, so neither is labelled concurrent');
  // The painted span is exactly the floor above the real end.
  assert.equal(round2(layout[0].end - 600), round2(MIN_EVENT_HEIGHT_MINUTES));
});

test('two really concurrent values keep their own column and are labelled', () => {
  const layout = layoutTimedBlocks([
    { start: 540, end: 600 },
    { start: 570, end: 630 }
  ]);
  assert.deepEqual(layout.map((item) => item.columns), [2, 2]);
  assert.deepEqual(layout.map((item) => item.concurrent), [1, 1]);
});

test('the day model reports the floored span without touching the real one', () => {
  const short = event({ title: 'short', start: { date: '2026-12-16', time: '10:00' }, durationMinutes: 15 });
  const next = event({ title: 'next', start: { date: '2026-12-16', time: '10:15' }, durationMinutes: 15 });
  const model = buildDayTimeline({ occurrences: occurrences(short, next), date: '2026-12-16', timeZoneId: TZ });
  assert.deepEqual(
    model.blocks.map((block) => [block.startMinute, block.endMinute]),
    [[600, 615], [615, 630]],
    'the stored duration is untouched'
  );
  assert.deepEqual(model.blocks.map((block) => block.columns), [2, 2]);
  assert.deepEqual(model.blocks.map((block) => block.concurrent), [0, 0]);
  assert.equal(Math.round(model.blocks[0].paintedEndMinute), 619);
  // The free time is still the exact complement of the real intervals.
  assert.deepEqual(model.gaps.map((gap) => [gap.startMinute, gap.endMinute]), [[0, 600], [630, 1440]]);
});

test('a timeline opens one leading hour above the current minute', () => {
  assert.equal(timelineScrollTop(0), 0);
  assert.equal(timelineScrollTop(180), 3 * PX_PER_HOUR - TIMELINE_SCROLL_LEAD_PX);
  assert.equal(timelineScrollTop(60), 0, 'the leading hour is clamped at the start of the day');
  assert.equal(timelineScrollTop(600), (600 / 60) * PX_PER_HOUR - TIMELINE_SCROLL_LEAD_PX);
  assert.equal(timelineScrollTop(5), 0, 'an early minute never scrolls above the start of the day');
  assert.equal(timelineScrollTop(Number.NaN), 0);
  assert.equal(timelineScrollTop(60, { pxPerHour: 60, leadPx: 0 }), 60);
});

test('a multi-day value is start, continuation and end', () => {
  const occurrence = { date: '2026-12-01', endDate: '2026-12-03' };
  assert.deepEqual(occurrenceSpan(occurrence, '2026-12-01'), { starts: true, ends: false, continuesBefore: false, continuesAfter: true });
  assert.deepEqual(occurrenceSpan(occurrence, '2026-12-02'), { starts: false, ends: false, continuesBefore: true, continuesAfter: true });
  assert.deepEqual(occurrenceSpan(occurrence, '2026-12-03'), { starts: false, ends: true, continuesBefore: true, continuesAfter: false });
  assert.deepEqual(
    occurrenceSpan({ date: '2026-12-01', endDate: '2026-12-01' }, '2026-12-01'),
    { starts: true, ends: true, continuesBefore: false, continuesAfter: false }
  );
  assert.deepEqual(
    occurrenceSpan({ date: '2026-12-01' }, '2026-12-01'),
    { starts: true, ends: true, continuesBefore: false, continuesAfter: false },
    'a timed event without an end date is a single day'
  );
  // A damaged record whose end precedes its start is a single day, never a bar
  // that continues on both sides at once.
  assert.deepEqual(
    occurrenceSpan({ date: '2026-12-03', endDate: '2026-12-01' }, '2026-12-03'),
    { starts: true, ends: true, continuesBefore: false, continuesAfter: false }
  );
});

test('a short event is never inflated into a 30-minute block', () => {
  // The capacity metric must not silently round a 15-minute value up: the
  // painted floor is a click target, never a duration (P2-3).
  const capacity = buildDayCapacity({
    occurrences: occurrences(event({ start: { date: '2026-12-01', time: '10:00' }, durationMinutes: 15 })),
    date: '2026-12-01',
    timeZoneId: TZ,
    params: { windowStart: '08:00', windowEnd: '18:00', breakMinutes: 0, bufferMinutes: 0 }
  });
  assert.equal(capacity.availableMinutes, 600);
  assert.equal(capacity.reservedMinutes, 15, 'the event reserves its real 15 minutes');
  assert.equal(capacity.usedMinutes, 15);
  assert.equal(capacity.capacityMinutes, 585);
});

test('the calendar surface paints no native title balloon', () => {
  const source = read('src/ShavinCalendar.App/Web/js/ui/views.js');
  const start = source.indexOf('function dots(');
  const end = source.indexOf('export function renderAgenda');
  assert.ok(start > 0 && end > start, 'the calendar-surface region is found');
  const surface = source.slice(start, end);
  // An object property, not `event.title : value` inside a ternary.
  assert.doesNotMatch(surface, /(^|[{,]\s*)title\s*:/m, 'no day, chip, all-day cell, timed block or column head carries a title');
  assert.match(surface, /aria-label/, 'the same elements keep an accessible name');
});
