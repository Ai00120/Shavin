// Body-level notice presentation (UI-01): the toast and the reminder tray are
// fixed inside the one native window, so a notice raised while the dock orb is
// the viewport must wait for a surface that can show it. The policy is pure;
// the DOM wiring is checked statically so a refactor cannot silently drop the
// queue and go back to clipping notices to the orb.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  OVERLAY_MIN_WIDTH, OVERLAY_MIN_HEIGHT, OVERLAY_QUEUE_MAX,
  canHostOverlay, pushPendingOverlay, nextPendingOverlay
} from '../src/ShavinCalendar.App/Web/js/ui/overlay-fit.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const DOM = read('src/ShavinCalendar.App/Web/js/ui/dom.js');
const TRAY = read('src/ShavinCalendar.App/Web/js/ui/reminder-actions.js');
const APP = read('src/ShavinCalendar.App/Web/js/ui/app.js');

function methodBody(source, name) {
  const start = source.indexOf(`  ${name}(`);
  assert.ok(start >= 0, `app.js must still declare ${name}()`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  throw new Error(`unbalanced braces in ${name}()`);
}

test('the dock-sized window cannot host a notice and the popup can', () => {
  const dockBoxes = [[118, 58], [126, 66], [140, 64], [148, 72], [156, 72], [164, 80]];
  for (const [width, height] of dockBoxes) {
    assert.equal(canHostOverlay({ width, height }), false, `the ${width}x${height} edge island cannot host a notice`);
  }
  for (const [width, height] of [[360, 600], [400, 650], [460, 720], [895, 469], [1280, 720], [1920, 1080]]) {
    assert.equal(canHostOverlay({ width, height }), true, `${width}x${height} can host a notice`);
  }
});

test('the thresholds are inclusive and an unknown viewport is not blocked', () => {
  assert.equal(canHostOverlay({ width: OVERLAY_MIN_WIDTH, height: OVERLAY_MIN_HEIGHT }), true);
  assert.equal(canHostOverlay({ width: OVERLAY_MIN_WIDTH - 1, height: OVERLAY_MIN_HEIGHT }), false);
  assert.equal(canHostOverlay({ width: OVERLAY_MIN_WIDTH, height: OVERLAY_MIN_HEIGHT - 1 }), false);
  assert.equal(canHostOverlay({}), true, 'a missing measurement must not swallow the notice');
  assert.equal(canHostOverlay({ width: 'wide', height: 600 }), true);
});

test('the queue keeps the newest messages and drops the oldest', () => {
  let queue = [];
  for (let index = 1; index <= OVERLAY_QUEUE_MAX + 2; index += 1) {
    queue = pushPendingOverlay(queue, { message: `m${index}`, kind: 'error' });
  }
  assert.equal(queue.length, OVERLAY_QUEUE_MAX);
  assert.deepEqual(queue.map((item) => item.message), ['m3', 'm4', 'm5']);
  assert.deepEqual(pushPendingOverlay(queue, { message: '   ' }), queue, 'an empty message is ignored');
  assert.deepEqual(pushPendingOverlay(queue, {}), queue);
  assert.deepEqual(pushPendingOverlay(undefined, { message: 'first' }), [{ message: 'first', kind: '' }]);
});

test('a failure outranks a later success, and the newer message wins at equal rank', () => {
  const queue = [
    { message: 'saved', kind: 'success' },
    { message: 'save failed', kind: 'error' },
    { message: 'recovered', kind: 'warning' }
  ];
  assert.equal(nextPendingOverlay(queue).message, 'save failed');
  assert.equal(nextPendingOverlay([{ message: 'a', kind: 'error' }, { message: 'b', kind: 'error' }]).message, 'b');
  assert.equal(nextPendingOverlay([{ message: 'a', kind: 'warning' }, { message: 'b', kind: 'success' }]).message, 'a');
  assert.equal(nextPendingOverlay([]), null);
  assert.equal(nextPendingOverlay(undefined), null);
});

test('showToast queues instead of painting when the window is too small', () => {
  assert.match(DOM, /import \{ canHostOverlay, nextPendingOverlay, pushPendingOverlay \} from '\.\/overlay-fit\.js';/);
  assert.match(DOM, /export function showToast\(message, kind = ''\) \{/);
  assert.match(DOM, /if \(!canHostOverlay\(\{ width: window\.innerWidth, height: window\.innerHeight \}\)\) \{\s*pendingToasts = pushPendingOverlay\(pendingToasts, \{ message, kind \}\);\s*return;/);
  assert.match(DOM, /export function flushPendingToasts\(\) \{/);
  assert.match(DOM, /const next = nextPendingOverlay\(pendingToasts\);/);
});

test('the reminder tray defers cards and flushes them on a readable surface', () => {
  assert.match(TRAY, /import \{ canHostOverlay \} from '\.\/overlay-fit\.js';/);
  assert.match(TRAY, /if \(!canShow\(\)\) \{\s*pending\.push\(item\);\s*return null;/);
  assert.match(TRAY, /function flush\(\) \{/);
  assert.match(TRAY, /if \(!root \|\| pending\.length === 0 \|\| !canShow\(\)\) return 0;/);
  assert.match(TRAY, /has: \(key\) => cards\.has\(key\) \|\| pending\.some\(\(entry\) => entry\.key === key\)/);
});

test('a mode change and a window resize both flush the deferred notices', () => {
  const applyMode = methodBody(APP, 'applyMode');
  assert.match(applyMode, /if \(next !== 'dock'\) this\.flushDeferredOverlays\(\);/);
  const flush = methodBody(APP, 'flushDeferredOverlays');
  assert.ok(flush.includes('flushPendingToasts()'), 'the toast queue is flushed');
  assert.ok(flush.includes('this._reminderTray.flush()'), 'the reminder tray is flushed');
  assert.match(APP, /const onResize = createResizeCoalescer\(\(\) => \{\s*this\.flushDeferredOverlays\(\);\s*this\.fitNoteFields\(\);\s*this\.updatePanelScrollAffordance\(\);\s*(?:\/\/[^\n]*\n\s*)?this\.syncWindowChrome\(\);\s*\}\);\s*window\.addEventListener\('resize', onResize\);/);
});
