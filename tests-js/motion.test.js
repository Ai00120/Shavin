// UI-08: motion, transitions and the dock surface residue.
//
// The residue is a native composition problem (one WPF window changes box
// between the dock and the popup), so the native part is a source contract
// checked here plus the pure Core geometry tests. The page part (one transparent
// hop, short view motion, the reduced-motion/high-contrast opt-outs) is
// exercised by tests-js/browser/motion.mjs in Chromium. Real WPF/WebView2
// rendering is still NOT RUN.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const styleCss = read('src/ShavinCalendar.App/Web/style.css');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const windowEffects = read('src/ShavinCalendar.App/WindowEffects.cs');
const windowSurface = read('src/ShavinCalendar.Core/WindowSurface.cs');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');
const themeMotionTest = read('tests-js/theme-motion.test.js');

const surfaceSwitch = () => appJs.match(/beginSurfaceSwitch\(target\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
const setMode = () => mainWindow.match(/private void SetMode\([\s\S]*?private void RestoreFromMinimized/)?.[0] ?? '';

test('every interaction motion is short, token-based and restrained', () => {
  assert.match(styleCss, /--motion-fast:110ms;/);
  assert.match(styleCss, /--motion-base:150ms;/);
  assert.match(styleCss, /--motion-ease:cubic-bezier\(\.2,\.7,\.3,1\);/);
  assert.match(styleCss, /--motion-nudge:2px;/);
  // A spring or an overshooting easing curve would read as bounce, not polish.
  assert.doesNotMatch(styleCss, /--motion-[a-z]+:[^;]*(spring|linear\(|steps\()/);
  // The shared interaction list reads the tokens instead of local literals.
  assert.match(styleCss, /\.text-btn\{transition:background-color var\(--motion-base\),color var\(--motion-base\),border-color var\(--motion-base\),transform var\(--motion-fast\),filter var\(--motion-fast\),box-shadow var\(--motion-base\)\}/);
  assert.match(styleCss, /\.modal-backdrop\{animation:scrim-enter var\(--motion-fast\) ease-out both\}/);
  assert.match(themeMotionTest, /THEME_SWITCH_MS|theme-switch/i);
});

test('the dock capsule never moves: hover and press change paint only', () => {
  const capsule = styleCss.match(/^\.dock-orb\{[^}]*\}/m)?.[0] ?? '';
  // Only paint properties animate. A transform here would move the island
  // under the pointer, so its painted surface and the native hit-test
  // rectangle would no longer agree and the hover could flap.
  assert.doesNotMatch(capsule, /transition:[^;]*transform/);
  assert.match(capsule, /transition:box-shadow var\(--motion-base\) var\(--motion-ease\),background var\(--motion-base\) var\(--motion-ease\)/);
  assert.match(capsule, /border-radius:calc\(var\(--dock-h\)\/2\)/, 'the motion work never restores the square orb');
  // Hover and press warm the ring and deepen the shadow; neither translates
  // nor scales the capsule. Every rule that targets the orb is checked, so a
  // state rule cannot sneak a transform back in.
  assert.match(styleCss, /\.dock-orb:hover,\.dock-orb:active\{[^}]*box-shadow:/);
  const orbRules = [...styleCss.matchAll(/(?:^|})\s*([^{}]*\.dock-orb[^{}]*)\{([^}]*)\}/g)];
  assert.ok(orbRules.length > 0, 'the dock orb rules are present');
  for (const [, selector, body] of orbRules) {
    // `transform:none` is the reduced-motion/high-contrast opt-out, which is
    // welcome; any other value would move the island.
    assert.doesNotMatch(body, /transform:(?!none\b)/, `the orb rule "${selector.trim()}" must not transform`);
    assert.doesNotMatch(body, /scale\(/, `the orb rule "${selector.trim()}" must not scale`);
  }
  assert.doesNotMatch(styleCss, /[^-]translateY\(-var\(/);
  assert.match(styleCss, /\.primary-btn:active:not\(:disabled\)[^{]*\{transform:scale\(\.98\)/);
  // The previous 3.5 % lift and 3 % press were the exaggerated values.
  assert.doesNotMatch(styleCss, /:active[^{]*\{transform:scale\(\.9[0-6]\)/);
});

test('a view change gets one short paint-only entrance', () => {
  assert.match(styleCss, /@keyframes view-enter\{from\{opacity:0;transform:translateY\(3px\)\}to\{opacity:1;transform:none\}\}/);
  assert.match(styleCss, /\.calendar-stage\.view-enter,\.day-panel\.view-enter\{animation:view-enter 140ms ease-out both\}/);
  const setView = appJs.match(/setView\(mode\) \{[\s\S]*?\n  \}/)?.[0] ?? '';
  assert.match(setView, /const changed = this\.viewMode !== mode;/);
  assert.match(setView, /if \(changed\) this\.beginViewTransition\(\);/);
  assert.match(appJs, /viewMotionAnimated\(\) \{[\s\S]*?prefers-reduced-motion: reduce[\s\S]*?\}/);
  assert.match(appJs, /beginViewTransition\(\) \{[\s\S]*?if \(!this\.viewMotionAnimated\(\)\) return false;/);
});

test('reduced motion and high contrast cancel motion without hiding content', () => {
  const reduced = styleCss.match(/@media \(prefers-reduced-motion:reduce\)\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(reduced, /\*\{transition:none!important;animation:none!important;scroll-behavior:auto!important\}/);
  assert.match(reduced, /\.view-enter|animation:none!important/);
  // High contrast gets the same opt-out; the guard is opacity only, so nothing
  // becomes unreachable and a system-colour ring still paints.
  assert.match(styleCss, /body\[data-theme="high-contrast"\][^{]*\{[^}]*transition:none!important;animation:none!important/);
  assert.match(styleCss, /body\.surface-switching #app\{opacity:0!important\}/);
  assert.doesNotMatch(styleCss, /body\.surface-switching #app\{[^}]*(display|visibility):none/);
});

test('the page keeps the previous surface transparent until the host resizes', () => {
  const begin = surfaceSwitch();
  assert.match(begin, /if \(!bridge\.isHost \|\| this\._mode === target\) return false;/);
  assert.match(begin, /document\.body\.classList\.add\('surface-switching'\)/);
  assert.match(begin, /SURFACE_SWITCH_TIMEOUT_MS/);
  assert.match(appJs, /const SURFACE_SWITCH_TIMEOUT_MS = 400;/);
  assert.match(appJs, /endSurfaceSwitch\(mode, \{ timedOut = false \} = \{\}\) \{[\s\S]*?classList\.remove\('surface-switching'\)/);
  // The bound is a failure detector, not a normal transition: it releases a
  // hover opening guard that the host never confirmed.
  assert.match(appJs, /timedOut && this\._surfaceSwitchTarget === 'popup' && this\._hoverOpening/);
  // A host confirmation is its own event, so the page can tell its request
  // from the box actually being ready.
  assert.match(bridgeJs, /hostModeChanged\(mode\) \{[\s\S]*?notifyListeners\('host-mode', mode\);/);
  assert.match(appJs, /type === 'host-mode'[\s\S]*?this\.render\(payload\);[\s\S]*?this\.endSurfaceSwitch\(payload\);/);
  assert.match(appJs, /type === 'window-state'[\s\S]*?this\.endSurfaceSwitch\(payload\?\.mode\);/);
  // A stale confirmation for another target must not reveal this one.
  assert.match(appJs, /if \(mode && mode !== this\._surfaceSwitchTarget\) return false;/);
});

test('every surface entry and exit goes through the guarded helpers', () => {
  assert.match(appJs, /openPopup\(\{ source = 'user', activate = true \} = \{\}\) \{[\s\S]*?this\.beginSurfaceSwitch\('popup'\);[\s\S]*?bridge\.mode\('popup'/);
  assert.match(appJs, /openFull\(\) \{[\s\S]*?this\.beginSurfaceSwitch\('full'\);[\s\S]*?bridge\.mode\('full'\)/);
  // The dock is painted first, so the popup/full tree is never shown in the
  // dock-sized box while the host closes.
  assert.match(appJs, /closeToDock\(\) \{[\s\S]*?this\.beginSurfaceSwitch\('dock'\);[\s\S]*?this\.applyMode\('dock'\);[\s\S]*?bridge\.close\(\);/);
  assert.match(appJs, /dismissPopup\(\) \{[\s\S]*?this\.closeToDock\(\);/);
  assert.match(appJs, /closePopupFromHover\(\) \{[\s\S]*?this\.closeToDock\(\);/);
  const wiring = appJs.slice(appJs.lastIndexOf('  bindEvents()'));
  assert.match(wiring, /click\('popupFull', \(\) => this\.openFull\(\)\);/);
  assert.match(wiring, /click\('fullClose', \(\) => this\.closeToDock\(\)\);/);
  assert.doesNotMatch(wiring, /bridge\.mode\('full'\)|bridge\.close\(\)/);
  // The three requests live in the helpers, so a new surface path cannot skip
  // the guard by calling the bridge directly.
  assert.deepEqual(appJs.match(/bridge\.(?:mode|close)\(/g), ['bridge.mode(', 'bridge.mode(', 'bridge.close(']);
  assert.match(appJs, /openPopup\(\{ source = 'user', activate = true \} = \{\}\) \{/);
});

test('the native shell retires the old shape and blur before it resizes', () => {
  const mode = setMode();
  assert.match(mode, /var surfaceSwitch = !string\.Equals\(previousMode, next, StringComparison\.Ordinal\);/);
  assert.match(mode, /if \(surfaceSwitch\)[\s\S]*?WindowEffects\.SuspendBackdrop\(this\);[\s\S]*?_backdropSuspended = true;[\s\S]*?ClearWindowRegion\(\);[\s\S]*?ApplyPlacement\(placement\);/);
  assert.match(mainWindow, /private void ApplyWindowRegion\(\)[\s\S]*?var plan = WindowSurface\.Plan\([\s\S]*?RefreshCompositionSurface\(handle, plan\);/);
  assert.match(mainWindow, /if \(plan\.Square\)\s*\{\s*NativeMethods\.SetWindowRgn\(handle, IntPtr\.Zero, true\);/);
  assert.match(mainWindow, /private void RefreshCompositionSurface\(IntPtr handle, WindowRegionPlan plan\)[\s\S]*?WindowEffects\.RefreshSurface\(this, _themeDark, OpaqueSurface\);[\s\S]*?NativeMethods\.ForceFrameRefresh\(handle\);[\s\S]*?NativeMethods\.DwmFlushComposition\(\);/);
  // A same-shape resize must not pay for a recomposition.
  assert.match(mainWindow, /if \(!changed\) return;/);
  assert.match(mainWindow, /SwpNoMove \| SwpNoSize \| SwpNoZOrder \| SwpNoActivate \| SwpFrameChanged/);
  // No permanent overlay, no topmost raise and no arbitrary delay were added:
  // the window is never raised above another application, and the entrance
  // fade stays inside the 200 ms interaction budget.
  assert.match(mode, /Topmost = next != "full";/);
  assert.doesNotMatch(mode, /Topmost\s*=\s*true/);
  assert.match(mainWindow, /new DoubleAnimation\(0, EffectiveOpacity, TimeSpan\.FromMilliseconds\(130\)\)/);
  assert.doesNotMatch(mode, /Task\.Delay|Thread\.Sleep/);
});

test('the composition effect drops the blur for an opaque surface', () => {
  assert.match(windowEffects, /public static void Apply\(Window window, bool dark, bool opaque = false\)/);
  assert.match(windowEffects, /if \(opaque\) SetAccent\(handle, AccentDisabled, dark\);/);
  assert.match(windowEffects, /public static void SuspendBackdrop\(Window window\)/);
  assert.match(windowEffects, /public static void RefreshSurface\(Window window, bool dark, bool opaque\)/);
  assert.match(windowEffects, /private const int AccentDisabled = 0;/);
  // The system backdrop is DWM-drawn, so the accent opt-out alone would still
  // paint acrylic on Windows 11; a solid surface must ask for no backdrop.
  assert.match(windowEffects, /private const int DwmsbtNone = 1;/);
  assert.match(windowEffects, /var backdrop = opaque \? DwmsbtNone : DwmsbtTransientWindow;/);
  assert.match(windowEffects, /public static void SuspendBackdrop[\s\S]*?var backdrop = DwmsbtNone;[\s\S]*?SetAccent\(handle, AccentDisabled, dark: true\);/);
  // High contrast is the one opaque policy the page and the host share.
  assert.match(mainWindow, /private bool OpaqueSurface[\s\S]*?_highContrast[\s\S]*?SystemParameters\.HighContrast/);
});

test('the native entrance fade follows reduced motion and high contrast', () => {
  assert.match(mainWindow, /private void AnimateIn\(string mode\)[\s\S]*?if \(mode == "dock" \|\| AnimationsReduced\)[\s\S]*?BeginAnimation\(OpacityProperty, null\);[\s\S]*?Opacity = EffectiveOpacity;/);
  assert.match(mainWindow, /private bool AnimationsReduced[\s\S]*?_reducedMotion[\s\S]*?SystemParameters\.HighContrast \|\| !SystemParameters\.ClientAreaAnimation/);
  assert.match(mainWindow, /case "motion":[\s\S]*?_reducedMotion = GetBool\(message\.Root, "reduced"\);/);
  assert.match(validator, /"motion"/);
  assert.match(bridgeJs, /motion\(reduced\) \{[\s\S]*?action: 'motion', reduced: Boolean\(reduced\)/);
  assert.match(appJs, /syncMotionToHost\(theme = this\.prefs\.theme \|\| 'dark'\) \{[\s\S]*?bridge\.motion\(Boolean\(this\.prefs\.reducedMotion\) \|\| osReduced \|\| theme === 'high-contrast'\);/);
  assert.match(appJs, /prefers-reduced-motion: reduce[\s\S]*?motionQuery\.addEventListener\('change', \(\) => this\.syncMotionToHost\(\)\)/);
});

test('the window shape is owned by the pure Core planner', () => {
  assert.match(windowSurface, /public static WindowRegionPlan Plan\(/);
  assert.match(windowSurface, /return WindowRegionPlan\.SquareSurface;/);
  // The dock radius is the approved capsule pill (the window height), so no
  // fraction-of-a-square constant may come back with the motion work.
  assert.doesNotMatch(windowSurface, /DockCornerRadiusFactor/);
  assert.match(windowSurface, /\? heightPx\s*:/);
  assert.match(windowSurface, /public const int PopupCornerRadiusDip = 44;/);
  assert.doesNotMatch(windowSurface, /RepaintArea|DeviceRect/);
  assert.match(windowSurface, /public string Signature => Square \? "square" : \$"\{WidthPx\}x\{HeightPx\}:\{RadiusPx\}";/);
});
