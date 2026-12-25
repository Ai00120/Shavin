// Confirmation dialog for a parsed capture (P4-04 / CAP-04).
//
// The parser only suggests (ADR-007).  This dialog is where a capture becomes a
// timed event or a task, and it returns the user's decision instead of writing
// anything: the caller performs the single write, so there is exactly one path
// from raw text to a record and it always starts with an explicit confirmation.
//
// An ambiguous date or time is offered as its readings and left empty; it stays
// unresolved until the user picks one, and the confirm button refuses to close
// while it is empty.  Cancelling writes nothing and never clears the raw text.
import { h, openModal, button, field, formRow, select } from './dom.js';
import { COMMON_TIME_ZONES } from '../core/timezone.js';
import { REMINDER_OPTIONS } from './dialogs.js';
import {
  REVIEW_KINDS, REVIEW_ERROR_KEYS, CAPTURE_ISSUE_KEYS, CANDIDATE_REASON_KEYS,
  buildCaptureReview, validateCaptureReview
} from '../core/capture-review.js';

const KIND_LABEL_KEYS = Object.freeze({ event: 'captureKindEvent', task: 'captureKindTask' });
const CONFIRM_LABEL_KEYS = Object.freeze({ event: 'captureConfirmEvent', task: 'captureConfirmTask' });

function safeFormat(format, value) {
  if (!value) return '';
  try {
    return format(value);
  } catch {
    return '';
  }
}

/**
 * Opens the confirmation UI for one capture.
 *
 * @param {object} state application controller (`t`, `formatDate`, `prefs`)
 * @param {{ rawText?: string, parsed?: object|null, parseFailed?: boolean,
 *   kind?: string, convert?: boolean }} [input] `kind` preselects the target and
 *   `convert` hides the "to inbox" choice, because an inbox item being converted
 *   already lives in the inbox and a second capture would duplicate it.
 * @returns {Promise<{ action: 'event'|'task'|'inbox'|'cancelled', review: object }>}
 *   resolves once; the dialog itself never writes to the document.
 */
