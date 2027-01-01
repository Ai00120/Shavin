// View navigation model (ADR-019).
//
// The full surface used to paint all thirteen pages as one flat tab strip.  The
// strip is now five primary views — the calendar itself — and one twin button
// that names the page it opens and groups the seven supporting pages in two
// menus, so a reader who lands on a supporting page still reads where they are.
// Search is neither: it keeps its own header entry, the `0` shortcut and
// Ctrl+F, and it offers a way back to the page it was opened from.
//
// Everything here is decision-only: no DOM, no storage, no clock.  The app reads
// this table so the tab strip, the twin button, the grouped menu and the digit
// shortcuts cannot drift apart, and a view that is added to one of them is
// necessarily placed in exactly one of the three homes.

export const PRIMARY_VIEWS = Object.freeze(['month', 'week', 'day', 'year', 'agenda']);

export const SECONDARY_GROUPS = Object.freeze([
  Object.freeze({ id: 'today', views: Object.freeze(['nownext', 'inbox', 'focus']) }),
  Object.freeze({ id: 'analysis', views: Object.freeze(['history', 'review', 'reports', 'trades']) })
]);

// Search is a page without a tab and without a menu row: its entry points are
// the header search control, the `0` shortcut and Ctrl+F.
export const SEARCH_VIEW = 'search';

export const SECONDARY_VIEWS = Object.freeze(SECONDARY_GROUPS.flatMap((group) => group.views));

export const ALL_VIEWS = Object.freeze([...PRIMARY_VIEWS, ...SECONDARY_VIEWS, SEARCH_VIEW]);

// The label keys are the i18n keys, not the labels: "nownext" is spelled
// "nowNext" in the string table, and every other view is its own id.
export const VIEW_LABEL_KEYS = Object.freeze({
  month: 'month',
  week: 'week',
  day: 'day',
  year: 'year',
  agenda: 'agenda',
  nownext: 'nowNext',
  inbox: 'inbox',
  focus: 'focus',
  history: 'history',
  review: 'review',
  reports: 'reports',
  trades: 'trades',
  search: 'search'
});

export const GROUP_LABEL_KEYS = Object.freeze({
  today: 'viewGroupToday',
  analysis: 'viewGroupAnalysis'
});

// The digit shortcuts are unchanged by ADR-019: 1..9 are the first nine views in
// their historical order and `0` is search.  This table is the one source of
// truth for the key handler and for the digits the menu prints.
export const VIEW_SHORTCUTS = Object.freeze({
  1: 'month',
  2: 'week',
  3: 'day',
  4: 'year',
  5: 'agenda',
  6: 'nownext',
  7: 'inbox',
  8: 'history',
  9: 'focus',
  0: 'search'
});

export const VIEW_MENU_MARGIN_PX = 8;
export const VIEW_MENU_GAP_PX = 4;

export function isPrimary(id) {
  return PRIMARY_VIEWS.includes(id);
}

export function isSearchView(id) {
  return id === SEARCH_VIEW;
}

// The group a view belongs to, or `null` for an id this build does not have.
export function secondaryGroup(id) {
  return SECONDARY_GROUPS.find((group) => group.views.includes(id)) ?? null;
}

// 'primary' | 'today' | 'analysis' | 'search' | null — exactly one answer per
// view, which is what keeps the three homes from overlapping.
export function viewGroup(id) {
  if (isPrimary(id)) return 'primary';
  if (isSearchView(id)) return 'search';
  return secondaryGroup(id)?.id ?? null;
}

// The i18n label key of a secondary view, or `null` when the view is reached
// from somewhere else (a tab, or the search entry).
export function secondaryLabel(id) {
  return secondaryGroup(id) ? VIEW_LABEL_KEYS[id] ?? null : null;
}

export function viewLabelKey(id) {
  return VIEW_LABEL_KEYS[id] ?? null;
}

export function primaryIndex(id) {
  return PRIMARY_VIEWS.indexOf(id);
}

export function shortcutFor(id) {
  for (const [key, view] of Object.entries(VIEW_SHORTCUTS)) {
    if (view === id) return key;
  }
  return null;
}

export function viewForShortcut(key) {
  const name = String(key);
  return Object.prototype.hasOwnProperty.call(VIEW_SHORTCUTS, name) ? VIEW_SHORTCUTS[name] : null;
}

// The grouped menu in paint order: one row per secondary view with its label
// key, its digit and the group it is listed under.
export function viewMenuRows() {
  return SECONDARY_GROUPS.flatMap((group) => group.views.map((view) => ({
    view,
    group: group.id,
    groupLabelKey: GROUP_LABEL_KEYS[group.id],
    labelKey: VIEW_LABEL_KEYS[view],
    shortcut: shortcutFor(view)
  })));
}

// The twin button anchors the menu under itself.  A fixed-position box cannot
// know the window height, so the placement is decided here: below the button
// when the menu fits, above it when the bottom would be clipped, and clamped
// inside the viewport either way.  `left` is aligned to the inline start, so in
// RTL the menu grows away from the right edge.
export function placeViewMenu({
  anchor, width = 0, height = 0, viewportWidth = 0, viewportHeight = 0,
  margin = VIEW_MENU_MARGIN_PX, gap = VIEW_MENU_GAP_PX, rtl = false
} = {}) {
  const box = anchor ?? {};
  const menuWidth = Math.max(0, Number(width) || 0);
  const menuHeight = Math.max(0, Number(height) || 0);
  const maxLeft = Math.max(margin, (Number(viewportWidth) || 0) - menuWidth - margin);
  const maxTop = Math.max(margin, (Number(viewportHeight) || 0) - menuHeight - margin);
  const start = rtl ? (Number(box.right) || 0) - menuWidth : (Number(box.left) || 0);
  const below = (Number(box.bottom) || 0) + gap;
  const above = (Number(box.top) || 0) - menuHeight - gap;
  const fitsBelow = below + menuHeight <= (Number(viewportHeight) || 0) - margin;
  const placement = fitsBelow || above < margin ? 'below' : 'above';
  const top = placement === 'above' ? above : below;
  return {
    left: Math.min(Math.max(start, margin), maxLeft),
    top: Math.min(Math.max(top, margin), maxTop),
    placement
  };
}
