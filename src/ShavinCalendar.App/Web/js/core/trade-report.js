// Trade behaviour and adherence report (P6-05 / TRD-05).  A pure aggregation
// over the trade records the user already wrote (P6-02 … P6-04): it reads the
// shared document, counts what is there and returns numbers with their own
// definition.  It is not a second store (ADR-002), it writes nothing, and it
// carries no financial interpretation: no price, no forecast, no score and no
// "best time" (ADR-010).
//
// Two rules shape every number here:
//   1. The denominator is named.  A rate is only shown with the exact
//      population it was measured on, and a population of zero is reported as
//      "no data" instead of a 0 % that would read as a real measurement.
//   2. A missing fact stays missing.  A trade whose adherence the user did not
//      record is counted as `unknown` and is never folded into the denominator
//      or into the numerator; an unreviewed rule is `unreviewed`, never
//      "followed".
//
// The report is local and offline: it takes the records it is given, imports
// no network, DOM or storage module, and never copies the free text of a plan
// (setup, rationale, invalidation, exit reason, lessons) into its output — only
// the rule text, because that is how a rule is recognised on the page.
import { addDaysToISO, compareISO, isValidISO } from './civil.js';
import { isValidTimeZone, wallParts, weekdayIndexForISO } from './timezone.js';
import {
  TRADE_ADHERENCE_LEVELS, TRADE_OUTCOMES, TRADE_PNL_UNITS, evaluateTradeRules
} from './trade-journal.js';
import { sessionLabel } from './trading-sessions.js';
import { isRecordDeleted } from './record-lifecycle.js';

/** Report periods are session view state, never a preference. */
export const TRADE_REPORT_PERIODS = Object.freeze(['all', '30d', '90d', '365d']);
export const TRADE_REPORT_PERIOD_DAYS = Object.freeze({ '30d': 30, '90d': 90, '365d': 365 });
export const TRADE_REPORT_DEFAULT_PERIOD = 'all';

/** Below this denominator a rate is shown with a "small sample" flag. */
export const TRADE_REPORT_LOW_SAMPLE = 5;
/** A pattern is "repeated" once it occurs at least this many times. */
export const TRADE_REPORT_REPEAT_MIN = 2;
/** Bucket key for a record whose plan names no trading session. */
export const TRADE_REPORT_UNSPECIFIED_SESSION = 'unspecified';

export const TRADE_REPORT_RATE_STATES = Object.freeze(['ok', 'low-sample', 'no-data']);
export const TRADE_REPORT_METRIC_KEYS = Object.freeze(['adherence', 'offPlan', 'ruleAdherence']);

/**
 * Every metric states its own numerator and denominator in the UI.  The keys
 * live here so the page and the docs cannot drift apart.
 */
export const TRADE_REPORT_DEFINITIONS = Object.freeze({
  adherence: Object.freeze({
    numerator: 'tradeReportDefAdherenceNum',
    denominator: 'tradeReportDefAdherenceDen'
  }),
  offPlan: Object.freeze({
    numerator: 'tradeReportDefOffPlanNum',
    denominator: 'tradeReportDefOffPlanDen'
  }),
  ruleAdherence: Object.freeze({
    numerator: 'tradeReportDefRuleNum',
    denominator: 'tradeReportDefRuleDen'
  }),
  weekday: Object.freeze({
    numerator: 'tradeReportDefWeekdayNum',
    denominator: 'tradeReportDefWeekdayDen'
  }),
  session: Object.freeze({
    numerator: 'tradeReportDefSessionNum',
    denominator: 'tradeReportDefSessionDen'
  }),
  rulePattern: Object.freeze({
    numerator: 'tradeReportDefRulePatternNum',
    denominator: 'tradeReportDefRulePatternDen'
  })
});

/**
 * The report says out loud what it cannot know.  Each code is rendered on the
 * page, so a reader never has to guess what a number covers.
 */
export const TRADE_REPORT_LIMITATION_KEYS = Object.freeze({
  'plan-date-only': 'tradeReportLimitPlanDate',
  'no-execution-clock': 'tradeReportLimitNoClock',
  'skipped-is-not-a-trade': 'tradeReportLimitSkipped',
  'off-plan-needs-a-plan': 'tradeReportLimitOffPlan',
  'pnl-not-summed': 'tradeReportLimitPnl',
  'no-recommendation': 'tradeReportLimitNoAdvice'
});

const TRADE_REPORT_LIMITATIONS = Object.freeze(Object.keys(TRADE_REPORT_LIMITATION_KEYS));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function normalizeWeekStart(value) {
  const index = Number.isInteger(value) ? value : Number(value);
  return Number.isInteger(index) && index >= 0 && index <= 6 ? index : 6;
}

/** Inclusive plan-date window; `all` has no boundary at all. */
function periodRange(period, todayISO) {
  const days = TRADE_REPORT_PERIOD_DAYS[period] || null;
  if (!days) return { from: null, to: null, days: null };
  return { from: addDaysToISO(todayISO, -(days - 1)), to: todayISO, days };
}

