// Appearance contract (P7-01): accent, font, text size, density, popup size and
// window opacity are validated preferences, the accent keeps a contrast floor,
// high contrast owns its own accent, and the CSS token layer the UI drives is
// the same one the host mirrors for the native window sizes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultPreferences, normalizePreferences, describePreferenceIssues,
  createDefaultData, serializeData, parseDataJson, upgradeData, resetPreferences, SCHEMA_VERSION
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  ACCENT_THEME, ACCENT_CONTRAST_MIN, ACCENT_VARIABLES, LEGACY_ACCENT_DEFAULT,
  THEME_ACCENTS, THEME_BACKGROUNDS, THEME_IDS, THEME_LABEL_KEYS, LIGHT_THEME_IDS, THEME_DEFAULT,
  isLightTheme, isKnownTheme, FONT_FAMILY_DEFAULT, TEXT_SIZES, TEXT_SIZE_DEFAULT,
  DENSITIES, DENSITY_DEFAULT, POPUP_SIZES, POPUP_SIZE_DEFAULT,
  WINDOW_OPACITY_MIN_PERCENT, WINDOW_OPACITY_MAX_PERCENT, WINDOW_OPACITY_DEFAULT_PERCENT,
  normalizeAccentPreference, normalizeFontFamily, normalizeTextSize, normalizeDensity,
  normalizePopupSize, normalizeWindowOpacity, contrastRatio, relativeLuminance,
  resolveAccent, appearanceCssVariables
} from '../src/ShavinCalendar.App/Web/js/core/appearance.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const css = read('src/ShavinCalendar.App/Web/style.css');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const settingsJs = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');

const THEMES = ['dark', 'light', 'high-contrast', 'obsidian', 'midnight', 'nordic'];

test('every appearance key has its documented default', () => {
  const defaults = defaultPreferences();
  assert.equal(defaults.accent, ACCENT_THEME, 'the theme accent is the default');
  assert.equal(defaults.fontFamily, 'auto');
  assert.equal(defaults.textSize, 'medium');
  assert.equal(defaults.density, 'comfortable');
  assert.equal(defaults.popupSize, 'medium');
  assert.equal(defaults.windowOpacity, 100);
  // The shipped defaults are the values the CSS and the native host ship with.
  assert.equal(FONT_FAMILY_DEFAULT, 'auto');
  assert.equal(TEXT_SIZE_DEFAULT, 'medium');
  assert.equal(DENSITY_DEFAULT, 'comfortable');
  assert.equal(POPUP_SIZE_DEFAULT, 'medium');
  assert.equal(WINDOW_OPACITY_DEFAULT_PERCENT, 100);
  assert.equal(TEXT_SIZES[TEXT_SIZE_DEFAULT], 1, 'medium text is the untouched scale');
  assert.equal(DENSITIES[DENSITY_DEFAULT], 1, 'comfortable density is the untouched spacing');
});

test('a valid appearance value is kept and an unusable one falls back per key', () => {
  const valid = normalizePreferences({
    accent: '#A1B2C3', fontFamily: 'tahoma', textSize: 'large',
    density: 'compact', popupSize: 'small', windowOpacity: 75
  });
  assert.equal(valid.accent, '#a1b2c3', 'a stored accent is normalised to lower case');
  assert.equal(valid.fontFamily, 'tahoma');
  assert.equal(valid.textSize, 'large');
  assert.equal(valid.density, 'compact');
  assert.equal(valid.popupSize, 'small');
  assert.equal(valid.windowOpacity, 75);

  const defaults = defaultPreferences();
  const damaged = normalizePreferences({
    accent: 'blue', fontFamily: 'comic', textSize: 'huge',
    density: 'ultra', popupSize: 'giant', windowOpacity: 12,
    theme: 'light', weekNumbers: true
  });
  assert.equal(damaged.accent, defaults.accent);
  assert.equal(damaged.fontFamily, defaults.fontFamily);
  assert.equal(damaged.textSize, defaults.textSize);
  assert.equal(damaged.density, defaults.density);
  assert.equal(damaged.popupSize, defaults.popupSize);
  assert.equal(damaged.windowOpacity, defaults.windowOpacity);
  // One damaged key must not reset its neighbours.
  assert.equal(damaged.theme, 'light');
  assert.equal(damaged.weekNumbers, true);

  const issues = describePreferenceIssues({
    accent: 'blue', fontFamily: 'comic', textSize: 'huge',
    density: 'ultra', popupSize: 'giant', windowOpacity: 12
  });
  assert.deepEqual(issues.invalid, ['accent', 'density', 'fontFamily', 'popupSize', 'textSize', 'windowOpacity']);
  assert.equal(JSON.stringify(issues).includes('comic'), false, 'diagnostics carry key names only');
});

