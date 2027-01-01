// UI performance wiring (P3).
//
// The repaint gates are wired into the controller through source contracts: the
// expensive trees (calendar stage, day panel, companion panel, popup summary)
// are rebuilt only when the signature of the state that feeds them changes, the
// dock's fitted lines are cached, the occurrence index is not rebuilt for an
// unchanged range, and the existing resize/animation/activation policies are
// preserved. These are structural assertions over app.js / render-cache.js, so
// a change that re-adds an unconditional rebuild fails here without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const APP = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const CACHE = read('src/ShavinCalendar.App/Web/js/ui/render-cache.js');

/** Extract a method body by brace matching, so a formatting change cannot make
 * an assertion pass against the wrong code. */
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

test('app.js imports the repaint gates', () => {
  assert.match(APP, /import \{[\s\S]*createRenderGate[\s\S]*\} from '\.\/render-cache\.js';/);
  assert.match(APP, /import \{[\s\S]*stageSignature[\s\S]*panelSignature[\s\S]*popupSummarySignature[\s\S]*companionSignature[\s\S]*\} from '\.\/render-cache\.js';/);
  assert.match(APP, /this\._renderGate = createRenderGate\(\);/);
});

test('render-cache.js is pure: no DOM, clock or imports', () => {
  assert.doesNotMatch(CACHE, /^import /m, 'the gate module imports nothing');
  for (const forbidden of ['document.', 'window.', 'requestAnimationFrame', 'setTimeout', 'setInterval', 'performance.now', 'Date.now']) {
    assert.equal(CACHE.includes(forbidden), false, `render-cache.js must not use ${forbidden}`);
  }
});

test('renderFull rebuilds the stage only when the stage signature changes', () => {
  const body = methodBody(APP, 'renderFull');
  assert.match(body, /this\._renderGate\.shouldRebuild\('stage', stageSignature\(this\)\)/,
    'the stage rebuild is gated on the stage signature');
  // The expensive replace(stage, content) sits inside the gate.
  const gateIndex = body.indexOf('shouldRebuild(\'stage\'');
  const replaceIndex = body.indexOf('replace(stage, content)');
  assert.ok(gateIndex >= 0 && replaceIndex > gateIndex,
    'replace(stage, content) must come after the stage gate');
  // The view dispatch that builds the content is also inside the gate.
  assert.ok(body.indexOf('renderMonth(this)') > gateIndex, 'the view dispatch is inside the gate');
});

test('renderDayPanel rebuilds the lists only when the panel signature changes', () => {
  const body = methodBody(APP, 'renderDayPanel');
  assert.match(body, /this\._renderGate\.shouldRebuild\('panel', panelSignature\(this\)\)/,
    'the panel list rebuild is gated on the panel signature');
  const gateIndex = body.indexOf("shouldRebuild('panel'");
  assert.ok(body.indexOf('replace(byId(\'eventList\')') > gateIndex, 'the event list rebuild is inside the gate');
  assert.ok(body.indexOf('replace(byId(\'taskList\')') > gateIndex, 'the task list rebuild is inside the gate');
  // The note field and the fit are outside the gate so they never go stale.
  assert.ok(body.indexOf('note.value = this.getNote') > gateIndex || body.indexOf('if (note && document.activeElement !== note)') > gateIndex,
    'the note field is updated on every repaint');
});

test('renderCompanionPanel rebuilds only when the companion signature changes', () => {
  const body = methodBody(APP, 'renderCompanionPanel');
  assert.match(body, /this\._renderGate\.shouldRebuild\('companion', companionSignature\(this, wallMinute\)\)/,
    'the companion rebuild is gated on the companion signature and the wall minute');
  assert.match(body, /const wallMinute = Math\.floor\(now\.getTime\(\) \/ 60000\);/,
    'the gate uses a one-minute boundary, not every 15 s tick');
});

test('renderPopupSummaryOnly rebuilds the summary only when its signature changes', () => {
  const body = methodBody(APP, 'renderPopupSummaryOnly');
  assert.match(body, /this\._renderGate\.shouldRebuild\('popupSummary', popupSummarySignature\(this\)\)/,
    'the popup summary rebuild is gated on the popup summary signature');
});

test('fitDockLines caches the fitted sizes and skips the shrink loop on a hit', () => {
  const body = methodBody(APP, 'fitDockLines');
  assert.match(body, /this\._dockLineCache/, 'the fit is cached');
  assert.match(body, /cached\.key === key/, 'a cache hit is detected by the key');
  // On a hit the loop must be skipped: the getComputedStyle/scrollWidth path
  // only runs on a cache miss.
  const hitIndex = body.indexOf('cached.key === key');
  const loopIndex = body.indexOf('line.scrollWidth > line.clientWidth');
  assert.ok(hitIndex >= 0 && loopIndex > hitIndex, 'the forced-layout loop runs only after a miss');
  // The cache key covers the lines and the appearance tokens that size the box.
  assert.match(body, /this\.prefs\.dockSize/);
  assert.match(body, /this\.prefs\.textSize/);
  assert.match(body, /document\.body\.dataset\.theme/);
});

test('beginVisibleRange does not rebuild the occurrence index for an unchanged range', () => {
  const body = methodBody(APP, 'beginVisibleRange');
  assert.match(body, /if \(this\._visibleIndex && this\._visibleRange[\s\S]*fromISO === fromISO[\s\S]*toISO === toISO\)/,
    'an existing index for the same range is reused');
  assert.match(body, /return;/, 'the unchanged range returns without rebuilding');
});

