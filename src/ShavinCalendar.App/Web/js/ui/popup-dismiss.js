// Dock -> Popup dismiss state machine (DCK-03/DCK-04).
//
// The host only knows about window deactivation; a popup opened by hover is
// never activated, so it never receives Deactivated and the UI has to own the
// hover-close path. Three rules keep the crossing safe:
//   1. a hover-opened popup starts with a grace deadline, so the pointer has
//      time to travel from the dock orb into the popup through the gap;
//   2. the pointer entering the popup cancels the deadline, and a later leave
//      re-arms it (that is the "final leave" that dismisses the popup);
//   3. a pin, an open modal, the platform context menu or a focused text field
//      suspend the dismissal until the condition clears.
// The timer is injected so every transition can be unit tested without a clock.
import {
  HOVER_CLOSE_DELAY_DEFAULT_MS, HOVER_CLOSE_DELAY_MIN_MS, HOVER_CLOSE_DELAY_MAX_MS
} from '../core/storage.js';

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
  let open = false;
  let pointerInside = false;
  let pin = 'none';
  let suppressed = false;

  const blocked = () => !open || pointerInside || pin !== 'none' || suppressed;

  const cancel = () => {
    if (timer === null) return false;
    cancelSchedule(timer);
    timer = null;
    return true;
  };

  const arm = () => {
    if (timer !== null) return true;
    if (blocked()) return false;
    timer = schedule(() => {
      timer = null;
      // The deadline can become obsolete while it waits (a pin, a modal, or
      // the pointer returning); re-check instead of closing blindly.
      if (blocked()) return;
      open = false;
      pointerInside = false;
      onClose();
    }, delay);
    return true;
  };

  return {
    get delayMs() { return delay; },
    setDelay(value) { delay = clampCloseDelay(value); },
    get open() { return open; },
    get pinned() { return pin; },
    get pointerInside() { return pointerInside; },
    get suppressed() { return suppressed; },
    pending() { return timer !== null; },

    // Only a hover open needs the crossing grace period; a click is deliberate
    // and the pointer is still on the dock when the popup appears.
    opened({ source = 'user' } = {}) {
      open = true;
      pointerInside = false;
      cancel();
      if (source !== 'hover') return false;
      return arm();
    },
    closed() {
      open = false;
      pointerInside = false;
      return cancel();
    },
    enter() {
      pointerInside = true;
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