function withinRange(dateISO, range) {
  if (range.from && compareISO(dateISO, range.from) < 0) return false;
  if (range.to && compareISO(dateISO, range.to) > 0) return false;
  return true;
}

function share(count, denominator) {
  return denominator > 0 ? Math.round((count / denominator) * 1000) / 1000 : null;
}

/**
 * One rate: the two populations it is built from, its sample size, its state
 * and how many records could not be classified.  `value` is `null` when the
 * denominator is empty, so nothing can render it as "0 %".
 */
function rate(numerator, denominator, unknown) {
  const value = denominator > 0 ? numerator / denominator : null;
  return {
    numerator,
    denominator,
    sampleSize: denominator,
    value,
    percent: value === null ? null : Math.round(value * 1000) / 10,
    state: denominator === 0 ? 'no-data' : denominator < TRADE_REPORT_LOW_SAMPLE ? 'low-sample' : 'ok',
    unknown
  };
}

function emptyCounts(keys) {
  const out = {};
  for (const key of keys) out[key] = 0;
  return out;
}

function ruleRows(approved) {
  const rows = new Map();
  for (const entry of approved) {
    const evaluation = evaluateTradeRules(entry);
    if (!evaluation.counts.total) continue;
    for (const item of evaluation.items) {
      let row = rows.get(item.ruleId);
      if (!row) {
        row = {
          ruleId: item.ruleId,
          text: '',
          records: 0,
          followed: 0,
          violated: 0,
          notCompleted: 0,
          unreviewed: 0
        };
        rows.set(item.ruleId, row);
      }
      row.records += 1;
      if (item.text) row.text = item.text;
      if (item.status === 'followed') row.followed += 1;
      else if (item.status === 'violated') row.violated += 1;
      else if (item.status === 'not-completed') row.notCompleted += 1;
      else row.unreviewed += 1;
    }
  }
  const list = [...rows.values()].map((row) => {
    const reviewed = row.followed + row.violated + row.notCompleted;
    return {
      ...row,
      reviewed,
      violationShare: share(row.violated, reviewed),
      repeated: row.violated >= TRADE_REPORT_REPEAT_MIN
    };
  });
  list.sort((a, b) => b.violated - a.violated
    || b.reviewed - a.reviewed
    || String(a.ruleId).localeCompare(String(b.ruleId)));
  return list;
}

/**
 * Builds the local trade report.
 *
 * `trades` is the persisted trade list, `sessions` is `preferences.tradingSessions`
 * (only used to label a session bucket), `now` fixes the reference day for a
 * relative period, and `period` is one of `TRADE_REPORT_PERIODS`.  The period
 * filters on each record's own plan date (`date`), which is a wall date and
 * needs no zone conversion.
 */
