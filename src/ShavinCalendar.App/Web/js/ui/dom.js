// Small safe DOM helpers.  User content is only ever assigned through
// textContent / setAttribute; innerHTML is not used anywhere in the UI.
import { bridge } from './bridge.js';
import { canHostOverlay, nextPendingOverlay, pruneExpiredOverlays, pushPendingOverlay } from './overlay-fit.js';

export function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style') Object.assign(el.style, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'text') el.textContent = String(value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function replace(el, children) {
  clear(el);
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) if (child != null && child !== false) el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return el;
}

export function byId(id) {
  return document.getElementById(id);
}

export function on(el, event, handler, options) {
  if (el) el.addEventListener(event, handler, options);
  return el;
}

export function debounce(fn, delay = 300) {
  let timer = null;
  let pendingArgs = null;
  const run = () => {
    timer = null;
    const args = pendingArgs;
    pendingArgs = null;
    return fn(...args);
  };
  const wrapped = (...args) => {
    pendingArgs = args;
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, delay);
  };
  // Replays the arguments of the pending call so a flush during shutdown saves
  // the actual edit, and does nothing when no call is pending.
  wrapped.flush = () => {
    if (timer === null) return undefined;
    clearTimeout(timer);
    return run();
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pendingArgs = null;
  };
  wrapped.pending = () => timer !== null;
  return wrapped;
}

// A note field starts at its compact CSS height and grows with its content up
// to the max-height declared for it, so it never reserves a large empty box.
// Hidden fields are skipped; the caller fits them again when they become active.
export function fitTextarea(textarea) {
  if (!textarea || textarea.getClientRects().length === 0) return;
  const max = Number.parseFloat(getComputedStyle(textarea).maxHeight);
  textarea.style.height = 'auto';
  const next = Number.isFinite(max) ? Math.min(textarea.scrollHeight, max) : textarea.scrollHeight;
  textarea.style.height = `${next}px`;
  textarea.style.overflowY = textarea.scrollHeight > next + 1 ? 'auto' : 'hidden';
}

// A toast is fixed inside the current native window, so in dock mode it would
// be clipped to the orb. The message is queued instead and `flushPendingToasts`
// shows it as soon as a surface with room is active (UI-01).
let pendingToasts = [];
// The toast on screen with its own Undo action (SHV-04).  An ordinary message
// waits in the queue instead of replacing it, so the undo window is never cut
// short by an unrelated save notice.
let activeToast = null;
const TOAST_TIMEOUT_MS = 2600;
const TOAST_ACTION_TIMEOUT_MS = 15000;

function toastTimeout(action) {
  if (!action) return TOAST_TIMEOUT_MS;
  const value = Number(action.timeout);
  return Number.isFinite(value) && value > 0 ? value : TOAST_ACTION_TIMEOUT_MS;
}

function dismissToast() {
  clearTimeout(showToast._timer);
  showToast._timer = null;
  activeToast = null;
  const toast = byId('toast');
  if (toast) {
    toast.replaceChildren();
    toast.className = 'toast hidden';
  }
  flushPendingToasts();
}

function paintToast(toast, message, kind, action = null) {
  clearTimeout(showToast._timer);
  const children = [h('span', { class: 'toast-text' }, message)];
  if (action) {
    // A real button, so Tab reaches it and Enter/Space run it; the toast itself
    // keeps `pointer-events:none` and only this control is hittable, so a toast
    // can never swallow a click meant for the dialog under it.
    children.push(h('button', {
      type: 'button',
      class: 'toast-action',
      title: action.label,
      'aria-label': action.label,
      onclick: () => runToastAction(action)
    }, action.label));
  }
  toast.replaceChildren(...children);
  toast.className = `toast ${kind}${action ? ' has-action' : ''}`.trim();
  activeToast = action ? { ...action } : null;
  showToast._timer = setTimeout(dismissToast, toastTimeout(action));
}

function runToastAction(action) {
  if (!action || typeof action.onSelect !== 'function') {
    dismissToast();
    return;
  }
  dismissToast();
  try {
    action.onSelect();
  } catch (error) {
    showToast(String(error?.message || error), 'error');
  }
}

/**
 * Shows one short message.  An optional `action` (`{ label, onSelect, timeout }`)
 * renders an accessible button on the toast; a delete uses it for Undo with a
 * 15 s window.  The current queue/priority rules are unchanged for plain
 * messages, and a plain message never displaces an open action.
 */
