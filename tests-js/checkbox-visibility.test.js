// Checkbox visibility contract (UI-05): one size for every checkbox, a solid
// accent fill with a visible border in the checked state, a tick that stays
// readable against that fill in every theme, and the hover/focus/disabled/
// indeterminate states. The Chromium suite asserts the painted result; this
// test fails fast in the build job when a declaration is removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseColor, contrastRatio, A11Y_NON_TEXT_CONTRAST_MIN } from '../src/ShavinCalendar.App/Web/js/core/a11y.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const CSS = fs.readFileSync(path.join(ROOT, 'src/ShavinCalendar.App/Web/style.css'), 'utf8');

function declarations(selector) {
  const start = CSS.indexOf(selector);
  assert.ok(start >= 0, `style.css must declare ${selector}`);
  const open = CSS.indexOf('{', start);
  const close = CSS.indexOf('}', open);
  const tokens = {};
  for (const match of CSS.slice(open + 1, close).matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

const THEMES = [
  ['dark', ':root{'],
  ['light', 'body[data-theme="light"]'],
  ['high-contrast', 'body[data-theme="high-contrast"]'],
  ['obsidian', 'body[data-theme="obsidian"]'],
  ['midnight', 'body[data-theme="midnight"]'],
  ['nordic', 'body[data-theme="nordic"]']
];

test('one checkbox size token drives every box', () => {
  assert.equal(declarations(':root{')['check-size'], '20px');
  assert.match(CSS, /^input\[type="checkbox"\]\{[^}]*width:var\(--check-size\)[^}]*height:var\(--check-size\)/m);
  assert.match(CSS, /^input\[type="checkbox"\]\{[^}]*flex:0 0 var\(--check-size\)/m);
});

test('no surface keeps a smaller checkbox override', () => {
  // The old rules shrank the time-zone and session toggles to 16px and the
  // trade checklist to 15px; the size token must be the only declaration left.
  for (const snippet of ['width:16px;height:16px;accent-color', 'width:15px;height:15px;accent-color']) {
    assert.equal(CSS.includes(snippet), false, `${snippet} shrinks a checkbox`);
  }
  assert.match(CSS, /\.zone-row input\[type="checkbox"\],\.session-editor-head input\[type="checkbox"\]\{accent-color:var\(--accent\)\}/);
});

test('a checkbox inside a form row keeps its own square', () => {
  assert.match(CSS, /\.form-row input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\),\.form-row select/);
  assert.match(CSS, /^input\[type="checkbox"\]\{[^}]*padding:0/m);
});

test('the checked state is a solid accent fill with a visible border', () => {
  const checked = CSS.match(/input\[type="checkbox"\]:checked,input\[type="checkbox"\]:indeterminate\{([^}]*)\}/);
  assert.ok(checked, 'style.css must style the checked and indeterminate fill together');
  assert.match(checked[1], /background-color:var\(--accent\)/);
  assert.match(checked[1], /border-color:var\(--check\)/);
  assert.equal(checked[1].includes('linear-gradient'), false, 'the fill must not depend on a gradient');
  const base = CSS.match(/^input\[type="checkbox"\]\{([^}]*)\}/m);
  assert.match(base[1], /border:1px solid var\(--line-strong\)/);
});

test('the tick sits inside the box', () => {
  const tick = CSS.match(/input\[type="checkbox"\]:checked::after\{([^}]*)\}/);
  assert.ok(tick, 'style.css must draw the checked tick');
  assert.match(tick[1], /width:4px;height:8px/);
  assert.match(tick[1], /border:solid var\(--check\);border-width:0 2px 2px 0/);
  // (4 + 2 + 8 + 2) / sqrt(2) = 11.3px inside the 18px content box.
  assert.ok((4 + 2 + 8 + 2) / Math.SQRT2 <= 20 - 2);
});

test('each theme keeps the tick at 3:1 against its accent', () => {
  for (const [theme, selector] of THEMES) {
    const tokens = declarations(selector);
    assert.match(tokens.check, /^#[0-9a-f]{6}$/i, `${theme} must declare a literal --check`);
    assert.equal(tokens.check.startsWith('var('), false);
    const ratio = contrastRatio(parseColor(tokens.check), parseColor(tokens.accent));
    assert.ok(ratio >= A11Y_NON_TEXT_CONTRAST_MIN, `${theme} tick is ${ratio.toFixed(2)}:1`);
  }
});

test('hover, focus-visible, disabled and indeterminate states exist', () => {
  assert.match(CSS, /input\[type="checkbox"\]:not\(:checked\):not\(:indeterminate\):hover:not\(:disabled\)\{[^}]*border-color:var\(--accent\)/);
  assert.match(CSS, /input\[type="checkbox"\]:focus-visible\{[^}]*box-shadow:var\(--focus\)/);
  assert.match(CSS, /input\[type="checkbox"\]:disabled\{[^}]*cursor:not-allowed/);
  assert.match(CSS, /input\[type="checkbox"\]:indeterminate::after\{[^}]*background-color:var\(--check\)/);
});
