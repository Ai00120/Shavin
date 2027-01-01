// Calendar view renderers.  Every view consumes the same date domain helpers
// from the controller; no view performs its own calendar arithmetic.
import { h } from './dom.js';
import { createIcon } from './icons.js';
import { TASK_STATUS_LABEL_KEYS } from '../core/i18n.js';
import { isRecordDeleted, taskStatus } from '../core/model.js';
import { taskPostponeStats, taskWorkState } from '../core/task-graph.js';
import { monthGrid, weekdayOrder, weekdayName } from '../core/calendar-system.js';
import { addDaysToISO, compareISO } from '../core/civil.js';
import { describeDistance, REASON_KEYS } from '../core/now-next.js';
import { ACTIVITY_MARKER_KEYS, ACTIVITY_MAX_ENTRIES } from '../core/activity.js';
import { TRASH_KIND_LABEL_KEYS, TRASH_RETENTION_DAYS } from '../core/trash.js';
import { buildDayTimeline, eventBox, layoutTimedBlocks, MIN_VISIBLE_GAP_MINUTES, occurrenceSpan, PX_PER_HOUR } from '../core/day-timeline.js';
import { buildDayCapacity } from '../core/day-capacity.js';
import { dayCapacityPanel } from './capacity.js';
import {
  INBOX_KINDS, INBOX_RAW_TEXT_MAX, INBOX_CONVERSION_TYPES, sortedInboxItems, inboxCounts,
  inboxEffectiveKind, isInboxItemConfirmed, inboxKindLabelKey, inboxStateLabelKey, inboxConversionLabelKey
} from '../core/inbox.js';
import { attachmentsOf, formatAttachmentSize } from '../core/attachments.js';
import { focusClockParts, FOCUS_TARGET_MINUTES_MIN, FOCUS_TARGET_MINUTES_MAX } from '../core/focus.js';
import {
  REVIEW_SECTIONS, REVIEW_SECTION_LABEL_KEYS, REVIEW_EMPTY_KEYS,
  REVIEW_UNAVAILABLE_REASON_KEYS, REVIEW_LIMITATION_KEYS
} from '../core/review.js';
import {
  TRADE_FIELDS, TRADE_RISK_MODES, TRADE_RISK_MAX, TRADE_SETUP_MAX, TRADE_TEXT_MAX,
  TRADE_CHECKLIST_LABEL_MAX, TRADE_RULE_TEXT_MAX, TRADE_RULES_MAX,
  tradePlanStatus, tradeFieldLabelKey, tradeChecklistLabelKey,
  tradeStateLabelKey, sortedTradeEntries, tradeEntryCounts, tradeOutcomeStatus,
  tradeOutcomeLabelKey, tradePnlUnitLabelKey, tradeAdherenceLabelKey, evaluateTradeRules,
  tradeLinkLabelKey
} from '../core/trade-journal.js';
import {
  TRADE_REPORT_DEFINITIONS, TRADE_REPORT_LIMITATION_KEYS, TRADE_REPORT_REPEAT_MIN,
  TRADE_REPORT_UNSPECIFIED_SESSION
} from '../core/trade-report.js';
import {
  REPORT_GROUPS, REPORT_GROUP_LABEL_KEYS, REPORT_SOURCE_LABEL_KEYS, REPORT_LIMITATION_KEYS,
  REPORT_LOW_SAMPLE
} from '../core/reports.js';

// The presence dots say what the chips do not.  A day that already paints an
// event chip does not repeat that fact as a dot (P2-6), so a cell never carries
// two encodings of the same record.
function dots(entries, { chips = 0 } = {}) {
  const wrap = h('span', { class: 'dots', 'aria-hidden': 'true' });
  if (entries.hasEvent && !chips) wrap.append(h('i', { class: 'dot event' }));
  if (entries.hasNote) wrap.append(h('i', { class: 'dot note' }));
  if (entries.hasTask) wrap.append(h('i', { class: 'dot task' }));
  return wrap.children.length ? wrap : null;
}

// A month chip of a multi-day value is one cell of one event: the chip that
// starts the value paints its title, a continuation is a bar with both ends
// open, and the end closes the bar again.  The accessible name always carries
// the whole title plus where the value continues, so nothing is lost when the
// title is painted once (P2-2).
function eventChip(entry, state, iso) {
  const { occurrence, event } = entry;
  const span = occurrenceSpan(occurrence, iso);
  const title = occurrence.allDay ? event.title : `${occurrence.time} ${event.title}`;
  const notes = [];
  if (span.continuesBefore) notes.push(state.t('continuesFromPreviousDay'));
  if (span.continuesAfter) notes.push(state.t('continuesToNextDay'));
  const classes = ['event-chip'];
  if (span.continuesBefore) classes.push('continues-before');
  if (span.continuesAfter) classes.push('continues-after');
  return h('span', {
    class: classes.join(' '),
    'aria-label': labelJoin(state, [title, ...notes]),
    style: event.color ? { borderInlineStart: `3px solid ${event.color}` } : {}
  }, [
    h('i', { class: 'swatch', 'aria-hidden': 'true', style: { background: event.color || state.categoryColor(event.category) } }),
    span.continuesBefore ? null : h('span', { class: 'chip-text' }, title)
  ]);
}

// The day cell's name carries what the colour and the dots only imply: the
// weekday, weekend/holiday state and how many records the day holds.
function dayAccessibleLabel(state, iso, info) {
  const parts = [state.formatDate(iso), weekdayName(state.weekdayIndex(iso), state.locale)];
  if (iso === state.todayISO) parts.push(state.t('today'));
  if (iso === state.selectedISO) parts.push(state.t('selectedDay'));
  if (state.isWeekend(iso)) parts.push(state.t('weekend'));
  if (info.isHoliday) parts.push(state.t('holiday'));
  if (info.events.length) parts.push(state.t('eventCountLabel', { n: state.localize(info.events.length) }));
  if (info.tasks.length) parts.push(state.t('taskCountLabel', { n: state.localize(info.tasks.length) }));
  if (info.hasNote) parts.push(state.t('noteCountLabel'));
  return labelJoin(state, parts);
}

const labelJoin = (state, parts) => parts.filter(Boolean).join(state.locale === 'fa' ? '، ' : ', ');

export function renderMonth(state, options = {}) {
  const { prefs, system, selectedISO, todayISO } = state;
  // The compact popup grid paints no chip (`.popup .day-events` is hidden), so
  // a day's only event cue there is the presence dot.  The full month paints
  // the chip and drops the dot that would say the same thing twice (P2-6).
  const compact = options.compact === true;
  const order = weekdayOrder(prefs.firstDayOfWeek);
  const grid = monthGrid(system, state.viewYear, state.viewMonth, { firstDayOfWeek: prefs.firstDayOfWeek, todayISO, weeks: 6 });
  const head = h('div', { class: 'weekdays' });
  if (prefs.weekNumbers) head.append(h('span', { class: 'weeknum-col' }, '#'));
  for (const index of order) head.append(h('span', { class: state.isWeekendWeekday(index) ? 'weekend' : '' }, weekdayName(index, state.locale, true)));

  const body = h('div', { class: 'days-grid', role: 'group', 'aria-label': state.t('daysOfMonth') });
  grid.weeks.forEach((cell, index) => {
    if (index % 7 === 0 && prefs.weekNumbers) body.append(h('span', { class: 'weeknum-col weeknum' }, state.localize(grid.weekNumbers[index / 7])));
    const info = state.dayInfo(cell.iso);
    const chips = compact ? [] : info.events.slice(0, 2);
    const day = h('button', {
      type: 'button',
      class: ['day', cell.inMonth ? '' : 'outside', state.isWeekend(cell.iso) ? 'weekend' : '', cell.iso === todayISO ? 'today' : '', cell.iso === selectedISO ? 'selected' : '', info.isHoliday ? 'holiday' : ''].filter(Boolean).join(' '),
      'aria-label': dayAccessibleLabel(state, cell.iso, info),
      onclick: () => state.select(cell.iso),
      ondblclick: () => state.addEvent(cell.iso),
      oncontextmenu: (event) => {
        event.preventDefault();
        // One quick menu for both surfaces (DCK-06); the direct "add event"
        // shortcut stays only as the fallback when the menu is unavailable.
        if (state.openQuickMenu?.(event, cell.iso)) return;
        state.select(cell.iso);
        state.addEvent(cell.iso);
      }
    }, [
      info.isHoliday ? h('span', { class: 'day-mark', 'aria-hidden': 'true' }, '◆') : null,
      h('span', { class: 'num' }, state.localize(cell.day)),
      h('span', { class: 'greg' }, state.localize(state.secondaryDay(cell.iso))),
      h('span', { class: 'day-events' }, chips.map((entry) => eventChip(entry, state, cell.iso))),
      // The hidden-event count is already part of the day's accessible name, so
      // the pill is a visual remainder and carries no native tooltip.
      info.events.length > 2 ? h('span', { class: 'day-count', 'aria-hidden': 'true' }, `+${state.localize(info.events.length - 2)}`) : null,
      dots(info, { chips: chips.length })
    ]);
    body.append(day);
  });

  return h('div', { class: 'month-view' }, [head, body]);
}

export function renderWeek(state) {
  const { prefs, todayISO } = state;
  const startISO = state.weekStartISO(state.selectedISO);
  const days = Array.from({ length: 7 }, (_, i) => addDaysToISO(startISO, i));
  const order = weekdayOrder(prefs.firstDayOfWeek);
  // Re-order the seven days so the preferred first day is leading.
  const ordered = order.map((weekday) => days.find((iso) => state.weekdayIndex(iso) === weekday)).filter(Boolean);

  const head = h('div', { class: 'week-head' }, [h('span', { class: 'col-head' }, '')]);
  for (const iso of ordered) {
    const parts = state.dateParts(iso);
    head.append(h('button', {
      type: 'button',
      class: `col-head${iso === todayISO ? ' today' : ''}${iso === state.selectedISO ? ' selected' : ''}${state.isWeekend(iso) ? ' weekend' : ''}`,
      onclick: () => state.select(iso),
      ondblclick: () => state.addEvent(iso),
      'aria-label': labelJoin(state, [weekdayName(state.weekdayIndex(iso), state.locale), state.formatDate(iso)])
    }, [h('span', {}, weekdayName(state.weekdayIndex(iso), state.locale, true)), h('span', { class: 'dnum' }, state.localize(parts.day))]));
  }

  const allDayRow = h('div', { class: 'all-day-row' }, [h('span', { class: 'col-head' }, state.t('allDay'))]);
  for (const iso of ordered) {
    const allDay = state.dayInfo(iso).events.filter((entry) => entry.occurrence.allDay);
    allDayRow.append(h('button', {
      type: 'button',
      class: 'all-day-cell',
      'aria-label': `${state.t('addEvent')} — ${state.formatDate(iso)}`,
      onclick: () => state.addEvent(iso)
    }, allDay.map((entry) => entry.event.title).join(' · ')));
  }

  const grid = h('div', { class: 'time-grid' });
  grid.append(h('div', { class: 'time-axis' }, Array.from({ length: 24 }, (_, hour) => h('span', {}, state.localize(String(hour).padStart(2, '0'))))));
  for (const iso of ordered) {
    const col = h('div', { class: 'day-col', dataset: { date: iso } });
    for (let hour = 0; hour < 24; hour += 1) {
      col.append(h('div', { class: 'hour-line', style: { top: `${hour * PX_PER_HOUR}px` }, onclick: (event) => { event.stopPropagation(); state.addEvent(iso, `${String(hour).padStart(2, '0')}:00`); } }));
    }
    const timed = state.dayInfo(iso).events.filter((item) => !item.occurrence.allDay);
    // The same geometry the day column uses: the real start, the real duration
    // and a painted floor, so two short values never hide each other (P2-3).
    const spans = timed.map((entry) => occurrenceMinutes(entry.occurrence, state));
    const layout = layoutTimedBlocks(spans);
    timed.forEach((entry, index) => col.append(timedEvent(entry, state, iso, eventBox(layout[index].start, layout[index].end), layout[index])));
    grid.append(col);
  }
  return h('div', { class: 'week-view' }, [head, allDayRow, grid]);
}

// The minutes axis of one occurrence inside its own day: the start it is drawn
// at and the real end the layout needs.
function occurrenceMinutes(occurrence, state) {
  const [hour, minute] = String(occurrence.time || '00:00').split(':').map(Number);
  const start = (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(minute) ? minute : 0);
  return { start, end: start + state.occurrenceDuration(occurrence) };
}

function timedEvent(entry, state, iso, box, layout) {
  const occurrence = entry.occurrence;
  const start = occurrence.date === iso ? occurrence.time : '00:00';
  const span = occurrenceSpan(occurrence, iso);
  const columns = Math.max(1, layout.columns);
  const width = 100 / columns;
  const notes = [];
  if (layout.concurrent > 0) notes.push(state.t('overlapsOtherEvents', { n: state.localize(layout.concurrent) }));
  if (span.continuesBefore) notes.push(state.t('continuesFromPreviousDay'));
  if (span.continuesAfter) notes.push(state.t('continuesToNextDay'));
  const label = `${start || state.t('allDay')} ${entry.event.title}`;
  return h('button', {
    type: 'button',
    class: `timed-event${layout.concurrent > 0 ? ' overlapping' : ''}${span.continuesBefore ? ' continues-before' : ''}${span.continuesAfter ? ' continues-after' : ''}`,
    style: {
      top: `${box.top}px`,
      height: `${box.height}px`,
      ...(columns > 1
        ? { insetInlineStart: `${layout.column * width}%`, inlineSize: `calc(${width}% - 2px)`, insetInlineEnd: 'auto' }
        : {}),
      background: entry.event.color ? `linear-gradient(135deg, ${entry.event.color}, ${entry.event.color}bb)` : ''
    },
    'aria-label': labelJoin(state, [label, ...notes]),
    onclick: (event) => { event.stopPropagation(); state.openEvent(entry.event, occurrence); }
  }, [h('span', { class: 't' }, occurrence.time || ''), entry.event.title]);
}

// ---------- Day timeline (P3-02 / CAL-06) ----------
// The geometry comes from the pure selector; this layer only draws it.  A
// concurrent event keeps its own column so nothing is hidden behind another
// block, an all-day value stays in its own row above the clock axis, and the
// free gaps are the exact complement of the timed events.
const pxOfMinutes = (minutes) => (minutes / 60) * PX_PER_HOUR;

function dayAllDayCell(state, iso, allDay) {
  // An empty cell is a real button so "add an all-day event here" is reachable
  // without a pointer; a populated cell is a group of chips, and nesting a
  // button inside a button would be invalid.
  const cell = allDay.length
    ? h('div', { class: 'all-day-cell' })
    : h('button', {
      type: 'button',
      class: 'all-day-cell',
      'aria-label': `${state.t('addEvent')} — ${state.formatDate(iso)}`,
      onclick: () => state.addEvent(iso)
    });
  for (const entry of allDay) {
    cell.append(h('button', {
      type: 'button',
      class: 'all-day-chip',
      'aria-label': entry.event.title,
      onclick: (event) => {
        event.stopPropagation();
        state.openEvent(entry.event, entry.occurrence);
      }
    }, [
      h('i', { class: 'swatch', 'aria-hidden': 'true', style: { background: entry.event.color || state.categoryColor(entry.event.category) } }),
      h('span', { class: 'label' }, entry.event.title)
    ]));
  }
  return cell;
}