export function showToast(message, kind = '', action = null) {
  const toast = byId('toast');
  if (!toast) return;
  const usable = action && typeof action.label === 'string' && action.label.trim()
    ? { label: action.label, onSelect: action.onSelect, timeout: toastTimeout(action) }
    : null;
  if (!canHostOverlay({ width: window.innerWidth, height: window.innerHeight })) {
    pendingToasts = pushPendingOverlay(pendingToasts, {
      message,
      kind,
      ...(usable ? { action: usable, expiresAt: Date.now() + usable.timeout } : {})
    });
    return;
  }
  if (!usable && activeToast) {
    // Keep the undo window: the plain message waits for the toast to finish.
    pendingToasts = pushPendingOverlay(pendingToasts, { message, kind });
    return;
  }
  paintToast(toast, message, kind, usable);
}

// The queued message with the highest priority is shown first; the rest are
// dropped because a single toast element shows one state at a time.
export function flushPendingToasts() {
  pendingToasts = pruneExpiredOverlays(pendingToasts);
  const toast = byId('toast');
  if (!toast || pendingToasts.length === 0) return false;
  if (!canHostOverlay({ width: window.innerWidth, height: window.innerHeight })) return false;
  if (activeToast) return false;
  const next = nextPendingOverlay(pendingToasts);
  pendingToasts = [];
  if (!next) return false;
  paintToast(toast, next.message, next.kind, next.action || null);
  return true;
}

// Only the topmost dialog answers Escape.  A dialog that is replaced by a
// nested one (a confirm opened from settings) keeps no key handler, so Escape
// can never close a dialog the user is no longer looking at.
let activeModalKeyHandler = null;
let activeModalTeardown = null;
let modalSequence = 0;

// An outside press closes the dialog, but the click that follows must not run
// the control under the scrim. The guard is installed before a dialog adds its
// own pointer handler, so it clears a stale flag first and swallows exactly one
// click; a dialog that is closed on pointerdown cannot remove it mid-gesture.
let pendingClickSwallow = false;
let clickGuardInstalled = false;
const clearPendingClickSwallow = () => { pendingClickSwallow = false; };
const swallowPendingClick = (event) => {
  if (!pendingClickSwallow) return;
  pendingClickSwallow = false;
  event.preventDefault();
  event.stopPropagation();
};
function installClickGuard() {
  if (clickGuardInstalled || typeof document === 'undefined') return;
  clickGuardInstalled = true;
  document.addEventListener('pointerdown', clearPendingClickSwallow, true);
  document.addEventListener('keydown', clearPendingClickSwallow, true);
  document.addEventListener('click', swallowPendingClick, true);
}

const MODAL_FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])'
].join(',');

function focusableIn(card) {
  return [...card.querySelectorAll(MODAL_FOCUSABLE)]
    .filter((el) => !el.closest('.hidden') && el.getClientRects().length > 0);
}

