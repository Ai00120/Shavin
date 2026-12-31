// Day timeline geometry (P3-02 / CAL-06, BUF-01).  Pure and read-only: it
// derives what the day column draws — the overlap columns, the timed-task
// markers and the free gaps — and never touches the document.
//
// Positions are minutes from the instant the day starts in the reference zone,
// so a DST day is 1380 or 1500 minutes long instead of a faked 1440.  Nothing
// here invents a buffer or a duration: a task only carries a due time, so it is
// a marker with an unknown duration and it never shrinks a free gap.
import { addDaysToISO, isValidISO } from './civil.js';
import { isValidTimeZone, wallTimeToInstant } from './timezone.js';
import { eventDurationMinutes } from './recurrence.js';
import { isTaskOpen } from './model.js';
import { projectSessionBands } from './trading-sessions.js';

export const MINUTES_PER_DAY = 1440;
// Mirrored by --hour-h in style.css; tests-js/day-timeline.test.js compares both
// declarations so the geometry and the drawn grid cannot drift apart.
export const PX_PER_HOUR = 44;
// A shorter gap is not worth a label in the day column.
export const MIN_VISIBLE_GAP_MINUTES = 15;
// The painted floor of a timed block.  It is a *height*, never a duration: a
// 15-minute event stays 15 minutes long and is only tall enough to click.
export const MIN_EVENT_HEIGHT_PX = 14;
// The same floor on a minutes axis, so a day column and a week column can lay
// out their blocks with one rule.
export const MIN_EVENT_HEIGHT_MINUTES = (MIN_EVENT_HEIGHT_PX / PX_PER_HOUR) * 60;
// How much of the hour before the current one a timeline keeps above the fold
// when it opens on today.
export const TIMELINE_SCROLL_LEAD_PX = 80;

function wallInstant(dateISO, timeHHMM, timeZoneId) {
  return wallTimeToInstant(dateISO, timeHHMM, timeZoneId).instant.getTime();
}

// Greedy first-fit inside one cluster of transitively overlapping intervals.
// The result is index-aligned with the input, so a caller keeps its own objects.
// `concurrent` counts the other intervals in the cluster that really share time
// with this one, which is what the UI reports; `columns` is the width split.
export function layoutColumns(intervals = []) {
  const result = intervals.map(() => ({ column: 0, columns: 1, concurrent: 0 }));
  const order = intervals.map((_, index) => index)
    .sort((a, b) => intervals[a].start - intervals[b].start || intervals[b].end - intervals[a].end);

  let cluster = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const columnEnds = [];
    for (const index of cluster) {
      const interval = intervals[index];
      let column = columnEnds.findIndex((end) => end <= interval.start);
      if (column === -1) {
        column = columnEnds.length;
        columnEnds.push(interval.end);
      } else {
        columnEnds[column] = interval.end;
      }
      result[index].column = column;
    }
    for (const index of cluster) {
      result[index].columns = columnEnds.length;
      const interval = intervals[index];
      result[index].concurrent = cluster
        .filter((other) => other !== index)
        .filter((other) => Math.min(interval.end, intervals[other].end) > Math.max(interval.start, intervals[other].start))
        .length;
    }
    cluster = [];
    clusterEnd = -Infinity;
  };

  for (const index of order) {
    const interval = intervals[index];
    if (interval.start >= clusterEnd) flush();
    cluster.push(index);
    clusterEnd = Math.max(clusterEnd, interval.end);
  }
  flush();
  return result;
}

// The drawn box of a timed block.  `top` comes from the real start and the
// height from the real duration; only a value shorter than MIN_EVENT_HEIGHT_PX
// is raised to the floor, so the geometry never claims a duration the record
// does not have.  `real` keeps the unfloored height for a caller that needs it.
export function eventBox(startMinute, endMinute, options = {}) {
  const pxPerHour = options.pxPerHour ?? PX_PER_HOUR;
  const minHeightPx = options.minHeightPx ?? MIN_EVENT_HEIGHT_PX;
  const start = Number(startMinute);
  const end = Number(endMinute);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { top: 0, height: minHeightPx, real: 0 };
  const top = (start / 60) * pxPerHour;
  const real = Math.max(0, ((end - start) / 60) * pxPerHour);
  return { top, height: Math.max(minHeightPx, real), real };
}

