// Dock idle dimming (SHV-11): a validated preference group that is independent
// of the window transparency, plus the host contract that paints it.  The WPF
// shell owns the native opacity, so the state machine, the bounds and the safe
// floor live in Core (and are covered by DockIdleDimmingTests.cs); the source
// assertions here keep the two declarations, the bridge and the settings
// surface wired to that one contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultPreferences, normalizePreferences, describePreferenceIssues,
  createDefaultData, serializeData, parseDataJson, upgradeData, resetPreferences, SCHEMA_VERSION
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  APPEARANCE_RESET_KEYS,
  DOCK_IDLE_DELAY_MIN_MS, DOCK_IDLE_DELAY_MAX_MS, DOCK_IDLE_DELAY_DEFAULT_MS,
  DOCK_IDLE_OPACITY_MIN_PERCENT, DOCK_IDLE_OPACITY_MAX_PERCENT, DOCK_IDLE_OPACITY_DEFAULT_PERCENT,
  DOCK_IDLE_ENABLED_DEFAULT, DOCK_IDLE_PREVIEW_FLOOR,
  normalizeDockIdleEnabled, normalizeDockIdleDelay, normalizeDockIdleOpacity,
  dockIdlePreviewOpacity
} from '../src/ShavinCalendar.App/Web/js/core/appearance.js';
import { PROFILE_PREFERENCE_KEYS, normalizeProfileSnapshot } from '../src/ShavinCalendar.App/Web/js/core/profiles.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';
import { createPreview, previewPatch, previewChanges } from '../src/ShavinCalendar.App/Web/js/core/preview.js';

const ROOT = path.resolve(import.meta.dirname, '..');
// Source assertions must behave the same on a Windows checkout (CRLF) and on
// Linux (LF).
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r\n/g, '\n');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const coreDimming = read('src/ShavinCalendar.Core/DockIdleDimming.cs');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const settingsJs = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const css = read('src/ShavinCalendar.App/Web/style.css');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');

const coreConst = (name) => {
  const match = coreDimming.match(new RegExp(`public const (?:int|bool|double) ${name} = ([^;]+);`));
  assert.ok(match, `${name} must be declared in DockIdleDimming.cs`);
  const raw = String(match[1]).trim();
  if (raw === 'true' || raw === 'false') return raw === 'true';
  return Number(raw.replace(/[dDfF]$/, '').replace(/_/g, ''));
};

test('idle dimming ships disabled and keeps the window opacity independent', () => {
  const defaults = defaultPreferences();
  assert.equal(defaults.dockIdleDimEnabled, false, 'the feature is opt-in');
  assert.equal(defaults.dockIdleDelayMs, DOCK_IDLE_DELAY_DEFAULT_MS);
  assert.equal(defaults.dockIdleOpacity, DOCK_IDLE_OPACITY_DEFAULT_PERCENT);
  assert.equal(DOCK_IDLE_ENABLED_DEFAULT, false);
  assert.equal(DOCK_IDLE_DELAY_DEFAULT_MS, 15000);
  assert.equal(DOCK_IDLE_OPACITY_DEFAULT_PERCENT, 55);
  assert.equal(defaults.windowOpacity, 100, 'the general transparency is a different key');

  // Turning the dim on never rewrites the stored window opacity.
  const dimmed = normalizePreferences({ ...defaults, dockIdleDimEnabled: true, windowOpacity: 70 });
  assert.equal(dimmed.windowOpacity, 70);
  assert.equal(dimmed.dockIdleDimEnabled, true);
});

test('the delay and the target opacity are bounded and validated per key', () => {
  assert.equal(DOCK_IDLE_DELAY_MIN_MS, 3000);
  assert.equal(DOCK_IDLE_DELAY_MAX_MS, 120000);
  assert.equal(DOCK_IDLE_OPACITY_MIN_PERCENT, 30);
  assert.equal(DOCK_IDLE_OPACITY_MAX_PERCENT, 95);

  assert.equal(normalizeDockIdleDelay(DOCK_IDLE_DELAY_MIN_MS), 3000);
  assert.equal(normalizeDockIdleDelay(DOCK_IDLE_DELAY_MAX_MS), 120000);
  assert.equal(normalizeDockIdleDelay(DOCK_IDLE_DELAY_MIN_MS - 1), undefined);
  assert.equal(normalizeDockIdleDelay(DOCK_IDLE_DELAY_MAX_MS + 1), undefined);
  assert.equal(normalizeDockIdleDelay(1500.5), undefined);
  assert.equal(normalizeDockIdleDelay('5000'), undefined);
  assert.equal(normalizeDockIdleDelay(null), undefined);

  assert.equal(normalizeDockIdleOpacity(DOCK_IDLE_OPACITY_MIN_PERCENT), 30);
  assert.equal(normalizeDockIdleOpacity(DOCK_IDLE_OPACITY_MAX_PERCENT), 95);
  // Zero would hide the dock completely, so it is never a valid target.
  assert.equal(normalizeDockIdleOpacity(0), undefined);
  assert.equal(normalizeDockIdleOpacity(29), undefined);
  assert.equal(normalizeDockIdleOpacity(96), undefined);
  assert.equal(normalizeDockIdleOpacity(45.5), undefined);

  assert.equal(normalizeDockIdleEnabled(true), true);
  assert.equal(normalizeDockIdleEnabled(false), false);
  assert.equal(normalizeDockIdleEnabled('true'), undefined);
  assert.equal(normalizeDockIdleEnabled(1), undefined);
});

