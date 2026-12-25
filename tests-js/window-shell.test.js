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
  assert.match(setMode, /if \(keepMinimized && next == "full" && wasMaximized\) _pendingMaximized = true;/);
  assert.match(setMode, /var keepMaximized = next == "full" && wasMaximized;/);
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

test('a title press that never moves restores the maximized full window', () => {
  assert.match(mainWindow, /var wasMaximized = !_fullscreen && WindowState == WindowState\.Maximized;\s*if \(wasMaximized\) WindowState = WindowState\.Normal;\s*var moved = RunDragLoop\(\);[\s\S]*?if \(!moved && wasMaximized && !_fullscreen && _mode == "full" &&\s*WindowState == WindowState\.Normal\)\s*\{\s*WindowState = WindowState\.Maximized;/);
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
  assert.match(appJs, /document\.documentElement\.style\.colorScheme = theme === 'light' \? 'light' : 'dark';/);
});

test('the page normalizes host window flags and coalesces resize work', () => {
  assert.match(appJs, /import \{ normalizeWindowState \} from '\.\/window-state\.js';/);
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
