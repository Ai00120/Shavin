// Desktop window dragging and genuine fullscreen contract (DW-01, FS-01,
// FS-02). The drag guard is pure; the host and UI declarations are checked so
// the native window move, the monitor-covering fullscreen state and the
// previous-state restore cannot drift apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  WINDOW_DRAG_EXCLUSION_SELECTOR, canStartWindowDrag
} from '../src/ShavinCalendar.App/Web/js/ui/window-drag.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
const styleCss = read('src/ShavinCalendar.App/Web/style.css');
const i18nJs = read('src/ShavinCalendar.App/Web/js/core/i18n.js');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const windowSurface = read('src/ShavinCalendar.Core/WindowSurface.cs');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');
const presentation = read('src/ShavinCalendar.Core/WindowPresentation.cs');

const eventFor = (matchesInteractive, overrides = {}) => ({
  button: 0,
  isPrimary: true,
  target: {
    closest: (selector) => {
      assert.match(selector, /button/);
      return matchesInteractive ? { tag: 'button' } : null;
    }
  },
  ...overrides
});

test('a press on the header starts a drag, an interactive control never does', () => {
  assert.equal(canStartWindowDrag(eventFor(false)), true);
  for (const control of [
    'button', 'input', 'select', 'textarea', 'a', 'label', 'summary', 'details',
    'video', 'audio', '[role="button"]', '[role="link"]', '[role="menuitem"]',
    '[role="tab"]', '[role="checkbox"]', '[role="switch"]', '[role="radio"]',
    '[role="slider"]', '[role="textbox"]', '[role="combobox"]', '[role="option"]',
    '[contenteditable="true"]', '[draggable="true"]'
  ]) {
    assert.ok(WINDOW_DRAG_EXCLUSION_SELECTOR.includes(control), `${control} must be excluded`);
    assert.ok(styleCss.includes(control), `${control} must keep its cursor in CSS`);
  }
  assert.equal(canStartWindowDrag(eventFor(true)), false);
});

test('a secondary button, a non-primary pointer or fullscreen never starts a drag', () => {
  assert.equal(canStartWindowDrag(eventFor(false, { button: 2 })), false);
  assert.equal(canStartWindowDrag(eventFor(false, { isPrimary: false })), false);
  assert.equal(canStartWindowDrag(eventFor(false), { fullscreen: true }), false);
  assert.equal(canStartWindowDrag(null), false);
});

test('both the popup and the full header are the only drag zones', () => {
  assert.match(indexHtml, /<header class="popup-head drag-zone">/);
  assert.match(indexHtml, /<header class="full-head drag-zone">/);
  assert.match(appJs, /import \{ canStartWindowDrag \} from '\.\/window-drag\.js';/);
  assert.match(appJs, /bindWindowDragZone\('\.popup-head\.drag-zone'\)/);
  assert.match(appJs, /bindWindowDragZone\('\.full-head\.drag-zone'\)/);
  assert.match(appJs, /if \(!canStartWindowDrag\(event, \{ fullscreen: this\._fullscreen \}\)\) return;/);
  // The full layout below the header is content, not a drag region.
  assert.doesNotMatch(indexHtml, /<div class="full-layout drag-zone"/);
});

test('the full header exposes fullscreen, maximize and minimize controls', () => {
  for (const id of ['fullMinimize', 'fullMaximize', 'fullFullscreen']) {
    assert.match(indexHtml, new RegExp(`id="${id}"`), `${id} must exist`);
  }
  assert.match(appJs, /click\('fullFullscreen', \(\) => bridge\.fullscreen\(!this\._fullscreen\)\)/);
  assert.match(appJs, /click\('fullMaximize', \(\) => bridge\.maximize\(!this\._maximized\)\)/);
  assert.match(appJs, /click\('fullMinimize', \(\) => bridge\.minimize\(\)\)/);
});

