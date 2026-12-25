// Caption geometry the native host needs to give the full window a real
// Windows non-client area: a resize border, a caption that moves the window and
// three caption buttons (which is also what enables the Windows 11 Snap Layouts
// flyout). The page owns the layout, so it measures the boxes and the host only
// hit-tests them; the boxes are validated here first, because a damaged report
// must never turn a part of the surface into a drag handle. Pure, so the rules
// can be tested without a window.
export const WINDOW_CHROME_MAX_DRAG_HEIGHT = 160; // mirrors WindowFrameHitTest.MaxCaptionHeightDip
export const WINDOW_CHROME_MAX_DRAG_TOP = 96; // mirrors WindowFrameHitTest.MaxCaptionTopDip
export const WINDOW_CHROME_BUTTONS = Object.freeze(['minimize', 'maximize', 'close']);
// The header also holds page controls (search, quick view, fullscreen). They sit
// inside the caption strip, so they are reported as client islands the host must
// not turn into a drag handle. Bounded, because a report is untrusted input.
export const WINDOW_CHROME_MAX_CONTENT = 16;

function round(value) {
  return Math.round(value * 10) / 10;
}

export function normalizeChromeRect(rect) {
  if (!rect || typeof rect !== 'object') return null;
  const { left, top, width, height } = rect;
  for (const value of [left, top, width, height]) {
    if (!Number.isFinite(value)) return null;
  }
  if (width <= 0 || height <= 0) return null;
  return { left: round(left), top: round(top), width: round(width), height: round(height) };
}

// A payload is only produced for the full surface, only when the drag strip is
// anchored at the top and short enough to be a caption, and only when the
// reported client box is a real size. Every other case returns null, which the
// host reads as "no caption": the window then keeps a plain client area and the
// page's own drag remains the fallback.
export function buildWindowChrome({ mode, width, height, drag, buttons, content } = {}) {
  if (mode !== 'full') return null;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const strip = normalizeChromeRect(drag);
  if (!strip) return null;
  if (strip.top > WINDOW_CHROME_MAX_DRAG_TOP) return null;
  if (strip.height > WINDOW_CHROME_MAX_DRAG_HEIGHT) return null;

  const payload = { width: round(width), height: round(height), drag: strip, buttons: {} };
  for (const name of WINDOW_CHROME_BUTTONS) {
    const rect = normalizeChromeRect(buttons?.[name]);
    if (rect) payload.buttons[name] = rect;
  }
  const islands = [];
  for (const candidate of Array.isArray(content) ? content : []) {
    if (islands.length >= WINDOW_CHROME_MAX_CONTENT) break;
    const rect = normalizeChromeRect(candidate);
    if (rect) islands.push(rect);
  }
  if (islands.length) payload.content = islands;
  return payload;
}