test('a damaged idle key falls back alone and only its name is reported', () => {
  const defaults = defaultPreferences();
  const damaged = normalizePreferences({
    dockIdleDimEnabled: 'yes', dockIdleDelayMs: 10, dockIdleOpacity: 0,
    windowOpacity: 75, theme: 'light'
  });
  assert.equal(damaged.dockIdleDimEnabled, defaults.dockIdleDimEnabled);
  assert.equal(damaged.dockIdleDelayMs, defaults.dockIdleDelayMs);
  assert.equal(damaged.dockIdleOpacity, defaults.dockIdleOpacity);
  assert.equal(damaged.windowOpacity, 75, 'a damaged idle key never resets its neighbours');
  assert.equal(damaged.theme, 'light');

  const issues = describePreferenceIssues({ dockIdleDimEnabled: 'yes', dockIdleDelayMs: 10, dockIdleOpacity: 0 });
  assert.deepEqual(issues.invalid, ['dockIdleDelayMs', 'dockIdleDimEnabled', 'dockIdleOpacity']);
  assert.equal(JSON.stringify(issues).includes('docks'), false, 'diagnostics carry key names only');
});

test('the idle keys survive a save and reload round-trip without a schema change', () => {
  const data = createDefaultData();
  Object.assign(data.preferences, {
    dockIdleDimEnabled: true, dockIdleDelayMs: 30000, dockIdleOpacity: 40, windowOpacity: 80
  });
  const restored = upgradeData(parseDataJson(serializeData(data)));
  assert.equal(restored.preferences.dockIdleDimEnabled, true);
  assert.equal(restored.preferences.dockIdleDelayMs, 30000);
  assert.equal(restored.preferences.dockIdleOpacity, 40);
  assert.equal(restored.preferences.windowOpacity, 80);
  assert.equal(restored.schemaVersion, SCHEMA_VERSION, 'the idle keys are additive, so no migration runs');
  assert.equal(restored.meta.readOnlyReason, undefined);
});

test('a fresh document without the keys loads with the documented defaults', () => {
  const legacy = createDefaultData();
  delete legacy.preferences.dockIdleDimEnabled;
  delete legacy.preferences.dockIdleDelayMs;
  delete legacy.preferences.dockIdleOpacity;
  const loaded = upgradeData(legacy);
  assert.equal(loaded.preferences.dockIdleDimEnabled, false);
  assert.equal(loaded.preferences.dockIdleDelayMs, DOCK_IDLE_DELAY_DEFAULT_MS);
  assert.equal(loaded.preferences.dockIdleOpacity, DOCK_IDLE_OPACITY_DEFAULT_PERCENT);
});

test('the scoped appearance reset owns the idle keys and a reset-all keeps them documented', () => {
  for (const key of ['dockIdleDimEnabled', 'dockIdleDelayMs', 'dockIdleOpacity']) {
    assert.ok(APPEARANCE_RESET_KEYS.includes(key), `${key} is part of the appearance reset`);
  }
  const current = normalizePreferences({
    dockIdleDimEnabled: true, dockIdleDelayMs: 60000, dockIdleOpacity: 30,
    windowOpacity: 70, uiLocale: 'en', timeZoneId: 'Asia/Tehran'
  });
  const reset = resetPreferences(current);
  assert.equal(reset.dockIdleDimEnabled, false);
  assert.equal(reset.dockIdleDelayMs, DOCK_IDLE_DELAY_DEFAULT_MS);
  assert.equal(reset.dockIdleOpacity, DOCK_IDLE_OPACITY_DEFAULT_PERCENT);
  assert.equal(reset.windowOpacity, 100, 'reset all restores the transparency default too');
  assert.equal(reset.uiLocale, 'en', 'the language is kept, as before');
  assert.equal(reset.timeZoneId, 'Asia/Tehran', 'the reference zone is not an appearance key');
});

