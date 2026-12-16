// Capture confirmation model (P4-04 / CAP-04).
//
// The review sits between the parser (which only proposes) and the write.  It
// has to show every field it will write, keep an ambiguous reading unresolved
// until the user chooses, refuse to build a payload that was not confirmed, and
// still work when the parse failed.  These tests exercise the real parser and
// the real builders; nothing is mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCaptureReview, validateCaptureReview, captureReviewEventInput, captureReviewTaskInput,
  defaultReviewKind, normalizeReviewKind, REVIEW_KINDS, REVIEW_ERRORS,
  REVIEW_ERROR_KEYS, CAPTURE_ISSUE_KEYS, CANDIDATE_REASON_KEYS, REVIEW_EVENT_MINUTES
} from '../src/ShavinCalendar.App/Web/js/core/capture-review.js';
import { parsePersianText, REMINDER_MAX_MINUTES } from '../src/ShavinCalendar.App/Web/js/core/natural-time.js';
import { normalizeEvent, normalizeTask, validateEvent, validateTask } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CORE_PATH = path.join(ROOT, 'src/ShavinCalendar.App/Web/js/core/capture-review.js');
const SOURCE = fs.readFileSync(CORE_PATH, 'utf8');

const NOW = new Date('2026-12-16T08:01:00+03:30');
const ZONE = 'Asia/Tehran';
const parse = (text) => parsePersianText(text, { now: NOW, timeZone: ZONE });
const review = (text, options = {}) => buildCaptureReview(parse(text), { rawText: text, timeZoneId: ZONE, ...options });
const codes = (result) => result.errors.map((error) => error.code);
const fields = (result) => result.errors.map((error) => error.field);

// ---------- the review shows every field it will write (AC-1) ----------

test('a resolved parse fills title, kind, date, time, zone and reminder', () => {
  const text = 'فردا ساعت ۹ صبح جلسه یادآور ۳۰ دقیقه قبل';
  const result = review(text);
  assert.equal(result.title, 'جلسه');
  assert.equal(result.kind, 'event');
  assert.equal(result.date, '2026-12-17');
  assert.equal(result.time, '09:00');
  assert.equal(result.allDay, false);
  assert.equal(result.timeZoneId, ZONE);
  assert.equal(result.reminderMinutes, 30);
  assert.equal(result.rawText, text, 'the raw text is carried verbatim');
  assert.deepEqual(result.issues, []);
  assert.equal(validateCaptureReview(result).ok, true);
});

test('the review is valid for every kind and leaves unrelated fields alone', () => {
  for (const kind of REVIEW_KINDS) {
    const result = review('فردا ساعت ۹ صبح جلسه', { kind });
    assert.equal(result.kind, kind);
    assert.equal(validateCaptureReview(result).ok, true, `kind ${kind} must be confirmable`);
  }
  assert.equal(normalizeReviewKind('note'), null, 'an unknown kind is not accepted');
  assert.equal(normalizeReviewKind('task'), 'task');
});

test('a structured capture defaults to an event and a bare one to a task', () => {
  assert.equal(defaultReviewKind(parse('فردا ساعت ۹ صبح جلسه')), 'event');
  assert.equal(defaultReviewKind(parse('خرید نان')), 'task');
  assert.equal(defaultReviewKind(null), 'task');
});

// ---------- ambiguity stays unresolved (AC-2) ----------

test('an ambiguous time keeps the field empty and blocks confirmation', () => {
  const result = review('فردا ساعت ۱۰ زنگ به دکتر');
  assert.equal(result.time, '', 'no reading is picked for the user');
  assert.equal(result.timeAmbiguous, true);
  assert.deepEqual(result.timeCandidates.map((item) => item.value), ['10:00', '22:00']);
  assert.equal(result.allDay, false, 'an ambiguous time is not turned into an all-day event');
  const validation = validateCaptureReview(result);
  assert.equal(validation.ok, false);
  assert.deepEqual(codes(validation), [REVIEW_ERRORS.timeUnresolved]);
  assert.deepEqual(fields(validation), ['time']);
  assert.throws(() => captureReviewEventInput(result), /time-unresolved/);
});