test('the per-key validators refuse every value outside the documented range', () => {
  assert.equal(normalizeAccentPreference('#123456'), '#123456');
  assert.equal(normalizeAccentPreference(''), ACCENT_THEME);
  assert.equal(normalizeAccentPreference('#12345'), undefined);
  assert.equal(normalizeAccentPreference('red'), undefined);
  assert.equal(normalizeAccentPreference(42), undefined);
  assert.equal(normalizeAccentPreference(LEGACY_ACCENT_DEFAULT), ACCENT_THEME,
    'the accent shipped before the control existed still means "theme"');

  for (const font of ['auto', 'vazirmatn', 'segoe', 'tahoma']) assert.equal(normalizeFontFamily(font), font);
  assert.equal(normalizeFontFamily('Arial'), undefined);
  assert.equal(normalizeFontFamily(null), undefined);

  for (const size of ['small', 'medium', 'large']) assert.equal(normalizeTextSize(size), size);
  assert.equal(normalizeTextSize('xlarge'), undefined);

  for (const density of ['comfortable', 'compact']) assert.equal(normalizeDensity(density), density);
  assert.equal(normalizeDensity('roomy'), undefined);

  for (const size of ['small', 'medium', 'large']) assert.equal(normalizePopupSize(size), size);
  assert.equal(normalizePopupSize(400), undefined);

  assert.equal(normalizeWindowOpacity(WINDOW_OPACITY_MIN_PERCENT), 60);
  assert.equal(normalizeWindowOpacity(WINDOW_OPACITY_MAX_PERCENT), 100);
  assert.equal(normalizeWindowOpacity(WINDOW_OPACITY_MIN_PERCENT - 1), undefined);
  assert.equal(normalizeWindowOpacity(WINDOW_OPACITY_MAX_PERCENT + 1), undefined);
  assert.equal(normalizeWindowOpacity(85.5), undefined);
  assert.equal(normalizeWindowOpacity('80'), undefined);
});

test('the appearance keys survive a save and reload round-trip', () => {
  const data = createDefaultData();
  Object.assign(data.preferences, {
    accent: '#ff8800', fontFamily: 'segoe', textSize: 'small',
    density: 'compact', popupSize: 'large', windowOpacity: 70
  });
  const restored = upgradeData(parseDataJson(serializeData(data)));
  assert.equal(restored.preferences.accent, '#ff8800');
  assert.equal(restored.preferences.fontFamily, 'segoe');
  assert.equal(restored.preferences.textSize, 'small');
  assert.equal(restored.preferences.density, 'compact');
  assert.equal(restored.preferences.popupSize, 'large');
  assert.equal(restored.preferences.windowOpacity, 70);
  assert.equal(restored.schemaVersion, SCHEMA_VERSION, 'the appearance keys stayed additive, so only the current contract is claimed');
  assert.equal(restored.meta.readOnlyReason, undefined);
});

test('resetting settings restores the appearance defaults', () => {
  const current = normalizePreferences({
    accent: '#ff8800', fontFamily: 'tahoma', textSize: 'large',
    density: 'compact', popupSize: 'small', windowOpacity: 70, uiLocale: 'en'
  });
  const reset = resetPreferences(current);
  assert.equal(reset.accent, ACCENT_THEME);
  assert.equal(reset.fontFamily, FONT_FAMILY_DEFAULT);
  assert.equal(reset.textSize, TEXT_SIZE_DEFAULT);
  assert.equal(reset.density, DENSITY_DEFAULT);
  assert.equal(reset.popupSize, POPUP_SIZE_DEFAULT);
  assert.equal(reset.windowOpacity, WINDOW_OPACITY_DEFAULT_PERCENT);
  assert.equal(reset.uiLocale, 'en', 'the language is kept, as before');
});