test('a preview carries the idle keys and Apply sees them as the only change', () => {
  const stored = normalizePreferences({ ...defaultPreferences(), windowOpacity: 70 });
  const session = previewPatch(createPreview(stored), {
    dockIdleDimEnabled: true, dockIdleDelayMs: 10000, dockIdleOpacity: 60
  });
  assert.equal(session.draft.dockIdleDimEnabled, true);
  assert.equal(session.draft.dockIdleDelayMs, 10000);
  assert.equal(session.draft.dockIdleOpacity, 60);
  assert.equal(session.draft.windowOpacity, 70, 'the preview never touches the transparency');
  assert.deepEqual(previewChanges(session), ['dockIdleDelayMs', 'dockIdleDimEnabled', 'dockIdleOpacity']);

  // An out-of-range preview value is refused, so it can never be painted.
  const refused = previewPatch(createPreview(stored), { dockIdleOpacity: 0, dockIdleDelayMs: 5 });
  assert.equal(refused.draft.dockIdleOpacity, DOCK_IDLE_OPACITY_DEFAULT_PERCENT);
  assert.equal(refused.draft.dockIdleDelayMs, DOCK_IDLE_DELAY_DEFAULT_MS);
  assert.deepEqual(previewChanges(refused), []);
});

test('a profile never carries a machine visibility policy', () => {
  for (const key of ['dockIdleDimEnabled', 'dockIdleDelayMs', 'dockIdleOpacity']) {
    assert.equal(PROFILE_PREFERENCE_KEYS.includes(key), false, `${key} stays out of a saved look`);
  }
  const snapshot = normalizeProfileSnapshot({
    theme: 'light', dockIdleDimEnabled: true, dockIdleDelayMs: 5000, dockIdleOpacity: 30
  });
  assert.equal(snapshot.preferences.theme, 'light');
  assert.equal(snapshot.preferences.dockIdleDimEnabled, undefined);
  assert.deepEqual(snapshot.ignored.sort(), ['dockIdleDelayMs', 'dockIdleDimEnabled', 'dockIdleOpacity']);
});

test('the settings preview paints the same relative dim the host applies', () => {
  // Disabled: the island keeps the configured transparency.
  assert.equal(dockIdlePreviewOpacity({ enabled: false, opacityPercent: 30 }), 1);
  assert.equal(dockIdlePreviewOpacity({ enabled: false, opacityPercent: 30, windowOpacityPercent: 70 }), 0.7);
  // Enabled: a relative reduction of the configured window opacity.
  assert.equal(dockIdlePreviewOpacity({ enabled: true, opacityPercent: 55 }), 0.55);
  assert.equal(dockIdlePreviewOpacity({ enabled: true, opacityPercent: 50, windowOpacityPercent: 80 }), 0.4);
  // The floor is the same one Core declares, so the miniature never promises
  // an unreadable value the host would clamp.
  assert.equal(dockIdlePreviewOpacity({ enabled: true, opacityPercent: 30, windowOpacityPercent: 60 }), DOCK_IDLE_PREVIEW_FLOOR);
  assert.equal(DOCK_IDLE_PREVIEW_FLOOR, coreConst('OpacityFloor'));
});

test('the JavaScript bounds and the Core policy are the same declaration', () => {
  assert.equal(DOCK_IDLE_DELAY_MIN_MS, coreConst('MinDelayMs'));
  assert.equal(DOCK_IDLE_DELAY_MAX_MS, coreConst('MaxDelayMs'));
  assert.equal(DOCK_IDLE_DELAY_DEFAULT_MS, coreConst('DefaultDelayMs'));
  assert.equal(DOCK_IDLE_OPACITY_MIN_PERCENT, coreConst('MinOpacityPercent'));
  assert.equal(DOCK_IDLE_OPACITY_MAX_PERCENT, coreConst('MaxOpacityPercent'));
  assert.equal(DOCK_IDLE_OPACITY_DEFAULT_PERCENT, coreConst('DefaultOpacityPercent'));
  assert.equal(DOCK_IDLE_ENABLED_DEFAULT, coreConst('DefaultEnabled'));
  // The safety sample is bounded and never a high-frequency poll.
  const safety = coreConst('SafetyPollMs');
  assert.ok(safety >= 500 && safety <= 2000, `the dimmed safety sample must stay modest, got ${safety}`);
});