function dayEventBlock(state, block) {
  const { event, occurrence } = block;
  const columns = Math.max(1, block.columns);
  const width = 100 / columns;
  const notes = [];
  if (block.concurrent > 0) notes.push(state.t('overlapsOtherEvents', { n: state.localize(block.concurrent) }));
  if (block.continuesBefore) notes.push(state.t('continuesFromPreviousDay'));
  if (block.continuesAfter) notes.push(state.t('continuesToNextDay'));
  const label = `${state.formatTime(occurrence.time)} ${event.title}`;
  return h('button', {
    type: 'button',
    class: `timed-event${block.concurrent > 0 ? ' overlapping' : ''}${block.continuesBefore ? ' continues-before' : ''}${block.continuesAfter ? ' continues-after' : ''}`,
    style: {
      top: `${pxOfMinutes(block.startMinute)}px`,
      height: `${pxOfMinutes((block.paintedEndMinute ?? block.endMinute) - block.startMinute)}px`,
      insetInlineStart: `${block.column * width}%`,
      inlineSize: `calc(${width}% - 2px)`,
      background: event.color ? `linear-gradient(135deg, ${event.color}, ${event.color}bb)` : ''
    },
    'aria-label': labelJoin(state, [label, ...notes]),
    onclick: (event_) => {
      event_.stopPropagation();
      state.openEvent(event, occurrence);
    }
  }, [
    h('span', { class: 't' }, state.formatTime(occurrence.time)),
    h('span', { class: 'n' }, event.title)
  ]);
}

function dayTaskMarker(state, marker) {
  const { task } = marker;
  // A task stores a due time but no duration, so it is a marker and the missing
  // duration is said out loud instead of being guessed.
  const label = `${state.formatTime(task.dueTime)} ${task.title}`;
  return h('button', {
    type: 'button',
    class: 'timeline-task',
    style: { top: `${pxOfMinutes(marker.minute)}px` },
    'aria-label': labelJoin(state, [label, state.t('durationUnknown')]),
    onclick: (event) => {
      event.stopPropagation();
      state.openTask(task);
    }
  }, [
    h('span', { class: 'marker', 'aria-hidden': 'true' }),
    h('span', { class: 't' }, state.formatTime(task.dueTime)),
    h('span', { class: 'n' }, task.title),
    h('span', { class: 'hint' }, state.t('durationUnknown'))
  ]);
}

function dayFreeGap(state, gap) {
  return h('div', {
    class: 'free-gap',
    style: { top: `${pxOfMinutes(gap.startMinute)}px`, height: `${pxOfMinutes(gap.minutes)}px` }
  }, h('span', { class: 'free-gap-label' }, `${state.t('freeTime')} · ${unitText(state, gap.minutes)}`));
}

// A session band is a schedule overlay, not market data: it shows when the
// user's own session is open in its own zone and never says what to trade.
function daySessionBand(state, band) {
  const notes = [];
  if (band.continuesBefore) notes.push(state.t('continuesFromPreviousDay'));
  if (band.continuesAfter) notes.push(state.t('continuesToNextDay'));
  const hours = `${state.formatTime(band.start)}–${state.formatTime(band.end)}`;
  const label = `${band.label} · ${hours} · ${band.timeZoneId}`;
  return h('div', {
    class: `timeline-session${band.continuesBefore ? ' continues-before' : ''}${band.continuesAfter ? ' continues-after' : ''}`,
    style: {
      top: `${pxOfMinutes(band.startMinute)}px`,
      height: `${pxOfMinutes(band.endMinute - band.startMinute)}px`
    },
    dataset: { session: band.sessionId },
    'aria-label': labelJoin(state, [label, ...notes])
  }, h('span', { class: 'session-band-label' }, [
    h('span', {}, band.label),
    ' · ',
    h('span', { dir: 'ltr' }, hours)
  ]));
}

function daySessionLegend(state, bands) {
  // One chip per session even when its window is clipped at midnight and drawn
  // as two bands; the hours are the session's own local schedule.
  const unique = [];
  const seen = new Set();
  for (const band of bands) {
    if (seen.has(band.sessionId)) continue;
    seen.add(band.sessionId);
    unique.push(band);
  }
  return h('div', { class: 'day-session-legend', role: 'group', 'aria-label': state.t('sessionsToday') }, [
    h('span', { class: 'col-head' }, state.t('sessionsToday')),
    h('div', { class: 'session-band-list' }, unique.length
      ? unique.map((band) => h('span', {
        class: 'session-band-chip',
        dataset: { session: band.sessionId },
        'aria-label': `${band.label} · ${band.timeZoneId} · ${band.startDate}${band.endDate === band.startDate ? '' : ` → ${band.endDate}`}`
      }, [
        h('span', { class: 'session-band-name' }, band.label),
        h('span', { class: 'session-band-hours', dir: 'ltr' }, `${state.formatTime(band.start)}–${state.formatTime(band.end)}`),
        h('span', { class: 'session-band-zone', dir: 'ltr' }, band.timeZoneId)
      ]))
      : [h('span', { class: 'muted' }, state.t('noSessionToday'))])
  ]);
}

export function renderDay(state) {
  const iso = state.selectedISO;
  const parts = state.dateParts(iso);
  const info = state.dayInfo(iso);
  const sessions = (state.prefs.tradingSessions || []).filter((session) => session.enabled !== false);
  const model = buildDayTimeline({
    occurrences: info.events,
    tasks: info.tasks,
    sessions,
    date: iso,
    timeZoneId: state.prefs.timeZoneId
  });
  const capacity = buildDayCapacity({
    occurrences: info.events,
    tasks: info.tasks,
    date: iso,
    timeZoneId: state.prefs.timeZoneId,
    params: state.prefs.capacityParams
  });
  const head = h('div', { class: 'day-head' }, [
    h('span', { class: 'col-head' }, ''),
    h('button', { type: 'button', class: `col-head selected${iso === state.todayISO ? ' today' : ''}`, onclick: () => state.select(iso), ondblclick: () => state.addEvent(iso) }, [
      h('span', {}, weekdayName(state.weekdayIndex(iso), state.locale)),
      h('span', { class: 'dnum' }, state.localize(parts.day))
    ])
  ]);
  const allDay = info.events.filter((entry) => entry.occurrence.allDay);
  const allDayRow = h('div', { class: 'all-day-row' }, [
    h('span', { class: 'col-head' }, state.t('allDay')),
    dayAllDayCell(state, iso, allDay)
  ]);

  const dayHeight = pxOfMinutes(model.dayMinutes);
  const grid = h('div', { class: 'time-grid', role: 'group', 'aria-label': state.t('dayTimeline') });
  grid.append(h('div', { class: 'time-axis', style: { height: `${dayHeight}px` } },
    model.hourMarks
      .filter((mark) => mark.exists)
      .map((mark) => h('span', {
        class: mark.ambiguous ? 'ambiguous' : '',
        style: { top: `${pxOfMinutes(mark.offsetMinutes)}px` }
      }, mark.ambiguous
        ? [state.localize(mark.wall.slice(0, 2)), h('span', { class: 'sr-only' }, ` — ${state.t('timezoneAmbiguous')}`)]
        : state.localize(mark.wall.slice(0, 2))))));

  const col = h('div', { class: 'day-col', dataset: { date: iso }, style: { height: `${dayHeight}px` } });
  for (const mark of model.hourMarks.filter((item) => item.exists)) {
    col.append(h('div', { class: 'hour-line', style: { top: `${pxOfMinutes(mark.offsetMinutes)}px` } }));
  }
  for (const band of model.sessionBands) col.append(daySessionBand(state, band));
  for (const gap of model.gaps) {
    if (gap.minutes >= MIN_VISIBLE_GAP_MINUTES) col.append(dayFreeGap(state, gap));
  }
  for (const block of model.blocks) col.append(dayEventBlock(state, block));
  for (const marker of model.tasks) col.append(dayTaskMarker(state, marker));
  grid.append(col);
  return h('div', { class: 'day-view' }, [
    head,
    allDayRow,
    sessions.length ? daySessionLegend(state, model.sessionBands) : null,
    dayCapacityPanel(state, capacity),
    grid
  ].filter(Boolean));
}

export function renderYear(state) {
  const months = Array.from({ length: 12 }, (_, index) => index + 1);
  return h('div', { class: 'year-view' }, months.map((month) => {
    const grid = monthGrid(state.system, state.viewYear, month, {
      firstDayOfWeek: state.prefs.firstDayOfWeek,
      todayISO: state.todayISO,
      weeks: 6
    });
    const mini = h('div', { class: 'mini-grid' }, weekdayOrder(state.prefs.firstDayOfWeek).map((index) => h('span', {}, weekdayName(index, state.locale, true))));
    for (const cell of grid.weeks) {
      const info = state.dayInfo(cell.iso);
      mini.append(h('button', {
        type: 'button',
        class: ['mini-day', cell.inMonth ? '' : 'outside', state.isWeekend(cell.iso) ? 'weekend' : '', cell.iso === state.todayISO ? 'today' : '', cell.iso === state.selectedISO ? 'selected' : '', info.isHoliday ? 'holiday' : ''].filter(Boolean).join(' '),
        'aria-label': dayAccessibleLabel(state, cell.iso, info),
        onclick: () => { state.select(cell.iso); state.setView('month'); }
      }, state.localize(cell.day)));
    }
    return h('div', {
      class: 'mini-month',
      onclick: (event) => { if (event.target === event.currentTarget) { state.setView('month'); } },
      oncontextmenu: (event) => { event.preventDefault(); state.setView('month'); }
    }, [h('h4', {}, state.system.monthName(month, state.locale)), mini]);
  }));
}

export function renderAgenda(state) {
  const from = addDaysToISO(state.todayISO, -45);
  const to = addDaysToISO(state.todayISO, 400);
  const items = state.occurrencesInRange(from, to, { query: state.searchQuery, filters: state.searchFilters });
  const tasks = state.data.tasks
    .filter((task) => !isRecordDeleted(task) && task.dueDate && compareISO(task.dueDate, from) >= 0 && compareISO(task.dueDate, to) <= 0)
    .filter((task) => !state.searchQuery || task.title.toLocaleLowerCase().includes(state.searchQuery.toLocaleLowerCase()));
  const groups = new Map();
  for (const item of items) {
    const iso = item.occurrence.date;
    if (!groups.has(iso)) groups.set(iso, { events: [], tasks: [] });
    groups.get(iso).events.push(item);
  }
  for (const task of tasks) {
    if (!groups.has(task.dueDate)) groups.set(task.dueDate, { events: [], tasks: [] });
    groups.get(task.dueDate).tasks.push(task);
  }
  const dates = [...groups.keys()].sort();
  if (!dates.length) return h('div', { class: 'agenda-view' }, [h('div', { class: 'empty-state' }, state.t('noResults'))]);
  const root = h('div', { class: 'agenda-view' });
  let lastSection = '';
  for (const iso of dates) {
    const section = compareISO(iso, state.todayISO) < 0 ? state.t('past') : state.t('upcoming');
    if (section !== lastSection) {
      root.append(h('div', { class: 'agenda-group-title' }, section));
      lastSection = section;
    }
    const group = groups.get(iso);
    for (const item of group.events) {
      root.append(h('button', {
        type: 'button',
        class: 'agenda-item',
        'aria-label': `${state.formatDate(iso)}, ${item.occurrence.time || state.t('allDay')}, ${item.event.title}`,
        onclick: () => state.openEvent(item.event, item.occurrence)
      }, [
        h('span', { class: 'when' }, state.formatDate(iso)),
        h('span', { class: 'label' }, [
          h('strong', {}, item.event.title),
          h('span', { class: 'meta' }, `${item.occurrence.time || state.t('allDay')}${item.event.location ? ` · ${item.event.location}` : ''}`)
        ]),
        h('span', { class: 'swatch', style: { width: '8px', height: '8px', borderRadius: '50%', background: item.event.color || state.categoryColor(item.event.category) } })
      ]));
    }
    for (const task of group.tasks) {
      const status = taskStatus(task);
      const work = taskWorkState(task, state.data.tasks);
      const postpones = taskPostponeStats(task).count;
      const meta = [
        state.t(TASK_STATUS_LABEL_KEYS[status]),
        work.state === 'blocked' ? `⛓ ${state.t('taskBlocked')}` : work.state === 'waiting' ? `⏳ ${state.t('taskWaiting')}` : null,
        postpones > 0 ? `↻ ${state.localize(postpones)}` : null,
        task.priority !== 'none' ? state.t(task.priority) : null,
        task.nextAction || null
      ].filter(Boolean).join(' · ');
      root.append(h('button', { type: 'button', class: `agenda-item task-status-${status}`, dataset: { taskId: task.id }, 'aria-label': `${state.formatDate(iso)}, ${task.title}, ${meta}`, onclick: () => state.openTask(task) }, [
        h('span', { class: 'when' }, state.formatDate(iso)),
        h('span', { class: 'label' }, [h('strong', {}, task.title), h('span', { class: 'meta' }, meta)]),
        h('span', {
          class: `dot ${status === 'done' ? 'task' : ''}`,
          style: {
            width: '8px', height: '8px', borderRadius: '50%',
            background: status === 'done' ? 'var(--green)' : status === 'cancelled' ? 'var(--red)' : 'var(--muted)'
          }
        })
      ]));
    }
  }
  return root;
}

// ---------- Now & Next (CAL-05) ----------
// One read-only page over the shared model: what runs now, the next event and
// the next important task, each with the reason it was chosen.  The page never
// writes: every item opens the existing editor for that event or task.

function unitText(state, minutes) {
  const { parts } = describeDistance(minutes);
  const keys = { day: 'unitDay', hour: 'unitHour', minute: 'unitMinute' };
  return parts
    .map((part) => `${state.localize(part.value)} ${state.t(keys[part.unit])}`)
    .reduce((text, piece) => (text ? state.t('durationJoin', { a: text, b: piece }) : piece), '');
}

function distanceText(state, minutes) {
  const { direction } = describeDistance(minutes);
  if (direction === 'now') return state.t('distanceNow');
  const value = unitText(state, minutes);
  return state.t(direction === 'ago' ? 'distanceAgo' : 'distanceIn', { value });
}

