// Floating panel drag, edge docking and undocking policy for the web build.
// The Windows host owns the same rules in DockSnap/DockGeometry; this module
// gives the portable build (and the unit tests) one pure model of the gesture:
// the panel follows the pointer freely, is clamped into the monitor that owns
// its dropped box, and only sticks to an edge when the drop is within the
// persisted snap distance. It has no DOM, clock, storage or network access.
import {
  DOCK_SNAP_DISTANCE_DEFAULT_PX, DOCK_SNAP_DISTANCE_MAX_PX, DOCK_SNAP_DISTANCE_MIN_PX
} from '../core/storage.js';
import {
  DOCK_DRAG_THRESHOLD_DEFAULT_PX, DOCK_DRAG_THRESHOLD_MAX_PX, DOCK_DRAG_THRESHOLD_MIN_PX
} from './dock-drag.js';

// Mirrors DockSnap.EdgeMargin: the gap kept between the panel and the edge.
export const PANEL_EDGE_MARGIN_PX = 8;

export const PANEL_EDGES = Object.freeze({
  none: 0,
  left: 1,
  top: 2,
  right: 4,
  bottom: 8
});

export function clampSnapDistance(value) {
  const numeric = Number(value);
  if (!Number.isInteger(numeric)) return DOCK_SNAP_DISTANCE_DEFAULT_PX;
  return Math.min(DOCK_SNAP_DISTANCE_MAX_PX, Math.max(DOCK_SNAP_DISTANCE_MIN_PX, numeric));
}

export function clampPanelThreshold(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DOCK_DRAG_THRESHOLD_DEFAULT_PX;
  return Math.min(DOCK_DRAG_THRESHOLD_MAX_PX, Math.max(DOCK_DRAG_THRESHOLD_MIN_PX, Math.round(numeric)));
}

