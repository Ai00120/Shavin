// Personal cross-module report (P7-05 / RPT-01, CAL-08, TRD-05).  A pure,
// read-only query over the four sources the shared document already holds:
// Events (the plan), Tasks (the work), Focus sessions and Trade plans.  It is
// not a second store (ADR-002), it writes nothing, and it never predicts or
// recommends anything (ADR-004, ADR-010).
//
// Three rules shape every number:
//   1. The definition is part of the value.  Every metric carries the source
//      module, the scope it covers, the exact period it measured and an i18n
//      key for its definition, so a reader never has to guess what a number
//      means.
//   2. A missing source is not a zero.  A source that was not supplied makes
//      its metrics `available: false` with `value: null`; an empty period is a
//      real zero with an `empty` state; a small rate denominator is flagged
//      `low-sample` and never presented as a solid measurement.
//   3. Every metric drills back to the records it counted.  A drill entry is a
//      reference (`kind` + `id`), never a copy of the record, so opening it
//      hands the stored record to the editor that already owns it.
//
// Time is handled like the rest of the app: a day boundary is a wall-clock
// boundary in the reference zone, so a DST day is 23 or 25 hours long, and the
// week starts on `weekStartsOn` (0 = Sunday … 6 = Saturday).  A month follows
// the active calendar system (Jalali by default) because that is the month the
// user actually sees.
import { addDaysToISO, compareISO, daysBetweenISO, isValidISO, isoToJDN, jdnToISO } from './civil.js';
import { isValidTimeZone, wallParts, wallTimeToInstant, weekdayIndexForISO } from './timezone.js';
import { getCalendarSystem, CALENDAR_IDS } from './calendar-system.js';
import { expandOccurrences } from './recurrence.js';
import { isTaskOpen, taskStatus } from './model.js';
import { focusElapsedMs } from './focus.js';
import { TRADE_ADHERENCE_LEVELS } from './trade-journal.js';
import { isRecordDeleted } from './record-lifecycle.js';

export const REPORT_PERIODS = Object.freeze(['day', 'week', 'month']);
export const REPORT_DEFAULT_PERIOD = 'day';
export const REPORT_DEFAULT_CALENDAR = 'jalali';

/** Below this denominator a rate is reported as a small sample. */
export const REPORT_LOW_SAMPLE = 5;
/** A metric drills into at most this many records; the rest is reported. */
export const REPORT_DRILL_MAX = 200;

export const REPORT_METRIC_STATES = Object.freeze(['ok', 'empty', 'low-sample', 'no-data']);

/**
 * One definition per metric.  `scope` is either the selected period or the
 * current instant (open/overdue work cannot be period-scoped), and `source`
 * names the module the numbers come from.
 */