function nowNextItem(state, { when, title, meta, reasons = [], color, onClick }) {
  // The reason chips are part of the button's accessible name, because the
  // visible layout alone would not tell a screen reader why the item is here.
  const reasonTexts = reasons.map((code) => state.t(REASON_KEYS[code] || code));
  return h('button', {
    type: 'button',
    class: 'nn-item',
    'aria-label': labelJoin(state, [when, title, meta, ...reasonTexts]),
    onclick: onClick
  }, [
    h('span', { class: 'nn-when' }, when),
    h('span', { class: 'nn-body' }, [
      h('strong', { class: 'nn-title' }, title),
      meta ? h('span', { class: 'nn-meta' }, meta) : null,
      reasonTexts.length
        ? h('span', { class: 'nn-reasons' }, reasonTexts.map((text) => h('span', { class: 'nn-reason' }, text)))
        : null
    ]),
    h('i', { class: 'nn-swatch', 'aria-hidden': 'true', style: { background: color } })
  ]);
}

function nowNextEventItem(state, entry, { when, distance }) {
  const event = entry.event;
  const parts = [];
  if (distance != null) parts.push(distance);
  if (event.location) parts.push(event.location);
  return nowNextItem(state, {
    when,
    title: event.title,
    meta: parts.join(' · '),
    reasons: entry.reason || [],
    color: event.color || state.categoryColor(event.category),
    onClick: () => state.openEvent(event, entry.occurrence)
  });
}

function nowNextTaskItem(state, entry) {
  const task = entry.task;
  return nowNextItem(state, {
    when: task.dueTime ? state.formatTime(task.dueTime) : state.formatDate(task.dueDate),
    title: task.title,
    meta: `${state.t('priority')}: ${state.t(task.priority)} · ${distanceText(state, entry.minutesUntil)}`,
    reasons: entry.reason || [],
    color: state.categoryColor(task.category),
    onClick: () => state.openTask(task)
  });
}

export function renderNowNext(state) {
  const model = state.nowNextModel();
  // The page recomputes its distances every minute; the surrounding stage is a
  // polite live region, so announcements are switched off here instead of
  // reading the whole page once a minute.
  const root = h('div', { class: 'now-next-view', 'aria-live': 'off' });
  root.append(h('div', { class: 'nn-head' }, [
    h('div', { class: 'nn-clock' }, state.formatTime(model.now.time)),
    h('div', { class: 'nn-today' }, [
      h('strong', {}, state.formatDate(model.now.date)),
      h('span', { class: 'muted' }, state.formatSecondaryAll(model.now.date) || state.formatSecondary(model.now.date))
    ]),
    h('span', { class: 'nn-zone' }, model.now.timeZoneId)
  ]));

  const cards = h('div', { class: 'nn-cards' });

  const nowCard = h('section', { class: 'nn-card', 'aria-labelledby': 'nnNowTitle' }, [
    h('h3', { id: 'nnNowTitle', class: 'nn-card-title' }, state.t('nowNow'))
  ]);
  if (model.currentEvents.length) {
    for (const entry of model.currentEvents) {
      const occurrence = entry.occurrence;
      nowCard.append(nowNextEventItem(state, entry, {
        when: occurrence.allDay ? state.t('allDay') : state.formatTime(occurrence.time),
        distance: entry.minutesLeft >= 1 ? state.t('timeLeft', { value: unitText(state, entry.minutesLeft) }) : state.t('endsSoon')
      }));
    }
  } else {
    nowCard.append(h('p', { class: 'nn-empty' }, state.t('nowNextNoCurrent')));
  }

  const eventCard = h('section', { class: 'nn-card', 'aria-labelledby': 'nnEventTitle' }, [
    h('h3', { id: 'nnEventTitle', class: 'nn-card-title' }, state.t('nowNextEvent'))
  ]);
  if (model.nextEvent) {
    const occurrence = model.nextEvent.occurrence;
    eventCard.append(nowNextEventItem(state, model.nextEvent, {
      when: occurrence.allDay ? state.t('allDay') : state.formatTime(occurrence.time),
      distance: distanceText(state, model.nextEvent.minutesUntil)
    }));
  } else {
    eventCard.append(h('p', { class: 'nn-empty' }, state.t('nowNextNoEvent', { n: state.localize(model.horizonDays) })));
  }

  const taskCard = h('section', { class: 'nn-card', 'aria-labelledby': 'nnTaskTitle' }, [
    h('h3', { id: 'nnTaskTitle', class: 'nn-card-title' }, state.t('nowNextTask'))
  ]);
  if (model.nextTask) taskCard.append(nowNextTaskItem(state, model.nextTask));
  else taskCard.append(h('p', { class: 'nn-empty' }, state.t('nowNextNoTask')));

  cards.append(nowCard, eventCard, taskCard);
  root.append(cards);
  return root;
}

// ---------- Inbox (P4-01) ----------
// The view only draws the stored items; every change goes through the
// controller, which calls the pure transitions in js/core/inbox.js and saves
// the shared document.  Raw text is rendered with textContent only.

function inboxStamp(state, instant) {
  const at = new Date(instant);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  const iso = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  return `${state.formatDate(iso)} · ${state.formatTime(`${pad(at.getHours())}:${pad(at.getMinutes())}`)}`;
}

function inboxKindBadge(state, item) {
  const confirmed = isInboxItemConfirmed(item);
  return h('span', {
    class: `inbox-kind ${confirmed ? 'confirmed' : 'suggested'}`,
    title: confirmed ? state.t('inboxKindConfirmed') : state.t('inboxUnconfirmedHint')
  }, [
    h('span', { class: 'inbox-kind-value' }, state.t(inboxKindLabelKey(inboxEffectiveKind(item)))),
    h('span', { class: 'inbox-kind-origin' }, state.t(confirmed ? 'inboxKindConfirmed' : 'inboxKindSuggested'))
  ]);
}

function inboxConvertActions(state, item, excerpt) {
  const group = h('div', {
    class: 'inbox-convert',
    role: 'group',
    'aria-label': state.t('inboxConvertTitle')
  });
  for (const type of INBOX_CONVERSION_TYPES) {
    const label = state.t(inboxConversionLabelKey(type));
    group.append(h('button', {
      type: 'button',
      class: 'inbox-convert-btn',
      dataset: { convert: type },
      title: state.t('inboxConvertTo', { type: label }),
      'aria-label': `${state.t('inboxConvertTo', { type: label })}: ${excerpt}`,
      onclick: () => state.convertInboxItem(item.id, type)
    }, label));
  }
  return group;
}

function inboxRow(state, item) {
  const trace = [];
  if (item.convertedTo) {
    trace.push(state.t('inboxConvertedTo', { type: state.t(inboxConversionLabelKey(item.convertedTo.type)) }));
  }
  if (item.state === 'deleted' && item.deletedAt) {
    trace.push(state.t('inboxDeletedAt', { when: inboxStamp(state, item.deletedAt) }));
  }
  const excerpt = String(item.rawText || '').slice(0, 40);
  // A converted item is terminal for conversion, but the undo stays reachable so
  // the conversion is not a one-way door; a deleted item has no actions.
  const deleteButton = h('button', {
    type: 'button',
    class: 'text-btn danger',
    title: state.t('delete'),
    'aria-label': `${state.t('delete')}: ${excerpt}`,
    onclick: () => state.confirmDeleteInboxItem(item.id)
  }, state.t('delete'));
  const undoButton = h('button', {
    type: 'button',
    class: 'text-btn',
    dataset: { undo: item.convertedTo?.type || '' },
    title: state.t('inboxConvertUndo'),
    'aria-label': `${state.t('inboxConvertUndo')}: ${excerpt}`,
    onclick: () => state.confirmRevertInboxItem(item.id)
  }, state.t('inboxConvertUndo'));
  const actions = item.state === 'deleted'
    ? null
    : h('div', { class: 'inbox-item-actions' },
      item.convertedTo
        ? [undoButton]
        : [inboxAttachButton(state, item, excerpt), inboxConvertActions(state, item, excerpt), deleteButton]);
  return h('li', { class: `inbox-item state-${item.state}`, dataset: { inboxId: item.id, state: item.state } }, [
    h('div', { class: 'inbox-item-head' }, [
      inboxKindBadge(state, item),
      h('span', { class: `inbox-state state-${item.state}` }, state.t(inboxStateLabelKey(item.state))),
      h('time', { class: 'inbox-time', datetime: item.createdAt || '' }, inboxStamp(state, item.createdAt))
    ]),
    h('p', { class: 'inbox-text' }, item.rawText ? item.rawText : state.t('inboxNoText')),
    inboxAttachmentChips(state, item),
    trace.length ? h('p', { class: 'inbox-trace' }, trace.join(' · ')) : null,
    actions
  ]);
}

// Attachment chips are metadata only: a file shows its size, a link its host,
// and nothing is fetched or launched from this list.
function inboxAttachmentChips(state, item) {
  const attachments = attachmentsOf(item);
  if (!attachments.length) return null;
  return h('div', { class: 'inbox-attachments' }, attachments.map((entry) => h('span', {
    class: `attachment-chip kind-${entry.type}`,
    dataset: { attachmentId: entry.id },
    title: entry.type === 'link' ? entry.url : entry.name
  }, [
    h('span', { class: 'attachment-chip-kind' }, state.t(entry.type === 'link' ? 'attachmentKindLink' : entry.type === 'image' ? 'attachmentKindImage' : 'attachmentKindFile')),
    h('span', { class: 'attachment-chip-name' }, entry.name),
    entry.type === 'link' ? null : h('span', { class: 'attachment-chip-size muted' }, state.localize(formatAttachmentSize(entry.sizeBytes)))
  ])));
}

function inboxAttachButton(state, item, excerpt) {
  const count = attachmentsOf(item).length;
  const label = count
    ? state.t('attachmentCount', { n: state.localize(count) })
    : state.t('attachmentAddFile');
  return h('button', {
    type: 'button',
    class: 'text-btn inbox-attach',
    title: state.t('attachmentsTitle'),
    'aria-label': `${state.t('attachmentsTitle')}: ${excerpt}`,
    onclick: () => state.openInboxAttachments(item.id)
  }, label);
}

function inboxComposer(state) {
  const draft = state.inboxDraft();
  const textarea = h('textarea', {
    id: 'inboxRawText',
    class: 'inbox-input',
    rows: '3',
    maxlength: String(INBOX_RAW_TEXT_MAX),
    placeholder: state.t('inboxPlaceholder'),
    'aria-label': state.t('inboxTitle'),
    oninput: (event) => state.setInboxDraftText(event.target.value),
    onkeydown: (event) => {
      // Enter captures; Shift+Enter keeps a newline for a longer thought.
      if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.isComposing) {
        event.preventDefault();
        state.addInboxItem();
      }
    }
  }, draft.text);

  const chips = h('div', { class: 'inbox-kinds', role: 'group', 'aria-label': state.t('inboxKindLabel') });
  for (const kind of INBOX_KINDS) {
    const chip = h('button', {
      type: 'button',
      class: `inbox-kind-chip${draft.kind === kind ? ' on' : ''}`,
      'aria-pressed': String(draft.kind === kind),
      dataset: { kind },
      onclick: () => {
        state.setInboxDraftKind(kind);
        for (const other of chips.children) {
          const active = other.dataset.kind === kind;
          other.classList.toggle('on', active);
          other.setAttribute('aria-pressed', String(active));
        }
      }
    }, state.t(inboxKindLabelKey(kind)));
    chips.append(chip);
  }

  return h('section', { class: 'inbox-composer', 'aria-labelledby': 'inboxComposerTitle' }, [
    h('h3', { id: 'inboxComposerTitle', class: 'inbox-composer-title' }, state.t('inboxTitle')),
    h('p', { class: 'inbox-intro' }, state.t('inboxIntro')),
    textarea,
    h('div', { class: 'inbox-composer-foot' }, [
      chips,
      h('button', { type: 'button', class: 'primary-btn', onclick: () => state.addInboxItem() }, state.t('inboxAdd'))
    ]),
    h('p', { class: 'inbox-hint' }, state.t('inboxCaptureHint'))
  ]);
}

export function renderInbox(state) {
  const counts = inboxCounts(state.data.inbox);
  const includeDeleted = Boolean(state.inboxShowDeleted);
  const items = sortedInboxItems(state.data.inbox, { includeDeleted });
  const root = h('div', { class: 'inbox-view' }, [inboxComposer(state)]);

  root.append(h('div', { class: 'inbox-toolbar' }, [
    h('span', { class: 'inbox-count' }, state.t('inboxCountSummary', { n: state.localize(counts.active) })),
    h('span', { class: 'inbox-count-detail' }, [
      `${state.t('inboxStateDraft')}: ${state.localize(counts.draft)}`,
      `${state.t('inboxStateConverted')}: ${state.localize(counts.converted)}`,
      `${state.t('inboxStateDeleted')}: ${state.localize(counts.deleted)}`
    ].join(' · ')),
    h('button', {
      type: 'button',
      class: 'text-btn',
      'aria-pressed': String(includeDeleted),
      onclick: () => state.toggleInboxDeleted()
    }, state.t(includeDeleted ? 'inboxHideDeleted' : 'inboxShowDeleted'))
  ]));

  if (!items.length) {
    root.append(h('div', { class: 'inbox-empty empty-state' }, [
      h('strong', {}, state.t(includeDeleted ? 'inboxNoDeleted' : 'inboxEmptyTitle')),
      h('span', {}, state.t(includeDeleted ? 'inboxNoDeleted' : 'inboxEmptyBody'))
    ]));
    return root;
  }

  const list = h('ul', { class: 'inbox-list', 'aria-label': state.t('inboxTitle') });
  for (const item of items) list.append(inboxRow(state, item));
  root.append(list);
  return root;
}

// ---------- Focus session (P5-05 / FOC-01, FOC-02) ----------
// The page owns no timer of its own: the controller ticks the clock element and
// passes the injected instant into the pure focus model, so a test can drive
// the whole session deterministically.
export function focusClockText(state, ms) {
  const parts = focusClockParts(ms);
  return state.localize([
    String(parts.hours).padStart(2, '0'),
    String(parts.minutes).padStart(2, '0'),
    String(parts.seconds).padStart(2, '0')
  ].join(':'));
}

function focusHistorySection(state, history) {
  const section = h('section', { id: 'focusHistory', class: 'focus-history', 'aria-labelledby': 'focusHistoryTitle' }, [
    h('h3', { id: 'focusHistoryTitle', class: 'focus-section-title' }, state.t('focusHistoryTitle'))
  ]);
  if (!history.days.length) {
    section.append(h('p', { class: 'focus-empty muted' }, state.t('focusHistoryEmpty')));
    return section;
  }
  if (history.truncatedSessions) {
    section.append(h('p', { class: 'focus-hint muted' }, state.t('focusHistoryTruncated', {
      n: state.localize(history.truncatedSessions)
    })));
  }
  for (const day of history.days) {
    const rows = h('ul', { class: 'focus-history-list' });
    for (const session of day.sessions) {
      rows.append(h('li', {
        class: 'focus-history-item',
        dataset: { id: session.id, reason: session.endReason }
      }, [
        h('span', { class: 'focus-history-duration', dir: 'ltr' }, focusClockText(state, session.elapsedMs)),
        h('span', { class: 'focus-history-meta' }, state.t('focusSessionRange', {
          start: state.formatTime(session.startClock),
          end: state.formatTime(session.endClock)
        })),
        session.endReason === 'stale'
          ? h('span', { class: 'focus-history-reason' }, state.t('focusEndReasonStale'))
          : null
      ]));
    }
    section.append(h('div', { class: 'focus-history-day' }, [
      h('header', { class: 'focus-history-head' }, [
        h('strong', {}, state.formatDate(day.date)),
        h('span', { class: 'muted' }, state.t('focusTodaySessions', { n: state.localize(day.sessions.length) })),
        h('span', { class: 'focus-history-total', dir: 'ltr' }, focusClockText(state, day.totalMs))
      ]),
      rows
    ]));
  }
  return section;
}

