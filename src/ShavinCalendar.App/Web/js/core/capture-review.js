// Confirmation model for a parsed capture (P4-04 / CAP-04).
//
// The natural-language parser (P4-03) only proposes candidates (ADR-007).  This
// module turns one parse result into the editable review the user confirms: the
// fields that will be written, the readings of an ambiguous extraction, and the
// validation that has to pass first.  It is pure: no DOM, no document write, no
// network, and it never fills a field the parser or the user did not supply — an
// ambiguous reading stays empty until someone chooses one.
import { isValidISO } from './civil.js';
import { isValidTimeZone } from './timezone.js';
import { isTime } from './model.js';
import { REMINDER_MAX_MINUTES } from './natural-time.js';

export const REVIEW_KINDS = Object.freeze(['event', 'task']);
/** Default duration of a confirmed timed event, in minutes. */
export const REVIEW_EVENT_MINUTES = 60;

/** Review-level error codes.  The UI maps them to localized text. */
export const REVIEW_ERRORS = Object.freeze({
  title: 'title-required',
  kind: 'kind-invalid',
  dateRequired: 'date-required',
  dateUnresolved: 'date-unresolved',
  dateInvalid: 'date-invalid',
  timeRequired: 'time-required',
  timeUnresolved: 'time-unresolved',
  timeInvalid: 'time-invalid',
  timeZone: 'time-zone-invalid',
  reminder: 'reminder-out-of-range'
});

export const REVIEW_ERROR_KEYS = Object.freeze({
  'title-required': 'captureErrorTitle',
  'kind-invalid': 'captureErrorKind',
  'date-required': 'captureErrorDate',
  'date-unresolved': 'captureErrorDateAmbiguous',
  'date-invalid': 'captureErrorDate',
  'time-required': 'captureErrorTime',
  'time-unresolved': 'captureErrorTimeAmbiguous',
  'time-invalid': 'captureErrorTime',
  'time-zone-invalid': 'invalidTimeZone',
  'reminder-out-of-range': 'captureErrorReminder'
});

/** Parser issue codes that are shown above the fields, so nothing is silent. */
export const CAPTURE_ISSUE_KEYS = Object.freeze({
  'date-ambiguous': 'captureIssueDateAmbiguous',
  'time-ambiguous': 'captureIssueTimeAmbiguous',
  'no-date-or-time': 'captureIssueNoDate',
  'date-missing': 'captureIssueDateMissing',
  'all-day-candidate': 'captureIssueAllDay',
  'reminder-needs-time': 'captureIssueReminderNeedsTime',
  'dst-gap': 'captureIssueDstGap',
  'dst-overlap': 'captureIssueDstOverlap',
  'invalid-time': 'captureIssueInvalidTime',
  'reminder-out-of-range': 'captureIssueReminderRange',
  'parse-failed': 'captureIssueParseFailed'
});

/** Candidate reason codes offered next to an ambiguous reading. */
export const CANDIDATE_REASON_KEYS = Object.freeze({
  'weekday-upcoming': 'upcoming',
  'weekday-past': 'past',
  'weekday-this-week': 'captureThisWeek',
  'week-unspecified-day': 'captureWithinWeek',
  'previous-week-unspecified-day': 'capturePreviousWeek',
  'meridiem-missing-am': 'captureBeforeNoon',
  'meridiem-missing-pm': 'captureAfterNoon',
  'midnight-or-noon': 'captureMidnightOrNoon'
});

function candidateList(extraction) {
  if (!extraction || !Array.isArray(extraction.candidates)) return [];
  return extraction.candidates
    .filter((item) => item && typeof item.value === 'string' && item.value)
    .map((item) => ({
      value: item.value,
      reason: typeof item.reason === 'string' ? item.reason : '',
      confidence: Number.isFinite(item.confidence) ? item.confidence : null
    }));
}

export function normalizeReviewKind(value) {
  return REVIEW_KINDS.includes(value) ? value : null;
}

/** A structured capture defaults to an event; a bare note-shaped one to a task. */
export function defaultReviewKind(parsed) {
  return parsed?.hasStructure ? 'event' : 'task';
}

/**
 * Builds the review state from one parse result.
 *
 * A missing or failed parse is a valid input: the review then only carries the
 * raw text, and every field starts empty instead of inventing a date.
 *
 * @param {object|null} parsed result of `parsePersianText`
 * @param {{ rawText?: string, timeZoneId?: string, kind?: string, parseFailed?: boolean }} [options]
 */
