// Dock -> Popup dismiss state machine (DCK-03/DCK-04, UX-DOCK-01).
//
// The host only knows about window deactivation; a popup opened by hover is
// never activated, so it never receives Deactivated and the UI has to own the
// hover-close path. Five rules keep the crossing safe:
//   1. a hover-opened popup starts with a crossing budget, so the pointer has
//      time to travel from the dock orb into the popup through the gap;
//   2. that budget is a layout constant (never shorter than
//      DOCK_HOVER_CROSSING_MIN_MS), not the user's close delay: the dock and
//      the popup are two boxes of one native window, so the gap crossing
//      delivers no pointer event to the page at all;
//   3. the host is the authority while it can see the real cursor: it reports
//      dock, crossing, popup or outside, and a safe region cancels the deadline
//      without waiting for a page event (Windows build);
//   4. the pointer entering the panel cancels the deadline, and a later leave
//      re-arms it with the configured close delay (that is the "final leave"
//      that dismisses the popup) when no host region is tracking;
//   5. a pin, an open modal, the platform context menu or a focused text field
//      suspend the dismissal until the condition clears.
// The timer is injected so every transition can be unit tested without a clock.
import {
  HOVER_CLOSE_DELAY_DEFAULT_MS, HOVER_CLOSE_DELAY_MIN_MS, HOVER_CLOSE_DELAY_MAX_MS
} from '../core/storage.js';

// The pointer has to travel from the orb centre to the popup edge over the
// desktop, where the page receives no events, so the crossing budget is a
// constant of the layout and not the user's close delay. 1500 ms covers the
// documented 56 DIP gap (12 DIP gap + half the dock) at a slow walking pace
// without keeping an ignored hover open for long. It is only the fallback when
// the host cannot report the real pointer region (the browser build).
export const DOCK_HOVER_CROSSING_MIN_MS = 1500;

export const PIN_STATES = Object.freeze(['none', 'temp', 'sticky']);

// The regions the host can report. `unknown` means the host has no cursor
// sample yet (or lost it), so the layout budget stays in charge.
export const POINTER_REGIONS = Object.freeze(['unknown', 'dock', 'crossing', 'popup', 'outside']);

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

export function normalizePointerRegion(value) {
  return POINTER_REGIONS.includes(value) ? value : 'unknown';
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
  let region = 'unknown';
  // True once the host has reported a real region this session: from then on
  // the host owns the crossing and a page boundary event must not arm a second,
  // competing deadline (chromium can deliver pointerleave before the next host
  // sample).
  let hostTracked = false;

  // Any region the host can name except "outside" is a safe place for the
  // pointer: the dock box, the corridor between the boxes, or the popup box.
  const safeRegion = () => region === 'dock' || region === 'crossing' || region === 'popup';
  const blocked = () => !open || pointerInside || safeRegion() || pin !== 'none' || suppressed;
  // Before the pointer has been inside the panel the session is still being
  // crossed, so the deadline is the crossing budget rather than the close
  // delay. Once the host reported a real region (or the pointer has entered),
  // the user's close delay applies.
  const nextDelay = () => (entered || hostTracked ? delay : Math.max(delay, DOCK_HOVER_CROSSING_MIN_MS));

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
    get region() { return region; },
    get hostTracked() { return hostTracked; },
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
      region = 'unknown';
      hostTracked = false;
      cancel();
      if (source !== 'hover') return false;
      return arm();
    },
    closed() {
      open = false;
      source = 'user';
      entered = false;
      pointerInside = false;
      region = 'unknown';
      hostTracked = false;
      return cancel();
    },
    enter() {
      pointerInside = true;
      entered = true;
      return cancel();
    },
    leave() {
      pointerInside = false;
      // With a live host tracker the next region sample decides; arming here
      // would race that sample with a second deadline.
      if (hostTracked) return false;
      return arm();
    },
    // The host's cursor sample for this popup session. A safe region (the dock
    // box, the corridor between the boxes, the popup box) keeps the popup open
    // without a deadline; `outside` arms the user's close delay. `unknown`
    // falls back to the layout budget (the browser build or a lost sample).
    setPointerRegion(value) {
      const next = normalizePointerRegion(value);
      if (next === region) {
        if (next === 'dock' || next === 'crossing' || next === 'popup') cancel();
        return region;
      }
      region = next;
      if (!open) return region;
      hostTracked = next !== 'unknown';
      if (next === 'popup') {
        pointerInside = true;
        entered = true;
        cancel();
      } else if (next === 'dock' || next === 'crossing') {
        pointerInside = false;
        cancel();
      } else if (next === 'outside') {
        pointerInside = false;
        if (source === 'hover' || entered) arm();
      } else if (source === 'hover' && !entered) {
        arm();
      }
      return region;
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