export function openCaptureReview(state, { rawText, parsed = null, parseFailed = false, kind = '', convert = false } = {}) {
  const t = state.t;
  const review = buildCaptureReview(parsed, {
    rawText,
    timeZoneId: state.prefs.timeZoneId,
    kind,
    parseFailed
  });
  const sourceText = review.rawText;

  const titleInput = field('text', {
    value: review.title, maxlength: '200', required: true, id: 'captureReviewTitle', 'aria-label': t('title')
  });
  const kindSelect = select(
    REVIEW_KINDS.map((kind) => ({ value: kind, label: t(KIND_LABEL_KEYS[kind]) })),
    review.kind,
    { id: 'captureReviewKind', 'aria-label': t('inboxKindLabel') }
  );
  const dateInput = field('date', { value: review.date, id: 'captureReviewDate', 'aria-label': t('start') });
  const dateLabel = h('div', { class: 'hint', id: 'captureReviewDateLabel' });
  const timeInput = field('time', { value: review.time, step: '60', id: 'captureReviewTime', 'aria-label': t('timeFormat') });
  const allDayInput = h('input', {
    type: 'checkbox', checked: review.allDay, id: 'captureReviewAllDay', 'aria-label': t('captureNoTime')
  });
  const zoneSelect = select(
    [...new Set([review.timeZoneId, ...COMMON_TIME_ZONES].filter(Boolean))].map((zone) => ({ value: zone, label: zone })),
    review.timeZoneId,
    { id: 'captureReviewZone', 'aria-label': t('timeZone') }
  );
  const reminderOptions = REMINDER_OPTIONS(t);
  if (Number.isFinite(review.reminderMinutes)
    && !reminderOptions.some((option) => option.value === String(review.reminderMinutes))) {
    reminderOptions.splice(1, 0, { value: String(review.reminderMinutes), label: t('reminderCustom', { n: review.reminderMinutes }) });
  }
  const reminderSelect = select(
    reminderOptions,
    Number.isFinite(review.reminderMinutes) ? String(review.reminderMinutes) : '',
    { id: 'captureReviewReminder', 'aria-label': t('reminders') }
  );

  const errorList = h('ul', { class: 'capture-errors', id: 'captureReviewErrors', role: 'alert', 'aria-live': 'assertive' });
  const confirmButton = button(t(CONFIRM_LABEL_KEYS[review.kind]), 'primary-btn', () => confirm(), { id: 'captureReviewConfirm' });

  const fields = { title: titleInput, kind: kindSelect, date: dateInput, time: timeInput, timeZoneId: zoneSelect, reminderMinutes: reminderSelect };

  const syncDateLabel = () => {
    const formatted = safeFormat((iso) => state.formatDate(iso), dateInput.value);
    const secondary = safeFormat((iso) => state.formatSecondary(iso), dateInput.value);
    dateLabel.textContent = formatted ? [formatted, secondary].filter(Boolean).join(' · ') : '';
  };
  const syncTimeEnabled = () => {
    timeInput.disabled = allDayInput.checked;
  };
  dateInput.addEventListener('input', () => { syncDateLabel(); clearErrors(); });
  timeInput.addEventListener('input', clearErrors);
  titleInput.addEventListener('input', clearErrors);
  allDayInput.addEventListener('change', () => { syncTimeEnabled(); clearErrors(); });
  kindSelect.addEventListener('change', () => {
    confirmButton.textContent = t(CONFIRM_LABEL_KEYS[kindSelect.value] || CONFIRM_LABEL_KEYS.event);
    clearErrors();
  });
  syncDateLabel();
  syncTimeEnabled();

  const candidateGroup = (labelKey, candidates, onPick, format) => h('fieldset', { class: 'capture-candidates span-full' }, [
    h('legend', {}, t(labelKey)),
    ...candidates.map((candidate, index) => {
      const id = `${labelKey}-${index}`;
      const radio = h('input', { type: 'radio', name: labelKey, value: candidate.value, id });
      const reasonKey = CANDIDATE_REASON_KEYS[candidate.reason];
      const suffix = reasonKey ? ` — ${t(reasonKey)}` : '';
      radio.addEventListener('change', () => { onPick(candidate.value); clearErrors(); });
      return h('label', { class: 'check-row', for: id }, [radio, h('span', {}, `${format(candidate.value)}${suffix}`)]);
    })
  ]);

  const dateCandidates = review.dateAmbiguous && review.dateCandidates.length > 1
    ? candidateGroup('captureDateCandidates', review.dateCandidates, (value) => {
      dateInput.value = value;
      syncDateLabel();
    }, (value) => safeFormat((iso) => state.formatDate(iso), value))
    : null;
  const timeCandidates = review.timeAmbiguous && review.timeCandidates.length > 1
    ? candidateGroup('captureTimeCandidates', review.timeCandidates, (value) => {
      timeInput.value = value;
      allDayInput.checked = false;
      syncTimeEnabled();
    }, (value) => safeFormat((time) => state.formatTime(time), value))
    : null;

  const issueKeys = review.issues
    .map((issue) => CAPTURE_ISSUE_KEYS[issue])
    .filter(Boolean);
  const issueBox = issueKeys.length
    ? h('div', { class: 'warning-box', id: 'captureReviewIssues' }, issueKeys.map((key) => h('div', {}, t(key))))
    : null;

  function currentReview() {
    return {
      ...review,
      title: titleInput.value,
      kind: kindSelect.value,
      date: dateInput.value,
      time: allDayInput.checked ? '' : timeInput.value,
      allDay: allDayInput.checked,
      timeZoneId: zoneSelect.value,
      reminderMinutes: reminderSelect.value === '' ? null : Number(reminderSelect.value)
    };
  }

  function clearErrors() {
    if (errorList.childElementCount) errorList.replaceChildren();
  }

  function showErrors(errors) {
    errorList.replaceChildren(...errors.map((error) => h('li', {}, t(REVIEW_ERROR_KEYS[error.code] || 'captureErrorOther'))));
    const first = fields[errors[0]?.field];
    if (first) first.focus();
  }

  function confirm() {
    const candidate = currentReview();
    const { ok, errors } = validateCaptureReview(candidate);
    if (!ok) {
      showErrors(errors);
      return;
    }
    settle({ action: candidate.kind, review: candidate });
  }

  const card = h('div', { id: 'captureReviewDialog' }, [
    h('h3', {}, t(convert ? 'captureReviewConvertTitle' : 'captureReviewTitle')),
    h('p', { class: 'muted' }, t(convert ? 'captureReviewConvertHint' : 'captureReviewHint')),
    h('blockquote', {
      class: 'capture-raw', id: 'captureReviewRaw', title: t('captureReviewRaw'), 'aria-label': t('captureReviewRaw')
    }, sourceText),
    issueBox,
    h('div', { class: 'form-grid' }, [
      formRow(t('title'), titleInput, { full: true }),
      formRow(t('inboxKindLabel'), kindSelect),
      formRow(t('start'), h('div', {}, [dateInput, dateLabel])),
      formRow(t('captureNoTime'), h('label', { class: 'check-row' }, [allDayInput])),
      formRow(t('timeFormat'), timeInput),
      dateCandidates,
      timeCandidates,
      formRow(t('timeZone'), zoneSelect),
      formRow(t('reminders'), reminderSelect)
    ]),
    errorList,
    h('div', { class: 'modal-actions' }, [
      convert
        ? null
        : button(t('captureToInbox'), 'subtle-btn left', () => settle({ action: 'inbox', review: currentReview() }), { id: 'captureReviewToInbox' }),
      button(t('cancel'), 'subtle-btn', () => settle({ action: 'cancelled', review: currentReview() }), { id: 'captureReviewCancel' }),
      confirmButton
    ])
  ]);

  let settled = false;
  let modal = null;
  let finish = () => {};
  // A confirmed decision closes the dialog before it settles, so `onClose` can
  // never turn a confirmed action into a cancel (same rule as `openConfirm`).
  const settle = (value) => {
    if (settled) return;
    settled = true;
    if (modal) modal.close();
    finish(value);
  };
  return new Promise((resolve) => {
    finish = resolve;
    modal = openModal(card, {
      wide: true,
      onClose: () => {
        if (settled) return;
        settled = true;
        resolve({ action: 'cancelled', review: currentReview() });
      }
    });
    titleInput.focus();
  });
}
