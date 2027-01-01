// P7-04 / A11Y-01 + LOC-01: the accessibility audit contract.
//
// These tests cover the pure core, the shipped theme tokens (read from the
// real style.css, so a colour change cannot drift away from its contrast
// floor) and the static markup rules that the browser scan relies on.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  accessibleName, auditControls, auditContrast, contrastRatio, contrastThreshold,
  parseColor, compositeOver, A11Y_TEXT_CONTRAST_MIN, A11Y_LARGE_TEXT_CONTRAST_MIN,
  A11Y_NON_TEXT_CONTRAST_MIN
} from '../src/ShavinCalendar.App/Web/js/core/a11y.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'src/ShavinCalendar.App/Web');
const CSS = fs.readFileSync(path.join(WEB, 'style.css'), 'utf8');
const HTML = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');

function declarations(selector) {
  const start = CSS.indexOf(selector);
  assert.ok(start >= 0, `${selector} exists in style.css`);
  const open = CSS.indexOf('{', start);
  const close = CSS.indexOf('}', open);
  const body = CSS.slice(open + 1, close);
  const tokens = {};
  for (const match of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens[match[1]] = match[2].trim();
  return tokens;
}

function theme(selector) {
  const tokens = { ...declarations(':root{'), ...declarations(selector) };
  const bg = parseColor(tokens.bg);
  assert.ok(bg, `${selector} has a background token`);
  return {
    tokens,
    bg,
    glass: compositeOver(tokens.glass, bg),
    strong: compositeOver(tokens['glass-strong'], bg)
  };
}

const THEMES = [
  ['dark', theme(':root{')],
  ['light', theme('body[data-theme="light"]')],
  ['high-contrast', theme('body[data-theme="high-contrast"]')],
  ['obsidian', theme('body[data-theme="obsidian"]')],
  ['midnight', theme('body[data-theme="midnight"]')],
  ['nordic', theme('body[data-theme="nordic"]')]
];

test('colour parsing, compositing and contrast maths match WCAG', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('#00000080').a.toFixed(2), '0.50');
  assert.deepEqual(parseColor('rgba(10, 20, 30, .5)'), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.equal(parseColor('not-a-colour'), null);
  assert.deepEqual(compositeOver('rgba(255,255,255,.5)', '#000000'), { r: 127.5, g: 127.5, b: 127.5, a: 1 });
  assert.equal(Math.round(contrastRatio('#000', '#fff')), 21);
  assert.equal(contrastRatio('#777', '#777'), 1);
});

test('large text uses the WCAG 3:1 threshold and body text 4.5:1', () => {
  assert.equal(contrastThreshold(12), A11Y_TEXT_CONTRAST_MIN);
  assert.equal(contrastThreshold(18.66), A11Y_LARGE_TEXT_CONTRAST_MIN);
  assert.equal(contrastThreshold(14, 700), A11Y_LARGE_TEXT_CONTRAST_MIN);
  assert.equal(contrastThreshold(13.9, 700), A11Y_TEXT_CONTRAST_MIN);
});

test('the accessible name follows the accname fallback order', () => {
  assert.deepEqual(accessibleName({ ariaLabelledby: '  Save  ', ariaLabel: 'x', text: 'y' }), { name: 'Save', source: 'aria-labelledby' });
  assert.deepEqual(accessibleName({ ariaLabel: ' Close ', text: '×' }), { name: 'Close', source: 'aria-label' });
  assert.deepEqual(accessibleName({ label: 'Title', text: 'x' }), { name: 'Title', source: 'label' });
  assert.deepEqual(accessibleName({ text: ' Save ' }), { name: 'Save', source: 'text' });
  assert.deepEqual(accessibleName({ title: 'Fallback' }), { name: 'Fallback', source: 'title' });
  assert.deepEqual(accessibleName({ tag: 'select', text: 'One Two' }), { name: '', source: 'none' });
  assert.deepEqual(accessibleName({ tag: 'select', label: 'Priority' }), { name: 'Priority', source: 'label' });
  assert.deepEqual(accessibleName({}), { name: '', source: 'none' });
});

test('the control audit reports unnamed controls, title-only names and tab state', () => {
  const result = auditControls([
    { id: 'ok', tag: 'button', text: 'Save' },
    { id: 'bad', tag: 'button', text: '' },
    { id: 'title-only', tag: 'button', title: 'Open' },
    { id: 'tab-a', tag: 'button', role: 'tab', text: 'Month' },
    { id: 'tab-b', tag: 'button', role: 'tab', text: 'Week', ariaSelected: 'true' }
  ]);
  assert.equal(result.checked, 5);
  assert.deepEqual(result.issues.map((issue) => `${issue.code}:${issue.id}`), [
    'missing-name:bad', 'tab-without-selected:tab-a'
  ]);
  assert.deepEqual(result.warnings.map((warning) => `${warning.code}:${warning.id}`), ['title-only-name:title-only']);
});

