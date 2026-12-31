// Calendar day readability (UI-06): the fast half of the contract.
//
// The browser suite (tests-js/browser/day-readability.mjs) measures the painted
// result; this test fails fast when a declaration is removed or a token drifts,
// so a token change is caught without Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseColor, compositeOver, contrastRatio, A11Y_NON_TEXT_CONTRAST_MIN } from '../src/ShavinCalendar.App/Web/js/core/a11y.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const CSS = read('src/ShavinCalendar.App/Web/style.css');
const VIEWS = read('src/ShavinCalendar.App/Web/js/ui/views.js');
const OUTSIDE_MIN = 3;

function rule(selector) {
  const needle = `${selector}{`;
  let index = CSS.indexOf(needle);
  while (index >= 0) {
    const lineStart = CSS.lastIndexOf('\n', index) + 1;
    if (/^[ \t]*$/.test(CSS.slice(lineStart, index))) return CSS.slice(index, CSS.indexOf('}', index));
    index = CSS.indexOf(needle, index + 1);
  }
  assert.fail(`style.css must declare ${selector}`);
}

function declarations(selector) {
  const start = CSS.indexOf(selector);
  assert.ok(start >= 0, `style.css must declare ${selector}`);
  const open = CSS.indexOf('{', start);
  const close = CSS.indexOf('}', open);
  const tokens = {};
  for (const match of CSS.slice(open + 1, close).matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens[match[1]] = match[2].trim();
  return tokens;
}

const THEME_BLOCKS = [
  ['dark', ':root{'],
  ['light', 'body[data-theme="light"]'],
  ['high-contrast', 'body[data-theme="high-contrast"]'],
  ['obsidian', 'body[data-theme="obsidian"]'],
  ['midnight', 'body[data-theme="midnight"]'],
  ['nordic', 'body[data-theme="nordic"]']
];

test('the secondary number is a token-based readable line in both grids', () => {
  const base = rule('.day .greg');
  assert.match(base, /font-weight:500/, 'the Gregorian number keeps a 500 weight');
  assert.match(base, /color:var\(--muted\)/, 'the Gregorian number uses the readable muted token');
  assert.doesNotMatch(base, /--fs-7|--fs-8|--fs-9/, 'the old 7/8/9px caption is gone');

  const full = rule('.month-view .day .greg');
  assert.match(full, /font-size:var\(--fs-10\)/, 'the full month Gregorian number reads the 10px token');
  // P2-6: the compact cell keeps every line at or above the 10px floor.
  assert.match(rule('.popup .day .greg'), /font-size:var\(--fs-10\)/, 'the popup reaches the 10px floor instead of 9px');
});

test('the compact cell carries no sub-10px holiday glyph', () => {
  // P2-6: an 8px mark under the number was the last sub-10px text in a 49px
  // cell.  The popup states a holiday with a dotted underline on the number
  // (a non-colour cue, like the weekend) and the day's accessible name; the
  // full month keeps the mark.
  assert.match(rule('.popup .day-mark'), /display:none/, 'the compact cell paints no holiday glyph');
  assert.match(rule('.popup .day.holiday .num'), /text-decoration:underline/, 'the holiday stays a shape cue on the number');
  assert.match(rule('.day-mark'), /font-size:var\(--fs-8\)/, 'the full month still paints the token-based mark');
});

test('an outside day is de-emphasised by colour, never by fading the whole cell', () => {
  const outside = rule('.day.outside');
  assert.doesNotMatch(outside, /opacity/, 'an opacity on the cell drops the light theme under 3:1');
  assert.match(outside, /color:var\(--outside\)/);
  assert.match(outside, /background:var\(--surface\)/, 'the outside cell keeps its own background for the contrast measurement');
  assert.doesNotMatch(rule('.mini-day.outside'), /opacity/, 'the mini calendar follows the same rule');
  assert.match(rule('.mini-day.outside'), /color:var\(--outside\)/);

  assert.match(rule('.day.outside .greg'), /color:var\(--outside-faint\)/);
  assert.match(rule('.day.outside.weekend .num'), /color:var\(--outside-red\)/, 'the weekend hue survives on an outside day');
  assert.match(rule('.day.outside.holiday .num'), /color:var\(--outside-gold\)/, 'the holiday hue survives on an outside day');
  assert.match(rule('.mini-day.outside.weekend'), /color:var\(--outside-red\)/);
  assert.match(rule('.mini-day.outside.holiday'), /color:var\(--outside-gold\)/);
  assert.match(rule('.day.outside .day-mark'), /color:var\(--outside-gold\)/, 'the holiday mark keeps its hue');
  assert.match(rule('.day.outside .event-chip'), /color:var\(--muted\)/, 'an event chip paints its own surface and keeps readable text');
});

test('every theme declares outside tokens that clear 3:1 on the cell background', () => {
  for (const [name, selector] of THEME_BLOCKS) {
    const tokens = { ...declarations(':root{'), ...declarations(selector) };
    for (const key of ['outside', 'outside-faint', 'outside-red', 'outside-gold']) {
      assert.ok(tokens[key], `${name} declares --${key}`);
    }
    // The strongest cell background: one surface layer over the glass over the
    // page background.  A token has to clear the floor on that layer.
    const cell = compositeOver(tokens.surface, compositeOver(tokens.glass, parseColor(tokens.bg)));
    for (const key of ['outside', 'outside-faint', 'outside-red', 'outside-gold']) {
      const ratio = contrastRatio(tokens[key], cell);
      assert.ok(ratio >= OUTSIDE_MIN, `${name}: --${key} is ${ratio.toFixed(2)}:1 on the cell background, below ${OUTSIDE_MIN}:1`);
    }
    const distinct = (first, second) => {
      const a = parseColor(tokens[first]);
      const b = parseColor(tokens[second]);
      return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) >= 12;
    };
    assert.ok(distinct('outside-red', 'outside'), `${name}: the outside weekend hue differs from the plain outside colour`);
    assert.ok(distinct('outside-gold', 'outside'), `${name}: the outside holiday hue differs from the plain outside colour`);
    assert.ok(distinct('outside-red', 'outside-gold'), `${name}: weekend and holiday stay distinguishable on outside days`);
  }
});

