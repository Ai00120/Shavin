// In-app dock hint (SHV-08). The dock control used to carry a native `title`,
// which Chromium paints as an OS-level balloon: the balloon is positioned once
// and does not follow the capsule when the host moves or resizes the one native
// window, so it stayed detached on the desktop after a dock -> popup/full
// transition. The page now owns the hint: a clamped bubble whose box is
// recomputed from the live anchor and the visible viewport, and a small state
// machine whose timers can never fire into a session that already ended.
//
// The module is pure (no DOM, clock, storage or network): the caller measures
// the boxes, injects the timer functions and paints the result.

export const TOOLTIP_SHOW_DELAY_MS = 600;
export const TOOLTIP_DELAY_MIN_MS = 100;
export const TOOLTIP_DELAY_MAX_MS = 3000;
export const TOOLTIP_GAP_PX = 8;
export const TOOLTIP_MARGIN_PX = 6;

// A hint is a pointer affordance, so only a pointer that can genuinely hover
// arms one. Touch taps fire pointerenter in some engines but have no hover and
// the tap itself is the activation path. This list mirrors `hoverPointerAllowed`
// in `ui/dock-hover.js`; a unit test keeps the two declarations in sync.
export const TOOLTIP_POINTER_TYPES = Object.freeze(['mouse', 'pen']);

export function tooltipPointerAllowed(pointerType) {
  if (pointerType === undefined || pointerType === null || pointerType === '') return true;
  return TOOLTIP_POINTER_TYPES.includes(String(pointerType).toLowerCase());
}

export function clampTooltipDelay(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return TOOLTIP_SHOW_DELAY_MS;
  return Math.min(TOOLTIP_DELAY_MAX_MS, Math.max(TOOLTIP_DELAY_MIN_MS, Math.round(numeric)));
}

const number = (value, fallback = 0) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};

const normalizeBox = (value) => {
  const box = value && typeof value === 'object' ? value : {};
  return {
    left: number(box.left),
    top: number(box.top),
    width: Math.max(0, number(box.width)),
    height: Math.max(0, number(box.height))
  };
};

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

const overlaps = (a, b) => a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height;

// Places the bubble against the dock control without ever leaving the visible
// viewport. Below is preferred (the capsule sits on a screen edge, so "below"
// is the reading direction of a dock), above is the fallback, and when neither
// side has room -- the native dock window *is* the capsule, so its viewport has
// no space outside the anchor -- the bubble is still clamped inside the
// viewport and reported as `inside` instead of hanging off the screen.
export function placeDockTooltip({
  anchor, tooltip, viewport, gap = TOOLTIP_GAP_PX, margin = TOOLTIP_MARGIN_PX
} = {}) {
  const anchorBox = normalizeBox(anchor);
  const tooltipBox = normalizeBox(tooltip);
  const viewportBox = normalizeBox(viewport);
  const gapPx = Math.max(0, number(gap, TOOLTIP_GAP_PX));
  const marginPx = Math.max(0, number(margin, TOOLTIP_MARGIN_PX));

  const availableWidth = Math.max(0, viewportBox.width - marginPx * 2);
  const width = Math.min(tooltipBox.width, availableWidth);
  const height = tooltipBox.height;

  const spaceBelow = viewportBox.height - (anchorBox.top + anchorBox.height) - gapPx - marginPx;
  const spaceAbove = anchorBox.top - gapPx - marginPx;

  let placement;
  let top;
  if (height <= spaceBelow) {
    placement = 'below';
    top = anchorBox.top + anchorBox.height + gapPx;
  } else if (height <= spaceAbove) {
    placement = 'above';
    top = anchorBox.top - gapPx - height;
  } else {
    placement = spaceBelow >= spaceAbove ? 'below' : 'above';
    top = placement === 'below'
      ? anchorBox.top + anchorBox.height + gapPx
      : anchorBox.top - gapPx - height;
  }

  const left = anchorBox.left + ((anchorBox.width - width) / 2);
  const maxLeft = viewportBox.width - marginPx - width;
  const maxTop = viewportBox.height - marginPx - height;
  const box = {
    left: clamp(left, marginPx, maxLeft),
    top: clamp(top, marginPx, maxTop),
    width,
    height
  };
  const overlapsAnchor = overlaps(box, anchorBox);
  return {
    placement: overlapsAnchor ? 'inside' : placement,
    side: placement,
    overlapsAnchor,
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
    maxWidth: availableWidth
  };
}