test('contrast maths matches the WCAG reference points', () => {
  assert.equal(relativeLuminance('#000000'), 0);
  assert.equal(relativeLuminance('#ffffff'), 1);
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(contrastRatio('#ffffff', '#ffffff'), 1);
  assert.ok(Math.abs(contrastRatio('#777777', '#ffffff') - 4.478) < 0.01);
});

test('the shipped theme accents are readable on their own background', () => {
  for (const theme of THEMES) {
    const resolved = resolveAccent(ACCENT_THEME, theme);
    assert.equal(resolved.source, theme === 'high-contrast' ? 'theme' : 'theme');
    assert.equal(resolved.accent, THEME_ACCENTS[theme]);
    assert.equal(resolved.background, THEME_BACKGROUNDS[theme]);
    assert.ok(resolved.contrast >= 3, `${theme}: the curated accent is not washed out (${resolved.contrast.toFixed(2)})`);
  }
  // The light theme accent is the weakest of the three and is still documented
  // as the curated baseline rather than being silently adjusted.
  assert.ok(contrastRatio(THEME_ACCENTS.light, THEME_BACKGROUNDS.light) >= 4);
});

test('a user accent that already passes the floor is used unchanged', () => {
  const resolved = resolveAccent('#8ec5ff', 'dark');
  assert.equal(resolved.source, 'user');
  assert.equal(resolved.accent, '#8ec5ff');
  assert.ok(resolved.contrast >= ACCENT_CONTRAST_MIN);
  assert.equal(resolved.adjustedFrom, null);
});

test('an unreadable accent is adjusted until it meets the contrast floor', () => {
  for (const [theme, accent] of [['dark', '#000080'], ['dark', '#3a3a3a'], ['light', '#fff9c4'], ['light', '#c0d8ff']]) {
    const resolved = resolveAccent(accent, theme);
    assert.equal(resolved.source, 'adjusted', `${theme}/${accent}: the accent must be adjusted`);
    assert.equal(resolved.adjustedFrom, accent, 'the original colour is kept for the settings hint');
    assert.ok(resolved.contrast >= ACCENT_CONTRAST_MIN,
      `${theme}/${accent}: ${resolved.contrast.toFixed(2)} is below the ${ACCENT_CONTRAST_MIN} floor`);
    assert.notEqual(resolved.accent, accent);
  }
});

test('the adjustment budget is bounded and falls back to the theme accent', () => {
  const resolved = resolveAccent('#000080', 'dark', { stepsMax: 1 });
  assert.equal(resolved.source, 'theme-fallback');
  assert.equal(resolved.accent, THEME_ACCENTS.dark);
  assert.equal(resolved.adjustedFrom, '#000080');
});

test('high contrast owns the accent, so a user colour cannot undercut it', () => {
  const resolved = resolveAccent('#ff0000', 'high-contrast');
  assert.equal(resolved.source, 'theme');
  assert.equal(resolved.accent, THEME_ACCENTS['high-contrast']);
  assert.equal(appearanceCssVariables(resolved), null, 'the theme stylesheet keeps its own accent');
});

