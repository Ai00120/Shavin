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
  'info'
]);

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
