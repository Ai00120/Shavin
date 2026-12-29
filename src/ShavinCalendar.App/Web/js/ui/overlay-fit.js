// Where a body-level notice can be shown (UI-01 / R-11).
//
// The toast and the reminder tray are `position:fixed` inside the single native
// window, and the dock is that window at 76–100 DIP. A notice raised while the
// orb is the viewport would be clipped to it and effectively invisible, so the
// notice is queued instead and shown when a surface with room is active. The
// policy is pure and measures the viewport, which is the real constraint in
// both the host and the browser fallback.
export const OVERLAY_MIN_WIDTH = 240;
export const OVERLAY_MIN_HEIGHT = 160;
export const OVERLAY_QUEUE_MAX = 3;

// A failure is what the user must not miss, so it outranks a later success
// message; an equal rank keeps the newer message, which describes the state now.
const KIND_RANK = { error: 3, warning: 2, success: 1 };

export function canHostOverlay({ width, height } = {}) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return true;
  return w >= OVERLAY_MIN_WIDTH && h >= OVERLAY_MIN_HEIGHT;
}

export function pushPendingOverlay(queue, item) {
  const list = Array.isArray(queue) ? queue : [];
  const message = typeof item?.message === 'string' ? item.message : '';
  if (!message.trim()) return [...list];
  const kind = typeof item?.kind === 'string' ? item.kind : '';
  const entry = { message, kind };
  // An Undo action travels with its own message: a notice deferred because the
  // dock is too small still shows a working Undo button when it is painted.
  if (item?.action && typeof item.action.label === 'string' && item.action.label.trim()) {
    entry.action = item.action;
  }
  if (Number.isFinite(item?.expiresAt)) entry.expiresAt = item.expiresAt;
  const next = [...list, entry];
  // The queue is bounded, but an entry that carries an action is never the one
  // evicted: a plain save notice must not take the Undo away (SHV-04).
  while (next.length > OVERLAY_QUEUE_MAX) {
    const index = next.findIndex((candidate) => !candidate.action);
    if (index < 0) break;
    next.splice(index, 1);
  }
  return next;
}

/** Drops a queued action whose Undo window closed while it waited. */
export function pruneExpiredOverlays(queue, now = Date.now()) {
  if (!Array.isArray(queue)) return [];
  return queue.filter((item) => !Number.isFinite(item?.expiresAt) || item.expiresAt > now);
}

export function nextPendingOverlay(queue) {
  if (!Array.isArray(queue) || queue.length === 0) return null;
  let best = queue[0];
  let bestRank = KIND_RANK[best.kind] ?? 0;
  for (const item of queue.slice(1)) {
    const rank = KIND_RANK[item.kind] ?? 0;
    if (rank >= bestRank) {
      best = item;
      bestRank = rank;
    }
  }
  return best;
}