test('an ambiguous date keeps the field empty and offers every reading', () => {
  const result = review('جمعه زنگ به دکتر');
  assert.equal(result.date, '');
  assert.equal(result.dateAmbiguous, true);
  assert.deepEqual(result.dateCandidates.map((item) => item.value), ['2026-12-18', '2026-12-11']);
  assert.deepEqual(result.dateCandidates.map((item) => item.reason), ['weekday-upcoming', 'weekday-past']);
  const validation = validateCaptureReview(result);
  assert.equal(validation.ok, false);
  assert.deepEqual(codes(validation), [REVIEW_ERRORS.dateUnresolved]);
  assert.throws(() => captureReviewEventInput(result), /date-unresolved/);
  assert.throws(() => captureReviewTaskInput(result), /date-unresolved/);
});

test('a week window is offered as seven candidates and never auto-picked', () => {
  const result = review('هفته بعد جلسه');
  assert.equal(result.date, '');
  assert.equal(result.dateCandidates.length, 7);
  assert.equal(validateCaptureReview(result).ok, false);
  assert.deepEqual(codes(validateCaptureReview(result)), [REVIEW_ERRORS.dateUnresolved]);
});

test('choosing a reading is what resolves the ambiguity', () => {
  const result = review('جمعه زنگ به دکتر');
  const picked = { ...result, date: result.dateCandidates[0].value };
  assert.equal(validateCaptureReview(picked).ok, true, 'the chosen reading passes');
  const event = normalizeEvent(captureReviewEventInput(picked));
  assert.equal(event.start.date, '2026-12-18');
  assert.equal(event.allDay, true, 'a date without a time stays an all-day event');
  assert.equal(validateEvent(event).ok, true);
});

test('the user may correct an ambiguous field to a value of their own', () => {
  const result = review('جمعه زنگ به دکتر');
  const corrected = { ...result, date: '2027-01-02', allDay: false, time: '08:30' };
  assert.equal(validateCaptureReview(corrected).ok, true);
  const event = normalizeEvent(captureReviewEventInput(corrected));
  assert.equal(event.start.date, '2027-01-02');
  assert.equal(event.start.time, '08:30');
});

// ---------- confirmation is the only path to a record (AC-3) ----------

test('a payload cannot be built from an unconfirmed review', () => {
  const cases = [
    { ...review('فردا ساعت ۹ صبح جلسه'), title: '   ' },
    { ...review('فردا ساعت ۹ صبح جلسه'), kind: 'note' },
    { ...review('فردا ساعت ۹ صبح جلسه'), date: '' },
    { ...review('فردا ساعت ۹ صبح جلسه'), date: '2026-02-30' },
    { ...review('فردا ساعت ۹ صبح جلسه'), time: '9:5' },
    { ...review('فردا ساعت ۹ صبح جلسه'), timeZoneId: 'Mars/Olympus' },
    { ...review('فردا ساعت ۹ صبح جلسه'), reminderMinutes: REMINDER_MAX_MINUTES + 1 },
    { ...review('فردا ساعت ۹ صبح جلسه'), reminderMinutes: -1 }
  ];
  for (const candidate of cases) {
    const validation = validateCaptureReview(candidate);
    assert.equal(validation.ok, false, `must be rejected: ${JSON.stringify(candidate)}`);
    assert.throws(() => captureReviewEventInput(candidate), RangeError);
    assert.throws(() => captureReviewTaskInput(candidate), RangeError);
  }
  assert.equal(validateCaptureReview(null).ok, false);
});

test('a confirmed event carries only the reviewed fields', () => {
  const result = review('فردا ساعت ۹ صبح جلسه یادآور ۳۰ دقیقه قبل');
  const event = normalizeEvent(captureReviewEventInput(result));
  assert.equal(event.title, 'جلسه');
  assert.equal(event.allDay, false);
  assert.equal(event.start.date, '2026-12-17');
  assert.equal(event.start.time, '09:00');
  assert.equal(event.start.tz, ZONE);
  assert.equal(event.timeZoneId, ZONE);
  assert.equal(event.durationMinutes, REVIEW_EVENT_MINUTES);
  assert.deepEqual(event.reminders.map((item) => item.minutesBefore), [30]);
  assert.equal(validateEvent(event).ok, true);
});

test('a confirmed task maps date and time onto the task model', () => {
  const result = review('فردا ساعت ۹ صبح جلسه یادآور ۳۰ دقیقه قبل', { kind: 'task' });
  const task = normalizeTask(captureReviewTaskInput(result));
  assert.equal(task.title, 'جلسه');
  assert.equal(task.dueDate, '2026-12-17');
  assert.equal(task.dueTime, '09:00');
  assert.equal(task.reminderMinutes, 30);
  assert.equal(validateTask(task).ok, true);
});

