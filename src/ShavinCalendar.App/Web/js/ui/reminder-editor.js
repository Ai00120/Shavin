// Reminder list editor shared by the event and task editors (P5-03 / R-07).
// The list is edited as a whole: add, edit and remove rows, and the saved
// record carries exactly what the rows show.  The editor only builds DOM; the
// caller owns the record and the save path.
import { h, select, button } from './dom.js';
import { createIcon } from './icons.js';
import { REMINDER_MAX_COUNT, REMINDER_METHODS } from '../core/reminders.js';

export const REMINDER_OPTIONS = (t) => [
  { value: '', label: t('reminderNone') },
  { value: '0', label: t('reminderAtTime') },
  { value: '5', label: t('reminder5') },
  { value: '15', label: t('reminder15') },
  { value: '30', label: t('reminder30') },
  { value: '60', label: t('reminder60') },
  { value: '1440', label: t('reminder1440') }
];

function offsetOptions(t, minutes) {
  const options = REMINDER_OPTIONS(t);
  if (minutes != null && !options.some((option) => option.value === String(minutes))) {
    options.splice(1, 0, { value: String(minutes), label: t('reminderCustom', { n: minutes }) });
  }
  return options;
}

/**
 * A list editor over `reminders`.  Every row is one reminder: its offset and a
 * remove button.  `value()` returns the list the form would save; a row with no
 * offset is dropped instead of being stored as "at time of event".
 *
 * The delivery method is not a user choice here: it is carried through from the
 * stored reminder (ICS round-trip), so editing an offset never rewrites it.
 */
export function createReminderListEditor(state, { reminders = [], id = 'reminderList' } = {}) {
  const t = state.t;
  const list = h('div', { class: 'reminder-list', id });
  const addButton = button(t('reminderAdd'), 'text-btn reminder-add', () => {
    if (list.querySelectorAll('.reminder-row').length >= REMINDER_MAX_COUNT) return;
    appendRow(null);
    refresh();
  });
  addButton.type = 'button';

  function appendRow(reminder) {
    const hasValue = Number.isFinite(reminder?.minutesBefore);
    const minutes = hasValue ? reminder.minutesBefore : 15;
    const offset = select(offsetOptions(t, hasValue ? minutes : null), String(minutes),
      { class: 'reminder-offset', 'data-role': 'minutes', 'aria-label': t('reminders') });
    const remove = h('button', {
      type: 'button',
      class: 'icon-btn reminder-remove',
      title: t('reminderRemove'),
      'aria-label': t('reminderRemove'),
      onclick: () => {
        row.remove();
        refresh();
      }
    }, [createIcon('trash')]);
    const row = h('div', {
      class: 'reminder-row',
      dataset: { method: REMINDER_METHODS.includes(reminder?.method) ? reminder.method : 'popup' }
    }, [offset, remove]);
    // Re-appending the add button keeps it below the last row.
    list.append(row, addButton);
    return row;
  }

  function refresh() {
    const count = list.querySelectorAll('.reminder-row').length;
    addButton.classList.toggle('hidden', count >= REMINDER_MAX_COUNT);
    addButton.setAttribute('aria-disabled', count >= REMINDER_MAX_COUNT ? 'true' : 'false');
  }

  for (const reminder of Array.isArray(reminders) ? reminders.slice(0, REMINDER_MAX_COUNT) : []) appendRow(reminder);
  list.append(addButton);
  refresh();

  return {
    element: list,
    value() {
      const rows = [];
      for (const row of list.querySelectorAll('.reminder-row')) {
        const minutes = row.querySelector('[data-role="minutes"]')?.value ?? '';
        if (minutes === '') continue;
        const value = Number(minutes);
        if (!Number.isFinite(value) || value < 0) continue;
        const method = row.dataset.method;
        rows.push({ minutesBefore: Math.round(value), method: REMINDER_METHODS.includes(method) ? method : 'popup' });
      }
      return rows.slice(0, REMINDER_MAX_COUNT);
    },
    count() {
      return list.querySelectorAll('.reminder-row').length;
    }
  };
}
