// Native shell contract: window-state transitions, DPI re-placement and the
// WebView2 scrollbar style are Windows-only behavior, so this reads the real
// host and page sources instead of pretending to run WPF on Linux.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const windowSurface = read('src/ShavinCalendar.Core/WindowSurface.cs');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const styleCss = read('src/ShavinCalendar.App/Web/style.css');

test('a minimized window is restored before a surface request can return early', () => {
  const setMode = mainWindow.match(/private void SetMode\([\s\S]*?private void RestoreFromMinimized/)?.[0] ?? '';
  assert.match(setMode, /var next = mode is "dock" or "popup" or "full" \? mode : "dock";[\s\S]*?RestoreFromMinimized\(\);[\s\S]*?if \(!force && _mode == next && IsVisible\)[\s\S]*?return;/);
  assert.match(mainWindow, /private void RestoreFromMinimized\(\)[\s\S]*?WindowState != WindowState\.Minimized\) return;[\s\S]*?_settingWindowState = true;[\s\S]*?WindowState = WindowState\.Normal;/);
  // The fullscreen branch is reached after the restore and before the
  // same-mode return, so the tray and a second launch bring a minimized
  // fullscreen window back to the monitor box.
  assert.match(setMode, /RestoreFromMinimized\(\);[\s\S]*?if \(next == "full" && _fullscreen\)[\s\S]*?if \(!force && _mode == next && IsVisible\)/);
});