test('the bridge sends explicit window control actions', () => {
  assert.match(bridgeJs, /fullscreen\(enabled = true\) \{\s*if \(HOST\) window\.chrome\.webview\.postMessage\(\{ protocol: 1, action: 'fullscreen', enabled: Boolean\(enabled\) \}\);/);
  assert.match(bridgeJs, /maximize\(enabled = true\) \{\s*if \(HOST\) window\.chrome\.webview\.postMessage\(\{ protocol: 1, action: 'maximize', enabled: Boolean\(enabled\) \}\);/);
  assert.match(bridgeJs, /minimize\(\) \{\s*if \(HOST\) window\.chrome\.webview\.postMessage\(\{ protocol: 1, action: 'minimize' \}\);/);
  assert.match(bridgeJs, /windowStateChanged\(state\) \{\s*notifyListeners\('window-state', state\);/);
  const allowed = validator.match(/AllowedActions = new HashSet<string>[^;]*/s)?.[0] ?? '';
  for (const action of ['fullscreen', 'maximize', 'minimize']) {
    assert.match(allowed, new RegExp(`"${action}"`), `${action} must be an allowed bridge action`);
  }
});

test('the host enters genuine fullscreen over the monitor bounds, not a work-area maximize', () => {
  assert.match(mainWindow, /private void EnterFullscreen\(\)/);
  assert.match(mainWindow, /WindowPresentationPlanner\.FullscreenBox\(monitor\)/);
  assert.match(mainWindow, /GetFullscreenMonitorBounds\(\)/);
  assert.match(mainWindow, /MonitorMap\.Bounds\(WindowDpiScale\(\)\)/);
  assert.match(mainWindow, /NativeMethods\.TrySetWindowBounds\(handle, box\.LeftPx, box\.TopPx, widthPx, heightPx, topmost: true\)/);
  assert.match(mainWindow, /ResizeMode = ResizeMode\.NoResize;/);
  assert.match(mainWindow, /Topmost = true;/);
  // A maximized window stays the standard WPF maximize; the two states differ.
  assert.match(mainWindow, /WindowState = WindowState\.Maximized;/);
  assert.match(mainWindow, /private void SetMaximized\(bool enabled\)/);
  // A borderless WPF window would otherwise maximize over the taskbar.
  assert.match(mainWindow, /HwndSource\.FromHwnd\(new WindowInteropHelper\(this\)\.Handle\)\?\.AddHook\(OnWindowMessage\)/);
  assert.match(mainWindow, /msg == NativeMethods\.WmGetMinMaxInfo && _mode == "full" && !_fullscreen/);
  assert.match(mainWindow, /TryConstrainMaximizedToWorkArea\(IntPtr hWnd, IntPtr lParam\)/);
  assert.match(mainWindow, /minMax\.MaxPosition\.X = info\.Work\.Left - info\.Monitor\.Left;/);
  assert.match(mainWindow, /minMax\.MaxSize\.Y = info\.Work\.Bottom - info\.Work\.Top;/);
  assert.match(presentation, /public static WindowPlacement FullscreenBox\(MonitorWorkArea monitorBounds\)/);
  assert.match(presentation, /public static WindowPlacement MaximizedBox\(MonitorWorkArea workArea\)/);
  assert.match(presentation, /monitorBounds\.Height \/ scale/);
});

test('leaving fullscreen restores maximized or the exact windowed box', () => {
  assert.match(mainWindow, /private WindowPresentation _fullscreenRestore = WindowPresentation\.Normal;/);
  assert.match(mainWindow, /_fullscreenRestore = WindowState == WindowState\.Maximized\s*\?\s*WindowPresentation\.Maximized\s*:\s*WindowPresentation\.Normal;/);
  assert.match(mainWindow, /_fullscreenRestorePlacement = CaptureFullPlacement\(\);/);
  // The windowed box is applied first even for a maximized target, so Windows
  // derives the future restore-down box from the user's original geometry.
  assert.match(mainWindow, /WindowState = WindowState\.Normal;\s*ApplyPlacement\(restored\.Placement\);\s*if \(restore == WindowPresentation\.Maximized\) WindowState = WindowState\.Maximized;/);
  assert.match(mainWindow, /WindowPresentationPlanner\.Restore\(/);
  // A fullscreen box is never written into the dock position.
  assert.match(mainWindow, /if \(_mode == "full" && !_fullscreen && WindowState == WindowState\.Normal\)/);
});

test('fullscreen and maximized drop the rounded window region', () => {
  // Core decides the shape (it is pure and testable off Windows); a square
  // surface clears the region instead of applying a rounded one.
  assert.match(windowSurface, /if \(fullscreen \|\| maximized \|\| string\.Equals\(mode, "full", StringComparison\.Ordinal\)\)\s*return WindowRegionPlan\.SquareSurface;/);
  assert.match(mainWindow, /if \(plan\.Square\)\s*\{\s*NativeMethods\.SetWindowRgn\(handle, IntPtr\.Zero, true\);/);
  assert.doesNotMatch(mainWindow, /if \(_fullscreen \|\| WindowState == WindowState\.Maximized \|\| _mode == "full"\)/);
});

test('Escape and F11 leave fullscreen from the keyboard', () => {
  assert.match(appJs, /if \(event\.key === 'F11'\)\s*\{[\s\S]*?bridge\.fullscreen\(!this\._fullscreen\)/);
  assert.match(appJs, /if \(event\.key === 'Escape'\)\s*\{[\s\S]*?if \(this\._fullscreen\)\s*\{[\s\S]*?bridge\.fullscreen\(false\);/);
  assert.match(appJs, /if \(this\._fullscreen\)\s*\{\s*event\.preventDefault\(\);\s*bridge\.fullscreen\(false\);\s*return;\s*\}/);
});

test('the full desktop window is in the taskbar and Alt+Tab; the tray surfaces are not', () => {
  assert.match(mainWindow, /ShowInTaskbar = next == "full";/);
  assert.match(mainWindow, /ShowInTaskbar = true;/);
});

test('window dragging stays independent from the Floating Island gesture', () => {
  const dragCase = mainWindow.match(/case "drag":([\s\S]*?)break;/)?.[1] ?? '';
  assert.match(dragCase, /if \(_mode == "dock"\) CompleteDockDrag\(\);/);
  assert.match(dragCase, /else CompleteWindowDrag\(\);/);
  assert.match(mainWindow, /private void CompleteWindowDrag\(\)[\s\S]*?if \(_mode != "full" \|\| _fullscreen \|\| !IsLoaded\) return;/);
  assert.match(mainWindow, /private void CompleteWindowDrag\(\)[\s\S]*?CaptureFullPlacement\(\);[\s\S]*?SaveFullPlacement\(\);/);
  assert.match(mainWindow, /private bool TryNativeDrag\(\)[\s\S]*?if \(_fullscreen\)[\s\S]*?return false;/);
});

test('display, DPI and monitor changes re-place the fullscreen and full windows', () => {
  assert.match(mainWindow, /if \(_fullscreen\)\s*\{[\s\S]*?ApplyFullscreenBounds\(\);[\s\S]*?return;/);
  assert.match(mainWindow, /if \(_mode == "full"\)\s*\{[\s\S]*?SetMode\("full", force: true(?:, activate: false, animate: false)?\);/);
  assert.match(mainWindow, /if \(_mode != "full" \|\| _fullscreen \|\| !IsLoaded \|\| _nativeDragActive\) return;/);
});

test('the window state reaches the page and paints the controls', () => {
  assert.match(mainWindow, /window\.ShavinHost && window\.ShavinHost\.windowStateChanged\(/);
  assert.match(mainWindow, /hostModeChanged\('\{_mode\}'\);[\s\S]*?NotifyWindowState\(\);/);
  assert.match(mainWindow, /fullscreen = _fullscreen,\s*maximized = WindowState == WindowState\.Maximized,\s*minimized = WindowState == WindowState\.Minimized/);
  assert.match(appJs, /} else if \(type === 'window-state'\) \{[\s\S]*?const previous = this\._mode;\s*this\.applyWindowState\(payload\);\s*if \(this\._mode !== previous\) this\.paintActiveSurface\(\);\s*this\.endSurfaceSwitch\(payload\?\.mode\);/);
  assert.match(appJs, /document\.body\.dataset\.fullscreen = this\._fullscreen \? 'true' : 'false';/);
  assert.match(appJs, /set\('fullFullscreen', this\._fullscreen \? 'exitFullscreen' : 'enterFullscreen', this\._fullscreen,\s*this\._fullscreen \? 'exit-fullscreen' : 'fullscreen'\);/);
  assert.match(appJs, /set\('fullMaximize', this\._maximized \? 'restoreWindow' : 'maximize', this\._maximized,\s*this\._maximized \? 'restore' : 'maximize'\);/);
  assert.match(appJs, /maximize\.disabled = this\._fullscreen;/);
  assert.match(mainWindow, /if \(_fullscreen\)[\s\S]*?WindowState == WindowState\.Maximized[\s\S]*?WindowState = WindowState\.Normal;/);
  assert.equal((i18nJs.match(/enterFullscreen:/g) || []).length, 2, 'the key must exist in fa and en');
  assert.equal((i18nJs.match(/exitFullscreen:/g) || []).length, 2);
  assert.equal((i18nJs.match(/restoreWindow:/g) || []).length, 2);
  assert.equal((i18nJs.match(/minimize:/g) || []).length, 2);
});

test('the fullscreen surface is opaque and the inert Electron drag CSS is gone', () => {
  assert.match(styleCss, /body\[data-fullscreen="true"\] \.full\{background:var\(--bg\);backdrop-filter:none;/);
  assert.doesNotMatch(styleCss, /app-region/);
  assert.match(styleCss, /\.drag-zone\{cursor:move;user-select:none;touch-action:none\}/);
});