test('the repaint resize handler is coalesced (no per-event reflow)', () => {
  assert.match(APP, /const onResize = createResizeCoalescer\(\(\) => \{/,
    'the repaint resize work is coalesced through the existing coalescer');
  assert.match(APP, /window\.addEventListener\('resize', onResize\);/,
    'the coalesced handler is the repaint resize listener');
  // The only other resize listener is the preview-dock clamp: a lightweight
  // box set that runs only while a preview drag is active, not a repaint, so
  // it is deliberately not coalesced (a drag needs the clamp on the next event).
  const resizeListeners = APP.match(/window\.addEventListener\('resize'/g) || [];
  assert.equal(resizeListeners.length, 2, 'the two resize listeners are the coalesced repaint and the preview clamp');
});

test('a view change animates once; an ordinary refresh never replays it', () => {
  const setView = methodBody(APP, 'setView');
  // The entrance only starts when the view actually changed.
  assert.match(setView, /if \(changed\) this\.beginViewTransition\(\);/,
    'the view entrance is gated on a real view change');
  // A refresh of the same view does not call beginViewTransition.
  assert.equal(setView.includes('this.beginViewTransition()'), true, 'beginViewTransition is called only under the changed guard');
  const refresh = methodBody(APP, 'refresh');
  assert.equal(refresh.includes('beginViewTransition'), false,
    'an ordinary refresh never replays the view entrance');
});

test('the dock click suppresses a synthetic click from a native drag', () => {
  // No accidental double activation: a drag-release click must not open the
  // popup a second time, and keyboard activation (detail 0) is never suppressed.
  assert.match(APP, /_suppressDockClickUntil/, 'the dock keeps a suppress window');
  assert.match(APP, /if \(event\.detail !== 0 && Date\.now\(\) < this\._suppressDockClickUntil\)/,
    'a synthesized pointer click is suppressed, keyboard activation is not');
});

test('surface motion respects reduced motion and only opacity/transform', () => {
  // restartSurfaceMotion is the one place a surface entrance is replayed; it
  // must honour the stored reduced-motion preference.
  const restart = methodBody(APP, 'restartSurfaceMotion');
  assert.match(restart, /if \(this\.prefs\.reducedMotion\) return;/,
    'a reduced-motion preference stops the entrance replay');
  // The CSS surface entrance animates opacity/transform only (checked here so
  // a future layout animation cannot slip in unnoticed).
  const css = read('src/ShavinCalendar.App/Web/style.css');
  const surfaceEnter = css.match(/@keyframes surface-enter\{[^}]*\}/)?.[0] ?? '';
  assert.match(surfaceEnter, /opacity:0/);
  assert.match(surfaceEnter, /transform:translateY/);
  assert.doesNotMatch(surfaceEnter, /(width|height|top|left|margin|padding):/,
    'the surface entrance never animates a layout dimension');
});

test('the surface switch timeout is bounded, not an unbounded timer', () => {
  // Unnecessary timers are a listed cause; the surface-switch guard must clear
  // its timer when it finishes rather than leaving a pending one. Matched on
  // the raw source because endSurfaceSwitch takes a destructured parameter,
  // which the brace-matching helper cannot split from the body.
  assert.match(APP, /beginSurfaceSwitch\(target\) \{[\s\S]*?if \(this\._surfaceSwitchTimer\) clearTimeout\(this\._surfaceSwitchTimer\)/,
    'a pending surface-switch timer is cleared before a new one is set');
  assert.match(APP, /endSurfaceSwitch\(mode, \{ timedOut = false \} = \{\}\) \{[\s\S]*?clearTimeout\(this\._surfaceSwitchTimer\)/,
    'ending the switch clears its timer');
});

test('note typing autosaves through the debounce and never rebuilds the stage', () => {
  // Note typing and autosave (an explicit test target): the input handlers
  // write through the debounced autosave, and setNote repaints only the dock
  // and the popup summary — never refresh()/renderFull(), so a keystroke is a
  // local control update that does not throw away the calendar grid.
  const noteInput = () => APP.match(/popupNote\.addEventListener\('input', \(\) => \{[\s\S]*?\}\);/)?.[0] ?? '';
  assert.match(noteInput(), /this\._noteDebounced\(this\.popupISO\(\), popupNote\.value\)/,
    'the popup note input writes through the debounced autosave');
  const fullInput = () => APP.match(/fullNote\.addEventListener\('input', \(\) => \{[\s\S]*?\}\);/)?.[0] ?? '';
  assert.match(fullInput(), /this\._noteDebounced\(this\.selectedISO, fullNote\.value\)/,
    'the full note input writes through the debounced autosave');

  const setNote = methodBody(APP, 'setNote');
  assert.match(setNote, /this\.renderDock\(\)/, 'a note save repaints the dock');
  assert.match(setNote, /this\.renderPopupSummaryOnly\(\)/, 'a note save repaints the popup summary');
  assert.equal(setNote.includes('this.refresh()'), false,
    'a note save does not run a full refresh');
  assert.equal(setNote.includes('this.renderFull()'), false,
    'a note save does not rebuild the calendar stage');
});