export function renderFocus(state) {
  const session = state.focusActive;
  const elapsed = state.focusElapsed();
  const progress = state.focusDayProgress();
  const running = session?.state === 'running';
  const paused = session?.state === 'paused';
  const stateLabel = running ? 'focusStateRunning' : paused ? 'focusStatePaused' : 'focusStateIdle';

  const actions = h('div', { class: 'focus-actions', role: 'group', 'aria-label': state.t('focusTitle') });
  if (!session) {
    actions.append(h('button', {
      type: 'button', class: 'primary-btn', id: 'focusStart', onclick: () => state.focusStart()
    }, state.t('focusStart')));
  } else {
    if (running) {
      actions.append(h('button', {
        type: 'button', class: 'subtle-btn', id: 'focusPause', onclick: () => state.focusPause()
      }, state.t('focusPause')));
    } else {
      actions.append(h('button', {
        type: 'button', class: 'primary-btn', id: 'focusResume', onclick: () => state.focusResume()
      }, state.t('focusResume')));
    }
    actions.append(h('button', {
      type: 'button', class: 'subtle-btn', id: 'focusEnd', onclick: () => state.focusEnd()
    }, state.t('focusEnd')));
  }

  const targetValue = state.focusTargetMinutes;
  const targetInput = h('input', {
    type: 'number',
    id: 'focusTargetInput',
    class: 'focus-target-input',
    min: String(FOCUS_TARGET_MINUTES_MIN),
    max: String(FOCUS_TARGET_MINUTES_MAX),
    step: '5',
    value: String(targetValue),
    'aria-label': state.t('focusTargetLabel'),
    onchange: (event) => state.setFocusTarget(Number(event.target.value))
  });

  // The clock is an LTR run inside an RTL page, so the digits and the colons
  // never get reordered by the bidi algorithm.
  const timer = h('div', {
    id: 'focusTimer',
    class: 'focus-timer',
    role: 'timer',
    'aria-live': 'off',
    'aria-label': state.t('focusTimerLabel')
  }, h('span', { class: 'focus-clock', dir: 'ltr' }, focusClockText(state, elapsed)));

  const progressBar = h('div', {
    id: 'focusProgressBar',
    class: 'focus-progress-bar',
    role: 'progressbar',
    'aria-valuemin': '0',
    'aria-valuemax': String(progress.targetMinutes),
    'aria-valuenow': String(Math.min(progress.targetMinutes, Math.round(progress.totalMs / 60000))),
    'aria-label': state.t('focusTargetLabel')
  }, [h('span', {
    class: `focus-progress-fill${progress.ratio >= 1 ? ' complete' : ''}`,
    style: { width: `${Math.min(100, Math.max(0, progress.ratio * 100))}%` }
  })]);

  const ideaInput = h('textarea', {
    id: 'focusIdeaText',
    class: 'focus-idea-input',
    rows: '2',
    maxlength: '2000',
    placeholder: state.t('focusIdeaHint'),
    'aria-label': state.t('focusIdeaTitle'),
    onkeydown: (event) => {
      // Ctrl+Enter saves without leaving the field, so the session and the
      // caret both stay where they are. Plain Enter keeps a newline.
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        state.captureFocusIdea(event.target.value);
      }
    }
  });

  const recovery = session?.recovered
    ? h('p', { id: 'focusRecovery', class: 'focus-recovery', role: 'status' },
      state.t(running || paused ? 'focusRecoveredPaused' : 'focusRecoveredRunning'))
    : state.focusStaleNotice
      ? h('p', { id: 'focusRecovery', class: 'focus-recovery', role: 'status' }, state.t('focusRecoveredStale'))
      : null;

  return h('div', { class: 'focus-view' }, [
    h('header', { class: 'focus-head' }, [
      h('h2', { class: 'focus-title' }, state.t('focusTitle')),
      h('p', { class: 'focus-intro muted' }, state.t('focusIntro'))
    ]),
    recovery,
    h('section', { class: 'focus-card', 'aria-labelledby': 'focusTimerLabel' }, [
      h('div', { class: 'focus-card-head' }, [
        h('span', { class: 'focus-kicker' }, state.t('focusTimerLabel')),
        h('span', {
          id: 'focusStateLabel',
          class: `focus-state ${running ? 'running' : paused ? 'paused' : 'idle'}`,
          dataset: { state: session?.state || 'idle' }
        }, state.t(stateLabel))
      ]),
      timer,
      actions,
      h('p', {
        id: 'focusDndState',
        class: 'focus-dnd-state muted',
        role: 'status'
      }, state.focusDndStateText())
    ]),
    h('section', { class: 'focus-card', 'aria-labelledby': 'focusTargetTitle' }, [
      h('div', { class: 'focus-card-head' }, [
        h('h3', { id: 'focusTargetTitle', class: 'focus-section-title' }, state.t('focusTargetLabel')),
        targetInput
      ]),
      progressBar,
      h('p', { id: 'focusTargetText', class: 'focus-target-text' }, state.focusTargetText()),
      h('p', { class: 'focus-hint muted' }, state.t('focusTargetHint', {
        min: state.localize(FOCUS_TARGET_MINUTES_MIN),
        max: state.localize(FOCUS_TARGET_MINUTES_MAX)
      }))
    ]),
    h('section', { class: 'focus-card focus-dnd', 'aria-labelledby': 'focusDndLabel' }, [
      h('label', { class: 'focus-dnd-label', for: 'focusDndToggle' }, [
        h('input', {
          type: 'checkbox',
          id: 'focusDndToggle',
          checked: state.focusDndEnabled,
          onchange: (event) => state.setFocusDnd(event.target.checked)
        }),
        h('span', { id: 'focusDndLabel' }, state.t('focusDndLabel'))
      ]),
      h('p', { class: 'focus-hint muted' }, state.t('focusDndHint'))
    ]),
    h('section', { class: 'focus-card focus-idea', 'aria-labelledby': 'focusIdeaTitle' }, [
      h('div', { class: 'focus-card-head' }, [
        h('h3', { id: 'focusIdeaTitle', class: 'focus-section-title' }, state.t('focusIdeaTitle')),
        h('span', { id: 'focusIdeaCount', class: 'focus-idea-count' }, state.focusIdeaCountText())
      ]),
      ideaInput,
      h('div', { class: 'focus-idea-foot' }, [
        h('span', { id: 'focusIdeaState', class: 'muted', role: 'status', 'aria-live': 'polite' }, ''),
        h('button', {
          type: 'button',
          class: 'primary-btn',
          id: 'focusIdeaSave',
          onclick: () => state.captureFocusIdea(ideaInput.value)
        }, state.t('focusIdeaSave'))
      ])
    ]),
    focusHistorySection(state, state.focusHistory())
  ]);
}

// A read-only page over what the document already holds.  Every row is derived
// from an Event, Task, Note or Inbox record and carries only a reference to it,
// so clicking the row opens that record's own editor.  Nothing is written, and
// the page states the two things the data cannot answer: a hard-deleted record
// leaves no trace, and a daily note has no edit timestamp.
const ACTIVITY_KIND_KEYS = {
  event: 'activityKindEvent',
  task: 'activityKindTask',
  note: 'activityKindNote',
  inbox: 'activityKindInbox'
};

const ACTIVITY_LIMIT_KEYS = {
  'hard-delete-not-recorded': 'activityLimitHardDelete',
  'note-edits-not-dated': 'activityLimitNoteEdits'
};

const ACTIVITY_RANGE_OPTIONS = Object.freeze([7, 30, 90, 365]);

function activityKindLabel(state, kind) {
  return state.t(ACTIVITY_KIND_KEYS[kind] || ACTIVITY_KIND_KEYS.event);
}

function activityMarkerTexts(state, entry) {
  const texts = (entry.markers || []).map((marker) => state.t(ACTIVITY_MARKER_KEYS[marker] || marker));
  if (entry.markers?.includes('deleted') && entry.deletedDay) {
    texts.push(state.t('activityDeletedAt', { when: state.formatDate(entry.deletedDay) }));
  }
  if (entry.convertedTo) {
    texts.push(state.t('activityConvertedTo', { type: activityKindLabel(state, entry.convertedTo.type) }));
  }
  return texts;
}

function activityEntry(state, entry) {
  const when = entry.allDay ? state.t('allDay') : state.formatTime(entry.time);
  const markers = activityMarkerTexts(state, entry);
  const showPreview = (entry.kind === 'note' || entry.kind === 'inbox')
    && entry.preview
    && entry.preview !== entry.title;
  const sourceLabel = `${state.t('activityOpenSource')}: ${activityKindLabel(state, entry.source.kind)}`;
  return h('li', { class: `activity-entry kind-${entry.kind}`, dataset: { activityId: entry.id, kind: entry.kind } }, [
    h('button', {
      type: 'button',
      class: 'activity-row',
      title: sourceLabel,
      'aria-label': [activityKindLabel(state, entry.kind), when, entry.title, ...markers, sourceLabel]
        .join(state.locale === 'fa' ? '، ' : ', '),
      onclick: () => state.openActivitySource(entry)
    }, [
      h('span', { class: 'activity-kind' }, activityKindLabel(state, entry.kind)),
      h('span', { class: 'activity-time' }, when),
      h('span', { class: 'activity-body' }, [
        h('strong', { class: 'activity-title' }, entry.title),
        showPreview ? h('span', { class: 'activity-preview' }, entry.preview) : null,
        markers.length
          ? h('span', { class: 'activity-marks' }, markers.map((text) => h('span', { class: 'activity-mark' }, text)))
          : null
      ]),
      h('span', { class: 'activity-source', 'aria-hidden': 'true' }, '↗')
    ])
  ]);
}

export function renderActivityResults(state) {
  const model = state.activityModel();
  if (!model.days.length) {
    return h('div', { class: 'activity-empty empty-state' }, [
      h('strong', {}, state.t(model.query ? 'activityNoMatch' : 'activityEmptyTitle')),
      h('span', {}, state.t(model.query ? 'activityNoMatch' : 'activityEmptyBody'))
    ]);
  }
  const list = h('div', { class: 'activity-days' });
  for (const day of model.days) {
    list.append(h('section', { class: 'activity-day', dataset: { date: day.date } }, [
      h('header', { class: 'activity-day-head' }, [
        h('strong', { class: 'activity-day-title' }, state.formatDate(day.date)),
        h('span', { class: 'activity-day-sub muted' }, state.formatSecondaryAll(day.date) || state.formatSecondary(day.date)),
        h('span', { class: 'activity-day-count' }, state.localize(day.entries.length))
      ]),
      h('ul', { class: 'activity-list' }, day.entries.map((entry) => activityEntry(state, entry)))
    ]));
  }
  return list;
}

export function activitySummaryText(state, model = state.activityModel()) {
  const parts = [state.t('activityCount', {
    n: state.localize(model.totals.entries),
    d: state.localize(model.days.length)
  })];
  if (model.totals.truncated) parts.push(state.t('activityTruncated', { n: state.localize(ACTIVITY_MAX_ENTRIES) }));
  if (model.totals.skipped) parts.push(state.t('activitySkipped', { n: state.localize(model.totals.skipped) }));
  return parts.join(' · ');
}

// ---------- Trash (SHV-05) ----------
// The Trash lives inside the History page: one place for "what happened" and
// "what was removed".  A row carries a short title, the deletion day and the
// two real buttons; nothing here is a link into a deleted record, and no action
// runs without the controller's confirmation.
function trashRow(state, item) {
  const kindLabel = state.t(TRASH_KIND_LABEL_KEYS[item.kind] || 'trash');
  const when = item.deletedDay ? state.formatDate(item.deletedDay) : state.formatDateTime(item.deletedAt);
  const meta = [state.t('trashDeletedAt', { when })];
  if (item.recurring) meta.push(state.t('trashRecurring'));
  if (item.attachmentCount) meta.push(state.t('trashAttachmentCount', { n: state.localize(item.attachmentCount) }));
  const title = item.title || state.t('trashUntitled');
  const restoreLabel = `${state.t('trashRestore')}: ${title}`;
  const deleteLabel = `${state.t('trashDeleteForever')}: ${title}`;
  return h('li', {
    class: `trash-row kind-${item.kind}`,
    dataset: { trashKind: item.kind, trashId: item.id },
    tabindex: '-1'
  }, [
    h('span', { class: 'trash-kind' }, kindLabel),
    h('span', { class: 'trash-body' }, [
      h('strong', { class: 'trash-title' }, title),
      item.preview ? h('span', { class: 'trash-preview' }, item.preview) : null,
      h('span', { class: 'trash-meta muted' }, meta.join(' · '))
    ]),
    h('span', { class: 'trash-actions' }, [
      h('button', {
        type: 'button',
        class: 'subtle-btn',
        dataset: { trashRestore: '' },
        title: restoreLabel,
        'aria-label': restoreLabel,
        onclick: () => state.restoreTrashItem(item.kind, item.id)
      }, state.t('trashRestore')),
      h('button', {
        type: 'button',
        class: 'danger-btn',
        dataset: { trashDelete: '' },
        title: deleteLabel,
        'aria-label': deleteLabel,
        onclick: () => { void state.permanentlyDeleteTrashItem(item.kind, item.id); }
      }, state.t('trashDeleteForever'))
    ])
  ]);
}

export function renderTrash(state) {
  const model = state.trashModel();
  const retention = h('input', {
    type: 'checkbox',
    id: 'trashRetentionToggle',
    checked: state.trashRetentionEnabled,
    onchange: (event) => state.setTrashRetention(event.target.checked)
  });
  const count = state.t('trashCount', { n: state.localize(model.counts.total) });
  return h('section', {
    class: 'trash-section',
    id: 'trashSection',
    'aria-labelledby': 'trashTitle'
  }, [
    h('header', { class: 'trash-head' }, [
      h('h3', { class: 'trash-title-head', id: 'trashTitle' }, state.t('trash')),
      h('span', {
        class: 'trash-count',
        id: 'trashCount',
        role: 'status',
        'aria-live': 'polite'
      }, `${count} · ${state.trashSummaryText(model)}`)
    ]),
    h('p', { class: 'trash-intro muted' }, state.t('trashIntro', { days: state.localize(TRASH_RETENTION_DAYS) })),
    h('div', { class: 'trash-controls' }, [
      h('label', { class: 'check-row trash-retention' }, [
        retention,
        h('span', {}, state.t('trashRetention', { days: state.localize(TRASH_RETENTION_DAYS) })),
        h('span', { class: 'hint', id: 'trashRetentionHint' }, state.t('trashRetentionHint'))
      ]),
      h('button', {
        type: 'button',
        class: 'subtle-btn',
        id: 'trashStorageSettings',
        title: state.t('trashStorageSettings'),
        onclick: () => state.openSettingsSection('storage')
      }, state.t('trashStorageSettings')),
      h('button', {
        type: 'button',
        class: 'danger-btn',
        id: 'trashEmpty',
        disabled: !model.counts.total,
        title: state.t('trashEmptyAction'),
        onclick: () => { void state.emptyTrash(); }
      }, state.t('trashEmptyAction'))
    ]),
    model.items.length
      ? h('ul', { class: 'trash-list', id: 'trashList', 'aria-label': state.t('trash') },
        model.items.map((item) => trashRow(state, item)))
      : h('div', { class: 'trash-empty empty-state', id: 'trashList' }, [
        h('strong', {}, state.t('trashEmptyTitle')),
        h('span', {}, state.t('trashEmptyBody', { days: state.localize(TRASH_RETENTION_DAYS) }))
      ])
  ]);
}

