// Visual consistency and responsive contract (Phase 4): the popup keeps its
// declared control sizes and its footer inside the window, week numbers get
// their own column in the popup grid, the settings grid collapses at the popup
// width, short work areas scroll instead of clipping, and a dialog stays above
// an interactive reminder card. The browser suite measures the same contract in
// Chromium; this test fails fast when a declaration is removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const CSS = read('src/ShavinCalendar.App/Web/style.css');
const HTML = read('src/ShavinCalendar.App/Web/index.html');
const MANIFEST = read('src/ShavinCalendar.App/app.manifest');
const MONITOR_MAP = read('src/ShavinCalendar.App/MonitorMap.cs');
const APP = read('src/ShavinCalendar.App/Web/js/ui/app.js');

function rule(selector) {
  const start = CSS.indexOf(`${selector}{`);
  assert.ok(start >= 0, `style.css must declare ${selector}`);
  const end = CSS.indexOf('}', start);
  return CSS.slice(start, end);
}

function media(query) {
  const start = CSS.indexOf(`@media (${query}){`);
  assert.ok(start >= 0, `style.css must declare @media (${query})`);
  let depth = 0;
  for (let index = CSS.indexOf('{', start); index < CSS.length; index += 1) {
    if (CSS[index] === '{') depth += 1;
    else if (CSS[index] === '}') {
      depth -= 1;
      if (depth === 0) return CSS.slice(start, index + 1);
    }
  }
  throw new Error(`unbalanced braces in @media (${query})`);
}

test('the popup header sizes its action track from its buttons, not a fixed column', () => {
  const head = rule('.popup-head');
  assert.match(head, /grid-template-columns:32px minmax\(0,1fr\) auto;/);
  assert.equal(head.includes('104px'), false, 'a fixed 104px track squeezes five 31px buttons');
  assert.match(rule('.head-actions'), /flex:0 0 auto/);
  assert.match(rule('.head-actions .icon-btn'), /width:31px/);
  assert.match(rule('.head-actions .icon-btn'), /flex:0 0 auto/);
});

test('the popup footer wraps instead of squeezing its primary button', () => {
  assert.match(rule('.popup-foot'), /flex-wrap:wrap/);
  assert.match(rule('.popup-foot .primary-btn'), /flex:1 1 110px/);
});

test('the week-number column belongs to the full month grid only', () => {
  // P1: the daily popup has no month grid, so there is no popup week-number
  // column to keep in step; the full month grid keeps its eight-column rule.
  assert.match(CSS, /body\.show-week-numbers \.month-view \.weekdays,body\.show-week-numbers \.month-view \.days-grid\{grid-template-columns:34px repeat\(7,minmax\(0,1fr\)\)\}/);
  assert.doesNotMatch(CSS, /body\.show-week-numbers \.popup/, 'the popup paints no week-number column');
  assert.doesNotMatch(APP, /popupWeekdays/, 'the popup paints no weekday header');
});

test('the settings grid collapses to one column at the popup width', () => {
  const narrow = media('max-width:720px');
  assert.match(narrow, /\.settings-grid\{grid-template-columns:1fr\}/);
  assert.match(narrow, /\.session-editor-grid\{grid-template-columns:repeat\(auto-fit,minmax\(96px,1fr\)\)\}/);
  // The full surface keeps its two-column settings grid at desktop widths.
  assert.match(rule('.settings-grid'), /grid-template-columns:1fr 1fr/);
});

