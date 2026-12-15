// Dock hover-open state machine (DCK-02): Idle -> Pending(delay) -> Open.
// Pointer leave before the delay elapses returns to Idle; a click never waits
// and is the documented immediate fallback. The timer is injected so the
// transition rules can be unit tested without a real clock.
import {
  HOVER_OPEN_DELAY_DEFAULT_MS, HOVER_OPEN_DELAY_MIN_MS, HOVER_OPEN_DELAY_MAX_MS
} from '../core/storage.js';

export function clampHoverDelay(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return HOVER_OPEN_DELAY_DEFAULT_MS;
  return Math.min(HOVER_OPEN_DELAY_MAX_MS, Math.max(HOVER_OPEN_DELAY_MIN_MS, Math.round(numeric)));
}

// Hover must never fight the surface that already has the user's attention.
// Full mode and any open modal suppress it, and the persisted switch can turn
// it off entirely.
export function hoverOpenAllowed({ mode = 'dock', enabled = true, modalOpen = false } = {}) {
  return Boolean(enabled) && mode === 'dock' && !modalOpen;
}

export function createHoverOpenMachine({
  delayMs = HOVER_OPEN_DELAY_DEFAULT_MS,
  schedule = (callback, ms) => setTimeout(callback, ms),
  cancelSchedule = (id) => clearTimeout(id),
  onOpen = () => {}
} = {}) {
  let delay = clampHoverDelay(delayMs);
  let timer = null;

  const cancel = () => {
    if (timer === null) return false;
    cancelSchedule(timer);
    timer = null;
    return true;
  };

  return {
    get delayMs() { return delay; },
    setDelay(value) { delay = clampHoverDelay(value); },
    pending() { return timer !== null; },
    // Returns whether a timer is armed after the call. A second enter while
    // pending keeps the original deadline instead of restarting it.
    enter({ enabled = true } = {}) {
      if (!enabled) {
        cancel();
        return false;
      }
      if (timer !== null) return true;
      timer = schedule(() => {
        timer = null;
        onOpen();
      }, delay);
      return true;
    },
    leave() { return cancel(); },
    cancel
  };
}