test('a task may stay without a due date, an event may not', () => {
  const bare = review('خرید نان');
  assert.equal(bare.kind, 'task');
  assert.equal(bare.date, '');
  assert.equal(validateCaptureReview(bare).ok, true, 'a task without a due date is valid');
  const task = normalizeTask(captureReviewTaskInput(bare));
  assert.equal(task.dueDate, null);
  assert.equal(task.dueTime, null);
  assert.equal(task.title, 'خرید نان');

  const asEvent = { ...bare, kind: 'event' };
  const validation = validateCaptureReview(asEvent);
  assert.equal(validation.ok, false);
  assert.deepEqual(codes(validation), [REVIEW_ERRORS.dateRequired]);
});

test('"no specific time" is an explicit choice, not a silent default', () => {
  const result = review('فردا ساعت ۱۰ زنگ به دکتر');
  const allDay = { ...result, allDay: true, time: '' };
  assert.equal(validateCaptureReview(allDay).ok, true, 'ticking the box resolves it explicitly');
  const event = normalizeEvent(captureReviewEventInput(allDay));
  assert.equal(event.allDay, true);
  assert.equal(event.start.time, null);
});

// ---------- a damaged parse is visible, never silent ----------

test('a failed parse still yields a review with the raw text and no invented fields', () => {
  const result = buildCaptureReview(null, { rawText: 'متن خراب', timeZoneId: ZONE, parseFailed: true });
  assert.equal(result.rawText, 'متن خراب');
  assert.equal(result.title, '');
  assert.equal(result.date, '');
  assert.equal(result.time, '');
  assert.equal(result.kind, 'task');
  assert.equal(result.timeZoneId, ZONE);
  assert.deepEqual(result.issues, ['parse-failed']);
  const validation = validateCaptureReview(result);
  assert.equal(validation.ok, false);
  assert.deepEqual(codes(validation), [REVIEW_ERRORS.title], 'only the missing title blocks it');
});

test('a parse without any structure reports the issue instead of guessing', () => {
  const result = review('خرید نان');
  assert.deepEqual(result.issues, ['no-date-or-time']);
  assert.ok(CAPTURE_ISSUE_KEYS['no-date-or-time'], 'the issue has a display string');
  assert.equal(result.allDay, true);
});

test('every parser issue and error code has a localized string', () => {
  const keys = [
    ...Object.values(REVIEW_ERROR_KEYS),
    ...Object.values(CAPTURE_ISSUE_KEYS),
    ...Object.values(CANDIDATE_REASON_KEYS),
    'captureReviewTitle', 'captureReviewHint', 'captureKindEvent', 'captureKindTask',
    'captureConfirmEvent', 'captureConfirmTask', 'captureToInbox', 'captureNoTime',
    'captureDateCandidates', 'captureTimeCandidates', 'captureReview'
  ];
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa string for ${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en string for ${key}`);
  }
});

// ---------- data safety and module purity ----------

test('the review never mutates the raw text or the parse result', () => {
  const text = 'فردا ساعت ۱۰ زنگ به دکتر';
  const parsed = parse(text);
  const snapshot = JSON.parse(JSON.stringify(parsed));
  const result = buildCaptureReview(parsed, { rawText: text, timeZoneId: ZONE });
  result.title = 'تغییر';
  assert.deepEqual(parsed, snapshot, 'the parse result is not modified');
  assert.equal(result.rawText, text, 'Persian text is preserved byte for byte');
});

test('the core module stays pure: no DOM, no storage, no network', () => {
  assert.doesNotMatch(SOURCE, /document\.|window\.|localStorage|innerHTML/);
  assert.doesNotMatch(SOURCE, /fetch\(|XMLHttpRequest|WebSocket/);
  assert.doesNotMatch(SOURCE, /from '\.\.\/ui\/|from '\.\/storage\.js'/);
  assert.match(SOURCE, /from '\.\/natural-time\.js'/, 'the reminder bound is shared with the parser');
});

test('a Persian title is kept as text, never as markup', () => {
  const text = '<img src=x onerror=alert(1)> فردا ساعت ۹ صبح';
  const result = review(text);
  assert.equal(result.title, '<img src=x onerror=alert(1)>');
  const event = normalizeEvent(captureReviewEventInput(result));
  assert.equal(event.title, '<img src=x onerror=alert(1)>');
  assert.equal(validateEvent(event).ok, true);
});
