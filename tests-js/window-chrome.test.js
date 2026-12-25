// The caption geometry the page reports to the native host (WIN-WINDOW-01).
//
// The full surface is a borderless window, so the host can only answer
// WM_NCHITTEST for it if the page says where its header and window buttons are.
// The boxes are measured in the page and validated before they are sent: a
// damaged or implausible report must never turn a part of the surface into a
// drag handle or a caption button.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildWindowChrome, normalizeChromeRect,
  WINDOW_CHROME_BUTTONS, WINDOW_CHROME_MAX_CONTENT, WINDOW_CHROME_MAX_DRAG_HEIGHT, WINDOW_CHROME_MAX_DRAG_TOP
} from '../src/ShavinCalendar.App/Web/js/ui/window-chrome.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const drag = { left: 0, top: 0, width: 1100, height: 56 };
const buttons = {
  minimize: { left: 880, top: 10, width: 36, height: 36 },
  maximize: { left: 940, top: 10, width: 36, height: 36 },
  close: { left: 1000, top: 10, width: 36, height: 36 }
};

const build = (overrides = {}) =>
  buildWindowChrome({ mode: 'full', width: 1100, height: 780, drag, buttons, ...overrides });

test('the full surface reports its caption strip and the three window buttons', () => {
  const payload = build();
  assert.deepEqual(payload.drag, { left: 0, top: 0, width: 1100, height: 56 });
  assert.deepEqual(Object.keys(payload.buttons).sort(), [...WINDOW_CHROME_BUTTONS].sort());
  assert.equal(payload.buttons.maximize.left, 940);
  assert.equal(payload.width, 1100);
  assert.equal(payload.height, 780);
});

test('only the full surface has a native caption', () => {
  assert.equal(build({ mode: 'dock' }), null);
  assert.equal(build({ mode: 'popup' }), null);
});

test('a client box that is not a real size produces no report', () => {
  assert.equal(build({ width: 0 }), null);
  assert.equal(build({ height: Number.NaN }), null);
  assert.equal(build({ width: undefined }), null);
});

test('an implausible drag strip is refused instead of becoming a drag handle', () => {
  // Too tall to be a caption.
  assert.equal(build({ drag: { left: 0, top: 0, width: 1100, height: WINDOW_CHROME_MAX_DRAG_HEIGHT + 1 } }), null);
  // Not anchored at the top of the client box.
  assert.equal(build({ drag: { left: 0, top: WINDOW_CHROME_MAX_DRAG_TOP + 1, width: 1100, height: 56 } }), null);
  // No size at all.
  assert.equal(build({ drag: { left: 0, top: 0, width: 0, height: 56 } }), null);
  assert.equal(build({ drag: null }), null);
});

test('a damaged button rectangle is dropped while the caption strip survives', () => {
  const payload = build({
    buttons: {
      minimize: { left: Number.NaN, top: 10, width: 36, height: 36 },
      maximize: buttons.maximize,
      close: { left: 1000, top: 10, width: 0, height: 36 }
    }
  });
  assert.deepEqual(Object.keys(payload.buttons), ['maximize']);
  assert.deepEqual(payload.drag, { left: 0, top: 0, width: 1100, height: 56 });
});

test('a missing button element simply does not appear in the report', () => {
  const payload = build({ buttons: { close: buttons.close } });
  assert.deepEqual(Object.keys(payload.buttons), ['close']);
});

test('the header controls are reported as client islands inside the caption', () => {
  const payload = build({
    content: [
      { left: 700, top: 10, width: 36, height: 36 },
      { left: Number.NaN, top: 10, width: 36, height: 36 },
      { left: 760, top: 10, width: 36, height: 36 }
    ]
  });
  assert.deepEqual(payload.content, [
    { left: 700, top: 10, width: 36, height: 36 },
    { left: 760, top: 10, width: 36, height: 36 }
  ]);
  // Nothing to report means no key at all.
  assert.equal(build().content, undefined);
  assert.equal(build({ content: 'nope' }).content, undefined);
});

test('the client island list is bounded', () => {
  const many = Array.from({ length: WINDOW_CHROME_MAX_CONTENT + 8 }, (_, index) => ({
    left: index, top: 10, width: 8, height: 8
  }));
  assert.equal(build({ content: many }).content.length, WINDOW_CHROME_MAX_CONTENT);
});

test('the measured boxes are rounded to a tenth of a pixel', () => {
  const rect = normalizeChromeRect({ left: 10.26, top: 0.04, width: 36.44, height: 36.04 });
  assert.deepEqual(rect, { left: 10.3, top: 0, width: 36.4, height: 36 });
  assert.equal(normalizeChromeRect({ left: 0, top: 0, width: -1, height: 10 }), null);
  assert.equal(normalizeChromeRect({ left: 0, top: 0, width: Infinity, height: 10 }), null);
  assert.equal(normalizeChromeRect('nope'), null);
});

test('the caption limits mirror the host hit-test declaration', () => {
  const core = read('src/ShavinCalendar.Core/WindowFrameHitTest.cs');
  const height = core.match(/MaxCaptionHeightDip = ([\d.]+)/)?.[1];
  const top = core.match(/MaxCaptionTopDip = ([\d.]+)/)?.[1];
  assert.equal(Number(height), WINDOW_CHROME_MAX_DRAG_HEIGHT);
  assert.equal(Number(top), WINDOW_CHROME_MAX_DRAG_TOP);
  const host = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
  assert.equal(Number(host.match(/WindowChromeMaxContent = (\d+)/)?.[1]), WINDOW_CHROME_MAX_CONTENT);
});
