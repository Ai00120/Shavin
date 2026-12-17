// Accessibility helpers (P7-04 / A11Y-01, LOC-01).
//
// The module is pure: no DOM, storage, clock or network.  It owns the parts of
// the accessibility audit that can be reasoned about without a browser — the
// accessible-name fallback order, the WCAG contrast thresholds and the
// contrast maths — so the browser scan, the theme test and the UI code all use
// one definition instead of three approximations.

export const A11Y_TEXT_CONTRAST_MIN = 4.5;
export const A11Y_LARGE_TEXT_CONTRAST_MIN = 3;
export const A11Y_NON_TEXT_CONTRAST_MIN = 3;

// WCAG 2.2: large text is 18.66px (14pt) at any weight, or 14px (10.5pt) bold.
export const A11Y_LARGE_TEXT_PX = 18.66;
export const A11Y_LARGE_BOLD_TEXT_PX = 14;

// The accessible-name sources in the order the accname algorithm uses them.
// `title` is a last resort: it names a control but is not a visible label, so
// the audit reports it as a warning instead of a pass.
export const A11Y_NAME_SOURCES = Object.freeze(['aria-labelledby', 'aria-label', 'label', 'text', 'title']);

const clampByte = (value) => Math.min(255, Math.max(0, Number(value) || 0));

function normalizeSpace(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

export function parseColor(value) {
  if (!value || typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  const hex = text.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3 || digits.length === 4) {
      digits = digits.split('').map((digit) => digit + digit).join('');
    }
    if (digits.length !== 6 && digits.length !== 8) return null;
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16),
      a: digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1
    };
  }
  const rgb = text.match(/^rgba?\(([^)]+)\)$/);
  if (!rgb) return null;
  const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some((part) => !Number.isFinite(part))) return null;
  return {
    r: clampByte(parts[0]),
    g: clampByte(parts[1]),
    b: clampByte(parts[2]),
    a: parts.length > 3 && Number.isFinite(parts[3]) ? Math.min(1, Math.max(0, parts[3])) : 1
  };
}

export function compositeOver(foreground, background) {
  const fg = typeof foreground === 'string' ? parseColor(foreground) : foreground;
  const bg = typeof background === 'string' ? parseColor(background) : background;
  if (!fg || !bg) return null;
  const alpha = Math.min(1, Math.max(0, fg.a ?? 1));
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1
  };
}

export function relativeLuminance(color) {
  const value = typeof color === 'string' ? parseColor(color) : color;
  if (!value) return 0;
  const channel = (raw) => {
    const part = raw / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(value.r) + 0.7152 * channel(value.g) + 0.0722 * channel(value.b);
}

export function contrastRatio(first, second) {
  const a = typeof first === 'string' ? parseColor(first) : first;
  const b = typeof second === 'string' ? parseColor(second) : second;
  if (!a || !b) return 0;
  const one = relativeLuminance(a);
  const two = relativeLuminance(b);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

export function contrastThreshold(fontSizePx, bold = false) {
  const size = Number(fontSizePx) || 0;
  const weight = Number(bold) >= 700;
  if (size >= A11Y_LARGE_TEXT_PX) return A11Y_LARGE_TEXT_CONTRAST_MIN;
  if (weight && size >= A11Y_LARGE_BOLD_TEXT_PX) return A11Y_LARGE_TEXT_CONTRAST_MIN;
  return A11Y_TEXT_CONTRAST_MIN;
}

/**
 * Computes the accessible name from a descriptor, not from a live element.
 * `control` may carry `ariaLabelledby` (resolved text), `ariaLabel`, `label`,
 * `text` and `title`; the first non-empty source wins.
 */
export function accessibleName(control = {}) {
  const candidates = {
    'aria-labelledby': normalizeSpace(control.ariaLabelledby),
    'aria-label': normalizeSpace(control.ariaLabel),
    label: normalizeSpace(control.label),
    text: normalizeSpace(control.text),
    title: normalizeSpace(control.title)
  };
  // A form field is never named by its own content: an option list or a
  // textarea body is not a label, so those controls need an explicit source.
  const formField = ['input', 'select', 'textarea'].includes(String(control.tag || '').toLowerCase());
  for (const source of A11Y_NAME_SOURCES) {
    if (formField && source === 'text') continue;
    if (candidates[source]) return { name: candidates[source], source };
  }
  return { name: '', source: 'none' };
}

/**
 * Audits a flat list of interactive-element descriptors.  Each descriptor is
 * `{ id, tag, role, ariaSelected, ariaLabel, ariaLabelledby, label, text,
 * title }`; the caller is responsible for dropping hidden elements.
 */
export function auditControls(controls = []) {
  const issues = [];
  const warnings = [];
  const seenIds = new Set();
  const list = Array.isArray(controls) ? controls : [];
  list.forEach((control, index) => {
    const { name, source } = accessibleName(control);
    const subject = {
      index,
      id: control.id || null,
      tag: control.tag || null,
      role: control.role || null
    };
    if (!name) {
      issues.push({ code: 'missing-name', ...subject });
    } else if (source === 'title') {
      warnings.push({ code: 'title-only-name', ...subject, name });
    }
    if (control.role === 'tab' && control.ariaSelected == null) {
      issues.push({ code: 'tab-without-selected', ...subject });
    }
    if (control.id) {
      if (seenIds.has(control.id)) issues.push({ code: 'duplicate-id', ...subject, id: control.id });
      seenIds.add(control.id);
    }
  });
  return { checked: list.length, issues, warnings };
}

/**
 * Audits text contrast samples.  A sample is
 * `{ name, fg, bg, fontSizePx, bold }`, where `fg` and `bg` are already
 * composited colours.  Every sample is checked against its own size threshold.
 */
export function auditContrast(samples = []) {
  const issues = [];
  const list = Array.isArray(samples) ? samples : [];
  for (const sample of list) {
    const threshold = contrastThreshold(sample.fontSizePx, sample.bold);
    const ratio = contrastRatio(sample.fg, sample.bg);
    if (ratio + 1e-9 < threshold) {
      issues.push({
        code: 'contrast',
        name: sample.name || null,
        ratio: Math.round(ratio * 100) / 100,
        threshold
      });
    }
  }
  return { checked: list.length, issues };
}