test('today is a filled marker, selected is a ring, and both keep both', () => {
  const today = rule('.day.today .num');
  assert.match(today, /background:var\(--accent\)/, 'today fills the number marker with the accent');
  assert.match(today, /color:var\(--on-accent\)/, 'the marker text uses the readable on-accent colour');
  assert.match(today, /font-weight:700/);
  assert.equal(CSS.includes('\n.day.today{'), false, 'today no longer washes the whole cell');
  assert.equal(CSS.includes('.month-view .day.today{'), false, 'the full month no longer adds its own today glow');
  assert.equal(CSS.includes('.month-view .day.selected{'), false, 'both grids use the same selected rule');

  const selected = rule('.day.selected');
  assert.match(selected, /outline:2px solid var\(--accent\)/, 'the selected day is a 2px accent ring');
  assert.match(selected, /background-color:var\(--day-selection-fill\)/, 'selected days use the identity-owned fill');
  assert.doesNotMatch(selected, /box-shadow/, 'the ring is not a second wash');

  // The week and day headers speak the same language.
  assert.match(rule('.week-head .col-head.selected,.day-head .col-head.selected'), /outline:2px solid var\(--accent\)/);
  assert.match(rule('.week-head .col-head.selected,.day-head .col-head.selected'), /outline-offset:-2px/,
    'the header ring is inset, so the clipping calendar stage cannot cut it');
  assert.match(rule('.col-head .dnum'), /border-radius:var\(--day-number-radius\)/, 'the header uses the same theme-owned marker shape as the month');
  assert.equal(declarations(':root{')['day-number-radius'], '999px', 'Ember Dusk preserves the original pill marker');
  assert.match(rule('.day .num'), /border-radius:var\(--day-number-radius\)/, 'the month and header share the marker token');
  assert.match(rule('.week-head .col-head.today .dnum,.day-head .col-head.today .dnum'), /background:var\(--accent\)/);
  assert.match(VIEWS, /iso === state\.selectedISO \? ' selected' : ''/, 'renderWeek marks the selected header');
  assert.match(VIEWS, /class: `col-head selected/, 'renderDay marks its header as selected');
});

test('no selection ring is drawn outside the box that clips it (SHV-10)', () => {
  // `.calendar-stage` clips its overflow and scrolls at a short height, and
  // `.view-tabs` scrolls horizontally below 720px, so an outward ring loses
  // its top, left and right edges there. The day cell was fixed already.
  assert.match(rule('.day.selected'), /outline-offset:-2px/);
  assert.match(rule('.week-head .col-head.selected,.day-head .col-head.selected'), /outline-offset:-2px/);
  const forced = rule('.day.selected,.tab.active,.mini-day.selected,.week-head .col-head.selected,.day-head .col-head.selected');
  assert.match(forced, /outline:2px solid Highlight/, 'forced colours keep a system ring');
  assert.match(forced, /outline-offset:-2px/, 'the forced-colours ring is inset like the themed one');
  // The active tab selects with a themed inset shadow; only forced colours
  // switch it to an outline, and that outline is inset too.
  const tab = rule('.tab.active');
  assert.match(tab, /box-shadow:var\(--selection-ring\)/, 'the active tab keeps its themed selection shadow');
  for (const match of CSS.matchAll(/--selection-ring:\s*([^;]+);/g)) {
    assert.match(match[1], /^\s*inset/, `every selection ring token is inset (${match[1].trim()})`);
  }
});

test('the holiday mark never sits under the today marker', () => {
  const mark = rule('.day-mark');
  assert.match(mark, /inset-inline-end:3px/, 'the mark moves to the inline end, clear of the number marker');
  assert.match(mark, /font-size:var\(--fs-8\)/, 'the mark reads a token');
});

test('forced colours keep the marker and the ring visible', () => {
  assert.match(rule('.day.today .num,.week-head .col-head.today .dnum,.day-head .col-head.today .dnum,.mini-day.today'), /background:Highlight/);
  assert.match(rule('.day.selected,.tab.active,.mini-day.selected,.week-head .col-head.selected,.day-head .col-head.selected'), /outline:2px solid Highlight/);
  assert.match(rule('.day.selected,.tab.active,.mini-day.selected,.week-head .col-head.selected,.day-head .col-head.selected'), /outline-offset:-2px/, 'the system ring is inset, never clipped by the strip or stage');
});
