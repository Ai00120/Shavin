import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ICON_NAMES } from '../src/ShavinCalendar.App/Web/js/ui/icons.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFileSync(path.join(ROOT, ...parts), 'utf8');

const html = read('src/ShavinCalendar.App/Web/index.html');
const css = read('src/ShavinCalendar.App/Web/style.css');
const quickMenu = read('src/ShavinCalendar.App/Web/js/ui/quick-menu.js');
const iconsModule = read('src/ShavinCalendar.App/Web/js/ui/icons.js');

test('every icon control uses a symbol from the one inline sprite', () => {
  const symbols = [...html.matchAll(/<symbol id="icon-([a-z-]+)" viewBox="0 0 24 24">([\s\S]*?)<\/symbol>/g)]
    .map(([, name, body]) => [name, body]);
  const names = symbols.map(([name]) => name);
  assert.deepEqual([...names].sort(), [...ICON_NAMES].sort(), 'the sprite and ICON_NAMES stay in sync');
  assert.equal(new Set(names).size, names.length, 'no symbol is declared twice');

  for (const [name, body] of symbols) {
    const tags = [...body.matchAll(/<([a-z]+)\b/g)].map(([, tag]) => tag);
    assert.ok(tags.length > 0, `${name} draws something`);
    for (const tag of tags) {
      assert.ok(['path', 'circle', 'rect'].includes(tag), `${name} only uses shared geometry tags, not ${tag}`);
    }
  }

  const uses = [...html.matchAll(/<use href="#icon-([a-z-]+)"><\/use>/g)].map(([, name]) => name);
  assert.ok(uses.length >= 14, 'the popup and full headers are drawn with the sprite');
  for (const name of uses) assert.ok(ICON_NAMES.includes(name), `#icon-${name} exists`);
});

test('the header carries no colour emoji or font glyph', () => {
  const legacy = ['📌', '⚙', '◎', '⏱', '⌕', '▣', '⛶', '×', '‹', '›', '⟲', '⧉'];
  for (const glyph of legacy) {
    assert.ok(!html.includes(glyph), `index.html still contains ${glyph}`);
  }
});

test('the icon contract is one stroke width, one size and currentColor', () => {
  assert.match(css, /\.icon\{[^}]*width:18px/);
  assert.match(css, /\.icon\{[^}]*height:18px/);
  assert.match(css, /\.icon\{[^}]*fill:none/);
  assert.match(css, /\.icon\{[^}]*stroke:currentColor/);
  assert.match(css, /\.icon\{[^}]*stroke-width:1\.8/);
  assert.match(iconsModule, /aria-hidden', 'true'/);
  assert.match(iconsModule, /focusable', 'false'/);
  assert.ok(!/innerHTML|fetch\(|XMLHttpRequest/.test(iconsModule), 'the icon module is local and DOM-only');
});

test('every quick-menu item names an icon from the set', () => {
  const entries = [...quickMenu.matchAll(/icon: '([a-z-]+)'/g)].map(([, name]) => name);
  assert.ok(entries.length >= 6, 'the quick menu has its destinations');
  for (const name of entries) assert.ok(ICON_NAMES.includes(name), `${name} is a known icon`);
});

test('the painted header stays small while the pointer target reaches 36px', () => {
  assert.match(css, /\.head-actions \.icon-btn\{[^}]*width:31px;height:31px/);
  assert.match(css, /\.head-actions \.icon-btn\{[^}]*--icon-hit-pad:3\.5px/);
  assert.match(css, /\.icon-btn::after\{[^}]*inset:calc\(-1 \* var\(--icon-hit-pad,2px\)\)/);
  assert.match(css, /\.popup \.day::after\{[^}]*inset:-2px 0/);
  assert.match(css, /\.segmented button\{[^}]*min-height:36px/);
  assert.match(css, /\.note-foot \.text-btn\{[^}]*min-height:36px/);
  assert.match(css, /\.month-label\{[^}]*min-height:36px/);
});

test('the pressed state is visible, including the filled pin', () => {
  assert.match(css, /\.icon-btn\[aria-pressed="true"\]\{[^}]*background:var\(--accent-soft\)/);
  assert.match(css, /\.pin-btn\.pinned \.icon\{fill:currentColor\}/);
});
