// Small safe DOM helpers.  User content is only ever assigned through
// textContent / setAttribute; innerHTML is not used anywhere in the UI.
import { bridge } from './bridge.js';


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

export function showToast(message, kind = '') {
  const toast = byId('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.className = `toast ${kind}`.trim();
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.add('hidden'), 2600);
}

// Only the topmost dialog answers Escape.  A dialog that is replaced by a
// nested one (a confirm opened from settings) keeps no key handler, so Escape
// can never close a dialog the user is no longer looking at.
let activeModalKeyHandler = null;

export function openModal(content, { wide = false, onClose } = {}) {
  const root = byId('modalRoot');
  if (activeModalKeyHandler) document.removeEventListener('keydown', activeModalKeyHandler);
  const close = () => {
    root.replaceChildren();
    document.removeEventListener('keydown', onKey);
    if (activeModalKeyHandler === onKey) activeModalKeyHandler = null;
    bridge.overlay(false);
    onClose?.();
  };
  const onKey = (event) => {
    if (event.key === 'Escape' && backdrop.isConnected) {
      event.stopPropagation();
      close();
    }
  };
  activeModalKeyHandler = onKey;
  const backdrop = h('div', { class: 'modal-backdrop', role: 'presentation' }, [
    h('div', { class: `modal-card${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true' }, [content])
  ]);
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);
  bridge.overlay(true);
  root.replaceChildren(backdrop);
  return { close, backdrop };
}

export function button(label, className, onClick, extra = {}) {
  return h('button', { type: 'button', class: className, onclick: onClick, ...extra }, label);
}

export function iconButton(label, title, onClick) {
  return h('button', { type: 'button', class: 'icon-btn', title, 'aria-label': title, onclick: onClick }, label);
}

export function formRow(label, control, { full = false, hint } = {}) {
  return h('div', { class: `form-row${full ? ' full' : ''}` }, [
    h('label', {}, label),
    control,
    hint ? h('span', { class: 'hint' }, hint) : null
  ]);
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