test('a short window grows or scrolls the month grid and popup content instead of clipping them', () => {
  const short = media('max-height:560px');
  assert.match(short, /\.calendar-stage\{overflow-y:auto;overflow-x:hidden\}/);
  assert.match(short, /\.month-view\{flex:1 0 auto;min-height:min-content\}/);
  assert.match(rule('.popup-content'), /overflow-y:auto/);
  assert.match(rule('.popup-content'), /min-height:0/);
  assert.match(short, /\.popup\{gap:6px;padding:10px;overflow:hidden\}/);
  // The daily note keeps a usable writing height at the short size and the
  // content column scrolls around it instead of clipping the editor.
  assert.match(short, /\.popup \.daily-note textarea\{min-height:104px\}/);
  assert.match(short, /\.popup-foot\{position:sticky;bottom:0;/);
});

test('the day note is compact by default and grows only to its max height', () => {
  assert.match(rule('.quick-note'), /flex:0 1 auto/);
  assert.match(rule('.quick-note'), /min-height:80px/);
  assert.match(rule('.quick-note textarea'), /max-height:132px/);
  assert.match(rule('.quick-note textarea'), /overflow-y:hidden/);
  assert.match(rule('.note-editor'), /flex:none/);
  assert.match(rule('.note-editor textarea'), /max-height:168px/);
  assert.match(APP, /fitTextarea\(byId\('popupNote'\)\)/);
  assert.match(APP, /fitTextarea\(byId\('fullNote'\)\)/);
});

test('the full toolbar groups navigation, create actions and interchange', () => {
  const toolbar = rule('.full-toolbar');
  assert.match(toolbar, /flex-wrap:wrap/);
  assert.match(rule('.toolbar-nav'), /flex:0 1 auto/);
  assert.match(rule('.toolbar-actions'), /flex:1 1 auto/);
  assert.match(rule('.toolbar-right'), /justify-content:flex-end/);
  assert.equal(CSS.includes('.tabs-spacer'), false, 'the tab strip no longer pushes actions with a spacer');
});

test('a dialog owns the stack and an informational toast never blocks a control', () => {
  const modal = Number(rule('.modal-backdrop').match(/z-index:(\d+)/)[1]);
  const tray = Number(rule('.reminder-tray').match(/z-index:(\d+)/)[1]);
  const toast = Number(rule('.toast').match(/z-index:(\d+)/)[1]);
  assert.ok(tray < modal, `the reminder tray (${tray}) stays below a dialog (${modal})`);
  assert.ok(toast > modal, `a toast (${toast}) stays readable above a dialog (${modal})`);
  assert.match(rule('.toast'), /pointer-events:none/);
});

test('the reminder tray stays inside the window', () => {
  assert.match(rule('.reminder-tray'), /max-height:calc\(100vh - 28px\)/);
  assert.match(rule('.reminder-tray'), /overflow:auto/);
});

test('the popup has one content scroll region and no surface scale transform', () => {
  assert.match(HTML, /<div class="popup-content">/);
  assert.match(rule('.popup-content'), /flex:1 1 auto/);
  assert.match(rule('.popup-content'), /overflow-y:auto/);
  assert.match(rule('.popup'), /container-type:inline-size/);
  assert.match(rule('.popup'), /overflow:hidden/);
  assert.match(rule('.full'), /container-type:inline-size/);
  assert.doesNotMatch(rule('.popup'), /transform\s*:/);
  assert.doesNotMatch(rule('.full'), /transform\s*:/);
  const architecture = CSS.slice(CSS.indexOf('/* ---------- Responsive architecture'));
  assert.match(architecture, /@container \(max-width:720px\)/);
  assert.match(rule('.full-layout'), /clamp\(/);
  assert.match(architecture, /minmax\(/);
  const architectureCode = architecture.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(architectureCode, /devicePixelRatio|transform\s*:\s*scale/);
});

test('the native DPI declaration and monitor awareness recognizer stay in sync', () => {
  assert.match(MANIFEST, /<dpiAwareness[^>]*>PerMonitorV2, PerMonitor<\/dpiAwareness>/);
  assert.match(MANIFEST, /<dpiAware[^>]*>true\/pm<\/dpiAware>/);
  assert.match(MANIFEST, /<longPathAware[^>]*>true<\/longPathAware>/);
  // DPI_AWARENESS_PER_MONITOR_AWARE is 2 for both V1 and V2. The V2 context
  // handle (-4) is a different API and must not be added as enum value 4.
  assert.match(MONITOR_MAP, /DpiAwarenessPerMonitor = 2/);
  assert.match(MONITOR_MAP, /== DpiAwarenessPerMonitor/);
  assert.doesNotMatch(MONITOR_MAP, /DpiAwarenessPerMonitorV2|awareness is/);
});