test('the contrast audit applies the size-specific threshold', () => {
  const result = auditContrast([
    { name: 'body', fg: '#ffffff', bg: '#000000', fontSizePx: 12 },
    { name: 'body-low', fg: '#666666', bg: '#000000', fontSizePx: 12 },
    { name: 'large-low', fg: '#666666', bg: '#000000', fontSizePx: 20 }
  ]);
  assert.equal(result.checked, 3);
  assert.deepEqual(result.issues.map((issue) => issue.name), ['body-low']);
});

test('every shipped theme keeps its text tokens above the contrast floor', () => {
  for (const [name, tokens] of THEMES) {
    const { bg, glass, strong } = tokens;
    assert.ok(glass && strong, `${name}: glass tokens are composited`);
    const pairs = [
      ['text/bg', tokens.tokens.text, bg],
      ['text/glass', tokens.tokens.text, glass],
      ['text/glass-strong', tokens.tokens.text, strong],
      ['muted/glass', tokens.tokens.muted, glass],
      ['muted/glass-strong', tokens.tokens.muted, strong],
      ['faint/glass', tokens.tokens.faint, glass],
      ['faint/glass-strong', tokens.tokens.faint, strong],
      ['accent/glass-strong', tokens.tokens.accent, strong],
      ['red/glass-strong', tokens.tokens.red, strong],
      ['gold/glass-strong', tokens.tokens.gold, strong]
    ];
    for (const [label, fg, back] of pairs) {
      assert.ok(parseColor(fg), `${name}: ${label} is a colour`);
      const ratio = contrastRatio(fg, back);
      assert.ok(ratio >= A11Y_TEXT_CONTRAST_MIN, `${name}: ${label} is ${ratio.toFixed(2)}:1, below ${A11Y_TEXT_CONTRAST_MIN}:1`);
    }
    const ring = contrastRatio(tokens.tokens.accent, strong);
    assert.ok(ring >= A11Y_NON_TEXT_CONTRAST_MIN, `${name}: focus ring is ${ring.toFixed(2)}:1`);
  }
});

test('high contrast declares every token the shared surfaces use', () => {
  const tokens = declarations('body[data-theme="high-contrast"]');
  for (const key of ['faint', 'muted', 'text', 'accent', 'gold', 'red', 'green', 'on-green', 'surface-hover', 'accent-soft']) {
    assert.ok(tokens[key], `high contrast declares --${key}`);
  }
});

test('solid green surfaces use a readable on-green token', () => {
  for (const [name, theme] of THEMES) {
    const ratio = contrastRatio(theme.tokens.green, theme.tokens['on-green']);
    assert.ok(ratio >= A11Y_TEXT_CONTRAST_MIN, `${name}: green/on-green is ${ratio.toFixed(2)}:1`);
  }
  assert.match(CSS, /\.task-item\.done \.check\{[^}]*var\(--on-green\)/);
  assert.match(CSS, /\.session-item\.open \.session-state\{[^}]*var\(--on-green\)/);
});

test('the focus ring is the accent token, not a translucent wash', () => {
  const tokens = declarations(':root{');
  assert.match(tokens.focus, /var\(--accent\)/);
  assert.doesNotMatch(tokens.focus, /rgba\(/);
});

test('reduced motion is honoured by the OS query and the stored preference', () => {
  assert.match(CSS, /@media \(prefers-reduced-motion:reduce\)\{[^}]*transition:none!important/);
  assert.match(CSS, /body\.reduced-motion \*\{transition:none!important/);
  assert.match(CSS, /transform:none!important/);
});

test('Windows forced-colors keeps a visible focus ring and radio state', () => {
  assert.match(CSS, /@media \(forced-colors:active\)/);
  assert.match(CSS, /:focus-visible\{outline:3px solid Highlight!important;outline-offset:2px!important;box-shadow:none!important\}/);
  assert.match(CSS, /input\[type="checkbox"\]:focus-visible,input\[type="radio"\]:focus-visible\{outline:2px solid Highlight!important/);
  assert.match(CSS, /input\[type="radio"\]:checked\{background-color:Highlight;border-color:HighlightText\}/);
  assert.match(CSS, /input\[type="radio"\]:checked::after\{background-color:HighlightText\}/);
});

test('the static markup has no grid role without grid children', () => {
  assert.doesNotMatch(HTML, /role="grid"/);
  // The daily-first popup (P1) has no month grid at all: its one labelled
  // control is today's note editor.
  assert.doesNotMatch(HTML, /id="popupGrid"/);
  assert.match(HTML, /<label for="popupNote">/);
  assert.match(HTML, /<textarea id="popupNote"[^>]*rows="7"/);
});

test('the new accessibility strings exist in both locales', () => {
  for (const key of [
    'dockLabel', 'popupLabel', 'fullLabel', 'daysOfMonth', 'dayEvents', 'noteForDay',
    'dailyNoteToday', 'dockOpenToday', 'quickActions',
    'views', 'previous', 'next', 'previousMonth', 'nextMonth', 'chooseDate',
    'filterStatus', 'filterPriority', 'weekend', 'eventCountLabel', 'taskCountLabel', 'noteCountLabel', 'tradeRiskMode'
  ]) {
    assert.ok(STRINGS.fa[key], `fa.${key}`);
    assert.ok(STRINGS.en[key], `en.${key}`);
  }
});
