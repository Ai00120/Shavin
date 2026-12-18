// The actionable reminder surface (P5-03 / REM-02).
//
// A fired reminder appears as a card in a body-level tray.  The five user
// actions live here because a native Windows toast cannot carry buttons without
// the native scheduler (P5-04), and the UI layer is where they are testable.
// The tray only renders and reports the gesture; `app.js` owns the state
// machine, the persistence and the notification.
import { h, byId } from './dom.js';
import { canHostOverlay } from './overlay-fit.js';
import {
  REMINDER_ACTION_LABEL_KEYS, REMINDER_SNOOZE_OPTIONS, REMINDER_SNOOZE_DEFAULT_MINUTES
} from '../core/reminders.js';

const ACTION_CLASS = {
  done: 'primary-btn',
  later: 'subtle-btn',
  snooze: 'subtle-btn',
  reschedule: 'subtle-btn',
  cancel: 'subtle-btn'
};

/**
 * Creates the tray controller.  `show` is idempotent per reminder key, so a
 * repeated poll cannot stack two cards for the same delivery.
 *
 * A card is a body-level element inside the current native window, so a
 * reminder that fires while the window is the dock orb waits in `pending` and
 * `flush` renders it once a surface with room is active (UI-01).
 */
export function createReminderTray({ t, onAction }) {
  const root = byId('reminderTray');
  const cards = new Map();
  const pending = [];

  function canShow() {
    return canHostOverlay({ width: window.innerWidth, height: window.innerHeight });
  }

  function syncVisibility() {
    if (!root) return;
    root.classList.toggle('hidden', cards.size === 0);
  }

  function actionButton(item, action) {
    const btn = h('button', {
      type: 'button',
      class: ACTION_CLASS[action],
      'data-action': action,
      onclick: () => onAction({ key: item.key, action, item })
    }, t(REMINDER_ACTION_LABEL_KEYS[action]));
    return btn;
  }

  function show(item) {
    if (!root || !item?.key || cards.has(item.key) || pending.some((entry) => entry.key === item.key)) return null;
    if (!canShow()) {
      pending.push(item);
      return null;
    }
    const snoozeSelect = h('select', {
      class: 'reminder-snooze',
      'data-role': 'snooze-minutes',
      'aria-label': t('reminderSnoozeMinutes')
    }, REMINDER_SNOOZE_OPTIONS.map((minutes) => h('option', {
      value: String(minutes),
      selected: minutes === REMINDER_SNOOZE_DEFAULT_MINUTES
    }, t('reminderSnoozeOption', { n: minutes }))));
    const snoozeButton = h('button', {
      type: 'button',
      class: 'subtle-btn',
      'data-action': 'snooze',
      onclick: () => onAction({ key: item.key, action: 'snooze', minutes: Number(snoozeSelect.value), item })
    }, t(REMINDER_ACTION_LABEL_KEYS.snooze));

    const card = h('div', {
      class: 'reminder-card',
      role: 'group',
      'aria-label': item.title || t('reminders'),
      dataset: { reminderKey: item.key }
    }, [
      h('div', { class: 'reminder-card-head' }, [
        h('strong', { class: 'reminder-card-title', text: item.title || t('reminders') }),
        h('span', { class: 'reminder-card-time' }, item.time || '')
      ]),
      h('div', { class: 'reminder-card-meta', text: item.meta || '' }),
      h('div', { class: 'reminder-card-actions' }, [
        actionButton(item, 'done'),
        actionButton(item, 'later'),
        h('div', { class: 'reminder-snooze-row' }, [snoozeSelect, snoozeButton]),
        actionButton(item, 'reschedule'),
        actionButton(item, 'cancel')
      ])
    ]);
    root.append(card);
    cards.set(item.key, card);
    syncVisibility();
    return card;
  }

  function remove(key) {
    const index = pending.findIndex((entry) => entry.key === key);
    if (index >= 0) pending.splice(index, 1);
    const card = cards.get(key);
    if (!card) return false;
    card.remove();
    cards.delete(key);
    syncVisibility();
    return true;
  }

  function clear() {
    pending.length = 0;
    for (const card of cards.values()) card.remove();
    cards.clear();
    syncVisibility();
  }

  // Renders the deferred cards once the window can hold them; a card that is
  // still not showable stays queued for the next surface change.
  function flush() {
    if (!root || pending.length === 0 || !canShow()) return 0;
    const items = pending.splice(0, pending.length);
    let shown = 0;
    for (const item of items) if (show(item)) shown += 1;
    return shown;
  }

  return {
    element: root,
    show,
    remove,
    clear,
    flush,
    has: (key) => cards.has(key) || pending.some((entry) => entry.key === key),
    pendingCount: () => pending.length,
    keys: () => [...cards.keys()],
    size: () => cards.size
  };
}
