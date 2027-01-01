// Dock readability contract (P1): the circular dock carries no clock.  The
// persisted scale preference and the size/typography agreement between the WPF
// host and the CSS stay contractual; the 12/24-hour preference still exists
// for the full surface header, which keeps its clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultPreferences, normalizePreferences, createDefaultData, serializeData,
  parseDataJson, upgradeData, describePreferenceIssues
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const css = read('src/ShavinCalendar.App/Web/style.css');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');

const SCALES = ['small', 'medium', 'large'];

function cssScale(selector) {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `style.css must declare ${selector}`);
  const end = css.indexOf('}', start);
  const block = css.slice(start, end);
  const value = (name) => Number(block.match(new RegExp(`--${name}:([\\d.]+)px`))[1]);
  return {
    width: value('dock-w'), height: value('dock-h'), mark: value('dock-mark'),
    primary: value('dock-primary'), gregorian: value('dock-gregorian')
  };
}

const nativeWidth = Object.fromEntries(
  [...mainWindow.matchAll(/DockWidth(Small|Medium|Large)\s*=\s*(\d+);/g)]
    .map((match) => [match[1].toLowerCase(), Number(match[2])])
);
const nativeHeight = Object.fromEntries(
  [...mainWindow.matchAll(/DockHeight(Small|Medium|Large)\s*=\s*(\d+);/g)]
    .map((match) => [match[1].toLowerCase(), Number(match[2])])
);

test('dock size is a validated preference with a stable medium default', () => {
  assert.equal(defaultPreferences().dockSize, 'medium');
  for (const scale of SCALES) assert.equal(normalizePreferences({ dockSize: scale }).dockSize, scale);
  assert.equal(normalizePreferences({ dockSize: 'huge' }).dockSize, 'medium');
  assert.equal(normalizePreferences({ dockSize: 88 }).dockSize, 'medium');
  assert.deepEqual(describePreferenceIssues({ dockSize: 'huge' }).invalid, ['dockSize']);
});

test('the 12/24-hour clock choice is a validated preference', () => {
  assert.equal(defaultPreferences().hourCycle, 'h23');
  assert.equal(normalizePreferences({ hourCycle: 'h12' }).hourCycle, 'h12');
  assert.equal(normalizePreferences({ hourCycle: 'h13' }).hourCycle, 'h23');
});

test('dock size and hour cycle survive a save/load round-trip', () => {
  const data = createDefaultData();
  data.preferences.dockSize = 'large';
  data.preferences.hourCycle = 'h12';
  const restored = upgradeData(parseDataJson(serializeData(data)));
  assert.equal(restored.preferences.dockSize, 'large');
  assert.equal(restored.preferences.hourCycle, 'h12');
});

test('a damaged dock size falls back without touching the rest of the settings', () => {
  const preferences = normalizePreferences({ dockSize: 'giant', hourCycle: 'h12', theme: 'light' });
  assert.equal(preferences.dockSize, 'medium');
  assert.equal(preferences.hourCycle, 'h12');
  assert.equal(preferences.theme, 'light');
});

test('every scale has a square native window 8px larger than the painted circle', () => {
  assert.deepEqual(Object.keys(nativeWidth).sort(), [...SCALES].sort());
  assert.deepEqual(Object.keys(nativeHeight).sort(), [...SCALES].sort());
  for (const scale of SCALES) {
    const island = scale === 'medium' ? cssScale('.dock{') : cssScale(`body[data-dock-size="${scale}"] .dock{`);
    assert.equal(nativeWidth[scale] - island.width, 8, `${scale}: the native window keeps a 4px frame around the circle`);
    assert.equal(nativeHeight[scale] - island.height, 8, `${scale}: the native window keeps a 4px frame around the circle`);
    assert.equal(island.width, island.height, `${scale}: the painted island is a circle, as wide as it is tall`);
    assert.equal(nativeWidth[scale], nativeHeight[scale], `${scale}: the native window is square`);
    assert.ok(island.mark < island.height, `${scale}: the identity mark fits inside the circle`);
  }
});

