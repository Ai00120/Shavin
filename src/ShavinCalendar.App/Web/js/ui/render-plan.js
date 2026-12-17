// Which surfaces one repaint must render (P8-06 / PERF-01, R-11).
//
// The dock orb, the popup and the full surface are three separate trees and
// exactly one of them is visible at a time. Each tree is rendered when its mode
// becomes active (`applyMode`), so repainting a hidden one is work nobody sees:
// a full popup render builds a month grid and an occurrence index for a tree
// that is not on screen. The measured cost of that waste is in
// docs/PERFORMANCE_FA.md.
//
// The state every mode still needs (the body-level focus ring, the dock
// button's accessible name) is not a surface and is updated separately, so
// skipping a surface never skips shared chrome.
export const SURFACES = ['dock', 'popup', 'full'];

export function activeSurface(mode) {
  return SURFACES.includes(mode) ? mode : 'dock';
}

export function renderPlan(mode) {
  const active = activeSurface(mode);
  return { dock: active === 'dock', popup: active === 'popup', full: active === 'full' };
}