// The tooltip is one hint at a time and none of its paths may fight the
// surface that already has the user's attention. Hover-open (DCK-02) is a
// stronger affordance on the same control, so a hover hint is only offered
// when that machine is switched off; keyboard focus never competes with it.
export function dockTooltipGate({
  mode = 'dock',
  modalOpen = false,
  surfaceSwitching = false,
  dragging = false,
  hoverOpenEnabled = true,
  hoverOpening = false,
  source = 'pointer'
} = {}) {
  if (mode !== 'dock') return { allowed: false, reason: 'mode' };
  if (modalOpen) return { allowed: false, reason: 'modal' };
  if (surfaceSwitching) return { allowed: false, reason: 'switching' };
  if (dragging) return { allowed: false, reason: 'dragging' };
  if (source === 'focus') return { allowed: true, reason: 'focus' };
  if (hoverOpenEnabled) return { allowed: false, reason: 'hover-open' };
  if (hoverOpening) return { allowed: false, reason: 'opening' };
  return { allowed: true, reason: 'idle' };
}

export const TOOLTIP_STATES = Object.freeze(['hidden', 'pending', 'visible']);

// hidden -> pending (delay armed) -> visible; every path out of a session is
// explicit. Each enter takes a session id and the scheduled callback compares
// it, so a timer that survives a mode change, a resize, a drag or a leave
// cannot reopen the hint afterwards.
export function createDockTooltipLifecycle({
  delayMs = TOOLTIP_SHOW_DELAY_MS,
  schedule = (callback, ms) => setTimeout(callback, ms),
  cancelSchedule = (id) => clearTimeout(id),
  onChange = () => {}
} = {}) {
  let delay = clampTooltipDelay(delayMs);
  let state = 'hidden';
  let timer = null;
  let session = 0;

  const setState = (next) => {
    if (state === next) return false;
    const previous = state;
    state = next;
    onChange({ state, previous, visible: state === 'visible' });
    return true;
  };

  const clearTimer = () => {
    if (timer === null) return;
    cancelSchedule(timer);
    timer = null;
  };

  // Every hide ends the session, even when the hint is already hidden: a
  // pending deadline of an earlier approach is invalidated by it.
  const hide = () => {
    session += 1;
    clearTimer();
    setState('hidden');
    return state;
  };

  return {
    get state() { return state; },
    get visible() { return state === 'visible'; },
    get delayMs() { return delay; },
    setDelay(value) { delay = clampTooltipDelay(value); },
    // A pointer that can hover asks for the delayed hint; a repeat enter while
    // pending or visible never restarts the delay.
    pointerEnter({ pointerType } = {}) {
      if (!tooltipPointerAllowed(pointerType)) return state;
      if (state !== 'hidden') return state;
      const id = ++session;
      setState('pending');
      timer = schedule(() => {
        timer = null;
        if (id !== session || state !== 'pending') return;
        setState('visible');
      }, delay);
      return state;
    },
    // Keyboard focus is the same hint without a delay: the user already chose
    // this control, so there is nothing to discover by waiting.
    focus() {
      if (state === 'visible') return state;
      session += 1;
      clearTimer();
      setState('visible');
      return state;
    },
    pointerLeave() { return hide(); },
    blur() { return hide(); },
    escape() { return hide(); },
    // The surface is about to change, the native window is resized or the
    // anchor box is otherwise invalid: drop the hint and the pending deadline.
    invalidate() { return hide(); },
    mode(mode) { return mode === 'dock' ? state : hide(); },
    hide
  };
}
