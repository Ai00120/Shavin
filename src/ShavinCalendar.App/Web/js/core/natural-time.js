// Persian natural date/time parser (P4-03 / CAP-03).
//
// Rule-based, local and pure: it only proposes candidates for a title, a date,
// a time and a reminder, resolved against an explicit reference instant and
// IANA time zone.  It never writes, never builds an event/task and never
// reaches the network (ADR-004 local-first, ADR-007 suggestions only).
//
// Ambiguity is returned as candidates instead of being resolved silently: a
// bare weekday ("جمعه") and an hour without a meridiem ("ساعت ۸") both yield
// `value: null` plus every reading in `candidates`, so a confirmation UI can
// ask the user (P4-04).
import { addDaysToISO, isoToJDN, weekdayFromJDN } from './civil.js';
import { isValidTimeZone, systemTimeZone, wallParts, wallTimeToInstant } from './timezone.js';

export const NATURAL_TIME_VERSION = 1;
// Matches the inbox capture cap, so a capture is never parsed in a truncated
// form: too long is an error, exactly like the inbox model.
export const MAX_INPUT_LENGTH = 2000;
// Mirrors `normalizeReminders` in model.js (0 .. 30 days).
export const REMINDER_MAX_MINUTES = 60 * 24 * 30;

/** Confidence of each reading.  Fixed numbers keep results testable. */
export const CONFIDENCE = Object.freeze({
  relativeDay: 1,
  weekdayExplicit: 0.85,
  weekdayThisWeek: 0.7,
  weekdayBare: 0.5,
  weekWindow: 0.45,
  timeWithMeridiem: 0.95,
  time24Hour: 0.9,
  timeBare: 0.6,
  reminder: 0.9,
  titleFromStructure: 0.9,
  titleFreeText: 0.55
});

/** Extraction rule ids reported in `extractions[].rule`. */
export const PARSER_RULES = Object.freeze([
  'relative-day', 'week-window', 'weekday', 'clock-time', 'relative-before'
]);

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

// One-to-one character folding so match positions still point at the original
// text.  An empty replacement drops the character (harakat, tatweel).
const CHAR_FOLD = new Map([
  ['ي', 'ی'], ['ك', 'ک'], ['ى', 'ی'], ['ۀ', 'ه'],
  ...Array.from(PERSIAN_DIGITS, (digit, index) => [digit, String(index)]),
  ...Array.from(ARABIC_DIGITS, (digit, index) => [digit, String(index)]),
  ['٫', '.'], ['٬', ','], ['\u066c', ','],
  ['\u200c', ' '], ['\u200d', ' '], ['\u200e', ' '], ['\u200f', ' '],
  ['\u0640', ''], ['\u064b', ''], ['\u064c', ''], ['\u064d', ''],
  ['\u064e', ''], ['\u064f', ''], ['\u0650', ''], ['\u0651', ''],
  ['\u0652', ''], ['\u0654', ''], ['\u0655', '']
]);

const LETTER = /[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FF\u200cA-Za-z]/;
const PERSIAN_LETTER_AHEAD = '(?![\\u0600-\\u06FF])';

/**
 * Normalises Persian text for matching: Persian/Arabic-Indic digits become
 * ASCII digits, Arabic yeh/kaf become Persian, ZWNJ and bidi marks become
 * spaces, harakat and tatweel are dropped and whitespace runs collapse.
 * The original text is never modified; spans are mapped back by the parser.
 */
export function normalizePersianText(text) {
  return prepare(text).text;
}

