// Dock drag + snap contract (DCK-05): the pure click-vs-drag threshold, the
// persisted snap distance, and the host/UI declarations that must stay in sync.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createDockDragTracker, clampDragThreshold,
  DOCK_DRAG_THRESHOLD_DEFAULT_PX, DOCK_DRAG_THRESHOLD_MIN_PX, DOCK_DRAG_THRESHOLD_MAX_PX,
  DOCK_CLICK_SUPPRESS_MS
} from '../src/ShavinCalendar.App/Web/js/ui/dock-drag.js';
import {
  defaultPreferences, normalizePreferences, describePreferenceIssues,
  createDefaultData, serializeData, parseDataJson, upgradeData,
  DOCK_SNAP_DISTANCE_MIN_PX, DOCK_SNAP_DISTANCE_MAX_PX, DOCK_SNAP_DISTANCE_DEFAULT_PX
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const settingsJs = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const i18nJs = read('src/ShavinCalendar.App/Web/js/core/i18n.js');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const dockSnapCs = read('src/ShavinCalendar.Core/DockSnap.cs');
const dockPositionCs = read('src/ShavinCalendar.Core/DockPosition.cs');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');

function trackerWithThreshold(thresholdPx = 5) {
  const started = [];
  const tracker = createDockDragTracker({
    thresholdPx,
    onDragStart: (detail) => started.push(detail)
  });
  return { tracker, started };
}

test('the drag threshold is bounded and the default is stable', () => {
  assert.equal(DOCK_DRAG_THRESHOLD_DEFAULT_PX, 5);
  assert.equal(clampDragThreshold(0), DOCK_DRAG_THRESHOLD_MIN_PX);
  assert.equal(clampDragThreshold(999), DOCK_DRAG_THRESHOLD_MAX_PX);
  assert.equal(clampDragThreshold('not-a-number'), DOCK_DRAG_THRESHOLD_DEFAULT_PX);
  assert.equal(clampDragThreshold(5.4), 5);
});

test('a press and release without movement is a tap, not a drag', () => {
  const { tracker, started } = trackerWithThreshold();
  assert.equal(tracker.pointerDown({ x: 10, y: 10, pointerId: 1 }), true);
  assert.equal(tracker.pointerMove({ x: 12, y: 12, pointerId: 1, buttons: 1 }), false);
  const result = tracker.pointerUp({ pointerId: 1 });
  assert.deepEqual(result, { drag: false, tap: true });
  assert.equal(started.length, 0, 'a short press must not start a native drag');
  assert.equal(tracker.tracking, false);
});

test('crossing the threshold starts exactly one native drag', () => {
  const { tracker, started } = trackerWithThreshold(5);
  tracker.pointerDown({ x: 10, y: 10, pointerId: 1 });
  assert.equal(tracker.pointerMove({ x: 13, y: 10, pointerId: 1, buttons: 1 }), false, '3px stays a click');
  assert.equal(tracker.pointerMove({ x: 16, y: 10, pointerId: 1, buttons: 1 }), true, '6px crosses the threshold');
  assert.equal(tracker.pointerMove({ x: 40, y: 40, pointerId: 1, buttons: 1 }), false, 'the drag starts only once');
  assert.equal(started.length, 1);
  assert.equal(started[0].dx, 6);
  assert.equal(tracker.dragging, true);
  const result = tracker.pointerUp({ pointerId: 1 });
  assert.deepEqual(result, { drag: true, tap: false }, 'a drag must never be reported as a click');
  assert.equal(tracker.dragging, false);
});

test('a move after the button was released cannot start a drag', () => {
  const { tracker, started } = trackerWithThreshold(5);
  tracker.pointerDown({ x: 10, y: 10, pointerId: 1 });
  assert.equal(tracker.pointerMove({ x: 100, y: 100, pointerId: 1, buttons: 0 }), false);
  assert.equal(started.length, 0);
  assert.deepEqual(tracker.pointerUp({ pointerId: 1 }), { drag: false, tap: true });
});

test('only the primary mouse button starts a gesture', () => {
  const { tracker } = trackerWithThreshold();
  assert.equal(tracker.pointerDown({ x: 10, y: 10, button: 2, pointerId: 1 }), false);
  assert.equal(tracker.pointerDown({ x: 10, y: 10, button: 0, primary: false, pointerId: 1 }), false);
  assert.equal(tracker.tracking, false);
});

test('pointercancel ends a gesture without a click', () => {
  const { tracker } = trackerWithThreshold();
  tracker.pointerDown({ x: 10, y: 10, pointerId: 1 });
  tracker.pointerMove({ x: 30, y: 10, pointerId: 1, buttons: 1 });
  assert.equal(tracker.pointerCancel(), true);
  assert.equal(tracker.tracking, false);
  assert.deepEqual(tracker.pointerUp({ pointerId: 1 }), { drag: false, tap: false });
});

test('the threshold can be adjusted within its bounds', () => {
  const { tracker } = trackerWithThreshold(5);
  tracker.setThreshold(2);
  assert.equal(tracker.thresholdPx, 2);
  tracker.setThreshold(100);
  assert.equal(tracker.thresholdPx, DOCK_DRAG_THRESHOLD_MAX_PX);
});

test('the click suppression window is long enough to outlive a native drag', () => {
  assert.ok(DOCK_CLICK_SUPPRESS_MS >= 200 && DOCK_CLICK_SUPPRESS_MS <= 1000);
});

test('dock snap distance is a validated preference with a stable default', () => {
  assert.equal(defaultPreferences().dockSnapDistance, DOCK_SNAP_DISTANCE_DEFAULT_PX);
  assert.equal(DOCK_SNAP_DISTANCE_DEFAULT_PX, 24);
  assert.equal(normalizePreferences({ dockSnapDistance: 0 }).dockSnapDistance, 0);
  assert.equal(normalizePreferences({ dockSnapDistance: 64 }).dockSnapDistance, 64);
  assert.equal(normalizePreferences({ dockSnapDistance: -1 }).dockSnapDistance, DOCK_SNAP_DISTANCE_DEFAULT_PX);
  assert.equal(normalizePreferences({ dockSnapDistance: 65 }).dockSnapDistance, DOCK_SNAP_DISTANCE_DEFAULT_PX);
  assert.equal(normalizePreferences({ dockSnapDistance: 12.5 }).dockSnapDistance, DOCK_SNAP_DISTANCE_DEFAULT_PX);
  assert.equal(normalizePreferences({ dockSnapDistance: '16' }).dockSnapDistance, DOCK_SNAP_DISTANCE_DEFAULT_PX);
  assert.deepEqual(describePreferenceIssues({ dockSnapDistance: 99 }).invalid, ['dockSnapDistance']);
});

test('a damaged snap distance does not poison the rest of the settings', () => {
  const preferences = normalizePreferences({ dockSnapDistance: 'wide', dockSize: 'large', theme: 'light' });
  assert.equal(preferences.dockSnapDistance, DOCK_SNAP_DISTANCE_DEFAULT_PX);
  assert.equal(preferences.dockSize, 'large');
  assert.equal(preferences.theme, 'light');
});

test('the snap distance survives a save/load round-trip', () => {
  const data = createDefaultData();
  data.preferences.dockSnapDistance = 16;
  const restored = upgradeData(parseDataJson(serializeData(data)));
  assert.equal(restored.preferences.dockSnapDistance, 16);
});

test('the C# and JavaScript snap bounds are mirrored declarations', () => {
  const constant = (name) => Number(dockSnapCs.match(new RegExp(`public const int ${name} = (\\d+);`))[1]);
  assert.equal(constant('MinDistance'), DOCK_SNAP_DISTANCE_MIN_PX);
  assert.equal(constant('MaxDistance'), DOCK_SNAP_DISTANCE_MAX_PX);
  assert.equal(constant('DefaultDistance'), DOCK_SNAP_DISTANCE_DEFAULT_PX);
  assert.match(dockSnapCs, /public const double EdgeMargin = 8;/);
});

test('the UI sends the persisted snap distance and the host allow-lists it', () => {
  assert.match(bridgeJs, /dockSnap\(distance\)\s*\{\s*if \(HOST\) window\.chrome\.webview\.postMessage\(\{ protocol: 1, action: 'dockSnap', distance \}\);/);
  assert.match(appJs, /bridge\.dockSnap\(this\.prefs\.dockSnapDistance\)/);
  assert.match(mainWindow, /case "dockSnap":/);
  assert.match(mainWindow, /ApplyDockSnapDistance\(GetInt\(message\.Root, "distance"\)\)/);
  assert.match(mainWindow, /private void ApplyDockSnapDistance\(int\? distance\)/);
  const allowed = validator.match(/AllowedActions = new HashSet<string>[^;]*/s)?.[0] ?? '';
  assert.match(allowed, /"dockSnap"/);
});

test('the dock gesture starts the host drag and suppresses the synthetic click', () => {
  assert.match(appJs, /dockOrb\.addEventListener\('pointerdown'/);
  assert.match(appJs, /dockOrb\.addEventListener\('pointermove'/);
  assert.match(appJs, /dockOrb\.addEventListener\('pointerup'/);
  assert.match(appJs, /dockOrb\.addEventListener\('pointercancel'/);
  assert.match(appJs, /beginDockDrag\(detail = \{\}\)\s*\{[\s\S]*?this\._hoverReopenBlocked = true;[\s\S]*?this\._suppressDockClickUntil = Date\.now\(\) \+ DOCK_CLICK_SUPPRESS_MS;[\s\S]*?if \(bridge\.isHost\) bridge\.drag\(dragId\);/);
  assert.match(appJs, /if \(event\.detail !== 0 && Date\.now\(\) < this\._suppressDockClickUntil\)/);
  assert.match(appJs, /afterDockGesture\(\{ drag = false \} = \{\}\) \{[\s\S]*?this\._suppressDockClickUntil = Date\.now\(\) \+ DOCK_CLICK_SUPPRESS_MS/);
  assert.match(appJs, /if \(this\._mode !== 'dock' \|\| event\.button !== 0/);
});

test('the gesture survives the pointer leaving the orb before the threshold', () => {
  // FI-01: pointer events are not implicitly captured, so a fast gesture that
  // leaves the 80 px orb before the 5 px threshold is delivered elsewhere.
  assert.match(appJs, /dockOrb\.setPointerCapture\(event\.pointerId\)/);
  assert.match(appJs, /dockOrb\.addEventListener\('lostpointercapture'/);
  // A native DragMove can swallow the pointerup, so a boundary event or a move
  // with no button pressed also ends the gesture.
  assert.match(appJs, /if \(event && \(event\.buttons & 1\) === 1\) return false;/);
  assert.match(appJs, /if \(!this\._dockDrag\.tracking\) return false;/);
  assert.match(appJs, /if \(endDockGesture\(event\)\) return;/);
  assert.match(appJs, /if \(this\._dockDrag\.tracking\) this\._dockDrag\.reset\(\);/);
});

test('the dock has exactly one pointercancel handler with one meaning', () => {
  // FI-07: two pointercancel listeners contradicted each other, so the reopen
  // block was cleared by the second one immediately after the first set it.
  assert.equal((appJs.match(/dockOrb\.addEventListener\('pointercancel'/g) || []).length, 1);
  assert.equal((appJs.match(/dockOrb\.addEventListener\('pointerenter'/g) || []).length, 1);
  assert.equal((appJs.match(/dockOrb\.addEventListener\('pointerleave'/g) || []).length, 1);
});

test('the host snaps only after a real dock drag and persists the result', () => {
  const dragCase = mainWindow.match(/case "drag":([\s\S]*?)break;/)?.[1] ?? '';
  assert.match(dragCase, /var accepted = TryNativeDrag\(\);\s*if \(accepted\)\s*\{\s*if \(_mode == "dock"\) CompleteDockDrag\(\);\s*else if \(_mode == "popup"\) CompletePopupDrag\(\);\s*else CompleteWindowDrag\(\);\s*\}/);
  assert.doesNotMatch(dragCase, /finally \{ CompleteDockDrag\(\); \}/);
  assert.match(dragCase, /window\.ShavinHost\.dockDragEnded/);
  assert.match(mainWindow, /private bool TryNativeDrag\(\)[\s\S]*?var moved = RunDragLoop\(\);[\s\S]*?return moved;[\s\S]*?catch \(Exception error\)/);
  assert.match(mainWindow, /private bool RunDragLoop\(\)[\s\S]*?NativeMethods\.IsLeftButtonDown\(\)[\s\S]*?DockDragFollow\.Follow\(/);
  // SHV-15: the refusal is one bounded line from Core that names the code and
  // the reason, so the reported "Code=0000" event is countable and attributable.
  assert.match(mainWindow, /AppLog\.Warning\(WindowDiagnostics\.DragRefused\(refusal, state\)\);/);
  assert.doesNotMatch(mainWindow, /AppLog\.Warning\("Native window drag was refused\. Code=0000"\);/);
  assert.match(mainWindow, /private void CompleteDockDrag\(\)[\s\S]*?if \(_mode != "dock" \|\| !IsLoaded\) return;/);
  assert.match(mainWindow, /DockSnap\.Snap\(DockGeometry\.ToDip\(_dockLeftPx, scale\), DockGeometry\.ToDip\(_dockTopPx, scale\),[\s\S]*?_dockSnapDistance\)/);
  assert.match(mainWindow, /SnapDockPosition\(\);\s*_dockSaveTimer\?\.Stop\(\);\s*SaveDockPosition\(\);/);
});

test('an in-progress drag is not fought by a display change or a position write', () => {
  assert.match(mainWindow, /private bool _nativeDragActive;/);
  assert.match(mainWindow, /_nativeDragActive = true;[\s\S]*?RunDragLoop\(\);[\s\S]*?_nativeDragActive = false;/);
  assert.match(mainWindow, /if \(_nativeDragActive\) return;\s*\n\s*_dockSaveTimer\?\.Stop\(\);/);
  assert.match(mainWindow, /private void OnDisplayEnvironmentChanged\(\)[\s\S]*?if \(_nativeDragActive\)\s*\{\s*_pendingReplacementAfterDrag = true;\s*return;\s*\}/);
  assert.match(mainWindow, /private void OnDisplayEnvironmentChanged\(\)[\s\S]*?if \(_fullscreen\)[\s\S]*?ApplyFullscreenBounds\(\);[\s\S]*?ClampDockPosition\(\);/);
  assert.match(mainWindow, /private void ApplyDeferredDragReplacement\(\)[\s\S]*?ApplyDockPlacement\(\);[\s\S]*?SaveDockPosition\(\);/);
});

test('the window region follows the mode and the DPI, not a stale layout', () => {
  // FI-06: the region was sized from ActualWidth/ActualHeight before the layout
  // pass, so dock -> popup could clip the popup to the dock's 88 px box.
  assert.match(mainWindow, /UpdateLayout\(\);\s*\n\s*ApplyWindowRegion\(\);/);
  assert.match(mainWindow, /private void OnSizeChanged\(object sender, SizeChangedEventArgs e\)\s*\{[\s\S]*?if \(!IsLoaded\) return;[\s\S]*?ApplyWindowRegion\(\);/);
  assert.match(mainWindow, /DpiChanged \+= \(_, _\) => OnDpiChanged\(\);/);
  assert.match(mainWindow, /private void OnDpiChanged\(\)[\s\S]*?ApplyDockPlacement\(\);[\s\S]*?SaveDockPosition\(\);/);
});

test('the persisted position parser rejects non-finite coordinates', () => {
  assert.match(mainWindow, /DockPosition\.TryParseCanonical\(canonical, out var leftPx, out var topPx\)/);
  assert.match(mainWindow, /DockPosition\.FormatCanonical\(_dockLeftPx, _dockTopPx\)/);
  assert.match(dockPositionCs, /double\.IsFinite\(parsedLeft\)/);
  assert.match(dockPositionCs, /double\.IsFinite\(parsedTop\)/);
});

test('the host stores device pixels and still reads a legacy DIP pair', () => {
  // DCK-07: DIPs mean a different physical point on every monitor scale, so the
  // canonical value is device pixels and the old pair is only migration input.
  assert.match(dockPositionCs, /public const string CanonicalTag = "px";/);
  assert.match(dockPositionCs, /public static string FormatCanonical\(double leftPx, double topPx\)/);
  assert.match(dockPositionCs, /public static bool TryParseCanonical\(string\? text, out double leftPx, out double topPx\)/);
  assert.match(mainWindow, /key\.SetValue\("DockPosition", DockPosition\.FormatCanonical\(_dockLeftPx, _dockTopPx\), RegistryValueKind\.String\)/);
  assert.match(mainWindow, /key\.GetValue\("DockLeft"\) is string legacyLeft/);
  assert.match(mainWindow, /DockPosition\.TryParse\(legacyLeft, legacyTop, out var leftDip, out var topDip\)/);
  assert.doesNotMatch(mainWindow, /key\.SetValue\("DockLeft"/);
  // The position is applied in device pixels, never through Window.Left/Top.
  assert.match(mainWindow, /NativeMethods\.TrySetWindowPosition\(handle, leftPx, topPx\)/);
  assert.match(mainWindow, /private static extern bool SetWindowPos\(/);
  assert.match(mainWindow, /SwpNoSize \| SwpNoZOrder \| SwpNoActivate/);
  assert.match(mainWindow, /internal static bool TryGetWindowRect\(IntPtr hWnd, out WindowRect rect\)/);
});

test('the host re-clamps on display, taskbar and resume changes', () => {
  assert.match(mainWindow, /SystemEvents\.DisplaySettingsChanged \+= OnDisplaySettingsChanged;/);
  assert.match(mainWindow, /SystemEvents\.PowerModeChanged \+= OnPowerModeChanged;/);
  assert.match(mainWindow, /SystemParameters\.StaticPropertyChanged \+= OnSystemParametersChanged;/);
  assert.match(mainWindow, /if \(e\.Mode != PowerModes\.Resume\) return;\s*OnDisplayEnvironmentChanged\(\);/);
  assert.match(mainWindow, /e\.PropertyName is nameof\(SystemParameters\.WorkArea\)/);
  assert.match(mainWindow, /private void OnDisplayEnvironmentChanged\(\)[\s\S]*?ClampDockPosition\(\);\s*SetMode\(_mode, force: true(?:, activate: false, animate: false)?\);/);
  assert.match(mainWindow, /SystemEvents\.PowerModeChanged -= OnPowerModeChanged;/);
  assert.match(mainWindow, /SystemParameters\.StaticPropertyChanged -= OnSystemParametersChanged;/);
});

test('the settings surface exposes the snap distance in both languages', () => {
  assert.match(settingsJs, /apply\(\{ dockSnapDistance: Number\(event\.target\.value\) \}\)/);
  assert.match(settingsJs, /formRow\(t\('dockSnapDistance'\), dockSnapSelect\)/);
  assert.equal((i18nJs.match(/dockSnapDistance:/g) || []).length, 2, 'the key must exist in fa and en');
  assert.equal((i18nJs.match(/snapDistancePx:/g) || []).length, 2);
  assert.equal((i18nJs.match(/snapOff:/g) || []).length, 2);
});
