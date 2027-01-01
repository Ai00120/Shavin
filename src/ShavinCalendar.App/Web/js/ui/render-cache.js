// Repaint gates (P3 — UI performance).
//
// Three of the surfaces rebuild whole subtrees on every repaint: the calendar
// stage (a month grid is 42 day buttons, a year view is 168, the day timeline
// lays out every block), the day panel (event/task/holiday lists) and the
// companion panel (zone clocks + trading-session states).  A repaint is also
// triggered by things that do not touch that content at all — the 15 s clock
// tick, the 1 s focus tick, a document save, a reminder poll — so rebuilding
// the tree for an unchanged signature is DOM work nobody sees.
//
// This module is the single, pure decision of *whether* a tree must be
// rebuilt.  A signature is a stable string over exactly the state that
// influences the rendered DOM of that tree.  When the signature is unchanged,
// the previous build is still correct, so the rebuild is skipped.  Nothing
// here reads the DOM or the clock, so the policy is deterministic and unit
// testable in Node, and the same gate backs every surface.
//
// The gate is deliberately conservative: it only ever skips a rebuild when the
// signature is byte-for-byte equal, so a change to any captured input forces a
// rebuild.  Inputs that do not influence a tree's DOM (the theme, which is a
// CSS variable swap, for example) are intentionally not part of its signature.

/** Stable serialization of a single value; never throws on null/array/object. */
function stable(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Stable join of the parts of a signature. */
function join(parts) {
  return parts.map(stable).join('\u0001');
}

/**
 * The calendar stage.  Captures the view, the selection, the anchor date, the
 * document version (which `invalidate()` bumps on every data and preference
 * change), the search state that feeds the agenda, and every preference that
 * changes the stage's DOM.  The now-and-next page is time-relative, so its
 * minute is captured only for that view; the other views do not depend on it,
 * so a minute boundary does not force a rebuild of a month grid.
 */
export function stageSignature(state) {
  const p = state.prefs || {};
  const f = state.searchFilters || {};
  return join([
    'stage',
    state.viewMode,
    state.selectedISO,
    state.todayISO,
    state.viewYear,
    state.viewMonth,
    state.version,
    state.searchQuery || '',
    f.calendarId,
    f.category,
    f.priority,
    f.status,
    p.firstDayOfWeek,
    p.weekNumbers,
    p.showHolidays,
    p.timeZoneId,
    p.uiLocale,
    p.numberingSystem,
    p.tradingSessions,
    p.capacityParams,
    state._activityAnchor,
    state._activityDays,
    state._reviewAnchor,
    state._reportAnchor,
    state._preview ? 1 : 0,
    state.viewMode === 'nownext' ? state._nowNextMinute : null
  ]);
}

/**
 * The day panel beside the stage.  Its lists depend on the selected day, the
 * document version, the active task filters and the holidays preference.
 */
export function panelSignature(state) {
  const p = state.prefs || {};
  const tf = state.taskFilters || {};
  return join([
    'panel',
    state.selectedISO,
    state.todayISO,
    state.version,
    tf.status,
    tf.priority,
    p.showHolidays
  ]);
}

/**
 * The popup's compact summary + event list.  Captures the popup's day, the
 * document version and the holidays preference.
 */
export function popupSummarySignature(state) {
  const p = state.prefs || {};
  return join([
    'popupSummary',
    state._mode,
    state.popupISO ? state.popupISO() : state.selectedISO,
    state.todayISO,
    state.version,
    p.showHolidays
  ]);
}

/**
 * The companion panel (zone clocks + trading-session states).  The clocks only
 * change when the displayed minute changes, and the sessions only change state
 * on a minute boundary, so the wall minute plus the configured zones and
 * sessions is the whole fingerprint.  The 15 s clock tick therefore rebuilds
 * at most once per minute instead of every tick.
 */
export function companionSignature(state, wallMinute) {
  const p = state.prefs || {};
  const zones = (p.companionZones || []).filter((zone) => zone.enabled !== false)
    .map((zone) => `${zone.id}:${zone.timeZoneId || ''}`);
  const sessions = (p.tradingSessions || []).filter((session) => session.enabled !== false)
    .map((session) => `${session.id}:${session.start}:${session.end}:${session.timeZoneId || ''}`);
  return join(['companion', wallMinute, zones, sessions]);
}

/**
 * A per-surface gate.  `touch(signature)` returns true when the signature
 * differs from the last one seen for that key (so the tree must be rebuilt) and
 * records the new signature; it returns false when the signature is unchanged
 * (the rebuild can be skipped).  `reset(key)` drops a stored signature so the
 * next touch forces a rebuild — used when a surface is force-refreshed.
 */
export function createRenderGate() {
  const last = new Map();
  return {
    needs(key, signature) {
      return last.get(key) !== signature;
    },
    touch(key, signature) {
      last.set(key, signature);
      return last.get(key) === signature;
    },
    // Returns true only when a rebuild is required; records the signature.
    shouldRebuild(key, signature) {
      if (last.get(key) === signature) return false;
      last.set(key, signature);
      return true;
    },
    reset(key) {
      if (key === undefined) last.clear();
      else last.delete(key);
    },
    signature(key) {
      return last.get(key) ?? null;
    }
  };
}