export function buildTradeReport({
  trades, sessions = [], period = TRADE_REPORT_DEFAULT_PERIOD,
  now = new Date(), timeZoneId = 'UTC', weekStartsOn = 6
} = {}) {
  if (!TRADE_REPORT_PERIODS.includes(period)) throw new RangeError(`Unknown trade report period: ${period}`);
  if (!isValidTimeZone(timeZoneId)) throw new RangeError(`Invalid time zone: ${timeZoneId}`);
  const instant = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(instant.getTime())) throw new RangeError('Invalid now');

  const todayISO = wallParts(instant, timeZoneId).date;
  const range = periodRange(period, todayISO);
  const weekStart = normalizeWeekStart(weekStartsOn);
  // A soft-deleted plan is not part of any measured behaviour; it stays in the
  // document so Undo and the export still see it.
  const list = (Array.isArray(trades) ? trades : []).filter(isObject).filter((entry) => !isRecordDeleted(entry));
  const inRange = [];
  let invalidDate = 0;
  for (const entry of list) {
    if (!isValidISO(entry.date)) {
      invalidDate += 1;
      continue;
    }
    if (withinRange(entry.date, range)) inRange.push(entry);
  }

  const approved = inRange.filter((entry) => entry.state === 'approved');
  const skipped = inRange.filter((entry) => entry.state === 'skipped');
  const draft = inRange.filter((entry) => entry.state === 'draft');
  const decided = [...approved, ...skipped];
  const withOutcome = approved.filter((entry) => isObject(entry.postTrade));
  const adherenceKnown = approved.filter((entry) => TRADE_ADHERENCE_LEVELS.includes(entry.postTrade?.adherence));

  const adherenceBreakdown = emptyCounts(TRADE_ADHERENCE_LEVELS);
  for (const entry of adherenceKnown) adherenceBreakdown[entry.postTrade.adherence] += 1;

  const adherenceUnknown = approved.length - adherenceKnown.length;
  const rates = {
    adherence: rate(adherenceBreakdown.full, adherenceKnown.length, adherenceUnknown),
    offPlan: rate(adherenceBreakdown.none, adherenceKnown.length, adherenceUnknown),
    ruleAdherence: rate(0, 0, 0)
  };

  const rules = ruleRows(approved);
  const ruleTotals = rules.reduce((sum, row) => ({
    followed: sum.followed + row.followed,
    violated: sum.violated + row.violated,
    notCompleted: sum.notCompleted + row.notCompleted,
    unreviewed: sum.unreviewed + row.unreviewed,
    reviewed: sum.reviewed + row.reviewed
  }), { followed: 0, violated: 0, notCompleted: 0, unreviewed: 0, reviewed: 0 });
  rates.ruleAdherence = rate(ruleTotals.followed, ruleTotals.reviewed, ruleTotals.unreviewed);

  const outcomes = { ...emptyCounts(TRADE_OUTCOMES), notRecorded: 0, recorded: 0 };
  const pnlUnits = { ...emptyCounts(TRADE_PNL_UNITS), none: 0 };
  for (const entry of approved) {
    const outcome = entry.postTrade?.outcome;
    if (TRADE_OUTCOMES.includes(outcome)) {
      outcomes[outcome] += 1;
      outcomes.recorded += 1;
    } else {
      outcomes.notRecorded += 1;
    }
    const pnl = entry.postTrade?.pnl;
    if (typeof pnl?.value === 'number' && TRADE_PNL_UNITS.includes(pnl.unit)) pnlUnits[pnl.unit] += 1;
    else pnlUnits.none += 1;
  }

  const sessionLabels = new Map();
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!isObject(session) || typeof session.id !== 'string' || !session.id) continue;
    sessionLabels.set(session.id, sessionLabel(session));
  }

  const weekdayBuckets = Array.from({ length: 7 }, (_, weekday) => ({
    weekday, count: 0, approved: 0, skipped: 0
  }));
  const sessionBuckets = new Map();
  for (const entry of decided) {
    const bucket = weekdayBuckets[weekdayIndexForISO(entry.date)];
    bucket.count += 1;
    bucket[entry.state] += 1;
    const key = typeof entry.sessionId === 'string' && entry.sessionId
      ? entry.sessionId
      : TRADE_REPORT_UNSPECIFIED_SESSION;
    let session = sessionBuckets.get(key);
    if (!session) {
      session = {
        sessionId: key,
        label: sessionLabels.get(key) || null,
        known: sessionLabels.has(key),
        count: 0,
        approved: 0,
        skipped: 0
      };
      sessionBuckets.set(key, session);
    }
    session.count += 1;
    session[entry.state] += 1;
  }

  const weekday = weekdayBuckets
    .map((bucket) => ({ ...bucket, share: share(bucket.count, decided.length) }))
    .sort((a, b) => ((a.weekday - weekStart + 7) % 7) - ((b.weekday - weekStart + 7) % 7));
  const session = [...sessionBuckets.values()]
    .map((bucket) => ({ ...bucket, share: share(bucket.count, decided.length) }))
    .sort((a, b) => b.count - a.count || String(a.sessionId).localeCompare(String(b.sessionId)));

  // Off-plan repetition per session: only trades with a recorded adherence can
  // be off plan, so the denominator is that recorded subset, not every plan.
  const offPlanSessions = new Map();
  for (const entry of adherenceKnown) {
    const key = typeof entry.sessionId === 'string' && entry.sessionId
      ? entry.sessionId
      : TRADE_REPORT_UNSPECIFIED_SESSION;
    let row = offPlanSessions.get(key);
    if (!row) {
      row = {
        sessionId: key,
        label: sessionLabels.get(key) || null,
        known: sessionLabels.has(key),
        recorded: 0,
        offPlan: 0
      };
      offPlanSessions.set(key, row);
    }
    row.recorded += 1;
    if (entry.postTrade.adherence === 'none') row.offPlan += 1;
  }
  const offPlanSessionRows = [...offPlanSessions.values()]
    .map((row) => ({
      ...row,
      share: share(row.offPlan, row.recorded),
      repeated: row.offPlan >= TRADE_REPORT_REPEAT_MIN
    }))
    .sort((a, b) => b.offPlan - a.offPlan || b.recorded - a.recorded
      || String(a.sessionId).localeCompare(String(b.sessionId)));

  const repeatedWeekdays = weekday
    .filter((bucket) => bucket.count >= TRADE_REPORT_REPEAT_MIN)
    .map((bucket) => ({ ...bucket, repeated: true }));

  const sample = {
    total: list.length,
    inRange: inRange.length,
    draft: draft.length,
    approved: approved.length,
    skipped: skipped.length,
    decided: decided.length,
    withOutcome: withOutcome.length,
    withoutOutcome: approved.length - withOutcome.length,
    adherenceKnown: adherenceKnown.length,
    adherenceUnknown,
    invalidDate
  };

  return {
    period,
    range,
    todayISO,
    timeZoneId,
    weekStartsOn: weekStart,
    empty: inRange.length === 0,
    noDecided: decided.length === 0,
    sample,
    rates,
    adherenceBreakdown,
    ruleTotals,
    outcomes,
    pnlUnits,
    distributions: { weekday, session },
    patterns: {
      rules,
      offPlanSessions: offPlanSessionRows,
      repeatedWeekdays
    },
    definitions: TRADE_REPORT_DEFINITIONS,
    limitations: [...TRADE_REPORT_LIMITATIONS]
  };
}