export const REPORT_METRIC_DEFINITIONS = Object.freeze({
  events: Object.freeze({
    group: 'plan', source: 'events', scope: 'period', unit: 'count',
    labelKey: 'reportMetricEventsLabel', definitionKey: 'reportMetricEventsDef'
  }),
  eventMinutes: Object.freeze({
    group: 'plan', source: 'events', scope: 'period', unit: 'minutes',
    labelKey: 'reportMetricEventMinutesLabel', definitionKey: 'reportMetricEventMinutesDef'
  }),
  busyDays: Object.freeze({
    group: 'plan', source: 'events', scope: 'period', unit: 'count',
    labelKey: 'reportMetricBusyDaysLabel', definitionKey: 'reportMetricBusyDaysDef'
  }),
  tasksCompleted: Object.freeze({
    group: 'work', source: 'tasks', scope: 'period', unit: 'count',
    labelKey: 'reportMetricTasksCompletedLabel', definitionKey: 'reportMetricTasksCompletedDef'
  }),
  taskCompletionRate: Object.freeze({
    group: 'work', source: 'tasks', scope: 'period', unit: 'percent',
    labelKey: 'reportMetricTaskCompletionLabel', definitionKey: 'reportMetricTaskCompletionDef'
  }),
  tasksOpen: Object.freeze({
    group: 'work', source: 'tasks', scope: 'current', unit: 'count',
    labelKey: 'reportMetricTasksOpenLabel', definitionKey: 'reportMetricTasksOpenDef'
  }),
  tasksOverdue: Object.freeze({
    group: 'work', source: 'tasks', scope: 'current', unit: 'count',
    labelKey: 'reportMetricTasksOverdueLabel', definitionKey: 'reportMetricTasksOverdueDef'
  }),
  focusSessions: Object.freeze({
    group: 'focus', source: 'focus', scope: 'period', unit: 'count',
    labelKey: 'reportMetricFocusSessionsLabel', definitionKey: 'reportMetricFocusSessionsDef'
  }),
  focusMinutes: Object.freeze({
    group: 'focus', source: 'focus', scope: 'period', unit: 'minutes',
    labelKey: 'reportMetricFocusMinutesLabel', definitionKey: 'reportMetricFocusMinutesDef'
  }),
  tradePlans: Object.freeze({
    group: 'trade', source: 'trades', scope: 'period', unit: 'count',
    labelKey: 'reportMetricTradePlansLabel', definitionKey: 'reportMetricTradePlansDef'
  }),
  tradeApproved: Object.freeze({
    group: 'trade', source: 'trades', scope: 'period', unit: 'count',
    labelKey: 'reportMetricTradeApprovedLabel', definitionKey: 'reportMetricTradeApprovedDef'
  }),
  tradeAdherence: Object.freeze({
    group: 'trade', source: 'trades', scope: 'period', unit: 'percent',
    labelKey: 'reportMetricTradeAdherenceLabel', definitionKey: 'reportMetricTradeAdherenceDef',
    numeratorKey: 'reportMetricTradeAdherenceNum', denominatorKey: 'reportMetricTradeAdherenceDen'
  })
});

export const REPORT_METRIC_IDS = Object.freeze(Object.keys(REPORT_METRIC_DEFINITIONS));

/** The page draws one block per group, in this order. */
export const REPORT_GROUPS = Object.freeze(['plan', 'work', 'focus', 'trade']);
export const REPORT_GROUP_LABEL_KEYS = Object.freeze({
  plan: 'reportGroupPlan',
  work: 'reportGroupWork',
  focus: 'reportGroupFocus',
  trade: 'reportGroupTrade'
});
export const REPORT_SOURCE_LABEL_KEYS = Object.freeze({
  events: 'reportSourceEvents',
  tasks: 'reportSourceTasks',
  focus: 'reportSourceFocus',
  trades: 'reportSourceTrades'
});

/**
 * Statements the page makes out loud, because the data cannot answer them.
 * They travel with every report so the UI cannot silently drop them.
 */
export const REPORT_LIMITATION_KEYS = Object.freeze({
  'hard-delete-not-recorded': 'reportLimitHardDelete',
  'event-start-date': 'reportLimitEventStart',
  'all-day-no-minutes': 'reportLimitAllDay',
  'current-state': 'reportLimitCurrentState',
  'active-focus-live': 'reportLimitActiveFocus',
  'trade-plan-date': 'reportLimitTradeDate',
  'adherence-recorded-only': 'reportLimitAdherence',
  'no-forecast': 'reportLimitNoForecast'
});
export const REPORT_LIMITATIONS = Object.freeze(Object.keys(REPORT_LIMITATION_KEYS));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value : '');