export function renderActivity(state) {
  const model = state.activityModel();
  const query = state.activityQuery;
  const input = h('input', {
    id: 'activityQuery',
    class: 'activity-input',
    type: 'search',
    value: query,
    autocomplete: 'off',
    placeholder: state.t('activityQueryPlaceholder'),
    'aria-label': state.t('activityQueryLabel'),
    // The results are re-rendered on their own, so the caret never leaves this
    // field while typing.
    oninput: (event) => state.setActivityQuery(event.target.value)
  });

  const range = h('select', {
    id: 'activityRangeSelect',
    class: 'activity-select',
    'aria-label': state.t('activityRange'),
    onchange: (event) => state.setActivityDays(Number(event.target.value))
  }, ACTIVITY_RANGE_OPTIONS.map((days) => h('option', {
    value: String(days)
  }, state.t('activityRangeDays', { n: state.localize(days) }))));
  range.value = String(state.activityDays);

  const controls = h('div', { class: 'activity-controls', role: 'group', 'aria-label': state.t('activityTitle') }, [
    h('div', { class: 'activity-search' }, [
      input,
      h('button', {
        type: 'button',
        class: 'text-btn',
        id: 'activityClearQuery',
        hidden: !query,
        onclick: () => state.clearActivityQuery()
      }, state.t('activityClearQuery'))
    ]),
    range,
    h('button', {
      type: 'button',
      class: 'subtle-btn',
      id: 'activityOlder',
      title: state.t('activityOlder'),
      onclick: () => state.navigate(-1)
    }, state.t('activityOlder')),
    h('button', {
      type: 'button',
      class: 'subtle-btn',
      id: 'activityNewer',
      disabled: state.activityAtLatest,
      onclick: () => state.navigate(1)
    }, state.t('activityNewer')),
    h('button', {
      type: 'button',
      class: 'text-btn',
      id: 'activityShowDeleted',
      'aria-pressed': String(state.activityIncludeDeleted),
      onclick: () => state.toggleActivityDeleted()
    }, state.t(state.activityIncludeDeleted ? 'activityHideDeleted' : 'activityShowDeleted'))
  ]);

  const boundary = h('section', { class: 'activity-boundary', 'aria-labelledby': 'activityBoundaryTitle' }, [
    h('h3', { id: 'activityBoundaryTitle', class: 'activity-boundary-title' }, state.t('activityBoundaryTitle')),
    h('ul', { class: 'activity-boundary-list' }, model.limitations.map((code) => h('li', {}, state.t(ACTIVITY_LIMIT_KEYS[code] || code))))
  ]);

  // The stage itself is a polite live region; the results are replaced on every
  // keystroke, so the page opts out and keeps its own small count region.
  return h('div', { class: 'activity-view', 'aria-live': 'off' }, [
    h('div', { class: 'activity-head' }, [
      h('h2', { class: 'activity-title-head' }, state.t('activityTitle')),
      h('p', { class: 'activity-intro' }, state.t('activityIntro'))
    ]),
    controls,
    h('div', { class: 'activity-summary' }, [
      h('span', { class: 'activity-range' }, `${state.formatDate(model.range.from)} — ${state.formatDate(model.range.to)}`),
      h('span', { class: 'activity-counts', id: 'activityCount', role: 'status', 'aria-live': 'polite' }, activitySummaryText(state, model))
    ]),
    renderTrash(state),
    boundary,
    h('div', { id: 'activityResults', class: 'activity-results' }, renderActivityResults(state))
  ]);
}

// ---------- Daily review and weekly planning (P5-06) ----------
// The page is a query over the shared document.  Every row is a reference: the
// click opens the stored record, and a move is offered only on an open task and
// always goes through the controller's confirmation.  Nothing here writes, and
// a section whose source was not supplied says so instead of drawing an empty
// list that would look like a complete answer.

/**
 * The state a page shows while its model is being built between slices
 * (ADR-018): one label, one bar and one percentage, in the page's own live
 * region so a screen reader hears the progress instead of the empty page.
 */
export function chunkedProgressPanel(state, { id, labelKey, progress }) {
  const percent = Number.isFinite(progress) ? Math.max(0, Math.min(100, Math.round(progress * 100))) : 0;
  return h('div', { class: 'chunked-progress', id, role: 'status', 'aria-live': 'polite' }, [
    h('p', { class: 'chunked-progress-label' }, state.t(labelKey)),
    h('progress', { class: 'work-progress-bar', max: '100', value: String(percent), 'aria-label': state.t(labelKey) }),
    h('span', { class: 'chunked-progress-value' }, state.t('workProgress', { percent: state.localize(percent) }))
  ]);
}

function reviewCountBadge(state, count) {
  return h('span', { class: 'review-count-badge' }, state.t('reviewCount', { n: state.localize(count) }));
}

function reviewRowMeta(state, parts) {
  return parts.filter(Boolean).length
    ? h('span', { class: 'review-row-meta muted' }, parts.filter(Boolean).join(' · '))
    : null;
}

function reviewCompletedRow(state, item) {
  const when = item.clock ? state.formatTime(item.clock) : '';
  return h('li', { class: 'review-row', dataset: { sourceKind: 'task', sourceId: item.source.id } }, [
    h('button', {
      type: 'button',
      class: 'review-row-open',
      title: state.t('reviewOpenSource'),
      'aria-label': `${item.title} — ${state.formatDate(item.day)} ${when}`.trim(),
      onclick: () => state.openReviewSource(item)
    }, [
      h('strong', { class: 'review-row-title' }, item.title),
      reviewRowMeta(state, [state.t('reviewCompletedAt', { when: `${state.formatDate(item.day)} ${when}`.trim() })])
    ])
  ]);
}

function reviewNoteRow(state, item) {
  return h('li', { class: 'review-row', dataset: { sourceKind: 'note', sourceId: item.source.id } }, [
    h('button', {
      type: 'button',
      class: 'review-row-open',
      title: state.t('reviewOpenSource'),
      'aria-label': `${state.formatDate(item.day)} — ${item.title}`,
      onclick: () => state.openReviewSource(item)
    }, [
      h('strong', { class: 'review-row-title' }, item.title),
      h('span', { class: 'review-row-preview' }, item.preview),
      reviewRowMeta(state, [state.formatDate(item.day)])
    ])
  ]);
}

function reviewFocusRow(state, item) {
  const meta = [state.formatTime(item.startClock), item.live ? state.t('reviewFocusLive') : null];
  return h('li', { class: 'review-row review-focus-row', dataset: { sourceKind: 'focus', sourceId: item.source.id } }, [
    h('button', {
      type: 'button',
      class: 'review-row-open',
      title: state.t('reviewOpenSource'),
      'aria-label': `${state.t('reviewFocusSession', { start: state.formatTime(item.startClock) })} — ${focusClockText(state, item.elapsedMs)}`,
      onclick: () => state.openReviewSource(item)
    }, [
      h('span', { class: 'review-focus-duration', dir: 'ltr' }, focusClockText(state, item.elapsedMs)),
      reviewRowMeta(state, meta)
    ])
  ]);
}

function reviewTaskRow(state, item, section) {
  const meta = [];
  if (item.dueDate) meta.push(state.t('reviewDueDate', { date: state.formatDate(item.dueDate) }));
  if (item.daysOverdue) meta.push(state.t('reviewOverdueDays', { n: state.localize(item.daysOverdue) }));
  if (section === 'waiting') {
    if (item.state === 'blocked') meta.push(state.t('reviewWaitingBlocked', { n: state.localize(item.blockedBy.length) }));
    if (item.waitingReason) meta.push(state.t('reviewWaitingReason', { reason: item.waitingReason }));
  }
  const actions = h('div', { class: 'review-row-actions' });
  if (item.movable) {
    actions.append(h('button', {
      type: 'button',
      class: 'text-btn review-move',
      dataset: { moveTask: item.source.id },
      title: state.t('reviewMovePickDate'),
      'aria-label': `${state.t('reviewMove')}: ${item.title}`,
      onclick: () => state.pickReviewMove(item.source.id)
    }, state.t('reviewMove')));
  }
  return h('li', { class: 'review-row', dataset: { sourceKind: 'task', sourceId: item.source.id } }, [
    h('button', {
      type: 'button',
      class: 'review-row-open',
      title: state.t('reviewOpenSource'),
      'aria-label': [item.title, ...meta].join(' — '),
      onclick: () => state.openReviewSource(item)
    }, [
      h('strong', { class: 'review-row-title' }, item.title),
      reviewRowMeta(state, meta)
    ]),
    actions
  ]);
}

function reviewSection(state, model, name) {
  const data = model.sections[name];
  const body = h('div', { class: 'review-section-body' });
  if (!data.available) {
    body.append(h('p', { class: 'review-unavailable', role: 'status' },
      state.t(REVIEW_UNAVAILABLE_REASON_KEYS[data.reason] || 'reviewUnavailableNoSource')));
  } else if (!data.items.length) {
    body.append(h('p', { class: 'review-empty muted' }, state.t(REVIEW_EMPTY_KEYS[name])));
  } else {
    const list = h('ul', { class: 'review-list' });
    for (const item of data.items) {
      if (name === 'completed') list.append(reviewCompletedRow(state, item));
      else if (name === 'notes') list.append(reviewNoteRow(state, item));
      else if (name === 'focus') list.append(reviewFocusRow(state, item));
      else list.append(reviewTaskRow(state, item, name));
    }
    body.append(list);
    if (name === 'focus' && data.totalMs) {
      body.append(h('p', { class: 'review-focus-total' }, state.t('reviewFocusTotal', {
        value: focusClockText(state, data.totalMs)
      })));
    }
  }
  const currentState = name === 'overdue' || name === 'waiting';
  return h('section', {
    class: 'review-section',
    dataset: { section: name },
    'aria-labelledby': `review-${name}-title`
  }, [
    h('header', { class: 'review-section-head' }, [
      h('h3', { id: `review-${name}-title`, class: 'review-section-title' }, state.t(REVIEW_SECTION_LABEL_KEYS[name])),
      data.available
        ? reviewCountBadge(state, data.items.length)
        : h('span', { class: 'review-section-unavailable' }, state.t('reviewSectionUnavailable')),
      h('span', { class: 'review-scope muted' }, state.t(currentState ? 'reviewCurrentState' : 'reviewPeriodScope'))
    ]),
    body
  ]);
}

export function reviewSummaryText(state, model = state.reviewModel()) {
  if (model.pending) return state.t('reviewComputing');
  const totals = model.totals;
  return [
    `${state.t('reviewSectionCompleted')}: ${state.localize(totals.completed)}`,
    `${state.t('reviewSectionOverdue')}: ${state.localize(totals.overdue)}`,
    `${state.t('reviewSectionWaiting')}: ${state.localize(totals.waiting)}`,
    `${state.t('reviewSectionNotes')}: ${state.localize(totals.notes)}`,
    `${state.t('reviewSectionFocus')}: ${state.localize(totals.focusSessions)}`
  ].join(' · ');
}

export function renderReview(state) {
  const model = state.reviewModel();
  const periodButton = (period) => h('button', {
    type: 'button',
    class: `review-period-btn${model.period === period ? ' active' : ''}`,
    'aria-pressed': String(model.period === period),
    dataset: { period },
    onclick: () => state.setReviewPeriod(period)
  }, state.t(period === 'day' ? 'reviewPeriodDay' : 'reviewPeriodWeek'));

  const controls = h('div', { class: 'review-controls' }, [
    h('div', { class: 'review-period', role: 'group', 'aria-label': state.t('reviewPeriodLabel') }, [
      periodButton('day'), periodButton('week')
    ]),
    h('button', {
      type: 'button', class: 'icon-btn', id: 'reviewPrev', dataset: { calendarNav: 'prev' },
      title: state.t('reviewPrev'), 'aria-label': state.t('reviewPrev'),
      onclick: () => state.navigateReview(-1)
    }, [createIcon('chevron-left')]),
    h('span', { class: 'review-range', id: 'reviewRangeLabel' },
      `${state.formatDate(model.range.from)} — ${state.formatDate(model.range.to)}`),
    h('button', {
      type: 'button', class: 'icon-btn', id: 'reviewNext', dataset: { calendarNav: 'next' },
      title: state.t('reviewNext'), 'aria-label': state.t('reviewNext'),
      onclick: () => state.navigateReview(1)
    }, [createIcon('chevron-right')]),
    h('button', {
      type: 'button', class: 'subtle-btn', id: 'reviewToday',
      onclick: () => state.reviewToday()
    }, state.t('reviewToday'))
  ]);

  const body = model.pending
    ? chunkedProgressPanel(state, { id: 'reviewProgress', labelKey: 'reviewComputing', progress: model.progress })
    : h('div', { class: 'review-sections' },
      REVIEW_SECTIONS.map((name) => reviewSection(state, model, name)));

  // The stage is a polite live region; the page opts out and keeps its own
  // small summary region so a re-render does not read the whole page aloud.
  return h('div', { class: 'review-view', 'aria-live': 'off' }, [
    h('div', { class: 'review-head' }, [
      h('h2', { class: 'review-title-head' }, state.t('reviewTitle')),
      h('p', { class: 'review-intro' }, state.t('reviewIntro'))
    ]),
    controls,
    h('div', { class: 'review-summary', id: 'reviewSummary', role: 'status', 'aria-live': 'polite' },
      reviewSummaryText(state, model)),
    model.totals.unplacedCompleted
      ? h('p', { class: 'review-note muted' },
        state.t('reviewUnplaced', { n: state.localize(model.totals.unplacedCompleted) }))
      : null,
    h('ul', { class: 'review-limitations' },
      model.limitations.map((code) => h('li', {}, state.t(REVIEW_LIMITATION_KEYS[code] || code)))),
    body
  ]);
}

// ---------- Personal cross-module report (P7-05 / RPT-01) ----------
// Every metric is a card that states its own value, definition, source, period
// and sample size, and drills back to the records it counted.  The page writes
// nothing and has no forecast: it is a query over the document.

