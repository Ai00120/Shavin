// Desktop window drag zones. The popup and full headers are the only regions
// that start a native move; buttons, fields, links and any other interactive
// control keep their own gesture. The decision is pure so the exclusion list
// can be tested without a window.
export const WINDOW_DRAG_EXCLUSION_SELECTOR = [
  'button', 'input', 'select', 'textarea', 'a', 'label', 'summary', 'details',
  'video', 'audio',
  '[role="button"]', '[role="link"]', '[role="menuitem"]', '[role="tab"]',
  '[role="checkbox"]', '[role="switch"]', '[role="radio"]', '[role="slider"]',
  '[role="textbox"]', '[role="combobox"]', '[role="option"]',
  '[contenteditable="true"]', '[draggable="true"]'
].join(',');

export function canStartWindowDrag(event, { fullscreen = false } = {}) {
  if (!event || fullscreen) return false;
  if (event.button !== 0) return false;
  if (event.isPrimary === false) return false;
  const target = event.target;
  if (target && typeof target.closest === 'function' && target.closest(WINDOW_DRAG_EXCLUSION_SELECTOR)) {
    return false;
  }
  return true;
}