test('the bridge forwards the three values and the pointer boundary, and the host allows them', () => {
  assert.match(bridgeJs, /dockIdle\(\{ enabled = false, delayMs = 0, opacity = 0 \} = \{\}\) \{/);
  assert.match(bridgeJs, /action: 'dockIdle', enabled: Boolean\(enabled\), delayMs, opacity/);
  assert.match(bridgeJs, /dockPointer\(inside\) \{[\s\S]*?action: 'dockPointer', inside: Boolean\(inside\)/);

  const allowed = validator.slice(validator.indexOf('AllowedActions = new HashSet<string>'));
  assert.match(allowed.slice(0, allowed.indexOf('};')), /"dockIdle", "dockPointer"/);
  assert.match(mainWindow, /case "dockIdle":/);
  assert.match(mainWindow, /case "dockPointer":/);
  // The payload is untrusted: the host clamps it again instead of trusting it.
  assert.match(mainWindow, /private void ApplyDockIdleDimming\(bool enabled, int\? delayMs, int\? opacityPercent\)/);
  assert.match(mainWindow, /DockIdleDimming\.ClampDelayMs\(delayMs\.Value\)/);
  assert.match(mainWindow, /DockIdleDimming\.ClampOpacityPercent\(opacityPercent\.Value\)/);
});

test('the app applies the preference on load and reports the island pointer boundary', () => {
  assert.match(appJs, /bridge\.dockIdle\(\{[\s\S]*?enabled: this\.prefs\.dockIdleDimEnabled === true,[\s\S]*?delayMs: this\.prefs\.dockIdleDelayMs,[\s\S]*?opacity: this\.prefs\.dockIdleOpacity/);
  const enter = appJs.slice(appJs.indexOf("dockOrb.addEventListener('pointerenter'"));
  assert.match(enter.slice(0, 600), /bridge\.dockPointer\(true\)/, 'arriving restores the dock at once');
  const leave = appJs.slice(appJs.indexOf("dockOrb.addEventListener('pointerleave'"));
  assert.match(leave.slice(0, 1200), /bridge\.dockPointer\(false\)/, 'leaving starts the idle delay');
});

test('the host dims only the idle dock, restores on attention and never polls fast', () => {
  // The decision is the pure Core policy, with the host supplying the facts.
  assert.match(mainWindow, /private DockIdleConditions DockIdleState\(bool pointerInside\) => new\(\)/);
  for (const gate of ['Enabled = _dockIdleEnabled', 'InDockMode = _mode == "dock"',
    'PointerInside = pointerInside', 'OverlayOpen = _overlayOpen || _dialogOpen',
    'WindowActive = IsActive', 'HighContrast = OpaqueSurface', 'Dragging = _nativeDragActive']) {
    assert.ok(mainWindow.includes(gate), `the host must report ${gate}`);
  }
  assert.match(mainWindow, /DockIdleDimming\.CanDim\(conditions\)/);
  // The stored transparency is only read, never rewritten by the dim.
  assert.match(mainWindow, /DockIdleDimming\.TargetOpacity\(_windowOpacity, _dockIdleOpacityPercent\)/);
  assert.equal(/_windowOpacity = DockIdleDimming|_windowOpacity = .*dockIdle/i.test(mainWindow), false,
    'the idle dim must never write the stored window opacity');

  // Restore triggers: pointer arrival, activation, a click, another surface, an
  // overlay and a native drag.
  assert.match(mainWindow, /if \(inside\)\s*\{\s*CancelDockIdleDimming\(\);/);
  assert.match(mainWindow, /private void OnActivated\(object\? sender, EventArgs e\) => CancelDockIdleDimming\(\);/);
  assert.match(mainWindow, /PreviewMouseDown \+= \(_, _\) => SetDockPointerInside\(true\)/);
  assert.match(mainWindow, /if \(next != "dock"\) CancelDockIdleDimming\(\);/, 'another surface ends the dim before it paints');
  assert.match(mainWindow, /if \(next == "dock"\) RestartDockIdleDimming\(\);/, 'a dock entry arms a fresh delay');
  assert.match(mainWindow, /if \(_overlayOpen\) CancelDockIdleDimming\(\);\s*else RestartDockIdleDimming\(\);/);
  assert.match(mainWindow, /Dragging = _nativeDragActive/);

  // A real cursor sample handles the native/WebView boundary, and an unreadable
  // sample counts as "over the dock" instead of dimming on a guess.
  assert.match(mainWindow, /private bool PointerOverDockOrUnknown\(\)/);
  assert.match(mainWindow, /NativeMethods\.TryGetCursorPosition\(out var x, out var y\)\) return true;/);

  // Stale callbacks and timer disposal: one session token, one timer reference.
  assert.match(mainWindow, /private void OnDockIdleTick\(int token\)/);
  assert.match(mainWindow, /if \(token != _dockIdle\.Token\)/);
  assert.match(mainWindow, /if \(!ReferenceEquals\(sender, _dockIdleTimer\)\) return;/);
  assert.match(mainWindow, /StopDockIdleTimer\(\);\s*_dockIdle\.Reset\(\);/, 'the window disposes its timer');

  // Monitor changes, resume and DPI changes re-evaluate from the real cursor.
  assert.match(mainWindow, /OnDisplayEnvironmentChanged[\s\S]*?RestartDockIdleDimming\(\);/);
  assert.match(mainWindow, /PowerModes\.Resume[\s\S]*?RestartDockIdleDimming\(\);/);
  assert.match(mainWindow, /if \(_mode != "dock"\) return;\s*Dispatcher\.BeginInvoke[\s\S]*?RestartDockIdleDimming\(\);/);
});

test('reduced motion removes the fade and high contrast skips the dim entirely', () => {
  // The fade obeys the same reduced-motion / Windows animation rule as the
  // entrance, and high contrast is part of the pure gate, so a dim can never
  // paint an opaque-surface island.
  assert.match(mainWindow, /if \(!animate \|\| AnimationsReduced \|\| !double\.IsFinite\(from\)/);
  assert.match(coreDimming, /!conditions\.HighContrast/);
  assert.match(coreDimming, /conditions\.Enabled &&\s*conditions\.InDockMode/);
  // Reduced motion is not a gate: it removes the fade, not the dim state.
  assert.equal(/ReducedMotion \{ get; init; \}/.test(coreDimming), false,
    'reduced motion is the host animation flag, not a reason to refuse the dim');
});

test('the settings surface exposes the switch, both values and a live preview', () => {
  assert.ok(settingsJs.includes("checkRow('dockIdleDim', dockIdleEnabled, 'dockIdleDimHint')"),
    'the switch is one labelled row');
  assert.ok(settingsJs.includes("id: 'dockIdleDelaySelect'"));
  assert.ok(settingsJs.includes("id: 'dockIdleOpacitySelect'"));
  assert.ok(settingsJs.includes("id: 'dockIdlePreview'"));
  assert.ok(settingsJs.includes("resetButton('dockIdleDelayMs', 'dockIdleDelay')"));
  assert.ok(settingsJs.includes("resetButton('dockIdleOpacity', 'dockIdleOpacity')"));
  assert.match(settingsJs, /apply\(\{ dockIdleDimEnabled: enabled \}\)/);
  assert.match(settingsJs, /apply\(\{ dockIdleDelayMs: Number\(event\.target\.value\) \}\)/);
  assert.match(settingsJs, /apply\(\{ dockIdleOpacity: Number\(event\.target\.value\) \}\)/);
  assert.match(settingsJs, /dockIdlePreviewOpacity\(\{/);
  assert.match(settingsJs, /dockIdleDelaySelect\.disabled = !enabled/);
  // The preview is decorative and cannot swallow a settings click.
  assert.match(css, /\.dock-idle-preview\{[^}]*pointer-events:none/);
  // High contrast and forced colours keep the miniature opaque too.
  assert.match(css, /body\[data-theme="high-contrast"\] \.dock-idle-preview\{opacity:1!important\}/);
  assert.match(css, /@media \(forced-colors: active\)\{\.dock-idle-preview\{opacity:1!important\}\}/);
});

test('every idle string exists in both locales', () => {
  const keys = [
    'dockIdleDim', 'dockIdleDimHint', 'dockIdleDelay', 'dockIdleDelaySeconds', 'dockIdleDelayHint',
    'dockIdleOpacity', 'dockIdleOpacityPercent', 'dockIdleOpacityHint', 'dockIdlePreview', 'dockIdlePreviewHint'
  ];
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `${key} must exist in Persian`);
    assert.equal(typeof STRINGS.en[key], 'string', `${key} must exist in English`);
    assert.ok(STRINGS.fa[key].length > 0 && STRINGS.en[key].length > 0, `${key} must not be empty`);
  }
  // The numbers are interpolated, never hard-coded per locale.
  assert.match(STRINGS.fa.dockIdleDelaySeconds, /\{n\}/);
  assert.match(STRINGS.en.dockIdleDelaySeconds, /\{n\}/);
  assert.match(STRINGS.fa.dockIdleOpacityPercent, /\{n\}/);
  assert.match(STRINGS.en.dockIdleOpacityPercent, /\{n\}/);
});