function reportValueText(state, metric) {
  if (!metric.available) return '—';
  if (metric.unit === 'percent') {
    return metric.percent == null
      ? '—'
      : `${state.localize(metric.percent)}${state.t('reportUnitPercent')}`;
  }
  if (metric.unit === 'minutes') {
    return `${state.localize(metric.value)} ${state.t('reportUnitMinutes')}`;
  }
  return state.localize(metric.value);
}

function reportWarningText(state, metric) {
  if (!metric.available) return state.t('reportSourceMissing');
  if (metric.state === 'empty') return state.t('reportStateEmpty');
  if (metric.state === 'low-sample') return state.t('reportStateLowSample', { n: state.localize(REPORT_LOW_SAMPLE) });
  if (metric.state === 'no-data') return state.t('reportStateNoData');
  return null;
}

function reportDefinitionText(state, definition) {
  if (!definition) return '';
  const base = state.t(definition.definitionKey);
  if (!definition.numeratorKey) return base;
  return `${base} — ${state.t(definition.numeratorKey)} ${state.t(definition.denominatorKey)}`;
}

function reportDrillLabel(state, item) {
  const date = item.date ? state.formatDate(item.date) : '';
  if (item.kind === 'event') {
    const when = item.time ? `${date} ${state.formatTime(item.time)}`.trim() : date;
    return state.t('reportRowEvent', { title: item.title, date: when });
  }
  if (item.kind === 'task') return state.t('reportRowTask', { title: item.title, date });
  if (item.kind === 'focus') {
    return state.t('reportRowFocus', {
      time: item.time ? state.formatTime(item.time) : '—',
      duration: focusClockText(state, item.elapsedMs || 0)
    });
  }
  const tradeState = item.state === 'skipped'
    ? state.t('reportTradeSkippedState')
    : state.t('reportTradeApprovedState');
  return state.t('reportRowTrade', { state: tradeState, date });
}

function reportDrillPanel(state, metric) {
  if (!state.reportDrillOpen(metric.id)) return null;
  const body = h('div', { class: 'report-drill', id: `report-drill-${metric.id}` });
  if (!metric.drill.length) {
    body.append(h('p', { class: 'report-drill-empty muted' }, state.t('reportDrillEmpty')));
    return body;
  }
  body.append(h('p', { class: 'report-drill-count muted' },
    state.t('reportDrillCount', { n: state.localize(metric.drillTotal) })));
  body.append(h('ul', { class: 'report-drill-list' }, metric.drill.map((item) => h('li', {
    class: 'report-drill-row',
    dataset: { kind: item.kind, sourceId: item.id }
  }, [
    h('button', {
      type: 'button',
      class: 'report-drill-open',
      title: state.t('reportOpenSource'),
      'aria-label': `${state.t('reportOpenSource')}: ${reportDrillLabel(state, item)}`,
      onclick: () => state.openReportSource(item)
    }, reportDrillLabel(state, item))
  ]))));
  if (metric.drillTruncated) {
    body.append(h('p', { class: 'report-drill-truncated muted' },
      state.t('reportDrillTruncated', { n: state.localize(metric.drillTotal - metric.drill.length) })));
  }
  return body;
}

function reportMetricCard(state, model, id) {
  const metric = model.metrics[id];
  const definition = model.definitions[id];
  const warning = reportWarningText(state, metric);
  const canDrill = metric.available && metric.drillTotal > 0;
  const open = state.reportDrillOpen(id);
  return h('article', {
    class: 'report-metric',
    dataset: { metric: id, state: metric.state, available: String(metric.available) }
  }, [
    h('header', { class: 'report-metric-head' }, [
      h('h4', { class: 'report-metric-label' }, state.t(metric.labelKey)),
      h('span', { class: 'report-metric-scope' },
        state.t(metric.scope === 'current' ? 'reportScopeCurrent' : 'reportScopePeriod'))
    ]),
    h('div', {
      class: 'report-metric-value',
      dir: metric.unit === 'percent' ? 'ltr' : null
    }, reportValueText(state, metric)),
    h('div', { class: 'report-metric-meta' }, [
      h('span', { class: 'report-metric-source' },
        state.t('reportSourceLabel', { source: state.t(REPORT_SOURCE_LABEL_KEYS[metric.source]) })),
      metric.available
        ? h('span', { class: 'report-metric-sample' },
          state.t('reportSample', { n: state.localize(metric.sampleSize) }))
        : null
    ]),
    metric.available && definition.numeratorKey
      ? h('span', { class: 'report-metric-fraction' },
        `${state.localize(metric.numerator)} ÷ ${state.localize(metric.denominator)}`)
      : null,
    metric.available && metric.unknown
      ? h('span', { class: 'report-metric-unknown' },
        state.t('reportTradeUnknown', { n: state.localize(metric.unknown) }))
      : null,
    warning
      ? h('p', { class: `report-metric-warning state-${metric.state}`, role: 'status' }, warning)
      : null,
    h('p', { class: 'report-metric-def' }, reportDefinitionText(state, definition)),
    canDrill
      ? h('button', {
        type: 'button',
        class: 'text-btn report-drill-toggle',
        dataset: { drillMetric: id },
        'aria-expanded': String(open),
        'aria-controls': `report-drill-${id}`,
        onclick: () => state.toggleReportDrill(id)
      }, state.t(open ? 'reportDrillHide' : 'reportDrillShow'))
      : null,
    reportDrillPanel(state, metric)
  ]);
}

function reportGroup(state, model, group) {
  return h('section', {
    class: 'report-group',
    dataset: { group },
    'aria-labelledby': `report-group-${group}`
  }, [
    h('h3', { id: `report-group-${group}`, class: 'report-group-title' },
      state.t(REPORT_GROUP_LABEL_KEYS[group])),
    h('div', { class: 'report-metrics' },
      model.groups[group].map((id) => reportMetricCard(state, model, id)))
  ]);
}

export function reportSummaryText(state, model = state.reportModel()) {
  if (model.pending) return state.t('reportComputing');
  const summaryValue = (id) => (model.metrics[id].available
    ? state.localize(model.metrics[id].value ?? 0)
    : '—');
  return state.t('reportSummary', {
    events: summaryValue('events'),
    completed: summaryValue('tasksCompleted'),
    focus: summaryValue('focusSessions'),
    trades: summaryValue('tradePlans')
  });
}

export function renderReports(state) {
  const model = state.reportModel();
  const periodButton = (period, labelKey) => h('button', {
    type: 'button',
    class: `report-period-btn${model.period === period ? ' active' : ''}`,
    'aria-pressed': String(model.period === period),
    dataset: { period },
    onclick: () => state.setReportPeriod(period)
  }, state.t(labelKey));

  const controls = h('div', { class: 'report-controls' }, [
    h('div', { class: 'report-periods', role: 'group', 'aria-label': state.t('reportPeriodLabel') }, [
      periodButton('day', 'reportPeriodDay'),
      periodButton('week', 'reportPeriodWeek'),
      periodButton('month', 'reportPeriodMonth')
    ]),
    h('button', {
      type: 'button', class: 'icon-btn', id: 'reportPrev', dataset: { calendarNav: 'prev' },
      title: state.t('reportPrev'), 'aria-label': state.t('reportPrev'),
      onclick: () => state.navigateReport(-1)
    }, [createIcon('chevron-left')]),
    h('span', { class: 'report-range', id: 'reportRangeLabel' },
      `${state.formatDate(model.range.from)} — ${state.formatDate(model.range.to)}`),
    h('button', {
      type: 'button', class: 'icon-btn', id: 'reportNext', dataset: { calendarNav: 'next' },
      title: state.t('reportNext'), 'aria-label': state.t('reportNext'),
      onclick: () => state.navigateReport(1)
    }, [createIcon('chevron-right')]),
    h('button', {
      type: 'button', class: 'subtle-btn', id: 'reportToday',
      onclick: () => state.reportToday()
    }, state.t('reportToday'))
  ]);

  // The stage is a polite live region; this page keeps its own small summary
  // region so a re-render does not read the whole report aloud.
  return h('div', { class: 'report-view', 'aria-live': 'off' }, [
    h('header', { class: 'report-head' }, [
      h('h2', { class: 'report-title-head' }, state.t('reportsTitle')),
      h('p', { class: 'report-intro' }, state.t('reportsIntro'))
    ]),
    controls,
    h('p', { class: 'report-summary', id: 'reportSummary', role: 'status', 'aria-live': 'polite' },
      reportSummaryText(state, model)),
    h('div', { class: 'report-groups' }, model.pending
      ? [chunkedProgressPanel(state, { id: 'reportProgress', labelKey: 'reportComputing', progress: model.progress })]
      : REPORT_GROUPS.map((group) => reportGroup(state, model, group))),
    h('section', { class: 'report-limits', 'aria-labelledby': 'reportLimitsTitle' }, [
      h('h3', { id: 'reportLimitsTitle', class: 'report-limits-title' }, state.t('reportLimitsTitle')),
      h('ul', { class: 'report-limitations', id: 'reportLimits' },
        model.limitations.map((code) => h('li', {}, state.t(REPORT_LIMITATION_KEYS[code] || code))))
    ])
  ]);
}

// ---------- Pre-trade plan (P6-02 / TRD-02) ----------
// The form is the user's own written plan.  Every string is rendered with
// textContent through `h`, the page carries no direction or recommendation, and
// an incomplete plan is a normal, saved draft.
function tradeTextInput(state, { id, field, labelKey, hintKey, max, multiline, value, readOnly }) {
  const attrs = {
    id,
    class: 'trade-input',
    maxlength: max,
    disabled: readOnly,
    placeholder: state.t(hintKey),
    oninput: (event) => state.setTradeField(field, event.target.value)
  };
  return h('div', { class: 'trade-field' }, [
    h('label', { for: id, class: 'trade-label' }, state.t(labelKey)),
    multiline
      ? h('textarea', { ...attrs, rows: 3 }, value)
      : h('input', { ...attrs, type: 'text', value })
  ]);
}

function tradeChecklist(state, entry, readOnly) {
  const list = h('div', { class: 'trade-checklist', id: 'tradeChecklist' });
  if (!entry.checklist.length) {
    list.append(h('p', { class: 'muted' }, state.t('tradeChecklistEmpty')));
    return list;
  }
  for (const item of entry.checklist) {
    const labelKey = tradeChecklistLabelKey(item);
    const label = item.label.trim() || (labelKey ? state.t(labelKey) : state.t('tradeChecklistItemFallback'));
    list.append(h('label', { class: 'trade-check-item', dataset: { itemId: item.id } }, [
      h('input', {
        type: 'checkbox',
        class: 'trade-check-box',
        dataset: { itemId: item.id },
        checked: item.checked,
        disabled: readOnly,
        onchange: (event) => state.setTradeChecklistChecked(item.id, event.target.checked)
      }),
      h('span', { class: 'trade-check-label' }, label),
      item.required ? h('span', { class: 'trade-required' }, state.t('tradeChecklistRequired')) : null
    ]));
  }
  return list;
}

function tradeRiskFields(state, entry, readOnly) {
  const mode = entry.plannedRisk.mode;
  return h('div', { class: 'trade-field trade-risk' }, [
    h('label', { for: 'tradeRiskValue', class: 'trade-label' }, state.t('tradeFieldRisk')),
    h('div', { class: 'trade-risk-row' }, [
      h('input', {
        id: 'tradeRiskValue',
        class: 'trade-input',
        type: 'number',
        min: '0',
        max: mode === 'percent' ? '100' : String(TRADE_RISK_MAX),
        step: '0.01',
        value: entry.plannedRisk.value == null ? '' : String(entry.plannedRisk.value),
        disabled: readOnly,
        oninput: (event) => state.setTradeRiskValue(event.target.value)
      }),
      h('select', {
        id: 'tradeRiskMode',
        class: 'trade-select',
        'aria-label': state.t('tradeRiskMode'),
        disabled: readOnly,
        onchange: (event) => state.setTradeRiskMode(event.target.value)
      }, TRADE_RISK_MODES.map((value) => h('option', {
        value,
        selected: mode === value
      }, state.t(value === 'percent' ? 'tradeRiskPercent' : 'tradeRiskAmount'))))
    ])
  ]);
}

function tradeForm(state) {
  const entry = state.tradeFormEntry();
  const status = tradePlanStatus(entry);
  const readOnly = Boolean(state.tradeReadOnly);
  const hasDraft = Boolean(state.tradeDraftId);
  const sessions = state.tradeSessionOptions();
  const sessionIds = new Set(sessions.map((option) => option.id));
  const sessionOptions = sessions.map((option) => h('option', {
    value: option.id,
    selected: (entry.sessionId || '') === option.id
  }, option.label));
  if (entry.sessionId && !sessionIds.has(entry.sessionId)) {
    sessionOptions.push(h('option', { value: entry.sessionId, selected: true }, state.t('tradeSessionMissing')));
  }

  return h('section', { class: 'trade-form', 'aria-labelledby': 'tradeFormTitle' }, [
    h('header', { class: 'trade-form-head' }, [
      h('h3', { id: 'tradeFormTitle' }, state.t('tradeFormTitle')),
      h('span', { id: 'tradeSaveState', class: 'trade-save-state' }, state.t('tradeSaveState'))
    ]),
    readOnly ? h('p', { class: 'trade-readonly', role: 'status' }, state.t('tradeReadOnly')) : null,
    tradeTextInput(state, {
      id: 'tradeSetup', field: 'setup', labelKey: 'tradeFieldSetup', hintKey: 'tradeFieldSetupHint',
      max: TRADE_SETUP_MAX, value: entry.setup, readOnly
    }),
    tradeTextInput(state, {
      id: 'tradeRationale', field: 'rationale', labelKey: 'tradeFieldRationale', hintKey: 'tradeFieldRationaleHint',
      max: TRADE_TEXT_MAX, value: entry.rationale, multiline: true, readOnly
    }),
    tradeTextInput(state, {
      id: 'tradeInvalidation', field: 'invalidation', labelKey: 'tradeFieldInvalidation',
      hintKey: 'tradeFieldInvalidationHint', max: TRADE_TEXT_MAX, value: entry.invalidation, multiline: true, readOnly
    }),
    tradeRiskFields(state, entry, readOnly),
    h('div', { class: 'trade-field' }, [
      h('label', { for: 'tradeSessionSelect', class: 'trade-label' }, state.t('tradeSession')),
      h('select', {
        id: 'tradeSessionSelect',
        class: 'trade-select',
        disabled: readOnly,
        onchange: (event) => state.setTradeSession(event.target.value)
      }, sessionOptions)
    ]),
    h('div', { class: 'trade-field' }, [
      h('span', { class: 'trade-label' }, state.t('tradeChecklistTitle')),
      tradeChecklist(state, entry, readOnly)
    ]),
    tradePlanRules(state, entry),
    h('p', {
      id: 'tradeCompleteness',
      class: 'trade-status',
      role: 'status',
      'aria-live': 'polite',
      dataset: { complete: String(status.complete) }
    }, state.tradeStatusText(status)),
    h('div', { class: 'trade-actions' }, [
      h('button', {
        id: 'tradeApprove',
        type: 'button',
        class: 'primary-btn',
        disabled: !status.complete || !hasDraft || readOnly,
        onclick: () => state.approveTradePlan()
      }, state.t('tradeApprove')),
      h('button', {
        id: 'tradeSkip',
        type: 'button',
        class: 'subtle-btn',
        disabled: !hasDraft || readOnly,
        onclick: () => state.skipTradePlan()
      }, state.t('tradeSkip')),
      h('button', {
        id: 'tradeNewPlan',
        type: 'button',
        class: 'text-btn',
        onclick: () => state.startNewTradePlan()
      }, state.t('tradeNewPlan'))
    ])
  ]);
}

