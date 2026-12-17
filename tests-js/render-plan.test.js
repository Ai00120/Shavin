// Active-surface render gating (P8-06 / PERF-01, R-11): one repaint renders
// exactly the surface that is on screen, the shared body-level chrome is never
// skipped, and the controller cannot fall back to the old "render every
// surface" path without failing this test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SURFACES, activeSurface, renderPlan } from '../src/ShavinCalendar.App/Web/js/ui/render-plan.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const APP = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const PLAN = read('src/ShavinCalendar.App/Web/js/ui/render-plan.js');

// The method body is extracted by brace matching so a formatting change in
// app.js cannot make the assertion pass against the wrong code.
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

test('the three surfaces are the documented ones', () => {
  assert.deepEqual([...SURFACES], ['dock', 'popup', 'full']);
});

test('a repaint renders exactly one surface, and it is the active one', () => {
  for (const mode of SURFACES) {
    const plan = renderPlan(mode);
    assert.deepEqual(Object.keys(plan).sort(), ['dock', 'full', 'popup'], 'the plan names every surface');
    const rendered = Object.entries(plan).filter(([, value]) => value).map(([key]) => key);
    assert.deepEqual(rendered, [mode], `${mode} mode renders only the ${mode} surface`);
  }
});

test('an unknown or missing mode falls back to the dock and renders nothing else', () => {
  for (const mode of [undefined, null, '', 'Dock', 'popup ', 'calendar', 0, {}, []]) {
    assert.equal(activeSurface(mode), 'dock');
    assert.deepEqual(renderPlan(mode), { dock: true, popup: false, full: false });
  }
});

test('the plan module is pure: no DOM, storage, network or clock', () => {
  for (const forbidden of ['document', 'window', 'localStorage', 'fetch(', 'console.', 'Date.now', 'setTimeout', 'import(']) {
    assert.equal(PLAN.includes(forbidden), false, `render-plan.js must not use ${forbidden}`);
  }
  assert.equal(/^import /m.test(PLAN), false, 'render-plan.js imports nothing');
});

test('refresh() and render() both repaint through the one active-surface painter', () => {
  assert.ok(APP.includes("import { renderPlan } from './render-plan.js';"), 'app.js imports the plan');
  const paint = methodBody(APP, 'paintActiveSurface');
  assert.ok(paint.includes('renderPlan(this._mode)'), 'the painter asks the plan for the active mode');
  assert.ok(paint.includes('this.syncDockChrome()'), 'the shared chrome is updated on every repaint');
  for (const surface of ['dock', 'popup', 'full']) {
    assert.ok(new RegExp(`if \\(plan\\.${surface}\\) this\\.render${surface[0].toUpperCase()}${surface.slice(1)}\\(\\)`).test(paint),
      `the painter renders ${surface} only when the plan says so`);
  }
  for (const [name, required] of [['refresh', 'this.paintActiveSurface()'], ['render', 'this.paintActiveSurface()']]) {
    const body = methodBody(APP, name);
    assert.ok(body.includes(required), `${name}() must use the shared painter`);
    assert.equal(body.includes('this.renderPopup()'), false, `${name}() must not render the popup unconditionally`);
    assert.equal(body.includes('this.renderFull()'), false, `${name}() must not render the full surface unconditionally`);
    assert.equal(body.includes('this.renderDock()'), false, `${name}() must not render the dock unconditionally`);
  }
});

test('the shared chrome is not a surface, so no mode loses the focus ring', () => {
  const chrome = methodBody(APP, 'syncDockChrome');
  assert.ok(chrome.includes("document.body.dataset.focus"), 'the focus ring stays a body attribute');
  assert.ok(chrome.includes("dockButton.setAttribute('aria-label'"), 'the dock button keeps its accessible name');
  const dock = methodBody(APP, 'renderDock');
  assert.equal(dock.includes('document.body.dataset.focus'), false,
    'the focus ring must not move back into a surface that can be skipped');
});