// Index-aligned layout for one day column.  The columns come from the painted
// intervals, so the floor above can never make two blocks cover each other,
// while `concurrent` still counts a real time overlap: a side-by-side pair is
// never labelled as an overlap it does not have (P2-3).
export function layoutTimedBlocks(intervals = [], options = {}) {
  const minSpan = options.minSpan ?? MIN_EVENT_HEIGHT_MINUTES;
  const painted = intervals.map((interval) => ({
    start: interval.start,
    end: Math.max(interval.end, interval.start + minSpan)
  }));
  const byPaint = layoutColumns(painted);
  const byTime = layoutColumns(intervals);
  return painted.map((box, index) => ({
    start: box.start,
    end: box.end,
    column: byPaint[index].column,
    columns: byPaint[index].columns,
    concurrent: byTime[index].concurrent
  }));
}

// Where a timeline scrolls to when it opens on today: the current hour with one
// leading hour of context above it.  A caller clamps the result to the real
// scroll range, so a late hour still shows the clock instead of scrolling past
// the end of the day.
export function timelineScrollTop(minuteOfDay, options = {}) {
  const pxPerHour = options.pxPerHour ?? PX_PER_HOUR;
  const leadPx = options.leadPx ?? TIMELINE_SCROLL_LEAD_PX;
  const minutes = Number(minuteOfDay);
  if (!Number.isFinite(minutes)) return 0;
  return Math.max(0, (minutes / 60) * pxPerHour - leadPx);
}

// Which day of a multi-day value a month cell shows.  A three-day event is one
// event with three cells, so the chip has to say where it starts, continues and
// ends; the day view draws the same distinction from absolute instants.
export function occurrenceSpan(occurrence, iso) {
  const start = occurrence?.date;
  const stored = occurrence?.endDate;
  // A damaged record whose end precedes its start is drawn as a single day
  // instead of a bar that continues on both sides at once.
  const end = stored && stored >= start ? stored : start;
  if (!start || !iso) return { starts: true, ends: true, continuesBefore: false, continuesAfter: false };
  return {
    starts: iso === start,
    ends: iso === end,
    continuesBefore: iso > start,
    continuesAfter: iso < end
  };
}

// Complement of the busy intervals inside [0, totalMinutes].  No padding and no
// minimum buffer is applied: the free space is exactly the time no event uses.
export function freeGaps(intervals = [], totalMinutes = MINUTES_PER_DAY) {
  const busy = intervals
    .filter((interval) => interval.end > interval.start)
    .map((interval) => ({
      start: Math.max(0, Math.min(totalMinutes, interval.start)),
      end: Math.max(0, Math.min(totalMinutes, interval.end))
    }))
    .sort((a, b) => a.start - b.start);

  const gaps = [];
  let cursor = 0;
  for (const interval of busy) {
    if (interval.start > cursor) {
      gaps.push({ startMinute: cursor, endMinute: interval.start, minutes: interval.start - cursor });
    }
    cursor = Math.max(cursor, interval.end);
  }
  if (cursor < totalMinutes) {
    gaps.push({ startMinute: cursor, endMinute: totalMinutes, minutes: totalMinutes - cursor });
  }
  return gaps;
}

