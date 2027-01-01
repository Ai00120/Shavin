#!/usr/bin/env node
// WCAG AA audit for the shipped theme tokens.
//
// Reads the real style.css (so a palette change cannot drift away from its
// floor), composites every translucent surface over its theme background and
// checks body text, secondary text and the text drawn on a control surface at
// the 4.5:1 normal-text threshold.  Exits non-zero on any failure.
//
// Usage:
//   node scripts/contrast-audit.mjs [--json <path>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseColor, compositeOver, contrastRatio, A11Y_TEXT_CONTRAST_MIN
} from '../src/ShavinCalendar.App/Web/js/core/a11y.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS = fs.readFileSync(path.join(ROOT, 'src/ShavinCalendar.App/Web/style.css'), 'utf8');

const THEMES = [
  ['dark', ':root{'],
  ['light', 'body[data-theme="light"]'],
  ['high-contrast', 'body[data-theme="high-contrast"]'],
  ['obsidian', 'body[data-theme="obsidian"]'],
  ['midnight', 'body[data-theme="midnight"]'],
  ['nordic', 'body[data-theme="nordic"]']
];

function declarations(selector) {
  const start = CSS.indexOf(selector);
  if (start < 0) throw new Error(`${selector} is missing from style.css`);
  const open = CSS.indexOf('{', start);
  const close = CSS.indexOf('}', open);
  const tokens = {};
  for (const match of CSS.slice(open + 1, close).matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

function readTheme(selector) {
  const tokens = { ...declarations(':root{'), ...declarations(selector) };
  for (const [key, value] of Object.entries(tokens)) {
    const reference = value.match(/^var\(--([\w-]+)\)$/);
    if (reference) tokens[key] = tokens[reference[1]];
  }
  const bg = parseColor(tokens.bg);
  if (!bg) throw new Error(`${selector} has no usable --bg`);
  const over = (value) => compositeOver(value, bg);
  return {
    tokens,
    surfaces: {
      bg,
      glass: over(tokens.glass),
      'glass-strong': over(tokens['glass-strong']),
      card: over(tokens.card),
      field: over(tokens.field),
      surface: compositeOver(tokens.surface, over(tokens.glass)),
      'surface-hover': compositeOver(tokens['surface-hover'], over(tokens.glass))
    }
  };
}

const TEXT_TOKENS = ['text', 'muted', 'faint'];
const SEMANTIC_TOKENS = ['accent', 'gold', 'red', 'green', 'purple', 'orange'];
// Out-of-month day text.  It is painted on a day cell, so it is measured on
// every effective surface the cell can sit on rather than on --bg alone.
const OUTSIDE_TOKENS = ['outside', 'outside-faint', 'outside-red', 'outside-gold'];
// The dark family is the one that sat at 4.75:1 on a surface; it keeps a 5:1
// floor so a later palette tweak cannot walk it back down to the AA edge.
const OUTSIDE_DARK_FLOOR = 5;
const TEXT_SURFACES = ['bg', 'glass', 'glass-strong', 'card', 'field', 'surface'];

const failures = [];
const rows = [];

function check(theme, label, foreground, background, threshold = A11Y_TEXT_CONTRAST_MIN) {
  const ratio = contrastRatio(foreground, background);
  const pass = ratio >= threshold;
  rows.push({ theme, label, ratio: Number(ratio.toFixed(2)), pass });
  if (!pass) failures.push(`${theme}: ${label} is ${ratio.toFixed(2)}:1, below ${threshold}:1`);
}

for (const [theme, selector] of THEMES) {
  const { tokens, surfaces } = readTheme(selector);
  for (const token of TEXT_TOKENS) {
    for (const surface of TEXT_SURFACES) {
      check(theme, `${token} on ${surface}`, tokens[token], surfaces[surface]);
    }
  }
  for (const token of SEMANTIC_TOKENS) {
    for (const surface of ['bg', 'glass', 'glass-strong', 'card']) {
      check(theme, `${token} on ${surface}`, tokens[token], surfaces[surface]);
    }
  }
  // Text drawn on a solid control surface.
  check(theme, 'on-accent on accent', tokens['on-accent'], tokens.accent);
  check(theme, 'on-accent on accent-2', tokens['on-accent'], tokens['accent-2']);
  check(theme, 'on-green on green', tokens['on-green'], tokens.green);
  check(theme, 'on-red on red', tokens['on-red'], tokens.red);
  // Active tab / chip: accent text on the soft accent wash over the glass.
  check(theme, 'accent on accent-soft', tokens.accent, compositeOver(tokens['accent-soft'], surfaces.glass));
  // The selected tab / theme option paints its own text token on its own fill.
  check(theme, 'selection-text on selection-fill', tokens['selection-text'], compositeOver(tokens['selection-fill'], surfaces.glass));
  // Secondary button / icon button label.
  check(theme, 'text on surface', tokens.text, surfaces.surface);
  check(theme, 'muted on surface', tokens.muted, surfaces.surface);
  // Out-of-month day text on every surface its cell can paint on.
  const outsideFloor = theme === 'dark' ? OUTSIDE_DARK_FLOOR : A11Y_TEXT_CONTRAST_MIN;
  for (const token of OUTSIDE_TOKENS) {
    for (const surface of TEXT_SURFACES) {
      check(theme, `${token} on ${surface}`, tokens[token], surfaces[surface], outsideFloor);
    }
  }
}

const width = Math.max(...rows.map((row) => row.label.length));
for (const row of rows) {
  const status = row.pass ? 'PASS' : 'FAIL';
  console.log(`${row.theme.padEnd(14)} ${row.label.padEnd(width)} ${row.ratio.toFixed(2).padStart(6)}:1  ${status}`);
}

const jsonIndex = process.argv.indexOf('--json');
if (jsonIndex > 0 && process.argv[jsonIndex + 1]) {
  const target = path.resolve(process.argv[jsonIndex + 1]);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify({
    threshold: A11Y_TEXT_CONTRAST_MIN,
    checked: rows.length,
    failures: failures.length,
    rows
  }, null, 2)}\n`);
}

if (failures.length) {
  console.error(`\n${failures.length} contrast failure(s):`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(`\n${rows.length} pairs checked, all at or above ${A11Y_TEXT_CONTRAST_MIN}:1`);
