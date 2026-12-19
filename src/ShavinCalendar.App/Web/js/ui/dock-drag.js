// Dock drag gesture (DCK-05): a pointer press on the dock orb becomes a real
// window drag only after the pointer has travelled far enough. The threshold
// is what separates a click (open the popup) from a drag (move the dock), so
// the decision is a pure state machine that can be tested without a window.
export const DOCK_DRAG_THRESHOLD_DEFAULT_PX = 5;
export const DOCK_DRAG_THRESHOLD_MIN_PX = 2;
export const DOCK_DRAG_THRESHOLD_MAX_PX = 16;
// The click that a browser may synthesize after a native drag is swallowed for
// a short window; a new pointer press clears the window immediately.
export const DOCK_CLICK_SUPPRESS_MS = 300;

export function clampDragThreshold(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DOCK_DRAG_THRESHOLD_DEFAULT_PX;
  return Math.min(DOCK_DRAG_THRESHOLD_MAX_PX, Math.max(DOCK_DRAG_THRESHOLD_MIN_PX, Math.round(numeric)));
}

export function createDockDragTracker({
  thresholdPx = DOCK_DRAG_THRESHOLD_DEFAULT_PX,
  onDragStart = () => {}
} = {}) {
  let threshold = clampDragThreshold(thresholdPx);
  let origin = null;
  let dragged = false;
  let activePointer = null;

  const reset = () => {
    origin = null;
    dragged = false;
    activePointer = null;
  };

  return {
    get thresholdPx() { return threshold; },
    setThreshold(value) { threshold = clampDragThreshold(value); },
    get dragging() { return dragged; },
    get tracking() { return origin !== null; },

    // Only the primary mouse button starts a gesture; a secondary click must
    // keep whatever the platform context menu does.
    pointerDown({ x, y, pointerId = 0, button = 0, primary = true } = {}) {
      if (!primary || button !== 0) return false;
      const startX = Number(x);
      const startY = Number(y);
      if (!Number.isFinite(startX) || !Number.isFinite(startY)) return false;
      origin = { x: startX, y: startY };
      dragged = false;
      activePointer = pointerId;
      return true;
    },

    // Returns true exactly once per gesture, on the move that crosses the
    // threshold; that is the moment the host may start the native DragMove.
    pointerMove({ x, y, pointerId = 0, buttons = 1 } = {}) {
      if (!origin || pointerId !== activePointer) return false;
      // A move after the button was released must not start a drag; the
      // pointerup that ends the gesture is still allowed to report it.
      if ((Number(buttons) & 1) !== 1) return false;
      if (dragged) return false;
      const dx = Number(x) - origin.x;
      const dy = Number(y) - origin.y;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      if (Math.hypot(dx, dy) < threshold) return false;
      dragged = true;
      // The origin lets a consumer that also owns the panel box (the portable
      // web build) replay the whole gesture from the press point.
      onDragStart({ x: Number(x), y: Number(y), dx, dy, originX: origin.x, originY: origin.y });
      return true;
    },

    // `drag` means the threshold was crossed; `tap` means the pointer stayed
    // inside the threshold and the click may open the popup.
    pointerUp({ pointerId = 0 } = {}) {
      if (!origin) return { drag: false, tap: false };
      if (pointerId !== activePointer) return { drag: dragged, tap: false };
      const result = { drag: dragged, tap: !dragged };
      reset();
      return result;
    },

    pointerCancel() {
      const wasDragging = dragged;
      reset();
      return wasDragging;
    },

    reset
  };
}
