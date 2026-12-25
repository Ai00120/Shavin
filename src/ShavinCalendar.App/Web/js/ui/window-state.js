// Window state received from the native host. The host owns the real window
// flags, but a stale or reordered message must never paint a dock or popup as
// a fullscreen/full surface: the flags only have meaning while the mode is
// `full`. Pure, so the transitions can be tested without WPF or a browser.
export const WINDOW_MODES = Object.freeze(['dock', 'popup', 'full']);

export function normalizeWindowState(state = {}, fallbackMode = 'dock') {
  const source = state && typeof state === 'object' ? state : {};
  const mode = WINDOW_MODES.includes(source.mode)
    ? source.mode
    : (WINDOW_MODES.includes(fallbackMode) ? fallbackMode : 'dock');
  const full = mode === 'full';
  return {
    mode,
    fullscreen: full && source.fullscreen === true,
    maximized: full && source.maximized === true,
    minimized: full && source.minimized === true
  };
}

// Maximized and genuine fullscreen are two different states, not two sizes of
// the same one: a maximized window keeps the taskbar and a normal frame, a
// fullscreen window owns the whole monitor. The host names the state it applied
// and the page paints its controls from that name, so a stale flag can never
// paint one as the other.
export const WINDOW_PRESENTATIONS = Object.freeze(['normal', 'maximized', 'fullscreen']);

export function windowPresentation(state = {}) {
  if (!state || typeof state !== 'object') return 'normal';
  if (state.fullscreen === true) return 'fullscreen';
  if (state.maximized === true) return 'maximized';
  return 'normal';
}
