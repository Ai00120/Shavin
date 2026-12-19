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
