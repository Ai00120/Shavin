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
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const styleCss = read('src/ShavinCalendar.App/Web/style.css');

test('a minimized window is restored before a surface request can return early', () => {
  const setMode = mainWindow.match(/private void SetMode\([\s\S]*?private void RestoreFromMinimized/)?.[0] ?? '';
  assert.match(setMode, /var next = mode is "dock" or "popup" or "full" \? mode : "dock";[\s\S]*?RestoreFromMinimized\(\);\s*if \(!force && _mode == next && IsVisible\) return;/);
  assert.match(mainWindow, /private void RestoreFromMinimized\(\)[\s\S]*?WindowState != WindowState\.Minimized\) return;[\s\S]*?_settingWindowState = true;[\s\S]*?WindowState = WindowState\.Normal;/);
  // The fullscreen branch is reached after the restore, so the tray and a
  // second launch bring a minimized fullscreen window back.
  assert.match(setMode, /if \(next == "full" && _fullscreen\)\s*\{\s*ApplyFullscreenBounds\(\);/);
});

test('fullscreen bounds are not derived from the off-screen minimized rectangle', () => {
  assert.match(mainWindow, /private void ApplyFullscreenBounds\(\)\s*\{[\s\S]*?if \(WindowState == WindowState\.Minimized\) return;[\s\S]*?GetFullscreenMonitorBounds\(\);/);
});

test('a native maximize of a dock or popup is reverted to the fixed surface', () => {
  assert.match(mainWindow, /else if \(_mode != "full" && WindowState == WindowState\.Maximized\)\s*\{[\s\S]*?WindowState = WindowState\.Normal;/);
});

test('a DPI change re-places an open popup without activating it', () => {
  const dpi = mainWindow.match(/private void OnDpiChanged\(\)[\s\S]*?private void OnDeactivated/)?.[0] ?? '';
  assert.match(dpi, /if \(_mode == "popup"\)\s*\{[\s\S]*?SetMode\("popup", force: true, activate: false\);/);
  assert.match(dpi, /if \(_mode != "popup" \|\| !IsLoaded \|\| _nativeDragActive\) return;/);
  assert.match(dpi, /if \(_mode != "dock" \|\| !IsLoaded \|\| _nativeDragActive\) return;\s*ApplyDockPlacement\(\);\s*UpdateLayout\(\);\s*ApplyWindowRegion\(\);/);
});

test('a live resize of a full or fullscreen window does not reapply a window region', () => {
  assert.match(mainWindow, /private void OnSizeChanged\(object sender, SizeChangedEventArgs e\)\s*\{[\s\S]*?if \(_fullscreen \|\| _mode == "full"\) return;[\s\S]*?ApplyWindowRegion\(\);/);
});

test('the popup region radius follows the monitor scale', () => {
  assert.match(mainWindow, /: \(int\)Math\.Max\(1, Math\.Round\(44 \* dpi\.DpiScaleX\)\);/);
});

test('the closing path stops both debounced placement timers', () => {
  const closed = mainWindow.match(/private void OnClosed\([\s\S]*?private void SetupTray/)?.[0] ?? '';
  assert.match(closed, /_dockSaveTimer\?\.Stop\(\);\s*_fullSaveTimer\?\.Stop\(\);/);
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
