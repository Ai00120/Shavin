// Appearance tokens (P7-01): accent, font, text size, density, popup size and
// window opacity.  Pure module: no DOM, no storage, no clock, no network, so
// the settings surface, the CSS token layer and the tests share one source of
// truth.  Every value has a documented safe default and the accent keeps a
// contrast floor against the active theme background.

// The shipped themes.  The `dark` and `light` ids stay stable across palette
// generations: a document saved under Ember Dusk or Warm Paper keeps rendering
// the theme it named, now painted as Night Glass and Day Glass.
export const THEME_IDS = Object.freeze([
  'dark', 'light', 'high-contrast', 'obsidian', 'midnight', 'nordic'
]);
// The picker uses this same ordered ID list and these existing localized names;
// a preview never introduces a second preference ID or a second palette.
export const THEME_LABEL_KEYS = Object.freeze({
  dark: 'themeEmberDusk',
  light: 'themeWarmPaper',
  'high-contrast': 'themeHighContrast',
  obsidian: 'themeObsidian',
  midnight: 'themeMidnight',
  nordic: 'themeNordic'
});
// The themes whose surfaces are painted on a light page background.  The
// accent floor, the derived accent alphas and the native colour scheme all
// branch on this, so a new light identity is one entry here.
export const LIGHT_THEME_IDS = Object.freeze(['light', 'nordic']);
export const THEME_DEFAULT = 'dark';

export function isLightTheme(theme) {
  return LIGHT_THEME_IDS.includes(theme);
}

export function isKnownTheme(theme) {
  return THEME_IDS.includes(theme);
}

// The accent each theme ships with.  An empty preference means "follow the
// theme", so a document written before the accent had a control keeps exactly
// the colour it always rendered.
export const THEME_ACCENTS = Object.freeze({
  dark: '#5c9dff',
  light: '#2050d8',
  'high-contrast': '#ffd400',
  obsidian: '#9db8d9',
  midnight: '#6ea8ff',
  nordic: '#3f617d'
});

// The background each theme paints behind the accent; the contrast floor is
// measured against it.
export const THEME_BACKGROUNDS = Object.freeze({
  dark: '#0c1424',
  light: '#eef3fb',
  'high-contrast': '#000000',
  obsidian: '#0e1013',
  midnight: '#0a1226',
  nordic: '#f3f4f1'
});

// The stored accent that shipped as the default before the control existed.
// It was written into every document, so it keeps meaning "theme accent".
export const LEGACY_ACCENT_DEFAULT = '#5b8cff';
export const ACCENT_THEME = '';
// WCAG AA for normal text: the accent is used for small labels, so 4.5 is the
// floor rather than the 3.0 non-text minimum.
export const ACCENT_CONTRAST_MIN = 4.5;
export const ACCENT_ADJUST_STEP = 0.05;
// A bounded adjustment: past this the theme accent is the honest fallback
// instead of a washed-out white or black.
export const ACCENT_ADJUST_STEPS_MAX = 12;

export const FONT_FAMILIES = Object.freeze(['auto', 'vazirmatn', 'segoe', 'tahoma']);
export const FONT_FAMILY_DEFAULT = 'auto';

// Multipliers consumed by the --fs-* typography tokens in style.css.
export const TEXT_SIZES = Object.freeze({ small: 0.9, medium: 1, large: 1.15 });
export const TEXT_SIZE_DEFAULT = 'medium';

// Multipliers consumed by the spacing tokens of the list and card surfaces.
export const DENSITIES = Object.freeze({ comfortable: 1, compact: 0.85 });
export const DENSITY_DEFAULT = 'comfortable';

// Native popup window sizes in DIPs.  MainWindow.xaml.cs owns the window, so
// the same table is mirrored there and a Node test keeps both in sync.
export const POPUP_SIZES = Object.freeze({
  small: { width: 360, height: 600 },
  medium: { width: 400, height: 650 },
  large: { width: 460, height: 720 }
});
export const POPUP_SIZE_DEFAULT = 'medium';

// The custom properties a user accent owns; the app clears exactly these when
// the accent goes back to the theme, so no stale colour survives.  The derived
// shades keep every accent-driven surface (borders, today fill, glow, focus)
// on the user's colour instead of leaving the theme's hue behind.
export const ACCENT_VARIABLES = Object.freeze([
  '--accent', '--accent-2', '--accent-soft', '--accent-line', '--accent-glow',
  '--today-a', '--today-b', '--focus', '--on-accent'
]);

// Window opacity in whole percent.  60% is the readability floor: below it the
// text over an arbitrary desktop can no longer be read reliably.
export const WINDOW_OPACITY_MIN_PERCENT = 60;
export const WINDOW_OPACITY_MAX_PERCENT = 100;
export const WINDOW_OPACITY_DEFAULT_PERCENT = 100;