function tradeTemplateRules(state) {
  const template = state.tradeTemplate;
  const list = h('div', { class: 'trade-template-rules', id: 'tradeTemplateRules' });
  if (!template.rules.length) list.append(h('p', { class: 'muted' }, state.t('tradeRulesEmpty')));
  for (const rule of template.rules) {
    list.append(h('div', { class: 'trade-template-item', dataset: { ruleId: rule.id } }, [
      h('input', {
        type: 'text',
        class: 'trade-input trade-template-label',
        maxlength: TRADE_RULE_TEXT_MAX,
        value: rule.text,
        'aria-label': state.t('tradeRuleText'),
        onchange: (event) => state.renameTradeRule(rule.id, event.target.value)
      }),
      h('button', {
        type: 'button',
        class: 'text-btn trade-template-remove',
        title: `${state.t('tradeRuleRemove')}: ${rule.text}`,
        'aria-label': `${state.t('tradeRuleRemove')}: ${rule.text}`,
        onclick: () => state.removeTradeRule(rule.id)
      }, [createIcon('trash')])
    ]));
  }
  list.append(h('div', { class: 'trade-template-add' }, [
    h('input', {
      id: 'tradeRuleNew',
      type: 'text',
      class: 'trade-input',
      maxlength: TRADE_RULE_TEXT_MAX,
      placeholder: state.t('tradeRuleAddPlaceholder'),
      'aria-label': state.t('tradeRuleAddPlaceholder'),
      onkeydown: (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        state.addTradeRule(event.target.value);
      }
    }),
    h('button', {
      id: 'tradeRuleAdd',
      type: 'button',
      class: 'subtle-btn',
      onclick: () => state.addTradeRule(byIdValue('tradeRuleNew'))
    }, state.t('tradeRuleAdd'))
  ]));
  return h('div', { class: 'trade-template-rules-section' }, [
    h('h4', { class: 'trade-template-subtitle' }, [
      state.t('tradeRulesTitle'),
      h('span', { class: 'trade-list-count' }, state.t('tradeRulesCount', {
        n: state.localize(template.rules.length), max: state.localize(TRADE_RULES_MAX)
      }))
    ]),
    h('p', { class: 'muted trade-rules-intro' }, state.t('tradeRulesIntro')),
    list
  ]);
}

// The rules a plan was written against, read-only: the snapshot the record
// keeps, never the current template.
function tradePlanRules(state, entry) {
  const rules = Array.isArray(entry.rules) ? entry.rules : [];
  const version = Number.isInteger(entry.templateVersion) ? entry.templateVersion : null;
  return h('div', { class: 'trade-field trade-plan-rules', id: 'tradePlanRules' }, [
    h('span', { class: 'trade-label' }, version
      ? state.t('tradeRulesSnapshot', { n: state.localize(version) })
      : state.t('tradeRulesSnapshotNoVersion')),
    rules.length
      ? h('ul', { class: 'trade-rule-list' }, rules.map((rule) => h('li', { dataset: { ruleId: rule.id } }, rule.text)))
      : h('p', { class: 'muted' }, state.t('tradeRulesEmpty'))
  ]);
}

function tradeTemplateSection(state) {
  const template = state.tradeTemplate;
  const fields = h('fieldset', { class: 'trade-template-fields' }, [
    h('legend', {}, state.t('tradeTemplateRequiredFields')),
    ...TRADE_FIELDS.map((field) => h('label', { class: 'trade-template-field' }, [
      h('input', {
        type: 'checkbox',
        dataset: { field },
        checked: template.requiredFields.includes(field),
        onchange: (event) => state.setTradeRequiredField(field, event.target.checked)
      }),
      h('span', {}, state.t(tradeFieldLabelKey(field)))
    ]))
  ]);

  const items = h('div', { class: 'trade-template-items' });
  for (const item of template.checklist) {
    const labelKey = tradeChecklistLabelKey(item);
    items.append(h('div', { class: 'trade-template-item', dataset: { itemId: item.id } }, [
      h('input', {
        type: 'text',
        class: 'trade-input trade-template-label',
        maxlength: TRADE_CHECKLIST_LABEL_MAX,
        value: item.label,
        placeholder: labelKey ? state.t(labelKey) : state.t('tradeTemplateItemLabel'),
        'aria-label': state.t('tradeTemplateItemLabel'),
        onchange: (event) => state.renameTradeTemplateItem(item.id, event.target.value)
      }),
      h('label', { class: 'trade-template-required' }, [
        h('input', {
          type: 'checkbox',
          checked: item.required,
          onchange: (event) => state.setTradeTemplateItemRequired(item.id, event.target.checked)
        }),
        h('span', {}, state.t('tradeTemplateItemRequired'))
      ]),
      h('button', {
        type: 'button',
        class: 'text-btn trade-template-remove',
        title: `${state.t('tradeTemplateRemove')}: ${item.label || (labelKey ? state.t(labelKey) : '')}`,
        'aria-label': `${state.t('tradeTemplateRemove')}: ${item.label || (labelKey ? state.t(labelKey) : '')}`,
        onclick: () => state.removeTradeTemplateItem(item.id)
      }, [createIcon('trash')])
    ]));
  }

  items.append(h('div', { class: 'trade-template-add' }, [
    h('input', {
      id: 'tradeTemplateNew',
      type: 'text',
      class: 'trade-input',
      maxlength: TRADE_CHECKLIST_LABEL_MAX,
      placeholder: state.t('tradeTemplateAddPlaceholder'),
      'aria-label': state.t('tradeTemplateAddPlaceholder'),
      onkeydown: (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        state.addTradeTemplateItem(event.target.value);
      }
    }),
    h('button', {
      id: 'tradeTemplateAdd',
      type: 'button',
      class: 'subtle-btn',
      onclick: () => state.addTradeTemplateItem(byIdValue('tradeTemplateNew'))
    }, state.t('tradeTemplateAdd'))
  ]));

  return h('section', { class: 'trade-template', 'aria-labelledby': 'tradeTemplateTitle' }, [
    h('h3', { id: 'tradeTemplateTitle' }, state.t('tradeTemplateTitle')),
    h('p', { class: 'muted' }, state.t('tradeTemplateIntro')),
    h('p', { class: 'trade-template-version', id: 'tradeTemplateVersion' },
      state.t('tradeTemplateVersion', { n: state.localize(template.version) })),
    fields,
    h('h4', { class: 'trade-template-subtitle' }, state.t('tradeTemplateChecklist')),
    items,
    tradeTemplateRules(state)
  ]);
}

function tradeRiskText(state, entry) {
  const value = entry.plannedRisk?.value;
  if (typeof value !== 'number') return state.t('tradeNoRisk');
  return state.t('tradeRiskLabel', {
    value: state.localize(value),
    unit: state.t(entry.plannedRisk.mode === 'percent' ? 'tradeRiskPercent' : 'tradeRiskAmount')
  });
}

function tradeOutcomeMeta(state, entry) {
  const outcome = tradeOutcomeStatus(entry);
  if (!outcome.recorded) return null;
  return h('div', { class: 'trade-row-outcome', dataset: { recorded: 'true' } }, [
    h('span', { class: 'trade-badge trade-badge-outcome' },
      outcome.outcome ? state.t(tradeOutcomeLabelKey(outcome.outcome)) : state.t('tradeOutcomeRecorded')),
    h('span', {}, outcome.hasPnl
      ? state.t('tradePnlLabel', {
        value: state.localize(outcome.pnl.value),
        unit: state.t(tradePnlUnitLabelKey(outcome.pnl.unit))
      })
      : state.t('tradeOutcomeNoPnl')),
    outcome.adherence
      ? h('span', {}, state.t('tradeOutcomeAdherence', { level: state.t(tradeAdherenceLabelKey(outcome.adherence)) }))
      : null,
    outcome.chart ? h('span', { class: 'trade-row-chart' }, state.t('tradeChartAttached', { name: outcome.chart.name })) : null,
    outcome.attachments.length
      ? h('span', {}, state.t('tradeOutcomeAttachmentCount', { n: state.localize(outcome.attachments.length) }))
      : null
  ]);
}

function tradeRulesMeta(state, entry) {
  const evaluation = evaluateTradeRules(entry);
  const { counts } = evaluation;
  if (!counts.total) return null;
  const parts = [];
  if (counts.followed) parts.push(state.t('tradeRuleSummaryFollowed', { n: state.localize(counts.followed) }));
  if (counts.violated) parts.push(state.t('tradeRuleSummaryViolated', { n: state.localize(counts.violated) }));
  if (counts.notCompleted) parts.push(state.t('tradeRuleSummaryNotCompleted', { n: state.localize(counts.notCompleted) }));
  if (counts.unreviewed) parts.push(state.t('tradeRuleSummaryUnreviewed', { n: state.localize(counts.unreviewed) }));
  return h('div', {
    class: 'trade-row-rules',
    dataset: {
      violated: String(counts.violated),
      notCompleted: String(counts.notCompleted),
      unreviewed: String(counts.unreviewed)
    }
  }, [
    h('span', { class: 'trade-badge trade-badge-rules' }, evaluation.templateVersion
      ? state.t('tradeRulesSnapshot', { n: state.localize(evaluation.templateVersion) })
      : state.t('tradeRulesSnapshotNoVersion')),
    ...parts.map((text) => h('span', {}, text))
  ]);
}

// Shared references (P6-06 / TRD-06): the records of this plan's own day that
// the user connected to it.  A row opens the target's own editor; a target that
// is gone is shown as missing instead of disappearing from the list.
function tradeLinksBlock(state, entry) {
  const links = Array.isArray(entry.links) ? entry.links : [];
  const readOnly = Boolean(state.tradeReadOnly);
  const candidates = state.tradeLinkCandidates(entry)
    .filter((candidate) => !links.some((link) => link.kind === candidate.kind && link.id === candidate.id));
  const items = links.map((link) => {
    const target = state.tradeLinkTarget(link);
    const label = target ? target.label : state.t('tradeLinkMissing');
    return h('li', {
      class: 'trade-link-item',
      dataset: { kind: link.kind, id: link.id, missing: String(!target) }
    }, [
      h('span', { class: 'trade-link-kind' }, state.t(tradeLinkLabelKey(link.kind) || 'tradeLinkNote')),
      target
        ? h('button', { type: 'button', class: 'text-btn trade-link-open', onclick: () => state.openTradeLink(link) }, label)
        : h('span', { class: 'trade-link-missing' }, label),
      readOnly ? null : h('button', {
        type: 'button',
        class: 'text-btn trade-link-remove',
        title: `${state.t('tradeLinkRemove')}: ${label}`,
        'aria-label': `${state.t('tradeLinkRemove')}: ${label}`,
        onclick: () => state.removeTradeLink(entry.id, link)
      }, [createIcon('trash')])
    ]);
  });
  const picker = candidates.length && !readOnly
    ? h('select', {
      id: `tradeLinkPick-${entry.id}`,
      class: 'trade-select trade-link-select',
      'aria-label': state.t('tradeLinkPick'),
      onchange: (event) => {
        const value = event.target.value;
        if (value) state.linkTradeRecord(entry.id, value);
      }
    }, [
      h('option', { value: '' }, state.t('tradeLinkPick')),
      ...candidates.map((candidate) => h('option', {
        value: `${candidate.kind}:${candidate.id}`
      }, `${state.t(tradeLinkLabelKey(candidate.kind) || 'tradeLinkNote')} · ${candidate.label}`))
    ])
    : null;
  return h('div', { class: 'trade-links', dataset: { count: String(links.length) } }, [
    h('span', { class: 'trade-links-title' }, state.t('tradeLinksTitle')),
    links.length
      ? h('ul', { class: 'trade-link-list' }, items)
      : h('span', { class: 'trade-link-empty' }, state.t('tradeLinksEmpty')),
    picker
  ]);
}

function tradeRow(state, entry) {
  const setup = entry.setup.trim() || '—';
  const decided = entry.planDecidedAt
    ? h('span', { class: 'trade-row-decided' }, state.t('tradeDecidedAt', { when: state.formatDateTime(entry.planDecidedAt) }))
    : null;
  const session = state.tradeSessionOptions().find((option) => option.id === (entry.sessionId || ''));
  const sessionText = session
    ? session.label
    : (entry.sessionId ? state.t('tradeSessionMissing') : state.t('tradeSessionNone'));
  const outcome = tradeOutcomeStatus(entry);
  const action = entry.state === 'draft'
    ? h('button', {
      type: 'button',
      class: 'text-btn trade-row-edit',
      onclick: () => state.editTradeDraft(entry.id)
    }, state.t('tradeEditDraft'))
    : entry.state === 'approved'
      ? h('button', {
        type: 'button',
        class: 'text-btn trade-row-outcome-open',
        onclick: () => state.openTradeOutcome(entry.id)
      }, state.t(outcome.recorded ? 'tradeOutcomeEdit' : 'tradeOutcomeOpen'))
      : null;
  return h('li', { class: 'trade-row', dataset: { tradeId: entry.id, state: entry.state } }, [
    h('div', { class: 'trade-row-main' }, [
      h('div', { class: 'trade-row-title' }, [
        h('strong', {}, setup),
        h('span', { class: `trade-badge trade-badge-${entry.state}` }, state.t(tradeStateLabelKey(entry.state)))
      ]),
      h('div', { class: 'trade-row-meta' }, [
        h('span', {}, state.t('tradePlanDate', { date: state.formatDate(entry.date) })),
        h('span', { class: 'trade-row-session' }, sessionText),
        h('span', {}, tradeRiskText(state, entry)),
        decided
      ]),
      tradeOutcomeMeta(state, entry),
      tradeRulesMeta(state, entry),
      tradeLinksBlock(state, entry)
    ]),
    h('div', { class: 'trade-row-actions' }, [
      action,
      // Deleting a plan is reversible (SHV-04): the row leaves the page and
      // the record keeps a deletion timestamp until the Undo window closes.
      h('button', {
        type: 'button',
        class: 'text-btn trade-row-delete',
        title: state.t('tradeDeleteAction'),
        'aria-label': `${state.t('tradeDeleteAction')}: ${setup}`,
        onclick: () => state.confirmDeleteTrade(entry.id)
      }, [createIcon('trash')])
    ])
  ]);
}

function byIdValue(id) {
  return document.getElementById(id)?.value ?? '';
}