function prepare(input) {
  const chars = [];
  const starts = [];
  const ends = [];
  let pendingSpace = false;
  let index = 0;
  while (index < input.length) {
    const raw = String.fromCodePoint(input.codePointAt(index));
    const next = index + raw.length;
    let folded = CHAR_FOLD.get(raw);
    if (folded === undefined) folded = raw;
    if (folded === '') {
      index = next;
      continue;
    }
    if (/^\s+$/.test(folded)) {
      if (chars.length) pendingSpace = true;
      index = next;
      continue;
    }
    if (pendingSpace) {
      chars.push(' ');
      starts.push(ends[ends.length - 1]);
      ends.push(index);
      pendingSpace = false;
    }
    // One map entry per UTF-16 unit, so regex offsets line up with the map
    // even when the text contains an emoji outside the BMP.
    for (let unit = 0; unit < folded.length; unit += 1) {
      chars.push(folded[unit]);
      starts.push(index);
      ends.push(next);
    }
    index = next;
  }
  return { text: chars.join(''), starts, ends };
}

function standalone(text, start, end) {
  const before = start > 0 ? text[start - 1] : '';
  const after = end < text.length ? text[end] : '';
  return !(before && LETTER.test(before)) && !(after && LETTER.test(after));
}

function* matchAll(pattern, text) {
  const regex = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`);
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match[0] === '') {
      regex.lastIndex += 1;
      continue;
    }
    yield match;
  }
}

const WEEKDAY_PATTERN = /(چهار\s*شنبه|پنج\s*شنبه|سه\s*شنبه|یک\s*شنبه|دو\s*شنبه|آدینه|جمعه|شنبه)/g;
const WEEKDAY_INDEX = new Map([
  ['چهارشنبه', 3], ['پنجشنبه', 4], ['سهشنبه', 2], ['یکشنبه', 0],
  ['دوشنبه', 1], ['آدینه', 5], ['جمعه', 5], ['شنبه', 6]
]);
const NEXT_WORDS = /^\s*(?:ی\s*)?(?:بعد|آینده|بعدی|دیگر)(?![\u0600-\u06FF])(?!\s*از\s*ظهر)/;
const PREVIOUS_WORDS = /^\s*(?:ی\s*)?(?:گذشته|قبل|پیش)(?![\u0600-\u06FF])/;
const THIS_WORDS = /(?:این|همین)\s*$/;

const RELATIVE_DAY_RULES = Object.freeze([
  { pattern: /پس\s*(?:از\s*)?فردا/g, offset: 2, reason: 'day-after-tomorrow' },
  { pattern: /پریروز/g, offset: -2, reason: 'day-before-yesterday' },
  { pattern: /امروز/g, offset: 0, reason: 'today' },
  { pattern: /فردا/g, offset: 1, reason: 'tomorrow' },
  { pattern: /دیروز/g, offset: -1, reason: 'yesterday' }
]);

const WEEK_RULES = Object.freeze([
  { pattern: /هفته\s*(?:ی\s*)?(?:بعد|آینده|بعدی|دیگر)(?![\u0600-\u06FF])/g, direction: 1 },
  { pattern: /هفته\s*(?:ی\s*)?(?:گذشته|قبل|پیش)(?![\u0600-\u06FF])/g, direction: -1 }
]);

const SATURDAY = 6;
const WEEK_LENGTH = 7;

const TIME_PATTERN = new RegExp(
  `(ساعت\\s*)?(?<!\\d)(\\d{1,2})(?!\\d)`
  + `(?:\\s*[:.]\\s*(\\d{1,2})(?!\\d))?`
  + `(?:\\s*و\\s*(نیم|ربع|(?<!\\d)(\\d{1,2})(?!\\d)\\s*دقیقه))?`
  + `(?:\\s*(بعد\\s*از\\s*ظهر|بعدازظهر|پیش\\s*از\\s*ظهر|قبل\\s*از\\s*ظهر|بامداد|صبح|ظهر|عصر|شب)${PERSIAN_LETTER_AHEAD})?`,
  'g'
);

const REMINDER_PATTERN = new RegExp(
  `(?:یادآور\\s*)?(نیم\\s*ساعت|ربع\\s*ساعت|یک\\s*ساعت|(?<!\\d)(\\d{1,3})(?!\\d)\\s*(ساعت|دقیقه|روز))`
  + `\\s*(?:قبل|پیش)${PERSIAN_LETTER_AHEAD}`,
  'g'
);

function meridiemOf(word) {
  if (/بعد|عصر|شب/.test(word)) return 'pm';
  if (/پیش|قبل|بامداد|صبح/.test(word)) return 'am';
  return 'noon';
}

const pad2 = (value) => String(value).padStart(2, '0');
const clock = (hour, minute) => `${pad2(hour)}:${pad2(minute)}`;

function timeCandidate(value, confidence, reason) {
  return { value, confidence, reason };
}

function resolveClock(hour, minute, meridiem, word = '') {
  if (hour > 23 || minute > 59) return null;
  if (meridiem === 'am') return [timeCandidate(clock(hour === 12 ? 0 : hour, minute), CONFIDENCE.timeWithMeridiem, 'explicit-meridiem')];
  if (meridiem === 'pm') {
    // "۱۲ شب" is midnight, while "۱۲ بعد از ظهر" is noon.
    const midnight = hour === 12 && /شب/.test(word);
    const h = hour > 12 ? hour : (hour === 12 ? (midnight ? 0 : 12) : hour + 12);
    return [timeCandidate(clock(h, minute), CONFIDENCE.timeWithMeridiem, 'explicit-meridiem')];
  }
  if (meridiem === 'noon') {
    const h = hour > 12 ? hour : (hour === 12 ? 12 : hour + 12);
    return [timeCandidate(clock(h, minute), CONFIDENCE.timeWithMeridiem, 'explicit-meridiem')];
  }
  if (hour === 0) return [timeCandidate(clock(0, minute), CONFIDENCE.time24Hour, '24-hour')];
  if (hour > 12) return [timeCandidate(clock(hour, minute), CONFIDENCE.time24Hour, '24-hour')];
  if (hour === 12) {
    return [
      timeCandidate(clock(12, minute), CONFIDENCE.timeBare, 'midnight-or-noon'),
      timeCandidate(clock(0, minute), CONFIDENCE.timeBare, 'midnight-or-noon')
    ];
  }
  return [
    timeCandidate(clock(hour, minute), CONFIDENCE.timeBare, 'meridiem-missing-am'),
    timeCandidate(clock(hour + 12, minute), CONFIDENCE.timeBare, 'meridiem-missing-pm')
  ];
}

function extractTime(work, input, spans) {
  for (const match of matchAll(TIME_PATTERN, work)) {
    const [raw, keyword, hourText, minuteText, suffix, suffixMinutes, meridiemText] = match;
    const start = match.index;
    const end = start + raw.length;
    if (!standalone(work, start, end)) continue;
    const hasKeyword = Boolean(keyword);
    const hasColon = minuteText !== undefined;
    const meridiem = meridiemText ? meridiemOf(meridiemText) : null;
    if (!hasKeyword && !hasColon && !meridiem) continue;

    const hour = Number(hourText);
    let minute = minuteText !== undefined ? Number(minuteText) : 0;
    if (suffix === 'نیم') minute = 30;
    else if (suffix === 'ربع') minute = 15;
    else if (suffixMinutes !== undefined) minute = Number(suffixMinutes);

    const candidates = resolveClock(hour, minute, meridiem, meridiemText || '');
    if (!candidates) {
      spans.issues.add('invalid-time');
      continue;
    }
    const ambiguous = candidates.length > 1;
    return {
      kind: 'time',
      rule: 'clock-time',
      matched: input.slice(spans.starts[start], spans.ends[end - 1]),
      span: { start: spans.starts[start], end: spans.ends[end - 1] },
      normalizedSpan: { start, end },
      value: ambiguous ? null : candidates[0].value,
      confidence: candidates[0].confidence,
      ambiguous,
      candidates,
      meridiem,
      detail: { hour, minute, source: meridiem ? 'meridiem' : (hasColon ? 'clock' : 'hour-only') }
    };
  }
  return null;
}

function reminderMinutes(phrase, count, unit) {
  if (phrase === 'نیم ساعت') return 30;
  if (phrase === 'ربع ساعت') return 15;
  if (phrase === 'یک ساعت') return 60;
  const value = Number(count);
  if (!Number.isFinite(value)) return null;
  if (unit === 'ساعت') return value * 60;
  if (unit === 'روز') return value * 24 * 60;
  return value;
}

function extractReminder(work, input, spans) {
  for (const match of matchAll(REMINDER_PATTERN, work)) {
    const [raw, phrase, count, unit] = match;
    const start = match.index;
    const end = start + raw.length;
    if (!standalone(work, start, end)) continue;
    const minutes = reminderMinutes(phrase.replace(/\s+/g, ' '), count, unit);
    if (minutes === null || minutes < 0 || minutes > REMINDER_MAX_MINUTES) {
      spans.issues.add('reminder-out-of-range');
      continue;
    }
    const trailing = /^\s*یادآور(?![\u0600-\u06FF])/.exec(work.slice(end));
    const spanEnd = trailing ? end + trailing[0].length : end;
    return {
      kind: 'reminder',
      rule: 'relative-before',
      matched: input.slice(spans.starts[start], spans.ends[spanEnd - 1]),
      span: { start: spans.starts[start], end: spans.ends[spanEnd - 1] },
      normalizedSpan: { start, end: spanEnd },
      minutesBefore: Math.round(minutes),
      confidence: CONFIDENCE.reminder
    };
  }
  return null;
}

function weekdayIndex(word) {
  return WEEKDAY_INDEX.get(word.replace(/\s+/g, ''));
}

function dayCandidate(iso, confidence, reason) {
  return { value: iso, confidence, reason };
}

function weekStartISO(referenceDate, referenceWeekday) {
  return addDaysToISO(referenceDate, -((referenceWeekday - SATURDAY + WEEK_LENGTH) % WEEK_LENGTH));
}

function dateMatch(rule, start, end, input, spans, extra) {
  return {
    kind: 'date',
    rule,
    matched: input.slice(spans.starts[start], spans.ends[end - 1]),
    span: { start: spans.starts[start], end: spans.ends[end - 1] },
    normalizedSpan: { start, end },
    ...extra
  };
}

function collectDateMatches(work, input, spans, reference) {
  const found = [];
  const { date: referenceDate, weekday: referenceWeekday } = reference;

  for (const rule of RELATIVE_DAY_RULES) {
    for (const match of matchAll(rule.pattern, work)) {
      const start = match.index;
      const end = start + match[0].length;
      if (!standalone(work, start, end)) continue;
      found.push(dateMatch('relative-day', start, end, input, spans, {
        precision: 'day',
        value: addDaysToISO(referenceDate, rule.offset),
        confidence: CONFIDENCE.relativeDay,
        ambiguous: false,
        candidates: [dayCandidate(addDaysToISO(referenceDate, rule.offset), CONFIDENCE.relativeDay, rule.reason)],
        offsetDays: rule.offset
      }));
    }
  }

  for (const rule of WEEK_RULES) {
    for (const match of matchAll(rule.pattern, work)) {
      const start = match.index;
      const end = start + match[0].length;
      if (!standalone(work, start, end)) continue;
      const anchor = addDaysToISO(weekStartISO(referenceDate, referenceWeekday), rule.direction * WEEK_LENGTH);
      const candidates = Array.from({ length: WEEK_LENGTH }, (_, day) => dayCandidate(
        addDaysToISO(anchor, day),
        CONFIDENCE.weekWindow,
        rule.direction > 0 ? 'week-unspecified-day' : 'previous-week-unspecified-day'
      ));
      found.push(dateMatch('week-window', start, end, input, spans, {
        precision: 'week',
        value: null,
        confidence: CONFIDENCE.weekWindow,
        ambiguous: true,
        candidates,
        weekStart: anchor,
        direction: rule.direction
      }));
    }
  }

  for (const match of matchAll(WEEKDAY_PATTERN, work)) {
    const start = match.index;
    const end = start + match[0].length;
    if (!standalone(work, start, end)) continue;
    const target = weekdayIndex(match[0]);
    if (target === undefined) continue;

    let spanStart = start;
    let spanEnd = end;
    const before = THIS_WORDS.exec(work.slice(0, start));
    const afterText = work.slice(end);
    const nextMatch = NEXT_WORDS.exec(afterText);
    const previousMatch = PREVIOUS_WORDS.exec(afterText);

    const upcomingOffset = ((target - referenceWeekday + WEEK_LENGTH) % WEEK_LENGTH) || WEEK_LENGTH;
    const pastOffset = ((referenceWeekday - target + WEEK_LENGTH) % WEEK_LENGTH) || WEEK_LENGTH;

    let extra;
    if (nextMatch) {
      spanEnd = end + nextMatch[0].length;
      const iso = addDaysToISO(referenceDate, upcomingOffset);
      extra = {
        precision: 'day', value: iso, confidence: CONFIDENCE.weekdayExplicit, ambiguous: false,
        candidates: [dayCandidate(iso, CONFIDENCE.weekdayExplicit, 'weekday-upcoming')]
      };
    } else if (previousMatch) {
      spanEnd = end + previousMatch[0].length;
      const iso = addDaysToISO(referenceDate, -pastOffset);
      extra = {
        precision: 'day', value: iso, confidence: CONFIDENCE.weekdayExplicit, ambiguous: false,
        candidates: [dayCandidate(iso, CONFIDENCE.weekdayExplicit, 'weekday-past')]
      };
    } else if (before) {
      spanStart = start - before[0].length;
      const iso = addDaysToISO(referenceDate, (target - referenceWeekday + WEEK_LENGTH) % WEEK_LENGTH);
      extra = {
        precision: 'day', value: iso, confidence: CONFIDENCE.weekdayThisWeek, ambiguous: false,
        candidates: [dayCandidate(iso, CONFIDENCE.weekdayThisWeek, 'weekday-this-week')]
      };
    } else {
      extra = {
        precision: 'day',
        value: null,
        confidence: CONFIDENCE.weekdayBare,
        ambiguous: true,
        candidates: [
          dayCandidate(addDaysToISO(referenceDate, upcomingOffset), CONFIDENCE.weekdayBare, 'weekday-upcoming'),
          dayCandidate(addDaysToISO(referenceDate, -pastOffset), CONFIDENCE.weekdayBare, 'weekday-past')
        ]
      };
    }
    found.push(dateMatch('weekday', spanStart, spanEnd, input, spans, { weekday: target, ...extra }));
  }

  found.sort((a, b) => (a.span.start - b.span.start) || (b.span.end - a.span.end));
  return found[0] || null;
}

function cleanTitle(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s،,.;؛:!?«»"'\-–—]+/, '')
    .replace(/[\s،,.;؛:!?«»"'\-–—]+$/, '');
}

function buildTitle(input, removedSpans) {
  const sorted = [...removedSpans].sort((a, b) => a.start - b.start);
  let cursor = 0;
  let out = '';
  for (const span of sorted) {
    if (span.start > cursor) out += input.slice(cursor, span.start);
    cursor = Math.max(cursor, span.end);
  }
  out += input.slice(cursor);
  return cleanTitle(out);
}

function resolveReference(options) {
  const timeZone = options.timeZone ?? systemTimeZone();
  if (typeof timeZone !== 'string' || !isValidTimeZone(timeZone)) {
    throw new RangeError(`Unknown time zone: ${timeZone}`);
  }
  const nowInput = options.now ?? new Date();
  const now = nowInput instanceof Date ? new Date(nowInput.getTime()) : new Date(nowInput);
  if (Number.isNaN(now.getTime())) throw new RangeError('Reference time is invalid');
  const wall = wallParts(now, timeZone);
  const weekday = weekdayFromJDN(isoToJDN(wall.date));
  return {
    instant: now,
    timeZone,
    date: wall.date,
    time: wall.time,
    weekday,
    weekStart: weekStartISO(wall.date, weekday)
  };
}

function composeStart(date, time, timeZone, issues) {
  if (!date || date.value === null) return null;
  if (!time) {
    return {
      date: date.value,
      time: null,
      allDay: true,
      timeZone,
      instant: null,
      offsetMinutes: null,
      status: 'ok',
      instantCandidates: []
    };
  }
  if (time.value === null) return null;
  const resolved = wallTimeToInstant(date.value, time.value, timeZone);
  if (resolved.status === 'ambiguous') issues.add('dst-overlap');
  if (resolved.status === 'nonexistent') issues.add('dst-gap');
  return {
    date: date.value,
    time: time.value,
    allDay: false,
    timeZone,
    instant: resolved.iso,
    offsetMinutes: resolved.offsetMinutes,
    status: resolved.status,
    instantCandidates: resolved.candidates.map((candidate) => candidate.toISOString())
  };
}

/**
 * Parses one Persian phrase into title/date/time/reminder candidates.
 *
 * @param {string} text raw user text (never modified, never stored)
 * @param {{ now?: Date|string|number, timeZone?: string }} [options]
 * @returns {object} candidates plus the reference used; nothing is saved
 */
export function parsePersianText(text, options = {}) {
  if (typeof text !== 'string') throw new TypeError('Natural-language input must be a string');
  if (text.length > MAX_INPUT_LENGTH) {
    throw new RangeError(`Natural-language input is longer than ${MAX_INPUT_LENGTH} characters`);
  }
  const reference = resolveReference(options);
  const prepared = prepare(text);
  const work = [...prepared.text];
  const issues = new Set();

  const consume = (extraction) => {
    if (!extraction) return;
    for (let i = extraction.normalizedSpan.start; i < extraction.normalizedSpan.end; i += 1) work[i] = ' ';
  };

  const reminder = extractReminder(work.join(''), text, { ...prepared, issues });
  consume(reminder);
  const time = extractTime(work.join(''), text, { ...prepared, issues });
  consume(time);
  const date = collectDateMatches(work.join(''), text, { ...prepared, issues }, reference);
  // `normalizedSpan` is an internal offset pair; the public spans are the
  // original-text ones.
  for (const item of [date, time, reminder]) if (item) delete item.normalizedSpan;

  const extractions = [date, time, reminder]
    .filter(Boolean)
    .sort((a, b) => a.span.start - b.span.start)
    .map(({ normalizedSpan, ...rest }) => rest);

  // "یادآور" is a structural marker, not title content: drop it once the
  // phrase produced at least one candidate.
  const markerSpans = extractions.length
    ? [...matchAll(/یادآور/g, prepared.text)]
      .filter((match) => standalone(prepared.text, match.index, match.index + match[0].length))
      .map((match) => ({
        start: prepared.starts[match.index],
        end: prepared.ends[match.index + match[0].length - 1]
      }))
    : [];
  const titleText = buildTitle(text, [...extractions.map((item) => item.span), ...markerSpans]);
  const title = titleText
    ? {
      kind: 'title',
      rule: 'remainder',
      value: titleText,
      confidence: extractions.length ? CONFIDENCE.titleFromStructure : CONFIDENCE.titleFreeText
    }
    : null;

  const start = composeStart(date, time, reference.timeZone, issues);
  if (time && time.ambiguous) issues.add('time-ambiguous');
  if (date && date.ambiguous) issues.add('date-ambiguous');
  if (date && !time) issues.add('all-day-candidate');
  if (time && !date) issues.add('date-missing');
  if (reminder && !time) issues.add('reminder-needs-time');
  if (!date && !time && !reminder) issues.add('no-date-or-time');

  return {
    version: NATURAL_TIME_VERSION,
    input: text,
    normalized: prepared.text,
    reference: {
      instant: reference.instant.toISOString(),
      timeZone: reference.timeZone,
      date: reference.date,
      time: reference.time,
      weekday: reference.weekday,
      weekStart: reference.weekStart
    },
    title,
    date,
    time,
    reminder,
    start,
    extractions,
    issues: [...issues],
    hasStructure: Boolean(date || time || reminder)
  };
}
