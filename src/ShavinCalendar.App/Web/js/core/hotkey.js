// Global quick-capture shortcut grammar, mirrored from the C# parser in
// `src/ShavinCalendar.Core/HotkeyGesture.cs`.  The host is authoritative: it
// re-parses the stored preference with the C# parser before calling
// RegisterHotKey, so this module only keeps the settings field from storing a
// value the host would reject.  `tests-js/hotkey.test.js` compares both
// declarations, so the two parsers cannot drift apart silently.
export const HOTKEY_DEFAULT_GESTURE = 'Ctrl+Alt+S';
export const HOTKEY_MAX_LENGTH = 32;

// One key plus at least one of Ctrl, Alt or Win.  Shift alone is ordinary
// typing and a modifier-less shortcut would swallow a plain keystroke
// system-wide, so both are rejected here and in the host.
const MODIFIER_TOKENS = Object.freeze({
  ctrl: 'Ctrl', control: 'Ctrl', alt: 'Alt', shift: 'Shift', win: 'Win', windows: 'Win', meta: 'Win'
});
const REQUIRED_MODIFIERS = Object.freeze(['Ctrl', 'Alt', 'Win']);
const MODIFIER_ORDER = Object.freeze(['Ctrl', 'Alt', 'Shift', 'Win']);
export const HOTKEY_NAMED_KEYS = Object.freeze([
  'Space', 'Enter', 'Escape', 'Tab', 'Backspace', 'Insert', 'Delete',
  'Home', 'End', 'PageUp', 'PageDown', 'Up', 'Down', 'Left', 'Right'
]);

function normalizeKey(token) {
  if (token.length === 1) {
    const upper = token.toUpperCase();
    return /^[A-Z0-9]$/.test(upper) ? upper : null;
  }
  const upper = token.toUpperCase();
  const functionKey = /^F(1[0-9]|2[0-4]|[1-9])$/.exec(upper);
  if (functionKey) return `F${Number(functionKey[1])}`;
  return HOTKEY_NAMED_KEYS.find((name) => name.toUpperCase() === upper) || null;
}

/** Canonical `Ctrl+Alt+S` text, or `null` when the gesture is unusable. */
export function normalizeHotkeyGesture(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  if (!value || value.length > HOTKEY_MAX_LENGTH) return null;

  const parts = value.split('+');
  if (parts.length < 2) return null;

  const modifiers = new Set();
  let key = null;
  for (const part of parts) {
    const token = part.trim();
    if (!token) return null;
    const modifier = MODIFIER_TOKENS[token.toLowerCase()];
    if (modifier) {
      if (modifiers.has(modifier)) return null;
      modifiers.add(modifier);
      continue;
    }
    if (key !== null) return null;
    key = normalizeKey(token);
    if (key === null) return null;
  }

  if (key === null) return null;
  if (!REQUIRED_MODIFIERS.some((modifier) => modifiers.has(modifier))) return null;
  return [...MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), key].join('+');
}

export function isValidHotkeyGesture(text) {
  return normalizeHotkeyGesture(text) !== null;
}

/**
 * i18n key for a registration state reported by the host.  `state.reason` is
 * the C# `HotkeyFailureReason` name; an unknown reason is reported as a plain
 * failure instead of a made-up diagnosis.
 */
export function hotkeyStatusMessageKey(state) {
  if (!state) return 'hotkeyUnknown';
  if (state.enabled === false) return 'hotkeyDisabled';
  if (state.registered === true) return 'hotkeyRegistered';
  switch (state.reason) {
    case 'AlreadyRegistered': return 'hotkeyConflict';
    case 'AccessDenied': return 'hotkeyPermission';
    case 'InvalidGesture': return 'hotkeyInvalid';
    default: return 'hotkeyUnavailable';
  }
}

export function hotkeyStatusOk(state) {
  return Boolean(state) && (state.registered === true || state.enabled === false);
}