// ---------- behaviour and adherence report (P6-05 / TRD-05) ----------
// A read-only projection of the records above.  Every number shows its own
// definition, its sample size and, when a record could not be classified, the
// count that stayed unknown; a period without a decided plan says so instead of
// drawing a 0 %.  Nothing here suggests a time, a side or a direction.
function tradeReportPercent(state, share) {
  return state.t('tradeReportPercent', { value: state.localize(Math.round(share * 1000) / 10) });
}

function tradeReportSessionName(state, bucket) {
  if (bucket.sessionId === TRADE_REPORT_UNSPECIFIED_SESSION) return state.t('tradeSessionNone');
  return bucket.label || state.t('tradeSessionMissing');
}

function tradeReportMetricCard(state, model, key, labelKey) {
  const metric = model.rates[key];
  const definition = TRADE_REPORT_DEFINITIONS[key];
  return h('div', {
    class: 'trade-report-metric',
    dataset: {
      metric: key,
      state: metric.state,
      numerator: String(metric.numerator),
      denominator: String(metric.denominator)
    }
  }, [
    h('span', { class: 'trade-report-metric-label' }, state.t(labelKey)),
    h('strong', { class: 'trade-report-metric-value' },
      metric.percent === null
        ? state.t('tradeReportNoData')
        : state.t('tradeReportPercent', { value: state.localize(metric.percent) })),
    h('span', { class: 'trade-report-metric-fraction' }, state.t('tradeReportFraction', {
      n: state.localize(metric.numerator),
      d: state.localize(metric.denominator)
    })),
    h('span', { class: 'trade-report-metric-sample' },
      state.t('tradeReportSampleShort', { n: state.localize(metric.sampleSize) })),
    metric.unknown
      ? h('span', { class: 'trade-report-metric-unknown' },
        state.t('tradeReportUnknown', { n: state.localize(metric.unknown) }))
      : null,
    metric.state === 'low-sample'
      ? h('span', { class: 'trade-report-badge' }, state.t('tradeReportLowSample'))
      : null,
    metric.state === 'no-data'
      ? h('span', { class: 'trade-report-muted' }, state.t('tradeReportNoDataHint'))
      : null,
    h('p', { class: 'trade-report-def' }, `${state.t(definition.numerator)} ${state.t(definition.denominator)}`)
  ]);
}

function tradeReportRow(state, dataset, label, detail, repeated = false) {
  return h('li', { class: 'trade-report-row', dataset: { ...dataset, repeated: String(repeated) } }, [
    h('span', { class: 'trade-report-row-label' }, label),
    h('span', { class: 'trade-report-row-detail' }, detail),
    repeated ? h('span', { class: 'trade-report-badge' }, state.t('tradeReportPatternRepeat')) : null
  ]);
}

function tradeReportDistribution(state, model) {
  const weekday = h('ul', { class: 'trade-report-rows', id: 'tradeReportWeekday' },
    model.distributions.weekday.map((bucket) => tradeReportRow(
      state,
      { weekday: String(bucket.weekday), count: String(bucket.count) },
      weekdayName(bucket.weekday, state.locale, false),
      bucket.share === null
        ? state.t('tradeReportNoData')
        : `${state.localize(bucket.count)} · ${tradeReportPercent(state, bucket.share)}`
    )));
  const session = model.distributions.session.length
    ? h('ul', { class: 'trade-report-rows', id: 'tradeReportSession' },
      model.distributions.session.map((bucket) => tradeReportRow(
        state,
        { sessionId: bucket.sessionId, count: String(bucket.count), known: String(bucket.known) },
        tradeReportSessionName(state, bucket),
        `${state.localize(bucket.count)} · ${tradeReportPercent(state, bucket.share)}`
      )))
    : h('p', { class: 'trade-report-muted', id: 'tradeReportSession' }, state.t('tradeReportDistEmpty'));
  return h('div', { class: 'trade-report-grid' }, [
    h('section', { class: 'trade-report-block' }, [
      h('h4', {}, state.t('tradeReportDistWeekday')),
      h('p', { class: 'trade-report-def' },
        `${state.t(TRADE_REPORT_DEFINITIONS.weekday.numerator)} ${state.t(TRADE_REPORT_DEFINITIONS.weekday.denominator)}`),
      weekday
    ]),
    h('section', { class: 'trade-report-block' }, [
      h('h4', {}, state.t('tradeReportDistSession')),
      h('p', { class: 'trade-report-def' },
        `${state.t(TRADE_REPORT_DEFINITIONS.session.numerator)} ${state.t(TRADE_REPORT_DEFINITIONS.session.denominator)}`),
      session
    ])
  ]);
}

function tradeReportPatterns(state, model) {
  const rows = [];
  for (const rule of model.patterns.rules) {
    rows.push(tradeReportRow(
      state,
      { ruleId: rule.ruleId, violated: String(rule.violated), reviewed: String(rule.reviewed) },
      rule.text,
      state.t('tradeReportPatternRuleRow', {
        violated: state.localize(rule.violated),
        reviewed: state.localize(rule.reviewed)
      }),
      rule.repeated
    ));
  }
  for (const session of model.patterns.offPlanSessions) {
    if (!session.offPlan) continue;
    rows.push(tradeReportRow(
      state,
      { patternSession: session.sessionId, offPlan: String(session.offPlan), recorded: String(session.recorded) },
      tradeReportSessionName(state, session),
      state.t('tradeReportPatternSessionRow', {
        offPlan: state.localize(session.offPlan),
        recorded: state.localize(session.recorded)
      }),
      session.repeated
    ));
  }
  for (const bucket of model.patterns.repeatedWeekdays) {
    rows.push(tradeReportRow(
      state,
      { patternWeekday: String(bucket.weekday), count: String(bucket.count) },
      weekdayName(bucket.weekday, state.locale, false),
      state.t('tradeReportPatternWeekdayRow', { n: state.localize(bucket.count) }),
      bucket.repeated
    ));
  }
  return h('section', { class: 'trade-report-block' }, [
    h('h4', {}, state.t('tradeReportPatternsTitle')),
    h('p', { class: 'trade-report-def' },
      `${state.t(TRADE_REPORT_DEFINITIONS.rulePattern.numerator)} ${state.t(TRADE_REPORT_DEFINITIONS.rulePattern.denominator)}`),
    h('p', { class: 'trade-report-muted', id: 'tradeReportThreshold' },
      state.t('tradeReportRepeatThreshold', { n: state.localize(TRADE_REPORT_REPEAT_MIN) })),
    rows.length
      ? h('ul', { class: 'trade-report-rows', id: 'tradeReportPatterns' }, rows)
      : h('p', { class: 'trade-report-muted', id: 'tradeReportPatterns' }, state.t('tradeReportPatternsEmpty'))
  ]);
}

function tradeReportOutcomes(state, model) {
  const chips = [];
  for (const outcome of ['win', 'loss', 'breakeven']) {
    if (!model.outcomes[outcome]) continue;
    chips.push(h('span', { class: 'trade-report-chip', dataset: { outcome } },
      `${state.t(tradeOutcomeLabelKey(outcome))}: ${state.localize(model.outcomes[outcome])}`));
  }
  if (model.outcomes.notRecorded) {
    chips.push(h('span', { class: 'trade-report-chip', dataset: { outcome: 'not-recorded' } },
      `${state.t('tradeReportOutcomeNotRecorded')}: ${state.localize(model.outcomes.notRecorded)}`));
  }
  const pnl = [];
  for (const unit of ['percent', 'amount', 'pip', 'r']) {
    if (!model.pnlUnits[unit]) continue;
    pnl.push(h('span', { class: 'trade-report-chip', dataset: { pnlUnit: unit } },
      `${state.t(tradePnlUnitLabelKey(unit))}: ${state.localize(model.pnlUnits[unit])}`));
  }
  if (model.pnlUnits.none) {
    pnl.push(h('span', { class: 'trade-report-chip', dataset: { pnlUnit: 'none' } },
      `${state.t('tradeReportPnlNone')}: ${state.localize(model.pnlUnits.none)}`));
  }
  return h('section', { class: 'trade-report-block' }, [
    h('h4', {}, state.t('tradeReportOutcomesTitle')),
    h('div', { class: 'trade-report-chips', id: 'tradeReportOutcomes' }, chips),
    h('h4', {}, state.t('tradeReportPnlUnitsTitle')),
    h('div', { class: 'trade-report-chips', id: 'tradeReportPnlUnits' }, pnl)
  ]);
}

function tradeReportDefinitions(state) {
  const list = h('ul', { class: 'trade-report-rows', id: 'tradeReportDefinitions' },
    Object.values(TRADE_REPORT_DEFINITIONS).map((definition) => h('li', { class: 'trade-report-def' },
      `${state.t(definition.numerator)} ${state.t(definition.denominator)}`)));
  return h('details', { class: 'trade-report-definitions' }, [
    h('summary', {}, state.t('tradeReportDefinitionsTitle')),
    list
  ]);
}

function tradeReportSection(state) {
  const model = state.tradeReportModel();
  const periodButton = (period, labelKey) => h('button', {
    type: 'button',
    class: `trade-report-period-btn${model.period === period ? ' active' : ''}`,
    'aria-pressed': String(model.period === period),
    dataset: { period },
    onclick: () => state.setTradeReportPeriod(period)
  }, state.t(labelKey));

  const controls = h('div', { class: 'trade-report-controls' }, [
    h('div', { class: 'trade-report-periods', role: 'group', 'aria-label': state.t('tradeReportPeriodLabel') }, [
      periodButton('all', 'tradeReportPeriodAll'),
      periodButton('30d', 'tradeReportPeriod30'),
      periodButton('90d', 'tradeReportPeriod90'),
      periodButton('365d', 'tradeReportPeriod365')
    ]),
    h('p', { class: 'trade-report-sample', id: 'tradeReportSample' }, [
      h('span', { id: 'tradeReportSampleCount' },
        state.t('tradeReportSampleLine', { n: state.localize(model.sample.inRange) })),
      h('span', { class: 'trade-report-sample-detail', id: 'tradeReportSampleDetail' },
        state.t('tradeReportSampleDetail', {
          decided: state.localize(model.sample.decided),
          approved: state.localize(model.sample.approved),
          skipped: state.localize(model.sample.skipped),
          draft: state.localize(model.sample.draft)
        }))
    ])
  ]);

  const body = [];
  if (model.noDecided) {
    body.push(h('div', { class: 'trade-report-empty', id: 'tradeReportEmpty', role: 'status' }, [
      h('strong', {}, state.t('tradeReportEmptyTitle')),
      h('p', {}, state.t('tradeReportEmptyBody')),
      model.sample.draft
        ? h('p', { class: 'trade-report-muted' }, state.t('tradeReportDraftOnly'))
        : null
    ]));
  } else {
    body.push(h('div', { class: 'trade-report-metrics', id: 'tradeReportMetrics' }, [
      tradeReportMetricCard(state, model, 'adherence', 'tradeReportMetricAdherence'),
      tradeReportMetricCard(state, model, 'offPlan', 'tradeReportMetricOffPlan'),
      tradeReportMetricCard(state, model, 'ruleAdherence', 'tradeReportMetricRule')
    ]));
    body.push(tradeReportDistribution(state, model));
    body.push(tradeReportPatterns(state, model));
    body.push(tradeReportOutcomes(state, model));
  }

  return h('section', {
    class: 'trade-report',
    id: 'tradeReport',
    'aria-labelledby': 'tradeReportTitle'
  }, [
    h('header', { class: 'trade-report-head' }, [
      h('h3', { id: 'tradeReportTitle', class: 'trade-report-title' }, state.t('tradeReportTitle')),
      h('p', { class: 'trade-report-intro' }, state.t('tradeReportIntro'))
    ]),
    controls,
    ...body,
    tradeReportDefinitions(state),
    h('section', { class: 'trade-report-block' }, [
      h('h4', {}, state.t('tradeReportLimitsTitle')),
      h('ul', { class: 'trade-report-limitations', id: 'tradeReportLimits' },
        model.limitations.map((code) => h('li', {}, state.t(TRADE_REPORT_LIMITATION_KEYS[code] || code))))
    ])
  ]);
}

// Interchange (P6-06 / TRD-06): the JSON file is the restore format and the
// CSV file is a readable copy.  Both are written by the user to a file they
// choose; nothing leaves the machine and there is no scheduled backup here.
function tradeTransferSection(state) {
  const hasEntries = sortedTradeEntries(state.data.trades).length > 0;
  const readOnly = Boolean(state.tradeReadOnly);
  return h('section', { class: 'trade-transfer', 'aria-labelledby': 'tradeTransferTitle' }, [
    h('h3', { id: 'tradeTransferTitle' }, state.t('tradeTransferTitle')),
    h('p', { class: 'trade-transfer-intro' }, state.t('tradeTransferIntro')),
    h('div', { class: 'trade-transfer-actions' }, [
      h('button', {
        id: 'tradeExportJson',
        type: 'button',
        class: 'subtle-btn',
        disabled: !hasEntries,
        onclick: () => state.exportTradeJournal()
      }, state.t('tradeExportJson')),
      h('button', {
        id: 'tradeExportCsv',
        type: 'button',
        class: 'subtle-btn',
        disabled: !hasEntries,
        onclick: () => state.exportTradeJournalCsv()
      }, state.t('tradeExportCsv')),
      h('button', {
        id: 'tradeImportJson',
        type: 'button',
        class: 'subtle-btn',
        disabled: readOnly,
        onclick: () => state.importTradeJournal()
      }, state.t('tradeImportJson'))
    ]),
    h('p', { class: 'trade-transfer-note', id: 'tradeTransferNote' }, state.t('tradeTransferNote'))
  ]);
}

export function renderTrades(state) {
  const counts = tradeEntryCounts(state.data.trades);
  const list = sortedTradeEntries(state.data.trades);
  const listSection = h('section', { class: 'trade-list-section', 'aria-labelledby': 'tradeListTitle' }, [
    h('h3', { id: 'tradeListTitle', class: 'trade-list-title' }, [
      state.t('tradeListTitle'),
      h('span', { class: 'trade-list-count' }, state.t('tradeListCount', { n: state.localize(counts.total) }))
    ])
  ]);
  if (!list.length) {
    listSection.append(h('div', { id: 'tradeList', class: 'trade-list empty-state' }, state.t('tradeListEmpty')));
  } else {
    listSection.append(h('ul', { id: 'tradeList', class: 'trade-list', 'aria-label': state.t('tradeListTitle') },
      list.map((entry) => tradeRow(state, entry))));
  }

  // The stage is a polite live region; this page keeps its own small status
  // region instead of re-reading the whole form on every edit.
  return h('div', { class: 'trade-view', 'aria-live': 'off' }, [
    h('header', { class: 'trade-head' }, [
      h('h2', { class: 'trade-title-head' }, state.t('tradesTitle')),
      h('p', { class: 'trade-intro' }, state.t('tradesIntro'))
    ]),
    tradeTransferSection(state),
    tradeReportSection(state),
    tradeForm(state),
    tradeTemplateSection(state),
    listSection
  ]);
}
