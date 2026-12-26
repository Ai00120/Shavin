// Dock hover-open state machine (DCK-02): a bounded lifecycle with an explicit
// transition guard so one hover session produces exactly one Popup request.
//
//   idle -> pending (delay armed) -> opening (request sent, host not yet
//   confirmed) -> open (host confirmed popup) -> closing (close requested,
//   host not yet confirmed dock) -> idle (host confirmed dock)
//   idle/pending -> dragging (native move in progress) -> idle
//
// Pointer leave before the delay elapses returns pending to idle; a click
// never waits and is the documented immediate fallback. The timer is injected
// so the transition rules can be unit tested without a real clock. The
// opening guard is released only on host confirmation, valid cancellation or
// a genuine transition failure — never by a timeout as a normal mechanism.
import {
  HOVER_OPEN_DELAY_DEFAULT_MS, HOVER_OPEN_DELAY_MIN_MS, HOVER_OPEN_DELAY_MAX_MS
} from '../core/storage.js';

export function clampHoverDelay(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return HOVER_OPEN_DELAY_DEFAULT_MS;
  return Math.min(HOVER_OPEN_DELAY_MAX_MS, Math.max(HOVER_OPEN_DELAY_MIN_MS, Math.round(numeric)));
}

// Hover opening responds only to a pointer capable of genuine hover. Touch
// taps fire pointerenter in some engines but have no hover, so they must
// never arm the delay; mouse and hover-capable pen do. A missing type (a
// synthetic event in a test, or an engine that omits it) is treated as
// hover-capable so existing callers keep working. Keyboard focus never
// reaches this gate — it is not a pointer event at all.
export const HOVER_POINTER_TYPES = Object.freeze(['mouse', 'pen']);

export function hoverPointerAllowed(pointerType) {
  if (pointerType === undefined || pointerType === null || pointerType === '') return true;
  return HOVER_POINTER_TYPES.includes(String(pointerType).toLowerCase());
}

// Hover must never fight the surface that already has the user's attention.
// Full mode and any open modal suppress it, and the persisted switch can turn
// it off entirely. The transition guard is part of the gate: while a surface
// switch is unconfirmed, while an opening request is awaiting host
// confirmation, or while a drag owns the pointer, no new hover may arm —
// even if the page still reports the dock mode optimistically.
export function hoverOpenAllowed({
  mode = 'dock',
  enabled = true,
  modalOpen = false,
  surfaceSwitching = false,
  opening = false,
  dragging = false
} = {}) {
  return Boolean(enabled) && mode === 'dock' && !modalOpen && !surfaceSwitching && !opening && !dragging;
}

export const HOVER_STATES = Object.freeze(['idle', 'pending', 'opening', 'open', 'closing', 'dragging']);

export function createHoverOpenMachine({
  delayMs = HOVER_OPEN_DELAY_DEFAULT_MS,
  schedule = (callback, ms) => setTimeout(callback, ms),
  cancelSchedule = (id) => clearTimeout(id),
  onOpen = () => {}
} = {}) {
  let delay = clampHoverDelay(delayMs);
  let timer = null;
  let state = 'idle';
  let sessionId = 0;

  const cancelTimer = () => {
    if (timer === null) return false;
    cancelSchedule(timer);
    timer = null;
    return true;
  };

  const cancel = () => {
    // Only a pending delay can be cancelled. An opening request has already
    // reached the host and is released by host confirmation or an explicit
    // failure, never by a stray leave/cancel.
    if (state !== 'pending') return false;
    cancelTimer();
    state = 'idle';
    return true;
  };

  return {
    get delayMs() { return delay; },
    setDelay(value) { delay = clampHoverDelay(value); },
    get state() { return state; },
    get sessionId() { return sessionId; },
    get opening() { return state === 'opening'; },
    pending() { return timer !== null; },
    // Returns whether a timer is armed after the call. A second enter while
    // pending keeps the original deadline instead of restarting it. An enter
    // while opening/open/closing/dragging is refused so repeated pointer
    // events cannot create a second opening request for the same session.
    enter({ enabled = true } = {}) {
      if (!enabled) {
        cancel();
        return false;
      }
      if (state === 'pending') return true;
      if (state !== 'idle') return false;
      sessionId += 1;
      const session = sessionId;
      state = 'pending';
      timer = schedule(() => {
        timer = null;
        state = 'opening';
        // onOpen returns false when the gate refuses the request (modal,
        // mode change, guard). That is a valid cancellation: the machine
        // returns to idle instead of holding the opening guard.
        const accepted = onOpen(session);
        if (accepted === false) state = 'idle';
      }, delay);
      return true;
    },
    leave() { return cancel(); },
    cancel,
    // Host confirmation that the popup box is now live.
    confirmOpened() {
      if (state !== 'opening') return false;
      state = 'open';
      return true;
    },
    // A close has been requested; the guard holds until the dock is confirmed.
    beginClosing() {
      if (state !== 'open' && state !== 'opening') return false;
      state = 'closing';
      return true;
    },
    // Host confirmation that the dock box is live again (or a valid
    // cancellation that ends the session without a popup).
    confirmClosed() {
      if (state !== 'open' && state !== 'closing' && state !== 'opening') return false;
      cancelTimer();
      state = 'idle';
      return true;
    },
    // A genuine transition failure (the host refused or the request never
    // reached it). This is the only failure release; a timeout is never a
    // normal transition.
    failOpening() {
      if (state !== 'opening') return false;
      state = 'idle';
      return true;
    },
    beginDrag() {
      if (state === 'opening' || state === 'open' || state === 'closing') return false;
      cancelTimer();
      state = 'dragging';
      return true;
    },
    endDrag() {
      if (state !== 'dragging') return false;
      state = 'idle';
      return true;
    }
  };
}