// Dock idle dimming (SHV-11) is a second, independent visibility control for
// the dock island.  It never rewrites `windowOpacity`: the host applies the
// dim as a relative reduction of the configured window opacity, only while the
// native surface is the dock and the pointer/attention is elsewhere.  The
// bounds are mirrored in Core DockIdleDimming.cs, which owns the same numbers
// and the safe floor, so change them together.
export const DOCK_IDLE_DELAY_MIN_MS = 3000;
export const DOCK_IDLE_DELAY_MAX_MS = 120000;
export const DOCK_IDLE_DELAY_DEFAULT_MS = 15000;
export const DOCK_IDLE_OPACITY_MIN_PERCENT = 30;
export const DOCK_IDLE_OPACITY_MAX_PERCENT = 95;
export const DOCK_IDLE_OPACITY_DEFAULT_PERCENT = 55;
// Opt-in on purpose: the dock is always visible, so a quieter resting state is
// the user's choice rather than a shipped default.
export const DOCK_IDLE_ENABLED_DEFAULT = false;

// The scoped reset (P7-03): exactly the controls the appearance section shows,
// including the dock scale it owns (DCK-01) and the dock idle dimming it owns
// (SHV-11).  Language, time zone, week numbers, pointer timing and every
// user-authored list stay outside, so "reset appearance" can never be mistaken
// for "reset all settings".
export const APPEARANCE_RESET_KEYS = Object.freeze([
  'accent', 'fontFamily', 'textSize', 'density', 'dockSize', 'popupSize', 'windowOpacity',
  'dockIdleDimEnabled', 'dockIdleDelayMs', 'dockIdleOpacity'
]);

const HEX_COLOR = /^#[0-9a-f]{6}$/;

/**
 * The stored accent: an empty string follows the theme, a `#rrggbb` value is
 * the user's own colour, and the legacy shipped default is folded back to the
 * theme so existing documents do not change appearance.  Returns `undefined`
 * for an unusable value so the settings layer can report it and default it.
 */
export function normalizeAccentPreference(value) {
  if (value === ACCENT_THEME) return ACCENT_THEME;
  if (typeof value !== 'string') return undefined;
  const text = value.trim().toLowerCase();
  if (!HEX_COLOR.test(text)) return undefined;
  return text === LEGACY_ACCENT_DEFAULT ? ACCENT_THEME : text;
}

export function normalizeFontFamily(value) {
  return FONT_FAMILIES.includes(value) ? value : undefined;
}

export function normalizeTextSize(value) {
  return Object.hasOwn(TEXT_SIZES, value) ? value : undefined;
}

export function normalizeDensity(value) {
  return Object.hasOwn(DENSITIES, value) ? value : undefined;
}

export function normalizePopupSize(value) {
  return Object.hasOwn(POPUP_SIZES, value) ? value : undefined;
}

export function normalizeWindowOpacity(value) {
  return Number.isInteger(value) &&
    value >= WINDOW_OPACITY_MIN_PERCENT && value <= WINDOW_OPACITY_MAX_PERCENT
    ? value
    : undefined;
}

/**
 * Dock idle dimming (SHV-11).  Each key is validated on its own, so one
 * damaged entry falls back to its own documented default instead of taking the
 * other two with it.
 */
export function normalizeDockIdleEnabled(value) {
  return typeof value === 'boolean' ? value : undefined;
}

export function normalizeDockIdleDelay(value) {
  return Number.isInteger(value) &&
    value >= DOCK_IDLE_DELAY_MIN_MS && value <= DOCK_IDLE_DELAY_MAX_MS
    ? value
    : undefined;
}

export function normalizeDockIdleOpacity(value) {
  return Number.isInteger(value) &&
    value >= DOCK_IDLE_OPACITY_MIN_PERCENT && value <= DOCK_IDLE_OPACITY_MAX_PERCENT
    ? value
    : undefined;
}

// Mirrors DockIdleDimming.OpacityFloor in Core; a dimmed dock stays readable.
export const DOCK_IDLE_PREVIEW_FLOOR = 0.35;

/**
 * The dimmed look of the dock as a factor of the configured window opacity.
 * The host owns the real native opacity and applies the same relative
 * reduction plus the same floor; this is what the settings preview paints, so
 * the miniature never promises a value the host would clamp.
 */
export function dockIdlePreviewOpacity({ enabled, opacityPercent, windowOpacityPercent = 100 } = {}) {
  const base = Number.isFinite(windowOpacityPercent) ? windowOpacityPercent / 100 : 1;
  if (!enabled) return base;
  const percent = normalizeDockIdleOpacity(opacityPercent) ?? DOCK_IDLE_OPACITY_DEFAULT_PERCENT;
  return Math.max(DOCK_IDLE_PREVIEW_FLOOR, (base * percent) / 100);
}

