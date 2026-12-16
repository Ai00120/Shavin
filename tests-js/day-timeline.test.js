// Day timeline geometry contract (P3-02 / CAL-06, BUF-01).  Golden fixtures for
// the overlap columns, the midnight crossing, multi-day values, all-day
// separation, DST days and the free gaps, plus the agreement between the
// geometry constant and the CSS that draws the grid.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildDayTimeline, layoutColumns, freeGaps,
  PX_PER_HOUR, MIN_VISIBLE_GAP_MINUTES, MINUTES_PER_DAY
} from '../src/ShavinCalendar.App/Web/js/core/day-timeline.js';
import { normalizeEvent, normalizeTask } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { expandOccurrences } from '../src/ShavinCalendar.App/Web/js/core/recurrence.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const css = read('src/ShavinCalendar.App/Web/style.css');
const TZ = 'Asia/Tehran';
const RANGE = ['2026-01-01', '2027-12-31'];

const event = (input) => normalizeEvent(
  { title: 'event', start: { tz: TZ, ...input.start }, ...input },
  { defaultTimeZone: TZ, now: '2026-12-01T00:00:00.000Z' }
);
const task = (input) => normalizeTask(input, { now: '2026-12-01T00:00:00.000Z' });
const occurrences = (...events) => events.flatMap((item) => expandOccurrences(item, RANGE[0], RANGE[1])
  .map((occurrence) => ({ event: item, occurrence })));
const timeline = (date, items, extra = {}) => buildDayTimeline({
  occurrences: items, tasks: extra.tasks || [], date, timeZoneId: extra.timeZoneId || TZ
});
const span = (block) => [block.startMinute, block.endMinute];
const gapSpans = (model) => model.gaps.map((gap) => [gap.startMinute, gap.endMinute]);
const gapMinutes = (model) => model.gaps.reduce((total, gap) => total + gap.minutes, 0);