// A dialog owns the keyboard while it is open: it is named by its heading,
// takes focus on open, keeps Tab inside itself and returns focus to the opener
// on close.  Without the trap, Tab reaches the calendar behind the modal.
export function openModal(content, { wide = false, onClose } = {}) {
  // A dialog replaced by a nested one leaves no listener behind: the old
  // backdrop is removed, so its keyboard and pointer handlers must go too.
  activeModalTeardown?.();
  installClickGuard();
  const root = byId('modalRoot');
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let closed = false;
  const card = h('div', {
    class: `modal-card${wide ? ' wide' : ''}`,
    role: 'dialog',
    'aria-modal': 'true',
    tabindex: '-1'
  }, [content]);
  const backdrop = h('div', { class: 'modal-backdrop', role: 'presentation' }, [card]);
  const close = () => {
    if (closed) return;
    closed = true;
    teardown();
    // A stale dialog that was already replaced must not clear the live one.
    if (!backdrop.isConnected) return;
    // Blur before removal: detaching the focused node makes Chromium fire
    // pointer boundary events for the surface revealed underneath.
    if (card.contains(document.activeElement)) document.activeElement.blur();
    document.dispatchEvent(new CustomEvent('shavin:modal-closing'));
    root.replaceChildren();
    bridge.overlay(false);
    if (previousFocus?.isConnected && previousFocus !== document.body) previousFocus.focus();
    onClose?.();
    document.dispatchEvent(new CustomEvent('shavin:modal-closed'));
  };
  const onKey = (event) => {
    if (!backdrop.isConnected) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = focusableIn(card);
    if (!focusables.length) {
      event.preventDefault();
      card.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    const inside = card.contains(active);
    if (event.shiftKey && (active === first || active === card || !inside)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !inside)) {
      event.preventDefault();
      first.focus();
    }
  };
  // The scrim itself is pointer-transparent so a global surface exit (the
  // full "back to dock" and the popup close controls) can still be hit. Every
  // other outside press closes the dialog and is swallowed, so a control that
  // is visually covered by the scrim never runs.
  const onPointerDown = (event) => {
    if (closed || !backdrop.isConnected) return;
    if (event.button !== 0) return;
    if (card.contains(event.target)) return;
    if (event.target.closest?.('[data-overlay-exit]')) {
      // Close this dialog, then let the exit control's own click handler run:
      // one press on "back to dock" must close the dialog and leave the mode.
      close();
      return;
    }
    pendingClickSwallow = true;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  const teardown = () => {
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onPointerDown, true);
    if (activeModalKeyHandler === onKey) activeModalKeyHandler = null;
    if (activeModalTeardown === teardown) activeModalTeardown = null;
  };
  activeModalKeyHandler = onKey;
  activeModalTeardown = teardown;
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onPointerDown, true);
  bridge.overlay(true);
  root.replaceChildren(backdrop);
  const heading = card.querySelector('h1,h2,h3,h4');
  if (heading) {
    if (!heading.id) heading.id = `shavin-dialog-title-${++modalSequence}`;
    card.setAttribute('aria-labelledby', heading.id);
  }
  card.focus();
  return { close, backdrop, card };
}

export function button(label, className, onClick, extra = {}) {
  return h('button', { type: 'button', class: className, onclick: onClick, ...extra }, label);
}

export function iconButton(label, title, onClick) {
  return h('button', { type: 'button', class: 'icon-btn', title, 'aria-label': title, onclick: onClick }, label);
}

const LABELABLE_TAGS = new Set(['INPUT', 'SELECT', 'TEXTAREA']);
let formFieldSequence = 0;

// One label pattern for every form: a real label for a single control, and a
// named group for a composite block (reminder list, attachments, weekday
// picker).  Without this the visible text was never associated with the input.
export function formRow(label, control, { full = false, hint } = {}) {
  const row = h('div', { class: `form-row${full ? ' span-full' : ''}` });
  const labelText = typeof label === 'string' ? label : String(label ?? '');
  if (LABELABLE_TAGS.has(control.tagName)) {
    if (!control.id) control.id = `shavin-field-${++formFieldSequence}`;
    row.append(h('label', { for: control.id }, labelText), control);
  } else if (control.tagName === 'LABEL') {
    // A wrapper that already carries visible text (a check row) is the label;
    // adding the row label again would announce the same name twice. A bare
    // wrapper (a checkbox with no text) gets the row label as its own text, so
    // the input still has exactly one name.
    if (control.textContent.trim()) row.append(control);
    else {
      control.append(h('span', {}, labelText));
      row.append(control);
    }
  } else {
    const labelId = `shavin-field-label-${++formFieldSequence}`;
    if (!control.getAttribute('role')) control.setAttribute('role', 'group');
    control.setAttribute('aria-labelledby', labelId);
    row.append(h('label', { class: 'form-label', id: labelId }, labelText), control);
  }
  if (hint) {
    const hintEl = hint instanceof Node ? hint : h('span', { class: 'hint' }, hint);
    if (!hintEl.id) hintEl.id = `shavin-field-hint-${++formFieldSequence}`;
    // Helper text is part of the control's accessible description, so a screen
    // reader reads it with the label instead of as unrelated text.
    const described = control.matches?.('input,select,textarea')
      ? control
      : control.querySelector?.('input,select,textarea');
    if (described) {
      const current = described.getAttribute('aria-describedby');
      described.setAttribute('aria-describedby', current ? `${current} ${hintEl.id}` : hintEl.id);
    }
    row.append(hintEl);
  }
  return row;
}

export function field(type, attrs = {}) {
  return h('input', { type, ...attrs });
}

export function select(options, value, attrs = {}) {
  return h('select', attrs, options.map((option) => {
    const item = typeof option === 'string' ? { value: option, label: option } : option;
    return h('option', { value: item.value, selected: String(item.value) === String(value) }, item.label);
  }));
}
