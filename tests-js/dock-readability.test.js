// Dock readability contract: the persisted scale preference, the 12/24-hour
// clock preference, and the size/typography agreement between the WPF host and
// the CSS that renders the dock.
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
  return { orb: value('dock-orb'), clock: value('dock-clock'), day: value('dock-day'), month: value('dock-month') };
}

const nativeSizes = Object.fromEntries(
  [...mainWindow.matchAll(/DockSize(Small|Medium|Large)\s*=\s*(\d+);/g)]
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

test('every scale has a native window size and a CSS orb 8px smaller', () => {
  assert.deepEqual(Object.keys(nativeSizes).sort(), [...SCALES].sort());
  for (const scale of SCALES) {
    const native = nativeSizes[scale];
    const orb = scale === 'medium' ? cssScale('.dock{').orb : cssScale(`body[data-dock-size="${scale}"] .dock{`).orb;
    assert.equal(native - orb, 8, `${scale}: the native window keeps a 4px margin around the orb`);
  }
});

test('typography follows the clock > day > month hierarchy at every scale', () => {
  const scales = {
    small: cssScale('body[data-dock-size="small"] .dock{'),
    medium: cssScale('.dock{'),
    large: cssScale('body[data-dock-size="large"] .dock{')
  };
  for (const [name, scale] of Object.entries(scales)) {
    assert.ok(scale.clock > scale.day, `${name}: clock is the primary line`);
    assert.ok(scale.day > scale.month, `${name}: day is larger than the month label`);
    assert.ok(scale.clock >= 13.5, `${name}: the clock must stay at least 13.5px`);
    assert.ok(scale.month >= 10, `${name}: the month must stay at least 10px`);
  }
  assert.ok(scales.medium.clock >= 16, 'the default dock clock must be at least 16px');
  assert.ok(scales.small.orb < scales.medium.orb && scales.medium.orb < scales.large.orb, 'orb sizes grow with the scale');
});

test('the dock clock paints opaque text with stable digits', () => {
  const start = css.indexOf('.dock-clock{');
  assert.ok(start >= 0, 'style.css must declare .dock-clock');
  const block = css.slice(start, css.indexOf('}', start));
  assert.match(block, /opacity:1;/, 'the clock must paint at full opacity so its accent contrast is not multiplied away');
  assert.match(block, /font-variant-numeric:tabular-nums;/, 'the clock keeps tabular digits');
  assert.match(block, /letter-spacing:normal;/, 'the clock keeps normal tracking');
  assert.match(block, /transform:scaleX\(\.88\)/, 'the widest Persian reading still needs the horizontal fit');
});

test('the UI sends the persisted scale to the host and the host allows it', () => {
  assert.match(bridgeJs, /dockSize\(size\)\s*\{\s*if \(HOST\) window\.chrome\.webview\.postMessage\(\{ protocol: 1, action: 'dockSize', size \}\);/);
  assert.match(mainWindow, /case "dockSize":/);
  assert.match(mainWindow, /private void ApplyDockSize\(string\? size\)/);
  const allowed = validator.match(/AllowedActions = new HashSet<string>[^;]*/s)?.[0] ?? '';
  assert.match(allowed, /"dockSize"/);
});
