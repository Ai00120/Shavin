// Small safe DOM helpers.  User content is only ever assigned through
// textContent / setAttribute; innerHTML is not used anywhere in the UI.
import { bridge } from './bridge.js';
import { canHostOverlay, nextPendingOverlay, pushPendingOverlay } from './overlay-fit.js';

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

// A toast is fixed inside the current native window, so in dock mode it would
// be clipped to the orb. The message is queued instead and `flushPendingToasts`
// shows it as soon as a surface with room is active (UI-01).
let pendingToasts = [];

function paintToast(toast, message, kind) {
  toast.textContent = message;
  toast.className = `toast ${kind}`.trim();
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.add('hidden'), 2600);
}

export function showToast(message, kind = '') {
  const toast = byId('toast');
  if (!toast) return;
  if (!canHostOverlay({ width: window.innerWidth, height: window.innerHeight })) {
    pendingToasts = pushPendingOverlay(pendingToasts, { message, kind });
    return;
  }
  paintToast(toast, message, kind);
}

// The queued message with the highest priority is shown first; the rest are
// dropped because a single toast element shows one state at a time.
export function flushPendingToasts() {
  const toast = byId('toast');
  if (!toast || pendingToasts.length === 0) return false;
  if (!canHostOverlay({ width: window.innerWidth, height: window.innerHeight })) return false;
  const next = nextPendingOverlay(pendingToasts);
  pendingToasts = [];
  if (!next) return false;
  paintToast(toast, next.message, next.kind);
  return true;
}

// Only the topmost dialog answers Escape.  A dialog that is replaced by a
// nested one (a confirm opened from settings) keeps no key handler, so Escape
// can never close a dialog the user is no longer looking at.
let activeModalKeyHandler = null;
let modalSequence = 0;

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
  const root = byId('modalRoot');
  if (activeModalKeyHandler) document.removeEventListener('keydown', activeModalKeyHandler);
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
    // Blur before removal: detaching the focused node makes Chromium fire
    // pointer boundary events for the surface revealed underneath.
    if (card.contains(document.activeElement)) document.activeElement.blur();
    document.dispatchEvent(new CustomEvent('shavin:modal-closing'));
    root.replaceChildren();
    document.removeEventListener('keydown', onKey);
    if (activeModalKeyHandler === onKey) activeModalKeyHandler = null;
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
  activeModalKeyHandler = onKey;
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);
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
  const row = h('div', { class: `form-row${full ? ' full' : ''}` });
  const labelText = typeof label === 'string' ? label : String(label ?? '');
  if (LABELABLE_TAGS.has(control.tagName)) {
    if (!control.id) control.id = `shavin-field-${++formFieldSequence}`;
    row.append(h('label', { for: control.id }, labelText), control);
  } else if (control.tagName === 'LABEL') {
    // The control already wraps its own input and carries its own label.
    row.append(h('span', { class: 'form-label' }, labelText), control);
  } else {
    const labelId = `shavin-field-label-${++formFieldSequence}`;
    if (!control.getAttribute('role')) control.setAttribute('role', 'group');
    control.setAttribute('aria-labelledby', labelId);
    row.append(h('label', { class: 'form-label', id: labelId }, labelText), control);
  }
  if (hint) row.append(h('span', { class: 'hint' }, hint));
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