function eventWindows(occurrences, referenceTimeZone, dayStartMs, dayEndMs, dayMinutes) {
  const blocks = [];
  for (const item of occurrences) {
    const event = item?.event;
    const occurrence = item?.occurrence;
    if (!event || !occurrence?.date) continue;
    // All-day values live in their own row, not on the clock axis.
    if (event.allDay || occurrence.allDay) continue;
    if (event.status === 'cancelled') continue;

    const timeZoneId = event.start?.tz || referenceTimeZone;
    const startsAt = wallInstant(occurrence.date, occurrence.time || '00:00', timeZoneId);
    const endsAt = occurrence.endDate && occurrence.endTime
      ? wallInstant(occurrence.endDate, occurrence.endTime, timeZoneId)
      : startsAt + eventDurationMinutes(event) * 60000;
    // A zero-length event still needs a visible row.
    const safeEnd = endsAt > startsAt ? endsAt : startsAt + 60000;

    const from = Math.max(startsAt, dayStartMs);
    const to = Math.min(safeEnd, dayEndMs);
    if (to <= from) continue;

    const startMinute = Math.round((from - dayStartMs) / 60000);
    const endMinute = Math.min(
      dayMinutes,
      Math.max(startMinute + 1, Math.round((to - dayStartMs) / 60000))
    );
    blocks.push({
      kind: 'event',
      event,
      occurrence,
      startMinute,
      endMinute,
      continuesBefore: startsAt < dayStartMs,
      continuesAfter: safeEnd > dayEndMs
    });
  }
  blocks.sort((a, b) => a.startMinute - b.startMinute
    || b.endMinute - a.endMinute
    || String(a.event.title).localeCompare(String(b.event.title)));
  return blocks;
}

export function buildDayTimeline({ occurrences = [], tasks = [], sessions = [], date, timeZoneId = 'UTC' } = {}) {
  if (!isValidISO(date)) throw new RangeError(`Invalid date: ${date}`);
  if (!isValidTimeZone(timeZoneId)) throw new RangeError(`Invalid time zone: ${timeZoneId}`);

  const dayStartMs = wallInstant(date, '00:00', timeZoneId);
  const dayEndMs = wallInstant(addDaysToISO(date, 1), '00:00', timeZoneId);
  const dayMinutes = Math.round((dayEndMs - dayStartMs) / 60000);

  // One mark per wall hour.  A spring-forward hour does not exist and is
  // reported as such; a repeated hour keeps the first occurrence and is flagged,
  // so the axis never pretends the day has 24 equal hours.
  const hourMarks = [];
  for (let hour = 0; hour < 24; hour += 1) {
    const wall = `${String(hour).padStart(2, '0')}:00`;
    const resolved = wallTimeToInstant(date, wall, timeZoneId);
    hourMarks.push({
      hour,
      wall,
      exists: resolved.status !== 'nonexistent',
      ambiguous: resolved.status === 'ambiguous',
      offsetMinutes: Math.round((resolved.instant.getTime() - dayStartMs) / 60000)
    });
  }

  const blocks = eventWindows(occurrences, timeZoneId, dayStartMs, dayEndMs, dayMinutes);
  const intervals = blocks.map((block) => ({ start: block.startMinute, end: block.endMinute }));
  // The layout uses the painted intervals and the label uses the real ones, so
  // a floored 15-minute block is never drawn over its neighbour and is never
  // reported as concurrent with a value it does not overlap.
  const columns = layoutTimedBlocks(intervals);
  blocks.forEach((block, index) => Object.assign(block, {
    column: columns[index].column,
    columns: columns[index].columns,
    concurrent: columns[index].concurrent,
    paintedEndMinute: columns[index].end
  }));

  const markers = [];
  let untimedTaskCount = 0;
  for (const task of tasks) {
    if (!task || task.dueDate !== date) continue;
    // A finished or cancelled task is not work for this day: it is neither a
    // marker on the axis nor part of the untimed count.
    if (!isTaskOpen(task)) continue;
    if (!task.dueTime) {
      untimedTaskCount += 1;
      continue;
    }
    markers.push({
      kind: 'task',
      task,
      // A task has no stored duration, so this is a due marker, not a block.
      durationKnown: false,
      minute: Math.round((wallInstant(date, task.dueTime, timeZoneId) - dayStartMs) / 60000)
    });
  }
  markers.sort((a, b) => a.minute - b.minute || String(a.task.title).localeCompare(String(b.task.title)));

  return {
    date,
    timeZoneId,
    dayMinutes,
    hourMarks,
    blocks,
    tasks: markers,
    // Session bands are a read-only background layer: they are derived from the
    // stored schedule and carry no price or signal.
    sessionBands: projectSessionBands({
      sessions, date, timeZoneId, dayStartMs, dayEndMs, dayMinutes
    }),
    gaps: freeGaps(intervals, dayMinutes),
    overlapCount: blocks.filter((block) => block.concurrent > 0).length,
    untimedTaskCount
  };
}