export function buildCaptureReview(parsed, options = {}) {
  const rawText = String(options.rawText ?? parsed?.input ?? '');
  const date = parsed?.date || null;
  const time = parsed?.time || null;
  const reminder = parsed?.reminder || null;
  const issues = Array.isArray(parsed?.issues)
    ? parsed.issues.filter((issue) => typeof issue === 'string')
    : [];
  if (options.parseFailed && !issues.includes('parse-failed')) issues.push('parse-failed');
  return {
    rawText,
    title: typeof parsed?.title?.value === 'string' ? parsed.title.value : '',
    kind: normalizeReviewKind(options.kind) || defaultReviewKind(parsed),
    date: typeof date?.value === 'string' ? date.value : '',
    time: typeof time?.value === 'string' ? time.value : '',
    // No time extraction at all means the whole day is the honest default; an
    // ambiguous time keeps `allDay` false so the user has to decide.
    allDay: !time,
    timeZoneId: parsed?.reference?.timeZone || options.timeZoneId || '',
    reminderMinutes: Number.isFinite(reminder?.minutesBefore) ? reminder.minutesBefore : null,
    dateCandidates: candidateList(date),
    timeCandidates: candidateList(time),
    dateAmbiguous: Boolean(date?.ambiguous),
    timeAmbiguous: Boolean(time?.ambiguous),
    issues
  };
}

/**
 * Validates the review as it will be written.  An ambiguous date or time is an
 * error while the field is empty, so a reading is never picked for the user.
 * A task may stay without a due date; a timed event needs one.
 *
 * @returns {{ ok: boolean, errors: Array<{ field: string, code: string }> }}
 */
export function validateCaptureReview(review) {
  const errors = [];
  const add = (field, code) => errors.push({ field, code });
  if (!review || typeof review !== 'object') {
    return { ok: false, errors: [{ field: 'review', code: REVIEW_ERRORS.kind }] };
  }

  if (!String(review.title ?? '').trim()) add('title', REVIEW_ERRORS.title);
  if (!REVIEW_KINDS.includes(review.kind)) add('kind', REVIEW_ERRORS.kind);
  if (!isValidTimeZone(review.timeZoneId)) add('timeZoneId', REVIEW_ERRORS.timeZone);

  const date = String(review.date ?? '');
  if (date) {
    if (!isValidISO(date)) add('date', REVIEW_ERRORS.dateInvalid);
  } else if (review.dateAmbiguous) {
    add('date', REVIEW_ERRORS.dateUnresolved);
  } else if (review.kind === 'event') {
    add('date', REVIEW_ERRORS.dateRequired);
  }

  if (!review.allDay) {
    const time = String(review.time ?? '');
    if (time) {
      if (!isTime(time)) add('time', REVIEW_ERRORS.timeInvalid);
    } else if (review.timeAmbiguous) {
      add('time', REVIEW_ERRORS.timeUnresolved);
    } else {
      add('time', REVIEW_ERRORS.timeRequired);
    }
  }

  const reminder = review.reminderMinutes;
  if (reminder !== null && reminder !== undefined) {
    if (!Number.isFinite(reminder) || reminder < 0 || reminder > REMINDER_MAX_MINUTES) {
      add('reminderMinutes', REVIEW_ERRORS.reminder);
    }
  }

  return { ok: errors.length === 0, errors };
}

function assertConfirmed(review) {
  const { ok, errors } = validateCaptureReview(review);
  if (!ok) {
    throw new RangeError(`Capture review is not confirmed: ${errors.map((error) => error.code).join(', ')}`);
  }
}

/** Input for `normalizeEvent`, only for a review the user confirmed. */
export function captureReviewEventInput(review) {
  assertConfirmed(review);
  const allDay = Boolean(review.allDay);
  const reminder = Number.isFinite(review.reminderMinutes) ? Math.round(review.reminderMinutes) : null;
  return {
    title: String(review.title).trim(),
    allDay,
    start: { date: review.date, time: allDay ? null : review.time, tz: review.timeZoneId },
    timeZoneId: review.timeZoneId,
    durationMinutes: allDay ? 1440 : REVIEW_EVENT_MINUTES,
    reminders: reminder === null ? [] : [{ minutesBefore: reminder }]
  };
}

/** Input for `normalizeTask`, only for a review the user confirmed. */
export function captureReviewTaskInput(review) {
  assertConfirmed(review);
  const dueDate = review.date || null;
  return {
    title: String(review.title).trim(),
    dueDate,
    dueTime: review.allDay || !dueDate ? null : review.time,
    reminderMinutes: Number.isFinite(review.reminderMinutes) ? Math.round(review.reminderMinutes) : null
  };
}