test('an explicit surface request restores and activates a fullscreen window', () => {
  const setMode = mainWindow.match(/private void SetMode\([\s\S]*?private void RestoreFromMinimized/)?.[0] ?? '';
  assert.match(setMode, /if \(!force && _mode == next && IsVisible\)\s*\{[\s\S]*?if \(activate && next != "dock" && WindowState != WindowState\.Minimized\) Activate\(\);[\s\S]*?return;[\s\S]*?\}/);
  assert.match(setMode, /if \(next == "full" && _fullscreen\)\s*\{[\s\S]*?ApplyFullscreenBounds\(\);[\s\S]*?NotifyWindowState\(\);[\s\S]*?if \(activate && WindowState != WindowState\.Minimized\) Activate\(\);/);
});

test('fullscreen bounds are not derived from the off-screen minimized rectangle', () => {
  assert.match(mainWindow, /private void ApplyFullscreenBounds\(\)\s*\{[\s\S]*?if \(WindowState == WindowState\.Minimized\) return;[\s\S]*?GetFullscreenMonitorBounds\(\);/);
});

test('a native maximize of a dock or popup is reverted to the fixed surface', () => {
  assert.match(mainWindow, /else if \(_mode != "full" && WindowState == WindowState\.Maximized\)\s*\{[\s\S]*?WindowState = WindowState\.Normal;/);
});

test('a DPI change re-places an open popup without activating it', () => {
  const dpi = mainWindow.match(/private void OnDpiChanged\(\)[\s\S]*?private void OnDeactivated/)?.[0] ?? '';
  assert.match(dpi, /if \(_mode == "popup"\)\s*\{[\s\S]*?SetMode\("popup", force: true, activate: false(?:, animate: false)?\);/);
  assert.match(dpi, /if \(_mode != "popup" \|\| !IsLoaded \|\| _nativeDragActive\) return;/);
  assert.match(dpi, /if \(_mode != "dock" \|\| !IsLoaded \|\| _nativeDragActive\) return;\s*ApplyDockPlacement\(\);\s*UpdateLayout\(\);\s*ApplyWindowRegion\(\);/);
});

test('a live resize of a full or fullscreen window does not reapply a window region', () => {
  const onSize = mainWindow.match(/private void OnSizeChanged\([\s\S]*?private void OnDpiChanged/)?.[0] ?? '';
  assert.match(onSize, /if \(_settingMode\) return;/);
  assert.match(onSize, /if \(_fullscreen\) return;/);
  assert.match(onSize, /if \(_mode == "full"\)\s*\{[\s\S]*?CaptureFullPlacement\(\);[\s\S]*?_fullSaveTimer\?\.Start\(\);[\s\S]*?return;[\s\S]*?\}/);
  assert.match(onSize, /ApplyWindowRegion\(\);/);
  assert.doesNotMatch(onSize, /_fullscreen \|\| _mode == "full"/);
});

test('the popup region radius follows the monitor scale', () => {
  // The shape lives in Core so it is testable off Windows; the host applies it.
  assert.match(windowSurface, /PopupCornerRadiusDip = 44;/);
  assert.match(windowSurface, /: \(int\)Math\.Max\(1, Math\.Round\(PopupCornerRadiusDip \* scaleX\)\);/);
  assert.match(mainWindow, /var plan = WindowSurface\.Plan\(/);
  assert.match(mainWindow, /CreateRoundRectRgn\(\s*0, 0, plan\.WidthPx \+ 1, plan\.HeightPx \+ 1, plan\.RadiusPx, plan\.RadiusPx\)/);
});

test('the closing path flushes pending placement and stops both debounced timers', () => {
  const closed = mainWindow.match(/private void OnClosed\([\s\S]*?private void SetupTray/)?.[0] ?? '';
  assert.match(closed, /if \(_dockSaveTimer\?\.IsEnabled == true\) SaveDockPosition\(\);\s*if \(_fullSaveTimer\?\.IsEnabled == true\) SaveFullPlacement\(\);\s*_dockSaveTimer\?\.Stop\(\);\s*_fullSaveTimer\?\.Stop\(\);/);
});

test('a maximized full window reopens maximized after minimize', () => {
  const setMode = mainWindow.match(/private void SetMode\([\s\S]*?private void RestoreFromMinimized/)?.[0] ?? '';
  assert.match(setMode, /var wasMaximized = WindowState == WindowState\.Maximized \|\| _minimizedFromMaximized \|\| _pendingMaximized;/);
  assert.match(setMode, /if \(keepMinimized && keepMaximized\) _pendingMaximized = true;/);
  assert.match(setMode, /var keepMaximized = next == "full" &&\s*\(wasMaximized \|\| firstFullOpen \|\| _fullPresentation == WindowPresentation\.Maximized\);/);
  assert.match(setMode, /if \(keepMaximized && !keepMinimized\) WindowState = WindowState\.Maximized;/);
  assert.match(setMode, /if \(next == "full" && wasMaximized && WindowState != WindowState\.Minimized\)\s*WindowState = WindowState\.Maximized;/);
  assert.match(mainWindow, /if \(state == WindowState\.Minimized && _lastWindowState == WindowState\.Maximized\)\s*_minimizedFromMaximized = true;/);
});

test('maximize while minimized never captures the off-screen box', () => {
  assert.match(mainWindow, /private void SetMaximized\(bool enabled\)[\s\S]*?if \(WindowState == WindowState\.Minimized\)\s*\{[\s\S]*?_pendingMaximized = enabled;[\s\S]*?return;[\s\S]*?\}/);
});

test('fullscreen never captures a minimized off-screen box', () => {
  assert.match(mainWindow, /private void EnterFullscreen\(\)\s*\{[\s\S]*?if \(_mode != "full" \|\| _fullscreen \|\| !IsLoaded\) return;[\s\S]*?if \(WindowState == WindowState\.Minimized\) return;[\s\S]*?_fullscreenRestore = WindowState == WindowState\.Maximized/);
});

test('the dock does not persist the off-screen minimize rectangle', () => {
  assert.match(mainWindow, /if \(_mode == "dock"\)\s*\{[\s\S]*?if \(WindowState == WindowState\.Minimized\) return;[\s\S]*?TryReadDockPixels/);
});

test('a display change during a drag is applied when the gesture ends', () => {
  assert.match(mainWindow, /private bool _pendingReplacementAfterDrag;/);
  assert.match(mainWindow, /if \(_nativeDragActive\)\s*\{\s*_pendingReplacementAfterDrag = true;\s*return;\s*\}/);
  assert.match(mainWindow, /private void ApplyDeferredDragReplacement\(\)[\s\S]*?if \(!_pendingReplacementAfterDrag\) return;[\s\S]*?ApplyDockPlacement\(\);[\s\S]*?SetMode\("full", force: true, activate: false, animate: false\);/);
  assert.match(mainWindow, /ApplyDeferredDragReplacement\(\);/);
});

test('a refused native drag never changes the window presentation', () => {
  // SHV-15: the refusal used to be decided after a maximized window had been
  // restored, so a gesture that was already over produced Normal -> Maximized
  // for a window that never moved. Every refusal now returns before either
  // state change, and the restore/re-maximize pair is gated by the accepted plan.
  const drag = mainWindow.match(/private bool TryNativeDrag\(\)[\s\S]*?private WindowDragFacts ReadDragFacts/)?.[0] ?? '';
  const decision = drag.indexOf('WindowDragPolicy.Plan(ReadDragFacts())');
  const refusal = drag.indexOf('ReportDragRefusal(plan.Refusal)');
  const restore = drag.indexOf('RestoreFromMaximizedForDrag()');
  const reMaximize = drag.indexOf('ReMaximizeAfterDrag()');
  assert.ok(decision > 0, 'the drag facts are decided by the pure policy');
  assert.ok(refusal > decision, 'a refusal is reported before the window is touched');
  assert.ok(restore > refusal, 'the restore runs only after the request was accepted');
  assert.ok(reMaximize > restore, 'the re-maximize runs only after the drag loop');
  assert.match(drag, /if \(plan\.RestoreFromMaximized\) RestoreFromMaximizedForDrag\(\);/);
  assert.match(drag, /if \(!moved && plan\.RestoreFromMaximized && !_fullscreen && _mode == "full" &&\s*WindowState == WindowState\.Normal\)\s*\{\s*ReMaximizeAfterDrag\(\);/);
  assert.doesNotMatch(drag, /var wasMaximized/, 'the presentation fact comes from the plan, not from a mid-drag read');
  // Both state changes run under the host-owned guard, so they are not logged
  // as a user transition and not persisted as a presentation choice.
  const hosted = mainWindow.match(/private void SetWindowStateForDrag\(WindowState state\)[\s\S]*?\n    \}/)?.[0] ?? '';
  assert.match(hosted, /_settingWindowState = true;[\s\S]*?WindowState = state;[\s\S]*?_settingWindowState = false;/);
});

test('a title-bar restore is anchored to the pointer before the drag loop starts', () => {
  // P4: Windows restores a maximized window to its old restore-down position,
  // so the pointer would jump off the header. The box is placed first, and only
  // then does the drag loop read its start point.
  const restore = mainWindow.match(/private void RestoreFromMaximizedForDrag\(\)[\s\S]*?\n    \}/)?.[0] ?? '';
  assert.ok(restore.length > 0, 'the restore helper exists');
  const captured = restore.indexOf('var captured = CaptureFullPlacement();');
  const restored = restore.indexOf('SetWindowStateForDrag(WindowState.Normal);');
  const anchored = restore.indexOf('WindowRestoreAnchor.Anchor(');
  const placed = restore.indexOf('ApplyWindowPosition(left, top);');
  assert.ok(captured > 0 && captured < restored, 'the restore-down box is read before Windows restores the window');
  assert.match(restore, /_dragRestorePlacement = hasRestoreBox/);
  assert.ok(restored < anchored && anchored < placed, 'the box is placed after the restore and before the loop');
  const drag = mainWindow.match(/private bool TryNativeDrag\(\)[\s\S]*?private WindowDragFacts ReadDragFacts/)?.[0] ?? '';
  assert.ok(drag.indexOf('RestoreFromMaximizedForDrag()') < drag.indexOf('RunDragLoop()'), 'the anchor runs before the loop reads its start');
  // A press that never moves re-maximizes with the pre-drag restore box, not the
  // anchored position.
  const remax = mainWindow.match(/private void ReMaximizeAfterDrag\(\)[\s\S]*?\n    \}/)?.[0] ?? '';
  assert.match(remax, /_fullPlacement = _dragRestorePlacement;/);
  assert.doesNotMatch(remax, /CaptureFullPlacement\(\);/);
  // A drag that moved ends Normal: the presentation and the notification follow.
  const complete = mainWindow.match(/private void CompleteWindowDrag\(\)[\s\S]*?\n    \}/)?.[0] ?? '';
  assert.match(complete, /_fullPresentation = WindowPresentation\.Normal;[\s\S]*?SaveFullPlacement\(\);[\s\S]*?NotifyWindowState\(\);/);
  const core = read('src/ShavinCalendar.Core/WindowRestoreAnchor.cs');
  assert.match(core, /public static \(double Left, double Top\) Anchor\(/);
  assert.match(core, /DockGeometry\.ClampIntoWorkArea\(left, top, width, height, area, 0\)/);
});

test('window transitions are logged once per change with a source and a repeat count', () => {
  // The reported instability is a refused drag plus a rapid Normal/Maximized
  // sequence, so a transition is recorded before the host-owned guard returns:
  // a host transition and one Windows performed both appear, and an alternating
  // sequence is reported once instead of flooding the log.
  assert.match(mainWindow, /_lastWindowSnapshot = CaptureWindowSnapshot\(\);/);
  assert.match(mainWindow, /RecordWindowStateTransition\(_settingWindowState \|\| _settingMode \? "host" : "native"\);/);
  const handler = mainWindow.match(/private void OnWindowStateChanged[\s\S]*?private void LoadDockPosition/)?.[0] ?? '';
  const record = handler.indexOf('RecordWindowStateTransition(');
  const guard = handler.indexOf('if (_settingWindowState || !IsLoaded) return;');
  assert.ok(record > 0 && record < guard, 'the transition is recorded before the host-owned early return');
  assert.match(mainWindow, /WindowDiagnostics\.StateChanged\(source, repeats, previous, snapshot\)/);
  assert.match(mainWindow, /if \(!WindowTransitionTracker\.IsRepeating\(repeats\)\)/);
  assert.match(mainWindow, /WindowDiagnostics\.StateRepeating\(\s*source, repeats, WindowTransitionTracker\.FlapWindowMs, snapshot\)\);/);
  assert.match(mainWindow, /var repeats = _windowTransitions\.Record\(Environment\.TickCount64, previous\.Presentation, snapshot\.Presentation\);/);
});

test('a cancelled native drag restores the canonical start box', () => {
  const drag = mainWindow.match(/if \(cancelled\)[\s\S]*?return false;\s*\}/)?.[0] ?? '';
  assert.match(drag, /TrySetWindowPosition\(handle, startLeft, startTop\)/);
  assert.match(drag, /TryReadDockPixels[\s\S]*?SaveDockPosition\(\);/);
  assert.match(drag, /CaptureFullPlacement\(\);[\s\S]*?SaveFullPlacement\(\);/);
});

test('WebView2 initialization keeps a surface request that arrived early', () => {
  const loaded = mainWindow.match(/private async void OnLoaded\([\s\S]*?private void SetupTray/)?.[0] ?? '';
  assert.match(loaded, /SetMode\(_mode, force: true\);/);
  assert.doesNotMatch(loaded, /SetMode\("dock", force: true\);/);
});

test('the dock keeps its z-order when it returns from the popup', () => {
  assert.match(mainWindow, /Topmost = next != "full";/);
  assert.doesNotMatch(mainWindow, /else if \(previousTopmost\)\s*\{\s*Topmost = true;\s*\}/);
});

test('display, DPI and popup-size re-placement skips the entrance fade', () => {
  assert.match(mainWindow, /if \(animate && previousMode != next\)/);
  assert.match(mainWindow, /SetMode\(_mode, force: true, activate: false, animate: false\);/);
  assert.match(mainWindow, /SetMode\("full", force: true, activate: false, animate: false\);/);
  assert.match(mainWindow, /SetMode\("popup", force: true, activate: false, animate: false\);/);
  assert.match(mainWindow, /if \(_mode == "popup" && IsLoaded\) SetMode\("popup", force: true, activate: false, animate: false\);/);
});

test('a display or DPI re-placement does not unminimize the window', () => {
  const setMode = mainWindow.match(/private void SetMode\([\s\S]*?private void RestoreFromMinimized/)?.[0] ?? '';
  assert.match(setMode, /if \(animate\) RestoreFromMinimized\(\);/);
  assert.match(setMode, /var keepMinimized = WindowState == WindowState\.Minimized && !animate;/);
  assert.match(setMode, /if \(!keepMinimized\) WindowState = WindowState\.Normal;/);
  assert.match(setMode, /if \(activate && !keepMinimized\) Activate\(\);/);
});

test('a minimized re-placement is applied when Windows restores the window', () => {
  assert.match(mainWindow, /private bool _pendingPlacement;/);
  assert.match(mainWindow, /_pendingPlacement = keepMinimized;/);
  assert.match(mainWindow, /if \(WindowState != WindowState\.Minimized && _pendingPlacement\)[\s\S]*?SetMode\(_mode, force: true, animate: false\);/);
  assert.match(mainWindow, /if \(WindowState == WindowState\.Minimized\)\s*\{[\s\S]*?_pendingPlacement = true;\s*return;\s*\}/);
  assert.match(mainWindow, /ApplyDockPlacement\(\);[\s\S]*?_pendingPlacement = WindowState == WindowState\.Minimized;/);
});

test('a reload clears the host overlay hold but a dock return keeps a mounted dialog', () => {
  const navigation = mainWindow.match(/private void OnNavigationStarting\([\s\S]*?private void OnWebResourceRequested/)?.[0] ?? '';
  assert.match(navigation, /_uiReady = false;[\s\S]*?_overlayOpen = false;[\s\S]*?_popupPinned = false;[\s\S]*?_dialogOpen = false;[\s\S]*?ApplyEffectiveOpacity\(\);/);
  const dockReturn = mainWindow.match(/if \(next == "dock"\)\s*\{[\s\S]*?\}/)?.[0] ?? '';
  assert.doesNotMatch(dockReturn, /_overlayOpen = false;/);
});

test('WebView2 uses Fluent overlay scrollbars and keeps a startup fallback', () => {
  assert.match(mainWindow, /private static async Task<CoreWebView2Environment> CreateWebViewEnvironmentAsync\(\)/);
  assert.match(mainWindow, /ScrollBarStyle = CoreWebView2ScrollbarStyle\.FluentOverlay/);
  assert.match(mainWindow, /CreateAsync\(\s*userDataFolder: AppPaths\.WebView2Folder, options: options\)/);
  assert.match(mainWindow, /catch \(Exception error\)\s*\{\s*AppLog\.Exception\("WebViewScrollbarStyle", error\);\s*return await CoreWebView2Environment\.CreateAsync\(userDataFolder: AppPaths\.WebView2Folder\);/);
  assert.match(mainWindow, /var environment = await CreateWebViewEnvironmentAsync\(\);/);
});

test('the root colour scheme follows the page theme for native surfaces', () => {
  assert.match(appJs, /document\.documentElement\.style\.colorScheme = isLightTheme\(theme\) \? 'light' : 'dark';/);
  assert.match(appJs, /import \{[\s\S]*?isLightTheme[\s\S]*?\} from '\.\.\/core\/appearance\.js';/);
  // The native title bar and acrylic tint share the same light-theme list.
  assert.match(mainWindow, /private static bool IsLightThemeName\(string\? theme\) =>[\s\S]*?"nordic"[\s\S]*?;/);
  // The theme message now also carries the high-contrast flag the composition
  // work needs, so the light-theme list is read from the local name.
  assert.match(mainWindow, /var theme = GetString\(message\.Root, "theme"\);\s*\/\/[\s\S]*?_themeDark = !IsLightThemeName\(theme\);/);
  assert.match(mainWindow, /_highContrast = string\.Equals\(theme, "high-contrast", StringComparison\.OrdinalIgnoreCase\);/);
});

test('the page normalizes host window flags and coalesces resize work', () => {
  assert.match(appJs, /import \{ normalizeWindowState, windowPresentation \} from '\.\/window-state\.js';/);
  assert.match(appJs, /import \{ createResizeCoalescer \} from '\.\/resize-coalescer\.js';/);
  assert.match(appJs, /const next = normalizeWindowState\(state, this\._mode\);/);
  assert.match(appJs, /if \(next\.mode !== this\._mode\) this\.applyMode\(next\.mode\);/);
  assert.match(appJs, /const onResize = createResizeCoalescer\(\(\) => \{[\s\S]*?window\.addEventListener\('resize', onResize\);/);
});

test('every theme declares its own scrollbar colours and a light colour scheme', () => {
  const light = styleCss.match(/body\[data-theme="light"\]\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const contrast = styleCss.match(/body\[data-theme="high-contrast"\]\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(light, /--scrollbar-track:/);
  assert.match(light, /--scrollbar-thumb:/);
  assert.match(light, /color-scheme:light;/);
  assert.match(contrast, /--bg:#000;/);
  assert.match(contrast, /--scrim:#000;/);
  assert.match(contrast, /--scrollbar-track:#000;/);
  assert.match(contrast, /--scrollbar-thumb:#ffd400;/);
  assert.match(styleCss, /body\.web\[data-theme="high-contrast"\]\{background:#000\}/);
  assert.match(styleCss, /\*::\-webkit\-scrollbar-thumb\{background:var\(--scrollbar-thumb\);/);
});

test('the placeholder uses the validated secondary text token in every theme', () => {
  assert.match(styleCss, /::placeholder\{color:var\(--muted\);opacity:1\}/);
});

// ---------- native full-window frame (WIN-WINDOW-01) ----------

test('the first full opening is maximized inside the work area', () => {
  const setMode = mainWindow.match(/private void SetMode\([\s\S]*?private void RestoreFromMinimized/)?.[0] ?? '';
  assert.match(setMode, /var firstFullOpen = next == "full" && !_hasFullPlacement;/);
  assert.match(
    setMode,
    /var snapshot = firstFullOpen\s*\? WindowPresentationPlanner\.FirstOpen\(area, FullWidth, FullHeight, FullMinWidth, FullMinHeight\)\s*: WindowPresentationPlanner\.Capture\(_fullPresentation, _fullPlacement\);/);
  // The maximize is a real WindowState.Maximized, so the taskbar stays visible
  // and Restore returns to the documented windowed box.
  assert.match(setMode, /if \(keepMaximized && !keepMinimized\) WindowState = WindowState\.Maximized;/);
  // A maximized borderless window would cover the taskbar, so the native
  // maximize box stays inside the work area.
  assert.match(
    mainWindow,
    /if \(msg == NativeMethods\.WmGetMinMaxInfo && _mode == "full" && !_fullscreen\)\s*\{\s*handled = NativeMethods\.TryConstrainMaximizedToWorkArea\(hwnd, lParam\);/);
});

test('the full window persists its presentation with its restore-down box', () => {
  assert.match(mainWindow, /private WindowPresentation _fullPresentation = WindowPresentation\.Normal;/);
  assert.match(mainWindow, /WindowPlacementText\.TryParse\(text, out var placement, out var presentation\)/);
  assert.match(mainWindow, /WindowPlacementText\.Format\(_fullPlacement, _fullPresentation\)/);
  const core = read('src/ShavinCalendar.Core/WindowPlacementText.cs');
  assert.match(core, /public const string Tag = "wp2";/);
  assert.match(core, /public const string LegacyTag = "wp1";/);
  // A maximize or restore the host did not perform is the user's choice.
  assert.match(
    mainWindow,
    /if \(_mode == "full" && !_fullscreen && !_settingMode && state != WindowState\.Minimized\)[\s\S]*?var presentation = state == WindowState\.Maximized\s*\? WindowPresentation\.Maximized\s*: WindowPresentation\.Normal;[\s\S]*?CaptureFullPlacement\(\);\s*SaveFullPlacement\(\);/);
  assert.match(mainWindow, /_fullPresentation = enabled \? WindowPresentation\.Maximized : WindowPresentation\.Normal;/);
  assert.match(mainWindow, /_fullPresentation = restore == WindowPresentation\.Maximized/);
});

test('the full window answers the native hit test and the fullscreen one does not resize', () => {
  assert.match(mainWindow, /internal const int WmNcHitTest = 0x0084;/);
  assert.match(
    mainWindow,
    /else if \(msg == NativeMethods\.WmNcHitTest && _mode == "full"\)[\s\S]*?if \(TryFullWindowHitTest\(out var area\)\)\s*\{\s*handled = true;\s*return \(IntPtr\)HitTestCode\(area\);/);
  assert.match(
    mainWindow,
    /resizable: !_fullscreen && WindowState == WindowState\.Normal,\s*_fullscreen \? WindowChrome\.None : _windowChrome\);/);
  for (const [area, code] of [
    ['Caption', 'HtCaption'], ['Minimize', 'HtMinButton'], ['Maximize', 'HtMaxButton'], ['Close', 'HtClose'],
    ['ResizeLeft', 'HtLeft'], ['ResizeTopLeft', 'HtTopLeft'], ['ResizeBottomRight', 'HtBottomRight']
  ]) {
    assert.ok(mainWindow.includes(`WindowHitArea.${area} => NativeMethods.${code},`), `HT mapping must keep ${area} -> ${code}`);
  }
  // The dock and the popup keep their rounded transparent box untouched.
  assert.match(mainWindow, /if \(next != "full"\) _windowChrome = WindowChrome\.None;/);
  // A full, maximized or fullscreen surface is square and owns the window
  // rectangle; the decision lives in Core so the capsule dock and the popup are
  // the only rounded regions.
  assert.match(mainWindow, /if \(plan\.Square\)\s*\{\s*NativeMethods\.SetWindowRgn\(handle, IntPtr\.Zero, true\);/);
  const surface = read('src/ShavinCalendar.Core/WindowSurface.cs');
  assert.match(surface, /if \(fullscreen \|\| maximized \|\| string\.Equals\(mode, "full", StringComparison\.Ordinal\)\)\s*return WindowRegionPlan\.SquareSurface;/);
});

test('the hit test is measured from the client origin in device pixels', () => {
  const hit = mainWindow.match(/private bool TryFullWindowHitTest\(out WindowHitArea area\)[\s\S]*?\n    \}/)?.[0] ?? '';
  // A resizable borderless WPF window can carry a thin native frame, so the
  // window rect's top-left is not necessarily the client origin the page
  // measured against.
  assert.match(hit, /NativeMethods\.TryGetClientOriginPixels\(handle, out var originX, out var originY\)/);
  assert.match(hit, /DockGeometry\.ToDip\(xPx - originX, scale\)/);
  assert.match(hit, /DockGeometry\.ToDip\(yPx - originY, scale\)/);
  assert.ok(!hit.includes('TryReadWindowPixels'), 'the hit test must not measure from the window rect');
  assert.match(mainWindow, /internal static bool TryGetClientOriginPixels\(IntPtr hWnd, out double x, out double y\)/);
  assert.match(mainWindow, /private static extern bool ClientToScreen\(IntPtr hWnd, ref NativePoint point\);/);
});

test('the caption style helper uses the pointer-width user32 entry point', () => {
  assert.match(mainWindow, /IntPtr\.Size == 8 \? GetWindowLongPtr64\(hWnd, GwlStyle\)\.ToInt64\(\) : GetWindowLong32\(hWnd, GwlStyle\)/);
  assert.match(mainWindow, /EntryPoint = "GetWindowLongW"/);
  assert.match(mainWindow, /EntryPoint = "SetWindowLongW"/);
  // WPF rewrites the whole style when it changes the window frame, so a
  // same-mode request for the surface re-asserts the caption bits.
  const sameMode = mainWindow.match(/if \(!force && _mode == next && IsVisible\)[\s\S]*?\n        \}/)?.[0] ?? '';
  assert.match(sameMode, /if \(next == "full"\) ApplyCaptionStyles\(true\);/);
});

test('the caption buttons are answered by the host instead of a drawn frame', () => {
  assert.match(mainWindow, /internal const int WmNcLButtonDown = 0x00A1;/);
  assert.match(mainWindow, /internal const int WmNcLButtonDblClk = 0x00A3;/);
  const press = mainWindow.match(/private bool TryFullWindowCaptionPress\(\)[\s\S]*?\n    \}/)?.[0] ?? '';
  assert.match(press, /if \(!WindowFrameHitTest\.IsCaptionButton\(area\)\) return false;/);
  assert.match(press, /case WindowHitArea\.Minimize:\s*MinimizeWindow\(\);/);
  assert.match(press, /case WindowHitArea\.Maximize:\s*SetMaximized\(WindowState != WindowState\.Maximized\);/);
  assert.match(press, /default:\s*SetMode\("dock"\);/);
  // The double-click must not run the action a second time.
  assert.match(
    mainWindow,
    /else if \(msg == NativeMethods\.WmNcLButtonDblClk && _mode == "full" && !_fullscreen\)[\s\S]*?handled = TryFullWindowHitTest\(out var doubleArea\) &&\s*WindowFrameHitTest\.IsCaptionButton\(doubleArea\);/);
});

test('a reported caption that does not match the window is dropped', () => {
  const apply = mainWindow.match(/private void ApplyWindowChrome\(JsonElement root\)[\s\S]*?\n    \}/)?.[0] ?? '';
  assert.match(apply, /if \(_mode != "full" \|\| _fullscreen \|\| WindowState == WindowState\.Minimized\)\s*\{\s*_windowChrome = WindowChrome\.None;\s*return;/);
  assert.match(apply, /var matches = Math\.Abs\(width - currentWidth\) <= WindowChromeSizeToleranceDip &&\s*Math\.Abs\(height - currentHeight\) <= WindowChromeSizeToleranceDip;/);
  assert.match(apply, /_windowChrome = matches && chrome\.IsUsable \? chrome : WindowChrome\.None;/);
  // The page controls inside the caption are client islands, bounded on both
  // sides of the bridge.
  assert.match(apply, /if \(content\.Count >= WindowChromeMaxContent\) break;/);
  assert.match(apply, /var chrome = new WindowChrome\(ReadChromeRect\(root, "drag"\), minimize, maximize, close, content\);/);
  // A page reload must not leave the previous geometry as a drag handle.
  assert.match(mainWindow, /_dialogOpen = false;[\s\S]*?_windowChrome = WindowChrome\.None;[\s\S]*?ApplyEffectiveOpacity\(\);/);
});

test('the full window carries the system-menu bits and the dock does not', () => {
  assert.match(mainWindow, /private const int WsSysMenu = 0x00080000;/);
  assert.match(mainWindow, /private const int WsMinimizeBox = 0x00020000;/);
  assert.match(mainWindow, /private const int WsMaximizeBox = 0x00010000;/);
  assert.match(mainWindow, /internal static bool TrySetCaptionStyles\(IntPtr hWnd, bool enabled\)/);
  assert.match(mainWindow, /var next = enabled \? style \| WsCaptionBits : style & ~WsCaptionBits;/);
  assert.match(mainWindow, /ApplyCaptionStyles\(next == "full"\);/);
  assert.match(mainWindow, /ApplyCaptionStyles\(true\);/);
});

test('a native move or resize persists the box the user settled on', () => {
  assert.match(mainWindow, /internal const int WmExitSizeMove = 0x0232;/);
  assert.match(
    mainWindow,
    /else if \(msg == NativeMethods\.WmExitSizeMove && _mode == "full" && !_fullscreen\)\s*\{(?:\s*\/\/[^\n]*)*\s*CaptureFullPlacement\(\);\s*ApplyFullMinimumSize\(GetFullTargetMonitor\(\)\);\s*SaveFullPlacement\(\);/);
});

test('the host names the presentation instead of leaving the page to guess', () => {
  assert.match(
    mainWindow,
    /presentation = _fullscreen\s*\? "fullscreen"\s*: WindowState == WindowState\.Maximized \? "maximized" : "normal"/);
  assert.match(appJs, /document\.body\.dataset\.presentation = this\._presentation;/);
  assert.match(appJs, /this\._presentation = windowPresentation\(next\);/);
});

test('the page reports the caption boxes and clears them off the full surface', () => {
  assert.match(appJs, /import \{ buildWindowChrome \} from '\.\/window-chrome\.js';/);
  const sync = appJs.match(/syncWindowChrome\(\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
  assert.match(sync, /if \(this\._mode !== 'full'\) \{[\s\S]*?bridge\.windowChrome\(null\);/);
  assert.match(sync, /drag: box\(document\.querySelector\('\.full-head'\)\)/);
  assert.match(sync, /minimize: box\(byId\('fullMinimize'\)\)/);
  assert.match(sync, /maximize: box\(byId\('fullMaximize'\)\)/);
  assert.match(sync, /close: box\(byId\('fullClose'\)\)/);
  // The header controls stay client islands inside the caption.
  assert.match(sync, /content: \[\.\.\.document\.querySelectorAll\('\.full-head button'\)\]\.map\(box\)/);
  // The report follows a mode change, a re-render and a live resize.
  assert.match(appJs, /if \(next !== 'dock'\) this\.flushDeferredOverlays\(\);[\s\S]*?this\.syncWindowChrome\(\);/);
  assert.match(appJs, /syncWindowControls\(\) \{\s*(?:\/\/[^\n]*\n\s*)*this\.syncWindowChrome\(\);/);
  assert.match(appJs, /this\.updatePanelScrollAffordance\(\);\s*(?:\/\/[^\n]*\n\s*)*this\.syncWindowChrome\(\);/);
  // The message is allow-listed by the host validator.
  assert.match(read('src/ShavinCalendar.Core/BridgeMessageValidator.cs'), /"windowChrome",/);
});