function finite(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

export function normalizePanelBox(box) {
  return {
    left: finite(box?.left),
    top: finite(box?.top),
    width: Math.max(1, finite(box?.width, 1)),
    height: Math.max(1, finite(box?.height, 1))
  };
}

// A work area is a monitor box in the same coordinate space as the panel.
// Damaged entries are dropped instead of being used with NaN coordinates.
export function normalizeWorkAreas(areas) {
  if (!Array.isArray(areas)) return [];
  const result = [];
  for (const area of areas) {
    if (!area) continue;
    const left = Number(area.left);
    const top = Number(area.top);
    const right = Number(area.right);
    const bottom = Number(area.bottom);
    if (![left, top, right, bottom].every(Number.isFinite)) continue;
    if (right <= left || bottom <= top) continue;
    result.push({ left, top, right, bottom });
  }
  return result;
}

function overlap(left, top, right, bottom, area) {
  const width = Math.min(right, area.right) - Math.max(left, area.left);
  const height = Math.min(bottom, area.bottom) - Math.max(top, area.top);
  return width <= 0 || height <= 0 ? 0 : width * height;
}

// The monitor that owns the dropped box: the largest overlap, and when nothing
// overlaps (a gap between displays or a display that was unplugged) the nearest
// one, so a panel can never be stranded off-screen.
export function findPanelWorkArea(areas, box) {
  const list = normalizeWorkAreas(areas);
  if (list.length === 0) return -1;
  const panel = normalizePanelBox(box);
  const right = panel.left + panel.width;
  const bottom = panel.top + panel.height;

  let best = -1;
  let bestOverlap = 0;
  for (let index = 0; index < list.length; index += 1) {
    const area = list[index];
    const areaOverlap = overlap(panel.left, panel.top, right, bottom, area);
    if (areaOverlap > bestOverlap) {
      bestOverlap = areaOverlap;
      best = index;
    }
  }
  if (best >= 0) return best;

  let bestDistance = Infinity;
  for (let index = 0; index < list.length; index += 1) {
    const area = list[index];
    const dx = Math.max(0, area.left - right, panel.left - area.right);
    const dy = Math.max(0, area.top - bottom, panel.top - area.bottom);
    const distance = (dx * dx) + (dy * dy);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}

// Keeps the whole panel inside one work area with the documented DIP gap.
export function clampPanelBox(box, area, margin = PANEL_EDGE_MARGIN_PX) {
  const panel = normalizePanelBox(box);
  const normalized = normalizeWorkAreas([area])[0];
  if (!normalized) return panel;
  const gap = Number.isFinite(margin) && margin > 0 ? margin : 0;
  const minLeft = normalized.left + gap;
  const minTop = normalized.top + gap;
  const maxLeft = normalized.right - panel.width - gap;
  const maxTop = normalized.bottom - panel.height - gap;
  const clamp = (value, min, max) => (max < min ? min : Math.min(Math.max(value, min), max));
  return {
    ...panel,
    left: clamp(panel.left, minLeft, maxLeft),
    top: clamp(panel.top, minTop, maxTop)
  };
}

// Clamp first, then stick to every edge the drop landed within snapDistance of.
// The boundary is inclusive and is measured from the margin, exactly like
// DockSnap.Snap; a distance of 0 disables snapping but still clamps.
export function snapPanelBox(box, area, {
  snapDistance = DOCK_SNAP_DISTANCE_DEFAULT_PX,
  margin = PANEL_EDGE_MARGIN_PX
} = {}) {
  const clamped = clampPanelBox(box, area, margin);
  const normalized = normalizeWorkAreas([area])[0];
  if (!normalized) return { box: clamped, edges: PANEL_EDGES.none, snapped: false };
  const distance = clampSnapDistance(snapDistance);
  if (distance === 0) return { box: clamped, edges: PANEL_EDGES.none, snapped: false };

  const gap = Number.isFinite(margin) && margin > 0 ? margin : 0;
  const minLeft = normalized.left + gap;
  const minTop = normalized.top + gap;
  const maxLeft = normalized.right - clamped.width - gap;
  const maxTop = normalized.bottom - clamped.height - gap;
  let left = clamped.left;
  let top = clamped.top;
  let edges = PANEL_EDGES.none;

  if (Math.abs(left - minLeft) <= distance) {
    left = minLeft;
    edges |= PANEL_EDGES.left;
  } else if (Math.abs(left - maxLeft) <= distance) {
    left = maxLeft;
    edges |= PANEL_EDGES.right;
  }
  if (Math.abs(top - minTop) <= distance) {
    top = minTop;
    edges |= PANEL_EDGES.top;
  } else if (Math.abs(top - maxTop) <= distance) {
    top = maxTop;
    edges |= PANEL_EDGES.bottom;
  }

  return {
    box: { ...clamped, left, top },
    edges,
    snapped: edges !== PANEL_EDGES.none
  };
}

// One drag session. `box` is the resting box; every drag starts from it, and a
// drop replaces it, so repeated dock/undock cycles never drift. The pointer
// threshold is the same click-vs-drag rule as the dock orb.
export function createPanelDrag({
  box,
  workAreas = [],
  snapDistance = DOCK_SNAP_DISTANCE_DEFAULT_PX,
  margin = PANEL_EDGE_MARGIN_PX,
  thresholdPx = DOCK_DRAG_THRESHOLD_DEFAULT_PX,
  onStart = () => {},
  onMove = () => {},
  onDrop = () => {},
  onCancel = () => {}
} = {}) {
  let areas = normalizeWorkAreas(workAreas);
  let distance = clampSnapDistance(snapDistance);
  let threshold = clampPanelThreshold(thresholdPx);
  let resting = normalizePanelBox(box);
  let sessionStart = null;
  let current = { ...resting };
  let origin = null;
  let activePointer = null;
  let dragging = false;

  const reset = () => {
    origin = null;
    activePointer = null;
    dragging = false;
    sessionStart = null;
  };

  const drop = () => {
    const index = findPanelWorkArea(areas, current);
    if (index < 0) {
      return { box: { ...current }, edges: PANEL_EDGES.none, snapped: false, area: null, monitorIndex: -1 };
    }
    const area = areas[index];
    const result = snapPanelBox(current, area, { snapDistance: distance, margin });
    return { ...result, area, monitorIndex: index };
  };

  return {
    get box() { return { ...current }; },
    get restingBox() { return { ...resting }; },
    get dragging() { return dragging; },
    get tracking() { return origin !== null; },
    get thresholdPx() { return threshold; },
    get snapDistance() { return distance; },
    setThreshold(value) { threshold = clampPanelThreshold(value); },
    setSnapDistance(value) { distance = clampSnapDistance(value); },
    setWorkAreas(next) { areas = normalizeWorkAreas(next); },

    pointerDown({ x, y, pointerId = 0, button = 0, primary = true } = {}) {
      if (!primary || button !== 0) return false;
      const startX = Number(x);
      const startY = Number(y);
      if (!Number.isFinite(startX) || !Number.isFinite(startY)) return false;
      sessionStart = { ...resting };
      current = { ...resting };
      origin = { x: startX, y: startY };
      activePointer = pointerId;
      dragging = false;
      return true;
    },

    pointerMove({ x, y, pointerId = 0, buttons = 1 } = {}) {
      if (!origin || pointerId !== activePointer) return false;
      if ((Number(buttons) & 1) !== 1) return false;
      const dx = Number(x) - origin.x;
      const dy = Number(y) - origin.y;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      if (!dragging) {
        if (Math.hypot(dx, dy) < threshold) return false;
        dragging = true;
        onStart({ box: { ...sessionStart }, dx, dy, originX: origin.x, originY: origin.y });
      }
      current = { ...sessionStart, left: sessionStart.left + dx, top: sessionStart.top + dy };
      onMove({ ...current }, { dx, dy });
      return true;
    },

    pointerUp({ pointerId = 0 } = {}) {
      if (!origin) return { box: { ...current }, edges: PANEL_EDGES.none, snapped: false, drag: false, tap: false };
      if (pointerId !== activePointer) {
        return { box: { ...current }, edges: PANEL_EDGES.none, snapped: false, drag: dragging, tap: false };
      }
      const wasDragging = dragging;
      let result = { box: { ...resting }, edges: PANEL_EDGES.none, snapped: false, area: null, monitorIndex: -1 };
      if (wasDragging) {
        result = drop();
        resting = { ...result.box };
        current = { ...result.box };
        onDrop(result);
      } else {
        current = { ...resting };
      }
      reset();
      return { ...result, drag: wasDragging, tap: !wasDragging };
    },

    pointerCancel() {
      const wasDragging = dragging;
      const restore = sessionStart ? { ...sessionStart } : { ...resting };
      reset();
      current = restore;
      if (wasDragging) onCancel(restore);
      return wasDragging;
    },

    // A viewport or monitor change re-clamps the resting box without snapping.
    clampToWorkArea() {
      const index = findPanelWorkArea(areas, resting);
      if (index < 0) return { ...resting };
      const clamped = clampPanelBox(resting, areas[index], margin);
      resting = { ...clamped };
      if (!dragging) current = { ...clamped };
      return { ...clamped };
    },

    reset
  };
}
