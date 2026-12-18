// Dock -> Popup dismiss state machine (DCK-03/DCK-04).
//
// The host only knows about window deactivation; a popup opened by hover is
// never activated, so it never receives Deactivated and the UI has to own the
// hover-close path. Four rules keep the crossing safe:
//   1. a hover-opened popup starts with a crossing budget, so the pointer has
//      time to travel from the dock orb into the popup through the gap;
//   2. that budget is a layout constant (never shorter than
//      DOCK_HOVER_CROSSING_MIN_MS), not the user's close delay: the dock and
//      the popup are two native window boxes, so the gap crossing delivers no
//      pointer event to the page at all and the deadline has to cover the
//      whole walk;
//   3. the pointer entering the panel cancels the deadline, and a later leave
//      re-arms it with the configured close delay (that is the "final leave"
//      that dismisses the popup);
//   4. a pin, an open modal, the platform context menu or a focused text field
//      suspend the dismissal until the condition clears.
// The timer is injected so every transition can be unit tested without a clock.
import {
  HOVER_CLOSE_DELAY_DEFAULT_MS, HOVER_CLOSE_DELAY_MIN_MS, HOVER_CLOSE_DELAY_MAX_MS
} from '../core/storage.js';

// The pointer has to travel from the orb centre to the popup edge over the
// desktop, where the page receives no events, so the crossing budget is a
// constant of the layout and not the user's close delay. 1500 ms covers the
// documented 56 DIP gap (12 DIP gap + half the dock) at a slow walking pace
// without keeping an ignored hover open for long.
export const DOCK_HOVER_CROSSING_MIN_MS = 1500;

export const PIN_STATES = Object.freeze(['none', 'temp', 'sticky']);

export function clampCloseDelay(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return HOVER_CLOSE_DELAY_DEFAULT_MS;
  return Math.min(HOVER_CLOSE_DELAY_MAX_MS, Math.max(HOVER_CLOSE_DELAY_MIN_MS, Math.round(numeric)));
}

// `temp` lasts for the current popup session, `sticky` is the persisted
// preference that survives a restart, `none` is the default.
export function normalizePin(value) {
  return PIN_STATES.includes(value) ? value : 'none';
}

export function nextPinState(pin) {
  const current = normalizePin(pin);
  return current === 'none' ? 'temp' : current === 'temp' ? 'sticky' : 'none';
}

export function dismissSuppressed({
  pin = 'none', modalOpen = false, contextMenuOpen = false, inputFocused = false, modalClosing = false
} = {}) {
  return normalizePin(pin) !== 'none' || Boolean(modalOpen) || Boolean(contextMenuOpen) || Boolean(inputFocused) || Boolean(modalClosing);
}

export function createPopupDismissMachine({
  closeDelayMs = HOVER_CLOSE_DELAY_DEFAULT_MS,
  schedule = (callback, ms) => setTimeout(callback, ms),
  cancelSchedule = (id) => clearTimeout(id),
  onClose = () => {}
} = {}) {
  let delay = clampCloseDelay(closeDelayMs);
  let timer = null;
  let timerDelay = null;
  let open = false;
  let source = 'user';
  let entered = false;
  let pointerInside = false;
  let pin = 'none';
  let suppressed = false;

  const blocked = () => !open || pointerInside || pin !== 'none' || suppressed;
  // Before the pointer has been inside the panel the session is still being
  // crossed, so the deadline is the crossing budget rather than the close delay.
  const nextDelay = () => (entered ? delay : Math.max(delay, DOCK_HOVER_CROSSING_MIN_MS));

  const cancel = () => {
    if (timer === null) return false;
    cancelSchedule(timer);
    timer = null;
    timerDelay = null;
    return true;
  };

  const arm = () => {
    if (timer !== null) return true;
    if (blocked()) return false;
    const ms = nextDelay();
    timer = schedule(() => {
      timer = null;
      timerDelay = null;
      // The deadline can become obsolete while it waits (a pin, a modal, or
      // the pointer returning); re-check instead of closing blindly.
      if (blocked()) return;
      open = false;
      pointerInside = false;
      entered = false;
      source = 'user';
      onClose();
    }, ms);
    timerDelay = ms;
    return true;
  };

  return {
    get delayMs() { return delay; },
    setDelay(value) { delay = clampCloseDelay(value); },
    get open() { return open; },
    get source() { return source; },
    get entered() { return entered; },
    get pinned() { return pin; },
    get pointerInside() { return pointerInside; },
    get suppressed() { return suppressed; },
    pending() { return timer !== null; },
    // The delay of the armed deadline: the crossing budget until the pointer
    // has been inside the panel, the configured close delay after that.
    get deadlineMs() { return timerDelay; },

    // A hover open needs the crossing budget; a deliberate open (click, tray,
    // hotkey) starts with no deadline at all and only arms one after the
    // pointer has left the panel.
    opened({ source: openSource = 'user' } = {}) {
      open = true;
      source = openSource === 'hover' ? 'hover' : openSource === 'click' ? 'click' : 'user';
      entered = false;
      pointerInside = false;
      cancel();
      if (source !== 'hover') return false;
      return arm();
    },
    closed() {
      open = false;
      source = 'user';
      entered = false;
      pointerInside = false;
      return cancel();
    },
    enter() {
      pointerInside = true;
      entered = true;
      return cancel();
    },
    leave() {
      pointerInside = false;
      return arm();
    },
    setPin(value) {
      pin = normalizePin(value);
      if (pin !== 'none') cancel();
      return pin;
    },
    cyclePin() {
      return this.setPin(nextPinState(pin));
    },
    setSuppressed(value) {
      const next = Boolean(value);
      if (next === suppressed) return suppressed;
      suppressed = next;
      if (suppressed) cancel();
      else arm();
      return suppressed;
    },
    cancel
  };
}