function validInstant(value) {
  if (typeof value !== 'string' || !value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** The reference-zone wall date an instant falls on. */
export function reportDayFor(instant, timeZoneId) {
  const at = instant instanceof Date ? instant : validInstant(instant);
  if (!at) return null;
  return wallParts(at, timeZoneId).date;
}

function normalizeWeekStart(value) {
  const index = Number.isInteger(value) ? value : Number(value);
  return Number.isInteger(index) && index >= 0 && index <= 6 ? index : 6;
}

function normalizeCalendar(value) {
  return CALENDAR_IDS.includes(value) ? value : REPORT_DEFAULT_CALENDAR;
}

/**
 * The inclusive date range of a report period.
 *
 * A day is one wall date.  A week starts on `weekStartsOn` and is always seven
 * dates, even across a DST change.  A month is the calendar month of `calendar`
 * that contains `anchorISO`, so the Jalali month is used unless another
 * calendar is asked for.  `startInstantISO`/`endInstantISO` are the real
 * wall-midnight instants, so `spanMs` shows a DST day as 23 or 25 hours.
 */
export function reportRange({
  period = REPORT_DEFAULT_PERIOD, anchorISO, timeZoneId = 'UTC', weekStartsOn = 6,
  calendar = REPORT_DEFAULT_CALENDAR, calendarOptions = {}
} = {}) {
  if (!REPORT_PERIODS.includes(period)) throw new RangeError(`Unknown report period: ${period}`);
  if (!isValidISO(anchorISO)) throw new RangeError('Report anchor date is invalid');
  if (!isValidTimeZone(timeZoneId)) throw new RangeError(`Invalid time zone: ${timeZoneId}`);
  const start = normalizeWeekStart(weekStartsOn);
  const calendarId = normalizeCalendar(calendar);
  let from = anchorISO;
  let to = anchorISO;
  if (period === 'week') {
    const delta = (weekdayIndexForISO(anchorISO) - start + 7) % 7;
    from = addDaysToISO(anchorISO, -delta);
    to = addDaysToISO(from, 6);
  } else if (period === 'month') {
    const system = getCalendarSystem(calendarId, calendarOptions);
    const { year, month } = system.fromJDN(isoToJDN(anchorISO));
    from = jdnToISO(system.toJDN(year, month, 1));
    to = jdnToISO(system.toJDN(year, month, system.daysInMonth(year, month)));
  }
  const startInstant = wallTimeToInstant(from, '00:00', timeZoneId).instant;
  const endInstant = wallTimeToInstant(addDaysToISO(to, 1), '00:00', timeZoneId).instant;
  return {
    period,
    from,
    to,
    days: daysBetweenISO(from, to) + 1,
    timeZoneId,
    weekStartsOn: start,
    calendar: calendarId,
    startInstantISO: startInstant.toISOString(),
    endInstantISO: endInstant.toISOString(),
    spanMs: endInstant.getTime() - startInstant.getTime()
  };
}

function inRange(dateISO, range) {
  return Boolean(dateISO) && compareISO(dateISO, range.from) >= 0 && compareISO(dateISO, range.to) <= 0;
}

function clipDrill(items) {
  const total = items.length;
  return {
    drill: total > REPORT_DRILL_MAX ? items.slice(0, REPORT_DRILL_MAX) : items,
    drillTotal: total,
    drillTruncated: total > REPORT_DRILL_MAX
  };
}

function metricState({ available, kind, value, sampleSize }) {
  if (!available) return 'no-data';
  if (kind === 'rate') {
    if (sampleSize === 0) return 'no-data';
    return sampleSize < REPORT_LOW_SAMPLE ? 'low-sample' : 'ok';
  }
  return value === 0 ? 'empty' : 'ok';
}

function baseMetric(id, { available, kind = 'count', value = 0, sampleSize = 0, drill = [] }) {
  const definition = REPORT_METRIC_DEFINITIONS[id];
  const clipped = clipDrill(drill);
  return {
    id,
    group: definition.group,
    source: definition.source,
    scope: definition.scope,
    unit: definition.unit,
    labelKey: definition.labelKey,
    definitionKey: definition.definitionKey,
    available,
    reason: available ? null : 'no-source',
    value: available ? value : null,
    sampleSize: available ? sampleSize : 0,
    state: metricState({ available, kind, value, sampleSize }),
    ...clipped
  };
}

function rateMetric(id, { available, numerator, denominator, unknown, drill }) {
  const base = baseMetric(id, {
    available, kind: 'rate', value: denominator > 0 ? numerator / denominator : 0,
    sampleSize: denominator, drill
  });
  return {
    ...base,
    numerator: available ? numerator : null,
    denominator: available ? denominator : null,
    unknown: available ? unknown : null,
    value: available && denominator > 0 ? numerator / denominator : null,
    percent: available && denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : null
  };
}

function eventDrill(event, occurrence, minutes) {
  return {
    kind: 'event',
    id: event.id,
    date: occurrence.date,
    time: occurrence.allDay ? null : occurrence.time,
    allDay: Boolean(occurrence.allDay),
    title: text(event.title),
    minutes
  };
}

function occurrenceMinutes(occurrence, timeZoneId) {
  if (occurrence.allDay || !occurrence.time) return null;
  const start = wallTimeToInstant(occurrence.date, occurrence.time, timeZoneId).instant;
  const endDate = occurrence.endDate || occurrence.date;
  const endTime = occurrence.endTime || occurrence.time;
  const end = wallTimeToInstant(endDate, endTime, timeZoneId).instant;
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
}

function unavailableEventMetrics() {
  return {
    events: baseMetric('events', { available: false }),
    eventMinutes: baseMetric('eventMinutes', { available: false }),
    busyDays: baseMetric('busyDays', { available: false })
  };
}

/**
 * Expands the occurrences of `events[from, to)` into `occurrences`.
 *
 * The expansion is the one part of the report that is not a table lookup, so it
 * is the part `prepareReport` slices: the range is an index range and the result
 * is appended, which is why a sliced scan and a whole scan produce the same list.
 */
function collectEventOccurrences(events, from, to, range, timeZoneId, occurrences) {
  for (let index = from; index < to; index += 1) {
    const event = events[index];
    if (!isObject(event) || !event.id || !event.start?.date) continue;
    // A cancelled event is not on the plan, so it is not counted and cannot be
    // drilled into as a planned item; a soft-deleted one is not on the plan
    // either, because the user removed it.
    if (event.status === 'cancelled' || isRecordDeleted(event)) continue;
    let list = [];
    try {
      list = expandOccurrences(event, range.from, range.to, { maxOccurrences: 1000 });
    } catch {
      continue;
    }
    for (const occurrence of list) {
      if (!inRange(occurrence.date, range)) continue;
      occurrences.push({ event, occurrence, minutes: occurrenceMinutes(occurrence, timeZoneId) });
    }
  }
  return occurrences;
}

/** The three event metrics of one already-expanded occurrence list. */
export function eventMetricsFromOccurrences(occurrences, range) {
  occurrences.sort((a, b) => compareISO(a.occurrence.date, b.occurrence.date)
    || String(a.occurrence.time || '').localeCompare(String(b.occurrence.time || ''))
    || String(a.event.title || '').localeCompare(String(b.event.title || '')));

  const timed = occurrences.filter((item) => item.minutes != null);
  const totalMinutes = timed.reduce((sum, item) => sum + item.minutes, 0);

  // One representative occurrence per busy day keeps the drill a list of real
  // records instead of an invented "day" row.
  const seenDays = new Set();
  const busyDrill = [];
  for (const item of occurrences) {
    if (seenDays.has(item.occurrence.date)) continue;
    seenDays.add(item.occurrence.date);
    busyDrill.push(eventDrill(item.event, item.occurrence, item.minutes));
  }

  return {
    events: baseMetric('events', {
      available: true, value: occurrences.length, sampleSize: occurrences.length,
      drill: occurrences.map((item) => eventDrill(item.event, item.occurrence, item.minutes))
    }),
    eventMinutes: baseMetric('eventMinutes', {
      available: true, value: totalMinutes, sampleSize: timed.length,
      drill: timed.map((item) => eventDrill(item.event, item.occurrence, item.minutes))
    }),
    busyDays: baseMetric('busyDays', {
      available: true, value: busyDrill.length, sampleSize: busyDrill.length, drill: busyDrill
    })
  };
}

/** The event metrics of a whole list in one pass. */
export function eventMetrics(events, range, timeZoneId) {
  if (!Array.isArray(events)) return unavailableEventMetrics();
  return eventMetricsFromOccurrences(collectEventOccurrences(events, 0, events.length, range, timeZoneId, []), range);
}

function taskDrill(task, extra = {}) {
  return {
    kind: 'task',
    id: task.id,
    date: task.dueDate && isValidISO(task.dueDate) ? task.dueDate : null,
    title: text(task.title),
    ...extra
  };
}

function taskMetrics(tasks, range, todayISO) {
  const available = Array.isArray(tasks);
  if (!available) {
    return {
      tasksCompleted: baseMetric('tasksCompleted', { available: false }),
      taskCompletionRate: rateMetric('taskCompletionRate', {
        available: false, numerator: 0, denominator: 0, unknown: 0, drill: []
      }),
      tasksOpen: baseMetric('tasksOpen', { available: false }),
      tasksOverdue: baseMetric('tasksOverdue', { available: false })
    };
  }
  const completed = [];
  const open = [];
  const overdue = [];
  const dueInRange = [];
  let doneDueInRange = 0;

  for (const task of tasks) {
    if (!isObject(task) || !task.id || isRecordDeleted(task)) continue;
    const status = taskStatus(task);
    const dueDate = task.dueDate && isValidISO(task.dueDate) ? task.dueDate : null;
    if (status === 'done') {
      const completedDay = reportDayFor(task.completedAt, range.timeZoneId);
      if (completedDay && inRange(completedDay, range)) {
        completed.push({ task, day: completedDay });
      }
    }
    if (isTaskOpen(task)) {
      open.push(task);
      if (dueDate && compareISO(dueDate, todayISO) < 0) overdue.push(task);
    }
    if (dueDate && inRange(dueDate, range) && status !== 'cancelled') {
      dueInRange.push({ task, done: status === 'done' });
      if (status === 'done') doneDueInRange += 1;
    }
  }
  completed.sort((a, b) => Date.parse(b.task.completedAt) - Date.parse(a.task.completedAt)
    || String(a.task.title).localeCompare(String(b.task.title)));
  overdue.sort((a, b) => compareISO(a.dueDate, b.dueDate)
    || String(a.title).localeCompare(String(b.title)));
  open.sort((a, b) => String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31'))
    || String(a.title).localeCompare(String(b.title)));
  dueInRange.sort((a, b) => compareISO(a.task.dueDate, b.task.dueDate)
    || String(a.task.title).localeCompare(String(b.task.title)));

  return {
    tasksCompleted: baseMetric('tasksCompleted', {
      available: true, value: completed.length, sampleSize: completed.length,
      drill: completed.map(({ task, day }) => taskDrill(task, { completedAt: task.completedAt, completedDay: day }))
    }),
    taskCompletionRate: rateMetric('taskCompletionRate', {
      available: true,
      numerator: doneDueInRange,
      denominator: dueInRange.length,
      unknown: 0,
      drill: dueInRange.map(({ task, done }) => taskDrill(task, { done }))
    }),
    tasksOpen: baseMetric('tasksOpen', {
      available: true, value: open.length, sampleSize: open.length,
      drill: open.map((task) => taskDrill(task, { status: taskStatus(task) }))
    }),
    tasksOverdue: baseMetric('tasksOverdue', {
      available: true, value: overdue.length, sampleSize: overdue.length,
      drill: overdue.map((task) => taskDrill(task, { status: taskStatus(task) }))
    })
  };
}

function focusDrill(session, { day, startClock, elapsedMs, live }) {
  return {
    kind: 'focus',
    id: session.id,
    date: day,
    time: startClock || null,
    title: '',
    elapsedMs,
    live
  };
}

function focusMetrics(focus, range, nowMs) {
  const available = isObject(focus) && Array.isArray(focus.sessions);
  if (!available) {
    return {
      focusSessions: baseMetric('focusSessions', { available: false }),
      focusMinutes: baseMetric('focusMinutes', { available: false })
    };
  }
  const sessions = [];
  for (const session of focus.sessions) {
    if (!isObject(session) || !session.id) continue;
    const day = reportDayFor(session.startedAt, range.timeZoneId);
    if (!day || !inRange(day, range)) continue;
    const elapsedMs = Number.isFinite(session.elapsedMs) ? Math.max(0, Math.round(session.elapsedMs)) : 0;
    sessions.push({ session, day, elapsedMs, live: false });
  }
  const active = focus.active;
  if (isObject(active) && active.id) {
    const day = reportDayFor(active.startedAt, range.timeZoneId);
    if (day && inRange(day, range)) {
      sessions.push({
        session: active,
        day,
        elapsedMs: Math.max(0, Math.round(focusElapsedMs(active, nowMs))),
        live: true
      });
    }
  }
  sessions.sort((a, b) => Date.parse(b.session.startedAt) - Date.parse(a.session.startedAt));
  const totalMs = sessions.reduce((sum, item) => sum + item.elapsedMs, 0);
  const minutes = Math.round(totalMs / 60000);
  const drill = sessions.map((item) => focusDrill(item.session, {
    day: item.day,
    startClock: wallParts(new Date(item.session.startedAt), range.timeZoneId).time,
    elapsedMs: item.elapsedMs,
    live: item.live
  }));

  return {
    focusSessions: baseMetric('focusSessions', {
      available: true, value: sessions.length, sampleSize: sessions.length, drill
    }),
    focusMinutes: baseMetric('focusMinutes', {
      available: true, value: minutes, sampleSize: sessions.length, drill
    })
  };
}

function tradeDrill(entry) {
  return {
    kind: 'trade',
    id: entry.id,
    date: entry.date,
    title: '',
    state: entry.state,
    adherence: entry.postTrade?.adherence ?? null
  };
}

function tradeMetrics(trades, range) {
  const available = Array.isArray(trades);
  if (!available) {
    return {
      tradePlans: baseMetric('tradePlans', { available: false }),
      tradeApproved: baseMetric('tradeApproved', { available: false }),
      tradeAdherence: rateMetric('tradeAdherence', {
        available: false, numerator: 0, denominator: 0, unknown: 0, drill: []
      })
    };
  }
  const decided = [];
  const approved = [];
  const adherenceKnown = [];
  let full = 0;
  for (const entry of trades) {
    if (!isObject(entry) || !entry.id || isRecordDeleted(entry)) continue;
    if (!isValidISO(entry.date) || !inRange(entry.date, range)) continue;
    if (entry.state === 'approved') {
      approved.push(entry);
      const adherence = entry.postTrade?.adherence;
      if (TRADE_ADHERENCE_LEVELS.includes(adherence)) {
        adherenceKnown.push(entry);
        if (adherence === 'full') full += 1;
      }
    }
    if (entry.state === 'approved' || entry.state === 'skipped') decided.push(entry);
  }
  decided.sort((a, b) => compareISO(b.date, a.date) || String(a.id).localeCompare(String(b.id)));
  approved.sort((a, b) => compareISO(b.date, a.date) || String(a.id).localeCompare(String(b.id)));
  adherenceKnown.sort((a, b) => compareISO(b.date, a.date) || String(a.id).localeCompare(String(b.id)));

  return {
    tradePlans: baseMetric('tradePlans', {
      available: true, value: decided.length, sampleSize: decided.length,
      drill: decided.map(tradeDrill)
    }),
    tradeApproved: baseMetric('tradeApproved', {
      available: true, value: approved.length, sampleSize: approved.length,
      drill: approved.map(tradeDrill)
    }),
    tradeAdherence: rateMetric('tradeAdherence', {
      available: true,
      numerator: full,
      denominator: adherenceKnown.length,
      unknown: approved.length - adherenceKnown.length,
      drill: adherenceKnown.map(tradeDrill)
    })
  };
}

/**
 * The metric builders, one per source group, in the order `buildPersonalReport`
 * merges them.  A group is the smallest unit that is sliced: a finer split
 * would rescan the same occurrences for each of its metrics.
 */
export const REPORT_METRIC_STEP_IDS = Object.freeze(['events', 'tasks', 'focus', 'trades']);

/**
 * Events per occurrence-expansion step.  The expansion is the one report task
 * that costs real time per record, so it is sliced by index range; 100 events
 * stays inside the 8 ms budget measured in `docs/PERFORMANCE_FA.md`.
 */
export const REPORT_EVENT_SLICE = 100;

/**
 * Everything `buildPersonalReport` needs before the first metric is counted:
 * the resolved range, the reference-zone day and the list of metric steps.
 * Exported so the page can run the same steps between slices (ADR-018) without
 * a second implementation of the range or of the metric order.
 */
export function prepareReport({
  period = REPORT_DEFAULT_PERIOD, anchorISO, now = new Date(), timeZoneId = 'UTC',
  weekStartsOn = 6, calendar = REPORT_DEFAULT_CALENDAR, calendarOptions = {},
  events, tasks, focus, trades
} = {}) {
  const instant = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(instant.getTime())) throw new RangeError('Invalid now');
  const range = reportRange({ period, anchorISO, timeZoneId, weekStartsOn, calendar, calendarOptions });
  const todayISO = wallParts(instant, timeZoneId).date;
  const nowMs = instant.getTime();
  const builders = {
    tasks: () => taskMetrics(tasks, range, todayISO),
    focus: () => focusMetrics(focus, range, nowMs),
    trades: () => tradeMetrics(trades, range)
  };
  return {
    period,
    anchor: anchorISO,
    todayISO,
    range,
    timeZoneId,
    weekStartsOn: range.weekStartsOn,
    calendar: range.calendar,
    steps: [
      ...eventSteps(events, range, timeZoneId),
      ...['tasks', 'focus', 'trades'].map((id) => ({ id, build: builders[id] }))
    ]
  };
}

/**
 * The event metrics as one step per 100 events plus one step that sorts and
 * counts.  A single step per group left the whole expansion (the slowest part)
 * indivisible; splitting the scan keeps every step inside the budget and the
 * metric identical, because the pieces append to the same list.
 */
function eventSteps(events, range, timeZoneId) {
  if (!Array.isArray(events)) {
    return [{ id: 'events', build: () => unavailableEventMetrics() }];
  }
  const occurrences = [];
  const steps = [];
  for (let start = 0; start < events.length; start += REPORT_EVENT_SLICE) {
    const end = Math.min(events.length, start + REPORT_EVENT_SLICE);
    steps.push({
      id: 'events',
      build: () => {
        collectEventOccurrences(events, start, end, range, timeZoneId, occurrences);
      }
    });
  }
  steps.push({ id: 'events', build: () => eventMetricsFromOccurrences(occurrences, range) });
  return steps;
}

/** Adds the period range to every metric and assembles the page model. */
export function finishReport(prepared, metrics) {
  for (const id of REPORT_METRIC_IDS) {
    if (metrics[id]) metrics[id].range = metrics[id].scope === 'period'
      ? { from: prepared.range.from, to: prepared.range.to }
      : null;
  }

  const groups = {};
  for (const group of REPORT_GROUPS) {
    groups[group] = REPORT_METRIC_IDS.filter((id) => REPORT_METRIC_DEFINITIONS[id].group === group);
  }

  return {
    period: prepared.period,
    anchor: prepared.anchor,
    todayISO: prepared.todayISO,
    range: prepared.range,
    timeZoneId: prepared.timeZoneId,
    weekStartsOn: prepared.weekStartsOn,
    calendar: prepared.calendar,
    metrics,
    groups,
    definitions: REPORT_METRIC_DEFINITIONS,
    limitations: [...REPORT_LIMITATIONS]
  };
}

/**
 * Builds the personal report for one period.
 *
 * `events`, `tasks`, `focus` and `trades` are the persisted sources.  A source
 * that is not supplied (or has the wrong shape) makes its metrics
 * `available: false` instead of a zero that would read as "nothing happened".
 */
export function buildPersonalReport(options = {}) {
  const prepared = prepareReport(options);
  const metrics = {};
  for (const step of prepared.steps) Object.assign(metrics, step.build());
  return finishReport(prepared, metrics);
}
