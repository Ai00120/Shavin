// One inline SVG icon set for every header, toolbar and icon-only control.
//
// The symbols live once in index.html (`#icon-<name>`) and this module only
// builds the <svg><use> pair, so no control carries a font glyph or a colour
// emoji.  Every symbol is drawn on the same 24x24 grid and inherits the same
// stroke width and currentColor from `.icon` in style.css.

export const ICON_NAMES = Object.freeze([
  'close',
  'pin',
  'target',
  'timer',
  'chevron-left',
  'chevron-right',
  'search',
  'window',
  'minimize',
  'maximize',
  'restore',
  'fullscreen',
  'exit-fullscreen',
  'settings',
  'plus',
  'check',
  'edit',
  'duplicate',
  'trash',
  'reset',
  'dock-mark',
  'calendar',
  'palette',
  'bell',
  'moon',
  'database',
  'info',
  'chevron-down',
  'view-week',
  'view-day',
  'view-year',
  'list',
  'inbox',
  'history',
  'chart',
  'candles'
]);

// The glyph the twin button draws for the page it currently names (ADR-019).
// The keys are the view ids of js/core/view-nav.js, so a view without a glyph
// is a failing test rather than a blank button.
export const VIEW_ICONS = Object.freeze({
  month: 'calendar',
  week: 'view-week',
  day: 'view-day',
  year: 'view-year',
  agenda: 'list',
  nownext: 'timer',
  inbox: 'inbox',
  focus: 'target',
  history: 'history',
  review: 'check',
  reports: 'chart',
  trades: 'candles',
  search: 'search'
});

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createIcon(name, { className = 'icon' } = {}) {
  if (!ICON_NAMES.includes(name)) throw new Error(`unknown icon: ${name}`);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#icon-${name}`);
  svg.append(use);
  return svg;
}

// Swap the glyph of an existing icon control when its state changes, e.g.
// maximize → restore.  The control keeps its id, title and aria-label.
export function setIcon(el, name) {
  if (!el || !ICON_NAMES.includes(name)) return;
  el.querySelector('use')?.setAttribute('href', `#icon-${name}`);
}