test('the CSS variables of a user accent are complete and readable', () => {
  const resolved = resolveAccent('#8ec5ff', 'dark');
  const variables = appearanceCssVariables(resolved);
  assert.deepEqual(Object.keys(variables).sort(), [...ACCENT_VARIABLES].sort());
  assert.equal(variables['--accent'], '#8ec5ff');
  assert.match(variables['--accent-2'], /^#[0-9a-f]{6}$/);
  assert.match(variables['--accent-soft'], /^rgba\(\d+,\d+,\d+,0?\.\d+\)$/);
  assert.match(variables['--focus'], /^0 0 0 3px rgba\(/);
  assert.ok(['#ffffff', '#000000'].includes(variables['--on-accent']));
  assert.ok(contrastRatio(variables['--on-accent'], variables['--accent']) >= ACCENT_CONTRAST_MIN,
    'text drawn on the accent stays readable');
  // The theme and high-contrast paths declare nothing, so the stylesheet wins.
  assert.equal(appearanceCssVariables(resolveAccent('', 'dark')), null);
  assert.equal(appearanceCssVariables(null), null);
});

test('every accent input resolves to a readable colour on every theme', () => {
  const samples = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080', '#ffd400', '#101820'];
  for (const theme of THEMES) {
    for (const accent of samples) {
      const resolved = resolveAccent(accent, theme);
      assert.ok(resolved.contrast >= ACCENT_CONTRAST_MIN || resolved.source === 'theme-fallback',
        `${theme}/${accent}: resolved contrast ${resolved.contrast.toFixed(2)}`);
      if (theme === 'high-contrast') assert.equal(resolved.accent, THEME_ACCENTS['high-contrast']);
    }
  }
  // An unknown theme name is not a crash: it is treated as the dark theme.
  assert.equal(resolveAccent('#8ec5ff', 'neon').theme, 'dark');
});

test('the size tables are the declaration the CSS and the host must match', () => {
  assert.deepEqual(Object.keys(TEXT_SIZES), ['small', 'medium', 'large']);
  assert.deepEqual(Object.keys(DENSITIES), ['comfortable', 'compact']);
  assert.deepEqual(Object.keys(POPUP_SIZES), ['small', 'medium', 'large']);
  assert.equal(TEXT_SIZES.medium, 1, 'medium text is the untouched scale');
  assert.equal(DENSITIES.comfortable, 1, 'comfortable density is the untouched spacing');
  assert.deepEqual(POPUP_SIZES.small, { width: 360, height: 600 });
  assert.deepEqual(POPUP_SIZES.medium, { width: 400, height: 650 });
  assert.deepEqual(POPUP_SIZES.large, { width: 460, height: 720 });

  const multiplier = (pattern, label) => {
    const match = css.match(pattern);
    assert.ok(match, `${label} must be declared in style.css`);
    return Number(match[1]);
  };
  assert.equal(multiplier(/:root\[data-text-size="small"\]\{--font-scale:([\d.]+)\}/, 'small text'), TEXT_SIZES.small);
  assert.equal(multiplier(/:root\[data-text-size="large"\]\{--font-scale:([\d.]+)\}/, 'large text'), TEXT_SIZES.large);
  assert.equal(multiplier(/:root\[data-density="compact"\]\{--density:([\d.]+)\}/, 'compact density'), DENSITIES.compact);
});

test('the native popup sizes are declared identically in the host', () => {
  const native = Object.fromEntries(
    [...mainWindow.matchAll(/PopupWidth(Small|Medium|Large)\s*=\s*(\d+);/g)].map((m) => [m[1].toLowerCase(), Number(m[2])])
  );
  const nativeHeights = Object.fromEntries(
    [...mainWindow.matchAll(/PopupHeight(Small|Medium|Large)\s*=\s*(\d+);/g)].map((m) => [m[1].toLowerCase(), Number(m[2])])
  );
  assert.deepEqual(Object.keys(native).sort(), Object.keys(POPUP_SIZES).sort());
  for (const [size, box] of Object.entries(POPUP_SIZES)) {
    assert.equal(native[size], box.width, `${size}: width is mirrored in MainWindow`);
    assert.equal(nativeHeights[size], box.height, `${size}: height is mirrored in MainWindow`);
  }
  assert.match(mainWindow, /private void ApplyPopupSize\(string\? size\)/);
  assert.match(mainWindow, /case "popupSize":/);
  assert.match(mainWindow, /private void ApplyWindowOpacity\(int\? percent\)/);
  assert.match(mainWindow, /case "opacity":/);
  // The window animation must fade to the persisted opacity, not always to 1;
  // an open modal holds the window at 1 so the dialog stays readable.
  // The effective opacity is the modal hold, the stored transparency and the
  // independent dock idle dim; the stored value itself is never rewritten.
  assert.match(mainWindow, /private double EffectiveOpacity => _overlayOpen\s*\? 1\s*:\s*\(_dockIdle\.Dimmed \? DockIdleDimming\.TargetOpacity\(_windowOpacity, _dockIdleOpacityPercent\) : _windowOpacity\);/);
  assert.match(mainWindow, /Opacity = EffectiveOpacity;/);
  assert.match(mainWindow, /new DoubleAnimation\(0, EffectiveOpacity,/);
});

test('the bridge posts the popup size and the opacity and the host allows them', () => {
  assert.match(bridgeJs, /popupSize\(size\) \{\s*document\.body\.dataset\.popupSize = size;\s*if \(HOST\) window\.chrome\.webview\.postMessage\(\{ protocol: 1, action: 'popupSize', size \}\);/);
  assert.match(bridgeJs, /opacity\(percent\) \{[\s\S]*?action: 'opacity', value/);
  const allowed = validator.match(/AllowedActions = new HashSet<string>[^;]*/s)?.[0] ?? '';
  assert.match(allowed, /"popupSize"/);
  assert.match(allowed, /"opacity"/);
  // The browser fallback still shows the transparency and clamps it.
  assert.match(bridgeJs, /Math\.min\(100, Math\.max\(60, Number\(percent\) \|\| 100\)\)/);
});

test('the app applies every appearance setting on load and on change', () => {
  assert.match(appJs, /applyAppearance\(theme\)/);
  assert.match(appJs, /resolveAccent\(this\.prefs\.accent, theme\)/);
  assert.match(appJs, /document\.body\.dataset\.accent = variables \? 'custom' : 'theme'/);
  assert.match(appJs, /document\.body\.dataset\.font = this\.prefs\.fontFamily/);
  assert.match(appJs, /document\.documentElement\.dataset\.textSize = this\.prefs\.textSize/);
  assert.match(appJs, /document\.documentElement\.dataset\.density = this\.prefs\.density/);
  assert.match(appJs, /bridge\.popupSize\(this\.prefs\.popupSize/);
  assert.match(appJs, /bridge\.opacity\(theme === 'high-contrast' \? 100 : this\.prefs\.windowOpacity\)/);
  // Per-setting reset restores exactly one documented key.
  assert.match(appJs, /resetPreference\(key\) \{[\s\S]*?if \(!Object\.hasOwn\(defaults, key\)\) return false;[\s\S]*?this\.updatePrefs\(\{ \[key\]: defaults\[key\] \}\)/);
  // The defaults in the document match what the app paints before any save.
  assert.match(indexHtml, /<html[^>]*data-text-size="medium"[^>]*data-density="comfortable"/);
  assert.match(indexHtml, /<body[^>]*data-accent="theme"[^>]*data-font="auto"/);
});

test('the settings surface exposes a control and a reset for every appearance key', () => {
  for (const key of ['accent', 'fontFamily', 'textSize', 'density', 'dockSize', 'popupSize', 'windowOpacity']) {
    assert.ok(settingsJs.includes(`resetButton('${key}'`), `the settings surface must reset ${key}`);
  }
  for (const id of ['accentColor', 'fontFamilySelect', 'textSizeControl', 'densityControl', 'popupSizeSelect', 'windowOpacitySelect']) {
    assert.ok(settingsJs.includes(`id: '${id}'`) || settingsJs.includes(`id: \`\${key}Control\``),
      `the settings surface must expose #${id}`);
  }
  assert.match(settingsJs, /dataset: \{ resetSetting: key \}/);
  assert.match(settingsJs, /state\.resetPreference\(key\)/);
  assert.match(settingsJs, /resolveAccent\(prefs\.accent, prefs\.theme\)/);
  assert.match(settingsJs, /appearanceHighContrast/);
  assert.match(settingsJs, /accentContrastAdjusted/);
});

test('the CSS token layer covers every font size and both multipliers', () => {
  const fontSizes = [...css.matchAll(/font-size:([^;}]+)/g)].map((match) => match[1].trim());
  assert.ok(fontSizes.length > 200, `expected the whole typography layer, found ${fontSizes.length}`);
  for (const value of fontSizes) {
    assert.match(value, /^var\(--fs-[\d-]+\)$|^var\(--dock-|^calc\(var\(--dock-/,
      `font-size:${value} must read a token so the text size applies`);
  }

  const tokens = new Map([...css.matchAll(/--fs-([\d-]+):calc\(([\d.]+)px \* var\(--font-scale\)\)/g)]
    .map((match) => [`--fs-${match[1]}`, Number(match[2])]));
  assert.ok(tokens.size >= 20, `expected the full scale, found ${tokens.size} tokens`);
  for (const value of fontSizes) {
    const name = value.match(/^var\((--fs-[\d-]+)\)$/)?.[1];
    if (name) assert.ok(tokens.has(name), `${name} is used but not declared`);
  }
  // The tokens are literal px times the multiplier, so medium text is the exact
  // size the app shipped with.
  assert.match(css, /--font-scale:1;/);
  assert.match(css, /:root\[data-text-size="small"\]\{--font-scale:\.9\}/);
  assert.match(css, /:root\[data-text-size="large"\]\{--font-scale:1\.15\}/);
  assert.match(css, /:root\[data-density="compact"\]\{--density:\.85\}/);
  assert.ok(css.includes('calc(8px * var(--density))'), 'density must drive real spacing');
  // The dock keeps its own scale (DCK-01) and is not rescaled by text size.
  assert.match(css, /\.dock\{--dock-w:140px;--dock-h:64px;--dock-clock:17px;/);
  assert.doesNotMatch(css, /--dock-clock:calc\(/);
});

test('the accent, font and density switches are declared in the stylesheet', () => {
  for (const font of ['vazirmatn', 'segoe', 'tahoma']) {
    assert.ok(css.includes(`body[data-font="${font}"]{--font:`), `the ${font} family must be declared`);
  }
  assert.match(css, /body\[dir="ltr"\]\[data-font="auto"\]\{font-family:'Segoe UI',Estedad,Vazirmatn,sans-serif\}/,
    'the automatic font keeps the shipped English behaviour');
  assert.match(css, /body\[data-accent="custom"\] \.primary-btn/,
    'a user accent must carry readable label text');
  // The dock island is a theme surface, so a user accent recolours its mark and
  // indicator instead of flooding the whole capsule with a gradient.
  assert.match(css, /\.dock-mark\{[^}]*color:var\(--accent\)/, 'the dock mark follows the accent');
  assert.doesNotMatch(css, /body\[data-accent="custom"\] \.dock-orb\{/,
    'a user accent never repaints the island surface');
});

test('every appearance label exists in both locales', () => {
  const keys = [
    'appearance', 'appearanceHint', 'accentThemeDefault', 'accentContrastAdjusted',
    'appearanceHighContrast', 'fontFamily', 'fontAuto', 'fontVazirmatn', 'textSizeHint',
    'densityHint', 'popupSize', 'windowOpacity', 'opacityPercent', 'opacityHint', 'resetSetting',
    'accent', 'density', 'fontSize', 'dockSize', 'small', 'medium', 'large', 'comfortable', 'compact',
    'themeEmberDusk', 'themeWarmPaper', 'themeHighContrast', 'themeObsidian', 'themeMidnight', 'themeNordic'
  ];
  for (const key of keys) {
    for (const locale of ['fa', 'en']) {
      const value = STRINGS[locale][key];
      assert.equal(typeof value, 'string', `${locale}.${key} must exist`);
      assert.ok(value.length > 0, `${locale}.${key} must not be empty`);
    }
  }
});

function blockTokens(selector) {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `style.css must declare ${selector}`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const tokens = {};
  for (const match of css.slice(open + 1, close).matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens[match[1]] = match[2].trim();
  return tokens;
}

test('the six theme identities are distinct, complete and readable', () => {
  assert.deepEqual([...THEME_IDS], ['dark', 'light', 'high-contrast', 'obsidian', 'midnight', 'nordic']);
  assert.equal(THEME_DEFAULT, 'dark');
  assert.deepEqual([...LIGHT_THEME_IDS], ['light', 'nordic']);
  assert.equal(isLightTheme('light'), true);
  assert.equal(isLightTheme('nordic'), true);
  assert.equal(isLightTheme('obsidian'), false);
  assert.equal(isLightTheme('midnight'), false);
  assert.equal(isKnownTheme('nordic'), true);
  assert.equal(isKnownTheme('neon'), false);

  // The glass redesign (GGLASS-01) re-points the original ids at the new
  // identities: saved documents render the theme they named with the new
  // palette, and every id is accepted by the same validator.
  assert.equal(THEME_BACKGROUNDS.dark, '#0c1424');
  assert.equal(THEME_BACKGROUNDS.light, '#eef3fb');
  assert.equal(THEME_BACKGROUNDS['high-contrast'], '#000000');
  for (const theme of THEME_IDS) {
    assert.equal(normalizePreferences({ theme }).theme, theme);
    const resolved = resolveAccent(ACCENT_THEME, theme);
    assert.ok(resolved.contrast >= 3, `${theme}: curated accent is washed out (${resolved.contrast.toFixed(2)})`);
  }
  const backgrounds = new Set(THEME_IDS.map((theme) => THEME_BACKGROUNDS[theme]));
  assert.equal(backgrounds.size, THEME_IDS.length, 'every identity paints its own background');
  const accents = new Set(THEME_IDS.map((theme) => THEME_ACCENTS[theme]));
  assert.equal(accents.size, THEME_IDS.length, 'every identity ships its own accent');

  const base = blockTokens(':root{');
  const shared = [
    'bg', 'glass', 'glass-strong', 'surface', 'surface-hover', 'surface-pressed',
    'scrollbar-track', 'scrollbar-thumb', 'scrollbar-thumb-hover', 'line', 'line-strong',
    'text', 'muted', 'faint', 'accent', 'accent-2', 'accent-soft', 'accent-line',
    'accent-glow', 'on-accent', 'today-a', 'today-b', 'outside', 'outside-faint',
    'outside-red', 'outside-gold', 'field', 'card', 'scrim', 'check', 'gold', 'gold-line',
    'gold-soft', 'red', 'red-line', 'red-soft', 'on-red', 'green', 'green-line',
    'green-soft', 'on-green', 'purple', 'purple-line', 'orange', 'orange-line',
    'orange-soft', 'shadow', 'focus', 'blur'
  ];
  for (const theme of THEME_IDS) {
    const block = theme === 'dark' ? base : blockTokens(`body[data-theme="${theme}"]`);
    const tokens = theme === 'dark' ? base : { ...base, ...block };
    for (const token of shared) {
      assert.ok(tokens[token], `${theme} declares --${token}`);
    }
    const bg = tokens.bg.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
    assert.equal(bg, THEME_BACKGROUNDS[theme], `${theme}: --bg matches the contrast background`);
    assert.equal(tokens.accent, THEME_ACCENTS[theme], `${theme}: --accent is the curated accent`);
    assert.equal(tokens['on-accent'], tokens.check, `${theme}: the checkbox tick mirrors --on-accent`);
    if (isLightTheme(theme)) {
      assert.match(css, new RegExp(`body\\[data-theme="${theme}"\\]\\{[^}]*color-scheme:light;`),
        `${theme}: native surfaces use the light palette`);
    }
    // The page gradient for each identity exists, so the body never falls
    // back to the dark ambient light.
    if (theme !== 'dark') {
      assert.ok(css.includes(`body.web[data-theme="${theme}"]{background:`), `${theme}: page background is declared`);
    }
  }
});

test('the settings surface previews every identity and drives the stored theme', () => {
  assert.match(settingsJs, /class: 'theme-picker'/);
  assert.match(settingsJs, /id: 'themePicker'/);
  assert.match(settingsJs, /THEME_IDS\.map\(\(id\) =>/);
  assert.match(settingsJs, /t\(THEME_LABEL_KEYS\[id\]\)/);
  assert.match(settingsJs, /dataset: \{ themeChoice: id \}/);
  assert.match(settingsJs, /dataset: \{ theme: id \}/);
  assert.match(settingsJs, /apply\(\{ theme: id \}\)/);
  assert.deepEqual(Object.keys(THEME_LABEL_KEYS), [...THEME_IDS], 'the picker names follow the ordered preference IDs');
  for (const theme of THEME_IDS) {
    assert.ok(THEME_LABEL_KEYS[theme], `the picker names ${theme}`);
    assert.ok(css.includes(`.theme-preview[data-theme="${theme}"],`), `${theme} shares its actual theme block with the preview`);
    assert.doesNotMatch(css, /--pv-bg|--pv-accent/, 'previews do not keep a second palette');
  }
  // The preview is a fixed-size grid, so a selection never reflows the dialog.
  assert.match(css, /\.theme-picker\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  for (const role of ['panel', 'heading', 'field', 'day', 'primary', 'secondary']) {
    assert.ok(settingsJs.includes(`theme-preview-${role}`), `the miniature includes a ${role}`);
  }
});