function hexToRgb(hex) {
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16)
  };
}

function channelLuminance(value) {
  const channel = value / 255;
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a `#rrggbb` colour. */
export function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

/** WCAG contrast ratio between two `#rrggbb` colours (1..21). */
export function contrastRatio(a, b) {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

// Mix `weight` of `target` into `base`; used to derive the second gradient
// stop and to walk an accent towards readable contrast.
function mixHex(base, target, weight) {
  const from = hexToRgb(base);
  const to = hexToRgb(target);
  const channel = (a, b) => Math.round(a + (b - a) * weight).toString(16).padStart(2, '0');
  return `#${channel(from.r, to.r)}${channel(from.g, to.g)}${channel(from.b, to.b)}`;
}

function hexToRgba(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function buildAccent(accent, theme, source, adjustedFrom = null) {
  const background = THEME_BACKGROUNDS[theme];
  const lightSurface = isLightTheme(theme);
  return {
    theme,
    accent,
    // The second gradient stop is the same hue, one step darker, so a custom
    // accent keeps the shipped gradient shape.
    accent2: mixHex(accent, '#000000', 0.2),
    soft: hexToRgba(accent, lightSurface ? 0.12 : 0.18),
    line: hexToRgba(accent, lightSurface ? 0.32 : 0.42),
    glow: hexToRgba(accent, lightSurface ? 0.22 : 0.34),
    todayA: hexToRgba(accent, lightSurface ? 0.15 : 0.28),
    todayB: hexToRgba(accent, lightSurface ? 0.06 : 0.14),
    focus: `0 0 0 3px ${hexToRgba(accent, 0.55)}`,
    // Text drawn on top of the accent: the better of white and black.  The
    // shipped themes keep their curated colour, so this only reaches the UI
    // for a user accent.
    onAccent: contrastRatio(accent, '#ffffff') >= contrastRatio(accent, '#000000') ? '#ffffff' : '#000000',
    contrast: contrastRatio(accent, background),
    background,
    source,
    adjustedFrom
  };
}

/**
 * The accent the UI should paint, with the contrast floor applied.
 *
 * - `theme`: no user accent, or the theme is high contrast, which owns its
 *   accent so the floor can never be undercut.
 * - `user`: the stored colour already meets the floor.
 * - `adjusted`: the stored colour was mixed towards white (dark themes) or
 *   black (light theme) until it met the floor; `adjustedFrom` keeps the
 *   original value for the settings hint.
 * - `theme-fallback`: the adjustment budget ran out, so the curated theme
 *   accent is used instead of an unreadable colour.
 */
export function resolveAccent(preference, theme = 'dark', { stepsMax = ACCENT_ADJUST_STEPS_MAX } = {}) {
  const themeName = Object.hasOwn(THEME_ACCENTS, theme) ? theme : 'dark';
  const budget = Number.isInteger(stepsMax) && stepsMax > 0 ? stepsMax : ACCENT_ADJUST_STEPS_MAX;
  if (themeName === 'high-contrast') {
    return buildAccent(THEME_ACCENTS[themeName], themeName, 'theme');
  }
  const stored = normalizeAccentPreference(preference) || ACCENT_THEME;
  if (!stored) return buildAccent(THEME_ACCENTS[themeName], themeName, 'theme');
  if (contrastRatio(stored, THEME_BACKGROUNDS[themeName]) >= ACCENT_CONTRAST_MIN) {
    return buildAccent(stored, themeName, 'user');
  }
  const target = isLightTheme(themeName) ? '#000000' : '#ffffff';
  for (let step = 1; step <= budget; step += 1) {
    const candidate = mixHex(stored, target, step * ACCENT_ADJUST_STEP);
    if (contrastRatio(candidate, THEME_BACKGROUNDS[themeName]) >= ACCENT_CONTRAST_MIN) {
      return buildAccent(candidate, themeName, 'adjusted', stored);
    }
  }
  return buildAccent(THEME_ACCENTS[themeName], themeName, 'theme-fallback', stored);
}

/**
 * The CSS custom properties a resolved accent needs, or `null` when the theme
 * stylesheet already declares them.  Applied on `body` (not `:root`) because
 * the theme rules also target `body` and an inline value must win.
 */
export function appearanceCssVariables(resolved) {
  if (!resolved || resolved.source === 'theme' || resolved.source === 'high-contrast') return null;
  return {
    '--accent': resolved.accent,
    '--accent-2': resolved.accent2,
    '--accent-soft': resolved.soft,
    '--accent-line': resolved.line,
    '--accent-glow': resolved.glow,
    '--today-a': resolved.todayA,
    '--today-b': resolved.todayB,
    '--focus': resolved.focus,
    '--on-accent': resolved.onAccent
  };
}
