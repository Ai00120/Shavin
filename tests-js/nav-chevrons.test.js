// SHV-09: the semantic calendar navigation controls carry one shared marker,
// the RTL mirroring is a single scoped CSS rule, and the Previous/Next click
// handlers keep their real direction. The behavioural proof lives in
// tests-js/browser/nav-chevrons.mjs; this guards the contract itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFileSync(path.join(ROOT, ...parts), 'utf8');

const html = read('src', 'ShavinCalendar.App', 'Web', 'index.html');
const css = read('src', 'ShavinCalendar.App', 'Web', 'style.css');
const views = read('src', 'ShavinCalendar.App', 'Web', 'js', 'ui', 'views.js');
const app = read('src', 'ShavinCalendar.App', 'Web', 'js', 'ui', 'app.js');

// P1: the daily popup has no calendar navigation at all, so the only static
// Previous/Next controls left are the full surface pair.
const NAV_STATIC = [
  ['fullPrev', 'prev'],
  ['fullNext', 'next']
];

test('every static calendar navigation control carries its semantic marker', () => {
  for (const [id, direction] of NAV_STATIC) {
    const block = html.match(new RegExp(`<button[^>]*id="${id}"[\\s\\S]*?</button>`))?.[0];
    assert.ok(block, `${id} exists`);
    assert.match(block, new RegExp(`data-calendar-nav="${direction}"`), `${id} is marked ${direction}`);
    assert.match(block, /aria-label="[^"]+"/, `${id} keeps an accessible label`);
    const glyphName = direction === 'prev' ? 'left' : 'right';
    assert.match(block, new RegExp(`#icon-chevron-${glyphName}`), `${id} keeps its LTR glyph`);
  }
});

test('the dynamic review and report navigation uses the same marker', () => {
  for (const id of ['reviewPrev', 'reportPrev']) {
    assert.match(views, new RegExp(`id: '${id}'[^\\n]*dataset: \\{ calendarNav: 'prev' \\}`), `${id} is marked prev`);
  }
  for (const id of ['reviewNext', 'reportNext']) {
    assert.match(views, new RegExp(`id: '${id}'[^\\n]*dataset: \\{ calendarNav: 'next' \\}`), `${id} is marked next`);
  }
});

test('RTL mirroring is one rule scoped to the semantic marker', () => {
  const flips = [...css.matchAll(/scaleX\(-1\)/g)];
  assert.equal(flips.length, 1, 'exactly one horizontal mirror exists');
  assert.match(css, /\[dir="rtl"\] \[data-calendar-nav\] \.icon\{transform:scaleX\(-1\)\}/);
  assert.doesNotMatch(css, /\[dir="rtl"\]\s+\.icon\{[^}]*transform/, 'a broad selector never flips every icon');
  const baseRule = css.match(/\.icon\{[^}]*\}/)?.[0];
  assert.ok(baseRule, 'the base icon rule exists');
  assert.ok(!baseRule.includes('transform'), 'the base icon rule carries no mirror');
});

test('Previous and Next keep their real click handlers', () => {
  for (const [id, delta] of [['fullPrev', -1], ['fullNext', 1]]) {
    assert.match(app, new RegExp(`click\\('${id}', \\(\\) => this\\.navigate\\(${delta}\\)\\)`), `${id} still navigates ${delta}`);
  }
});