test('typography follows primary > gregorian at every scale, with no clock', () => {
  const scales = {
    small: cssScale('body[data-dock-size="small"] .dock{'),
    medium: cssScale('.dock{'),
    large: cssScale('body[data-dock-size="large"] .dock{')
  };
  for (const [name, scale] of Object.entries(scales)) {
    assert.ok(scale.primary > scale.gregorian, `${name}: the primary date line is larger than the gregorian line`);
    assert.ok(scale.primary >= 12, `${name}: the primary line stays readable`);
    assert.ok(scale.gregorian >= 10, `${name}: the gregorian line keeps the 10px floor`);
  }
  assert.ok(scales.medium.primary >= 13, 'the default dock primary line must stay readable');
  assert.ok(scales.small.width < scales.medium.width && scales.medium.width < scales.large.width, 'circle sizes grow with the scale');
  assert.doesNotMatch(css, /--dock-clock/, 'the dock declares no clock typography');
});

test('the dock is a small circle, not the old capsule or square orb', () => {
  const start = css.indexOf('.dock-orb{');
  assert.ok(start >= 0, 'style.css must declare .dock-orb');
  const island = css.slice(start, css.indexOf('}', start));
  assert.match(island, /width:var\(--dock-w\)/, 'the circle width is the shared token');
  assert.match(island, /height:var\(--dock-h\)/, 'the circle height is the shared token');
  assert.match(island, /border-radius:50%/, 'a full-circle radius is the dock contract');
  assert.match(island, /var\(--card\)/, 'the circle is a theme surface, not an accent-filled square');
  // Hover must never change the hit-test box: the hover rule paints only.
  const hoverStart = css.indexOf('.dock-orb:hover');
  const hover = css.slice(hoverStart, css.indexOf('}', hoverStart));
  assert.doesNotMatch(hover, /transform|width|height|padding|margin/, 'hover changes paint only, never the hit-test box');
  assert.match(island, /transition:[^;]*box-shadow/, 'the only transitions are paint properties');

  const html = read('src/ShavinCalendar.App/Web/index.html');
  assert.match(html, /<symbol id="icon-dock-mark" viewBox="0 0 24 24">/, 'the dock carries a Shavin identity mark');
  assert.match(html, /<use href="#icon-dock-mark"><\/use>/, 'the mark is drawn from the shared sprite');
  assert.doesNotMatch(html, /id="dockBadge"/, 'the circle carries no badge');
  assert.doesNotMatch(html, /id="dockClock"/, 'the circle carries no clock');
});

test('the dock date lines paint stable, non-wrapping text', () => {
  const start = css.indexOf('.dock-line{');
  assert.ok(start >= 0, 'style.css must declare .dock-line');
  const block = css.slice(start, css.indexOf('}', start));
  assert.match(block, /font-variant-numeric:tabular-nums;/, 'the date lines keep tabular digits');
  assert.match(block, /letter-spacing:normal;/, 'the date lines keep normal tracking');
  assert.match(block, /white-space:nowrap;/, 'a date line never wraps inside the circle');
  const primary = css.slice(css.indexOf('.dock-primary{'), css.indexOf('}', css.indexOf('.dock-primary{')));
  assert.match(primary, /color:var\(--text\)/, 'the primary line paints on the circle surface');
  const gregorian = css.slice(css.indexOf('.dock-gregorian{'), css.indexOf('}', css.indexOf('.dock-gregorian{')));
  assert.match(gregorian, /color:var\(--muted\)/, 'the gregorian line is the subordinate caption');
});

test('the UI sends the persisted scale to the host and the host allows it', () => {
  assert.match(bridgeJs, /dockSize\(size\)\s*\{\s*if \(HOST\) window\.chrome\.webview\.postMessage\(\{ protocol: 1, action: 'dockSize', size \}\);/);
  assert.match(mainWindow, /case "dockSize":/);
  assert.match(mainWindow, /private void ApplyDockSize\(string\? size\)/);
  const allowed = validator.match(/AllowedActions = new HashSet<string>[^;]*/s)?.[0] ?? '';
  assert.match(allowed, /"dockSize"/);
});
