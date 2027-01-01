// Quick context menu and mini-calendar wheel paging (DCK-06).
//
// The menu itself is DOM, but every rule that can be decided without a browser
// lives here: which destinations exist, the keyboard focus order, the viewport
// clamp that keeps the menu visible in RTL, and the accumulator that turns a
// stream of wheel events into at most one month step per gesture.

export const QUICK_MENU_MARGIN_PX = 8;
export const WHEEL_MONTH_THRESHOLD_PX = 40;
export const WHEEL_MONTH_COOLDOWN_MS = 150;
export const WHEEL_LINE_HEIGHT_PX = 16;
export const WHEEL_PAGE_HEIGHT_PX = 100;

// Only destinations that already exist on the surface are listed.  The full
// surface offers the event and task editors, search and settings; the daily
// popup offers the editors plus its own pin toggle and close, and nothing
// else.  A menu entry without a target would be a silent failure, so none is
// invented here.
export function quickMenuItems({ pinned = false, t = null, surface = 'popup' } = {}) {
  const label = (key, fallback) => (typeof t === 'function' ? t(key) : fallback);
  // The daily panel (P1) is a writing surface: its menu keeps only what the
  // panel itself owns — adding to today, pinning and closing.  Search and
  // settings live on the full surface, so they are not offered here.
  if (surface === 'popup') {
    return [
      { id: 'add-event', label: label('addEvent', 'Add event'), icon: 'plus' },
      { id: 'add-task', label: label('addTask', 'Add task'), icon: 'check' },
      { id: 'pin', label: pinned ? label('unpin', 'Unpin popup') : label('pin', 'Pin popup'), icon: 'pin', separatorBefore: true },
      { id: 'close', label: label('close', 'Close'), icon: 'close' }
    ];
  }
  return [
    { id: 'add-event', label: label('addEvent', 'Add event'), icon: 'plus' },
    { id: 'add-task', label: label('addTask', 'Add task'), icon: 'check' },
    { id: 'search', label: label('search', 'Search'), icon: 'search' },
    { id: 'settings', label: label('settings', 'Settings'), icon: 'settings' }
  ];
}

// Vertical menu navigation. A menu is a single column in both writing
// directions, so the arrow keys are not mirrored: Up/Down always move through
// the list and Left/Right are left to the surface underneath. Returns `null`
// for a key the menu does not own.
export function menuIndexFor(key, current, count) {
  if (!Number.isInteger(count) || count <= 0) return -1;
  const start = Number.isInteger(current) && current >= 0 && current < count ? current : -1;
  switch (key) {
    case 'ArrowDown': return start < 0 ? 0 : (start + 1) % count;
    case 'ArrowUp': return start < 0 ? count - 1 : (start - 1 + count) % count;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

// `left`/`top` are physical coordinates in a fixed-position menu. In RTL the
// anchor is the inline start (the right edge), so the menu grows leftwards from
// the cursor exactly as the writing direction suggests; the clamp keeps either
// direction inside the viewport instead of overflowing it.
export function clampMenuBox({
  x = 0, y = 0, width = 0, height = 0,
  viewportWidth = 0, viewportHeight = 0, margin = QUICK_MENU_MARGIN_PX, rtl = false
} = {}) {
  const maxLeft = Math.max(margin, viewportWidth - width - margin);
  const maxTop = Math.max(margin, viewportHeight - height - margin);
  const anchorX = Number(x) || 0;
  return {
    left: Math.min(Math.max(rtl ? anchorX - width : anchorX, margin), maxLeft),
    top: Math.min(Math.max(Number(y) || 0, margin), maxTop)
  };
}

// The wheel pages the month only over the mini-calendar: text fields, scroll
// areas and a zoom gesture keep their native behaviour.
export function wheelStepsMonth({
  inCalendar = false, editable = false, scrollable = false, ctrlKey = false
} = {}) {
  return Boolean(inCalendar) && !editable && !scrollable && !ctrlKey;
}

export function normalizeWheelDelta(deltaY, deltaMode = 0) {
  const delta = Number(deltaY);
  if (!Number.isFinite(delta)) return 0;
  if (deltaMode === 1) return delta * WHEEL_LINE_HEIGHT_PX;
  if (deltaMode === 2) return delta * WHEEL_PAGE_HEIGHT_PX;
  return delta;
}

export function createWheelMonthStepper({
  thresholdPx = WHEEL_MONTH_THRESHOLD_PX,
  cooldownMs = WHEEL_MONTH_COOLDOWN_MS,
  now = () => Date.now()
} = {}) {
  const threshold = Math.max(1, Number(thresholdPx) || WHEEL_MONTH_THRESHOLD_PX);
  const cooldown = Math.max(0, Number(cooldownMs) || 0);
  let accumulated = 0;
  let lastStepAt = Number.NEGATIVE_INFINITY;

  return {
    get thresholdPx() { return threshold; },
    get cooldownMs() { return cooldown; },
    get accumulated() { return accumulated; },
    reset() {
      accumulated = 0;
      lastStepAt = Number.NEGATIVE_INFINITY;
    },
    // Returns 1 (next month), -1 (previous month) or 0. One step per gesture:
    // a continuous trackpad stream must not page through several months.
    push(deltaY) {
      const delta = Number(deltaY);
      if (!Number.isFinite(delta) || delta === 0) return 0;
      if (now() - lastStepAt < cooldown) return 0;
      accumulated += delta;
      if (Math.abs(accumulated) < threshold) return 0;
      const step = accumulated > 0 ? 1 : -1;
      accumulated = 0;
      lastStepAt = now();
      return step;
    }
  };
}