test('a single event sits on the clock axis and leaves the rest of the day free', () => {
  const meeting = event({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const model = timeline('2026-12-16', occurrences(meeting));

  assert.equal(model.blocks.length, 1);
  assert.deepEqual(span(model.blocks[0]), [540, 600]);
  assert.equal(model.blocks[0].column, 0);
  assert.equal(model.blocks[0].columns, 1);
  assert.equal(model.blocks[0].concurrent, 0);
  assert.equal(model.overlapCount, 0);
  assert.deepEqual(gapSpans(model), [[0, 540], [600, 1440]]);
  assert.equal(model.dayMinutes, MINUTES_PER_DAY);
});

test('two concurrent events each keep their own column', () => {
  const first = event({ title: 'الف', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const second = event({ title: 'ب', start: { date: '2026-12-16', time: '09:30' }, durationMinutes: 60 });
  const model = timeline('2026-12-16', occurrences(first, second));

  assert.deepEqual(model.blocks.map(span), [[540, 600], [570, 630]]);
  assert.deepEqual(model.blocks.map((block) => block.column), [0, 1]);
  assert.deepEqual(model.blocks.map((block) => block.columns), [2, 2]);
  assert.deepEqual(model.blocks.map((block) => block.concurrent), [1, 1]);
  assert.equal(model.overlapCount, 2, 'both blocks are marked as overlapping');
  assert.deepEqual(gapSpans(model), [[0, 540], [630, 1440]]);
});

test('a chain of overlaps reuses the first free column and never hides a block', () => {
  const a = event({ title: 'A', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const b = event({ title: 'B', start: { date: '2026-12-16', time: '09:30' }, durationMinutes: 60 });
  const c = event({ title: 'C', start: { date: '2026-12-16', time: '10:00' }, durationMinutes: 60 });
  const model = timeline('2026-12-16', occurrences(a, b, c));

  assert.deepEqual(model.blocks.map((block) => block.event.title), ['A', 'B', 'C']);
  assert.deepEqual(model.blocks.map((block) => block.column), [0, 1, 0]);
  assert.deepEqual(model.blocks.map((block) => block.columns), [2, 2, 2]);
  assert.deepEqual(model.blocks.map((block) => block.concurrent), [1, 2, 1], 'the middle event is the only one with two neighbours');
  assert.deepEqual(gapSpans(model), [[0, 540], [660, 1440]]);
});

test('a nested event gets its own column beside the longer one', () => {
  const long = event({ title: 'کارگاه', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 180 });
  const short = event({ title: 'تماس', start: { date: '2026-12-16', time: '09:30' }, durationMinutes: 60 });
  const model = timeline('2026-12-16', occurrences(long, short));

  assert.deepEqual(model.blocks.map((block) => block.column), [0, 1]);
  assert.deepEqual(model.blocks.map((block) => block.columns), [2, 2]);
  assert.deepEqual(model.blocks.map(span), [[540, 720], [570, 630]]);
});

test('an overnight event is clipped at midnight and continues on the next day', () => {
  const night = event({ title: 'شب‌گذر', start: { date: '2026-12-16', time: '22:00' }, durationMinutes: 180 });
  const items = occurrences(night);

  const firstDay = timeline('2026-12-16', items);
  assert.deepEqual(span(firstDay.blocks[0]), [1320, 1440]);
  assert.equal(firstDay.blocks[0].continuesBefore, false);
  assert.equal(firstDay.blocks[0].continuesAfter, true);

  const secondDay = timeline('2026-12-17', items);
  assert.deepEqual(span(secondDay.blocks[0]), [0, 60]);
  assert.equal(secondDay.blocks[0].continuesBefore, true);
  assert.equal(secondDay.blocks[0].continuesAfter, false);

  const thirdDay = timeline('2026-12-18', items);
  assert.deepEqual(thirdDay.blocks, [], 'the event does not leak past its end');
});

test('a multi-day timed event fills the days it covers', () => {
  const trip = event({ title: 'سفر', start: { date: '2026-12-16', time: '20:00' }, durationMinutes: 3 * 1440 });
  const items = occurrences(trip);

  assert.deepEqual(span(timeline('2026-12-17', items).blocks[0]), [0, 1440]);
  assert.equal(timeline('2026-12-17', items).blocks[0].continuesBefore, true);
  assert.equal(timeline('2026-12-17', items).blocks[0].continuesAfter, true);
  assert.deepEqual(span(timeline('2026-12-19', items).blocks[0]), [0, 1200]);
  assert.equal(timeline('2026-12-19', items).blocks[0].continuesAfter, false);
  assert.deepEqual(timeline('2026-12-20', items).blocks, []);
});

test('all-day values stay out of the clock axis', () => {
  const holiday = event({ title: 'تعطیل', allDay: true, start: { date: '2026-12-16' }, durationMinutes: 1440 });
  const model = timeline('2026-12-16', occurrences(holiday));

  assert.deepEqual(model.blocks, []);
  assert.deepEqual(gapSpans(model), [[0, 1440]], 'an all-day value does not eat the free space');
});

test('a cancelled event is never drawn', () => {
  const cancelled = event({ title: 'لغو', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60, status: 'cancelled' });
  const model = timeline('2026-12-16', occurrences(cancelled));
  assert.deepEqual(model.blocks, []);
});

test('a zero-length event is still visible as one minute', () => {
  const instant = event({ title: 'لحظه', start: { date: '2026-12-16', time: '12:00' }, durationMinutes: 0 });
  const model = timeline('2026-12-16', occurrences(instant));
  assert.deepEqual(span(model.blocks[0]), [720, 721]);
});

test('timed tasks are markers with an unknown duration and never shrink a gap', () => {
  const meeting = event({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const tasks = [
    task({ title: 'تماس با تیم', dueDate: '2026-12-16', dueTime: '14:30' }),
    task({ title: 'کار انجام‌شده', dueDate: '2026-12-16', dueTime: '11:00', done: true }),
    task({ title: 'کار بدون ساعت', dueDate: '2026-12-16' }),
    task({ title: 'کار روز دیگر', dueDate: '2026-12-17', dueTime: '10:00' })
  ];
  const model = timeline('2026-12-16', occurrences(meeting), { tasks });

  assert.deepEqual(model.tasks.map((marker) => marker.minute), [870]);
  assert.equal(model.tasks[0].task.title, 'تماس با تیم');
  assert.equal(model.tasks[0].durationKnown, false, 'the missing duration is reported, not guessed');
  assert.equal(model.untimedTaskCount, 1);
  assert.deepEqual(gapSpans(model), [[0, 540], [600, 1440]], 'the marker does not cut the free gap');
});

test('free gaps are the exact complement of the busy time (no hidden buffer)', () => {
  const a = event({ title: 'A', start: { date: '2026-12-16', time: '08:00' }, durationMinutes: 90 });
  const b = event({ title: 'B', start: { date: '2026-12-16', time: '08:30' }, durationMinutes: 90 });
  const model = timeline('2026-12-16', occurrences(a, b));

  assert.deepEqual(gapSpans(model), [[0, 480], [600, 1440]], 'overlapping time is free only once');
  assert.equal(gapMinutes(model) + 120, model.dayMinutes);
  const keys = Object.keys(model).join(',');
  assert.ok(!/buffer/i.test(keys), 'no buffer is invented without a user-defined parameter');
  assert.deepEqual(model.gaps.at(-1), { startMinute: 600, endMinute: 1440, minutes: 840 });
});

test('a spring-forward day is 1380 minutes long and the missing hour is flagged', () => {
  const berlin = 'Europe/Berlin';
  const model = buildDayTimeline({ date: '2026-03-29', timeZoneId: berlin });

  assert.equal(model.dayMinutes, 1380);
  assert.equal(model.hourMarks.length, 24);
  assert.equal(model.hourMarks[1].offsetMinutes, 60);
  assert.equal(model.hourMarks[2].exists, false, '02:00 does not exist on this day');
  assert.equal(model.hourMarks[3].offsetMinutes, 120);
  assert.equal(model.hourMarks[23].offsetMinutes, 1320);
});

test('a DST event keeps its real length instead of a faked wall-clock one', () => {
  const berlin = 'Europe/Berlin';
  const early = normalizeEvent(
    { title: 'صبح', start: { date: '2026-03-29', time: '01:00', tz: berlin }, durationMinutes: 60 },
    { defaultTimeZone: berlin, now: '2026-03-01T00:00:00.000Z' }
  );
  const items = expandOccurrences(early, '2026-03-01', '2026-03-31').map((occurrence) => ({ event: early, occurrence }));
  const model = buildDayTimeline({ occurrences: items, date: '2026-03-29', timeZoneId: berlin });

  assert.deepEqual(span(model.blocks[0]), [60, 120], 'one real hour, not the two wall hours 01:00-03:00');
});

test('an autumn fold day is 1500 minutes long and the repeated hour is flagged', () => {
  const model = buildDayTimeline({ date: '2026-10-25', timeZoneId: 'Europe/Berlin' });

  assert.equal(model.dayMinutes, 1500);
  assert.equal(model.hourMarks[2].ambiguous, true);
  assert.equal(model.hourMarks[2].offsetMinutes, 120, 'the repeated hour keeps its first occurrence');
  assert.equal(model.hourMarks[3].offsetMinutes, 240, '03:00 is one real hour after the second 02:00');
  assert.deepEqual(gapSpans(model), [[0, 1500]]);
});

test('the hour marks of a normal day are one hour apart', () => {
  const model = buildDayTimeline({ date: '2026-12-16', timeZoneId: TZ });
  assert.deepEqual(model.hourMarks.map((mark) => mark.offsetMinutes), Array.from({ length: 24 }, (_, hour) => hour * 60));
  assert.ok(model.hourMarks.every((mark) => mark.exists && !mark.ambiguous));
});

test('layoutColumns keeps an index-aligned result and counts a cluster once', () => {
  const layout = layoutColumns([
    { start: 0, end: 60 },
    { start: 30, end: 90 },
    { start: 200, end: 260 }
  ]);

  assert.deepEqual(layout.map((item) => item.column), [0, 1, 0]);
  assert.deepEqual(layout.map((item) => item.columns), [2, 2, 1]);
  assert.deepEqual(layout.map((item) => item.concurrent), [1, 1, 0]);
  assert.deepEqual(layoutColumns([]), []);
});

test('freeGaps merges overlaps and clamps to the day', () => {
  assert.deepEqual(freeGaps([{ start: 0, end: 60 }, { start: 30, end: 120 }], 200), [
    { startMinute: 120, endMinute: 200, minutes: 80 }
  ]);
  assert.deepEqual(freeGaps([], 200), [{ startMinute: 0, endMinute: 200, minutes: 200 }]);
  assert.deepEqual(freeGaps([{ start: 0, end: 200 }], 200), []);
  assert.deepEqual(freeGaps([{ start: 190, end: 400 }], 200), [{ startMinute: 0, endMinute: 190, minutes: 190 }]);
});

test('the selector is read-only and rejects an invalid date or zone', () => {
  const frozen = event({ title: 'یخ‌زده', start: { date: '2026-12-16', time: '09:00' }, durationMinutes: 60 });
  const items = occurrences(frozen).map((item) => Object.freeze({
    event: Object.freeze({ ...item.event }),
    occurrence: Object.freeze({ ...item.occurrence })
  }));
  const frozenTasks = [Object.freeze(task({ title: 'کار', dueDate: '2026-12-16', dueTime: '10:00' }))];

  assert.doesNotThrow(() => timeline('2026-12-16', items, { tasks: frozenTasks }));
  assert.throws(() => buildDayTimeline({ date: '2026-02-30', timeZoneId: TZ }), RangeError);
  assert.throws(() => buildDayTimeline({ date: '2026-12-16', timeZoneId: 'Mars/Olympus' }), RangeError);
});

test('the CSS hour scale and the visible-gap threshold match the module', () => {
  const blocks = css.match(/\.day-view \.time-grid\{[^}]*\}/g) || [];
  const scale = blocks.find((block) => block.includes('--hour-h'));
  assert.ok(scale, 'style.css must declare the day-view hour scale');
  assert.match(scale, new RegExp(`--hour-h:${PX_PER_HOUR}px`), 'style.css must declare the same --hour-h as PX_PER_HOUR');
  assert.ok(MIN_VISIBLE_GAP_MINUTES > 0);
  for (const selector of ['.free-gap', '.free-gap-label', '.timeline-task', '.all-day-chip', '.day-view .timed-event']) {
    assert.ok(css.includes(selector), `style.css must style ${selector}`);
  }
  assert.match(css, /\.day-view \.time-grid\{[^}]*overflow-y:auto/, 'the 24-hour column must scroll');
});

test('every new timeline string exists in both locales', () => {
  for (const key of ['freeTime', 'durationUnknown', 'overlapsOtherEvents', 'continuesFromPreviousDay', 'continuesToNextDay', 'dayTimeline']) {
    assert.ok(STRINGS.fa[key], `fa is missing ${key}`);
    assert.ok(STRINGS.en[key], `en is missing ${key}`);
  }
});
