// Visual redesign acceptance (VISUAL-QA-01): the fast half of the contract.
//
// The browser suite (tests-js/browser/visual-redesign.mjs) measures the painted
// dock, popup, full calendar and settings in Chromium and reviews the reference
// screenshots.  This test fails before Chromium starts when a theme stops
// redeclaring a surface token, a component keeps a literal colour, or a shipped
// palette drifts away from its documented identity.  Neither is Windows
// runtime evidence: real WPF/WebView2 rendering stays NOT RUN.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseColor, relativeLuminance } from '../src/ShavinCalendar.App/Web/js/core/a11y.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const CSS = read('src/ShavinCalendar.App/Web/style.css');
const SCREENSHOTS = read('scripts/ui-screenshots.mjs');
const VISUAL_SUITE = read('tests-js/browser/visual-redesign.mjs');

const THEMES = {
  dark: ':root{',
  light: 'body[data-theme="light"]{',
  'high-contrast': 'body[data-theme="high-contrast"]{',
  obsidian: 'body[data-theme="obsidian"]{',
  midnight: 'body[data-theme="midnight"]{',
  nordic: 'body[data-theme="nordic"]{'
};
// The dock is one capsule in every identity, so its depth tokens are part of
// the shared set: a theme without them falls back to the dark island and the
// capsule no longer matches the surface it sits on.
const ISLAND_TOKENS = [
  '--island-sheen', '--island-line', '--island-ring', '--island-shadow', '--island-shadow-hover',
  '--island-mark-radius', '--island-mark-fill', '--island-mark-ring'
];
const DESIGN_TOKENS = [
  '--panel-radius', '--card-radius', '--card-pad', '--card-gap', '--section-gap',
  '--separator', '--separator-width', '--card-border', '--card-border-width', '--card-shadow', '--card-wash',
  '--panel-wash', '--full-wash', '--dialog-wash', '--dialog-shadow',
  '--control-radius', '--control-radius-lg', '--control-radius-sm', '--field-radius', '--field-border', '--field-shadow',
  '--primary-fill', '--primary-border', '--primary-shadow', '--primary-shadow-hover', '--primary-shadow-active',
  '--secondary-fill', '--secondary-border', '--control-shadow', '--control-shadow-hover',
  '--selection-fill', '--selection-text', '--selection-border', '--selection-ring',
  '--day-radius', '--day-radius-lg', '--day-number-radius', '--day-hover-shadow', '--day-selection-fill', '--day-today-shadow',
  '--body-weight', '--label-weight', '--heading-weight', '--display-weight', '--heading-tracking', '--label-tracking'
];

// Every colour a surface can paint.  A theme that forgets one of these falls
// back to the dark palette, which is exactly the mixed-theme render the
// redesign removed, so all three blocks must declare all of them.
const SHARED_TOKENS = [
  '--bg', '--glass', '--glass-strong', '--surface', '--surface-hover', '--surface-pressed',
  '--scrollbar-track', '--scrollbar-thumb', '--scrollbar-thumb-hover',
  '--line', '--line-strong', '--text', '--muted', '--faint',
  '--accent', '--accent-2', '--accent-soft', '--accent-line', '--accent-glow', '--on-accent',
  '--today-a', '--today-b',
  '--outside', '--outside-faint', '--outside-red', '--outside-gold',
  '--field', '--card', '--scrim', '--check', '--focus',
  '--gold', '--gold-line', '--gold-soft',
  '--red', '--red-line', '--red-soft', '--on-red',
  '--green', '--green-line', '--green-soft', '--on-green',
  '--purple', '--purple-line', '--orange', '--orange-line', '--orange-soft'
];

function blockSpan(source, selector) {
  const selectorIndex = source.indexOf(selector);
  assert.ok(selectorIndex >= 0, `style.css must declare ${selector}`);
  const open = source.indexOf('{', selectorIndex);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return { start: open + 1, end: index, body: source.slice(open + 1, index) };
    }
  }
  assert.fail(`${selector} must close`);
}

const themeBlocks = Object.fromEntries(
  Object.entries(THEMES).map(([name, selector]) => [name, blockSpan(CSS, selector)])
);

function token(theme, name) {
  const match = themeBlocks[theme].body.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  assert.ok(match, `the ${theme} theme must declare ${name}`);
  return match[1].trim();
}

const hexToRgb = (value) => {
  const parsed = parseColor(value);
  assert.ok(parsed, `${value} must be a colour`);
  return parsed;
};

test('every theme redeclares the whole surface token set', () => {
  for (const [name, block] of Object.entries(themeBlocks)) {
    const declared = new Set([...block.body.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
    const missing = SHARED_TOKENS.filter((tokenName) => !declared.has(tokenName));
    assert.deepEqual(missing, [], `the ${name} theme must redeclare every surface token`);
  }
  for (const name of Object.keys(themeBlocks)) {
    const declared = new Set([...themeBlocks[name].body.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
    const missing = [...ISLAND_TOKENS, ...DESIGN_TOKENS].filter((tokenName) => !declared.has(tokenName));
    assert.deepEqual(missing, [], `the ${name} theme must declare its own design and island tokens`);
  }
  // The user-controlled type/dock scales stay shared; role weights and
  // tracking, in contrast, belong to each identity.
  for (const name of Object.keys(themeBlocks).filter((theme) => theme !== 'dark')) {
    assert.equal(/--fs-/.test(themeBlocks[name].body), false, `${name} must not redeclare the type scale`);
    assert.equal(/--dock-/.test(themeBlocks[name].body), false, `${name} must not redeclare the dock scale`);
  }
});

test('the two shipped themes stay one electric-blue glass family and high contrast stays system', () => {
  // Night Glass and Day Glass are described in docs/APPEARANCE_FA.md; these are
  // the two glass identities the redesign ships, not a grey default.
  assert.equal(token('dark', '--bg'), '#0c1424');
  assert.equal(token('dark', '--accent'), '#5c9dff');
  assert.equal(token('light', '--bg'), '#eef3fb');
  assert.equal(token('light', '--accent'), '#2050d8');

  const cool = (value) => {
    const { r, g, b } = hexToRgb(value);
    return b > r && b >= g;
  };
  for (const theme of ['dark', 'light']) {
    for (const name of ['--bg', '--accent', '--accent-2']) {
      assert.ok(cool(token(theme, name)), `the ${theme} theme keeps a blue-glass ${name} (${token(theme, name)})`);
    }
  }

  const dark = relativeLuminance(hexToRgb(token('dark', '--bg')));
  const light = relativeLuminance(hexToRgb(token('light', '--bg')));
  assert.ok(dark < 0.05, `the dark background stays an ink surface (${dark.toFixed(3)})`);
  assert.ok(light > 0.7, `the light background stays a paper surface (${light.toFixed(3)})`);

  // High contrast owns a neutral black surface and its own accent, so no warm
  // colour survives a system-contrast switch.
  for (const name of ['--bg', '--card', '--field', '--scrim']) {
    const { r, g, b } = hexToRgb(token('high-contrast', name));
    assert.ok(r === g && g === b, `high contrast keeps a neutral ${name} (${token('high-contrast', name)})`);
  }
  assert.equal(token('high-contrast', '--accent'), '#ffd400');
  assert.equal(token('high-contrast', '--accent-glow'), 'transparent');
});

test('components paint from tokens, not from literal colours', () => {
  // The ambient fallback behind the transparent native window is the one place
  // that must restate a palette, because it paints a page background rather
  // than a component.  Everything else reads a token, so a theme is one block.
  const ambient = [
    blockSpan(CSS, 'body.web{'),
    blockSpan(CSS, 'body.web[data-theme="light"]{'),
    blockSpan(CSS, 'body.web[data-theme="high-contrast"]{'),
    blockSpan(CSS, 'body.web[data-theme="obsidian"]{'),
    blockSpan(CSS, 'body.web[data-theme="midnight"]{'),
    blockSpan(CSS, 'body.web[data-theme="nordic"]{')
  ];
  const themed = Object.values(themeBlocks).map((block) => [block.start, block.end]);
  // Previews share those theme blocks: no second palette or literal component
  // colours are allowed in the picker.
  assert.doesNotMatch(CSS, /--pv-|\.theme-option\[data-theme-choice="[a-z-]+"\]\{[^}]*#[0-9a-f]/,
    'the preview must not duplicate theme colours');
  // The only literal fallback is a label colour when no accent owns the
  // surface; it is masked with the same length so the line numbers still match.
  const allowed = 'var(--on-accent,#fff)';
  const masked = CSS.replaceAll(allowed, 'var(--on-accent,#XXX)');
  const offenders = [];
  for (const match of masked.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    const index = match.index;
    if (themed.some(([start, end]) => index >= start && index <= end)) continue;
    if (ambient.some((block) => index >= block.start - 20 && index <= block.end + 20)) continue;
    const line = masked.slice(0, index).split('\n').length;
    offenders.push(`line ${line}: ${match[0]}`);
  }
  assert.deepEqual(offenders, [], 'a component must read a colour token instead of a literal hex');
});

test('the browser-build ambient fallback follows each theme background', () => {
  const dark = blockSpan(CSS, 'body.web{').body;
  assert.ok(dark.includes(token('dark', '--bg')), 'the dark ambient gradient ends on the dark background token');
  for (const theme of ['light', 'obsidian', 'midnight', 'nordic']) {
    const ambient = blockSpan(CSS, `body.web[data-theme="${theme}"]{`).body;
    assert.ok(ambient.includes(token(theme, '--bg')), `the ${theme} ambient gradient ends on its own background token`);
  }
  const light = blockSpan(CSS, 'body.web[data-theme="light"]{').body;
  assert.ok(light.includes(token('light', '--bg')), 'the light ambient gradient ends on the light background token');
  assert.match(blockSpan(CSS, 'body.web[data-theme="high-contrast"]{').body, /background:#000/,
    'high contrast paints a solid black page instead of an ambient gradient');
});

test('the floating surfaces share a theme-owned corner and the full surface fills its window', () => {
  const radius = (selector) => {
    const rule = CSS.slice(CSS.indexOf(`${selector}{`) + selector.length + 1);
    const match = rule.slice(0, rule.indexOf('}')).match(/border-radius:([^;]+)/);
    assert.ok(match, `${selector} must declare a corner radius`);
    return match[1].trim();
  };
  assert.equal(radius('.popup'), radius('.modal-card'), 'the popup and a dialog share the same semantic radius');
  assert.equal(radius('.popup'), 'var(--panel-radius)', 'the floating radius is theme-owned');
  assert.equal(token('dark', '--panel-radius'), '24px', 'Ember Dusk preserves the original 24px floating corner');
  assert.equal(new Set(Object.keys(themeBlocks).map((theme) => token(theme, '--card-radius'))).size, 6,
    'all six themes have distinct card geometry');
  assert.equal(new Set(Object.keys(themeBlocks).map((theme) => token(theme, '--card-pad'))).size, 6,
    'all six themes have distinct card density');
  assert.equal(new Set(Object.keys(themeBlocks).map((theme) => token(theme, '--day-number-radius'))).size, 6,
    'calendar markers have six distinct corner treatments');
  assert.equal(radius('.full'), '0', 'the full surface is square because it fills the window');
});

test('visible calendar and settings details inherit semantic geometry', () => {
  assert.match(blockSpan(CSS, '\n.brand-logo{').body, /background:var\(--primary-fill\)/);
  assert.match(blockSpan(CSS, '\n.brand-logo{').body, /border-radius:var\(--control-radius-lg\)/);
  assert.doesNotMatch(blockSpan(CSS, '\n.brand-logo{').body, /rgba\(|linear-gradient|radial-gradient/);
  assert.match(blockSpan(CSS, '.month-nav{').body, /border-radius:var\(--control-radius-lg\)/);
  assert.match(blockSpan(CSS, '.month-label{').body, /border-radius:var\(--control-radius\)/);
  assert.match(blockSpan(CSS, '.week-head .col-head,.day-head .col-head{').body, /border-radius:var\(--control-radius-sm\)/);
  assert.match(blockSpan(CSS, '.all-day-cell{').body, /border-radius:var\(--control-radius-sm\)/);
  assert.match(blockSpan(CSS, '.timed-event{').body, /border-radius:var\(--control-radius-sm\)/);
  assert.match(blockSpan(CSS, '.day-panel-fade{').body, /border-radius:0 0 var\(--card-radius\) var\(--card-radius\)/);
  assert.match(blockSpan(CSS, '.profile-save-row select{').body, /border-radius:var\(--field-radius\);border:1px solid var\(--field-border\)/);
});

test('the dock is the approved horizontal capsule inside its native frame', () => {
  // The product decision is a wide, edge-anchored capsule: a pill radius, a
  // painted island 4 DIP inside the native window at every scale. The painted
  // half is measured in Chromium (tests-js/browser/visual-redesign.mjs); this
  // half keeps the declarations in agreement.
  const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
  const native = {};
  for (const size of ['Small', 'Medium', 'Large']) {
    const width = mainWindow.match(new RegExp(`DockWidth${size}\\s*=\\s*(\\d+);`));
    const height = mainWindow.match(new RegExp(`DockHeight${size}\\s*=\\s*(\\d+);`));
    assert.ok(width && height, `MainWindow must declare the ${size} capsule box`);
    native[size.toLowerCase()] = { width: Number(width[1]), height: Number(height[1]) };
  }
  assert.deepEqual(native, {
    small: { width: 126, height: 66 },
    medium: { width: 148, height: 72 },
    large: { width: 164, height: 80 }
  }, 'the native dock window keeps the approved capsule boxes');
  // The old square dock was one dimension for both axes.
  assert.doesNotMatch(mainWindow, /DockSize(Small|Medium|Large)/, 'the dock no longer uses one square size per scale');

  const painted = {
    small: { width: 118, height: 58 },
    medium: { width: 140, height: 64 },
    large: { width: 156, height: 72 }
  };
  const islandBlock = (scale) => (scale === 'medium'
    ? blockSpan(CSS, '.dock{').body
    : blockSpan(CSS, `body[data-dock-size="${scale}"] .dock{`).body);
  for (const [scale, box] of Object.entries(painted)) {
    const block = islandBlock(scale);
    assert.ok(block.includes(`--dock-w:${box.width}px`), `${scale}: the painted island is ${box.width}px wide`);
    assert.ok(block.includes(`--dock-h:${box.height}px`), `${scale}: the painted island is ${box.height}px tall`);
    assert.equal(native[scale].width - box.width, 8, `${scale}: the native window keeps the 4 DIP frame`);
    assert.equal(native[scale].height - box.height, 8, `${scale}: the native window keeps the 4 DIP frame`);
    assert.ok(box.width > box.height * 1.8, `${scale}: the island keeps its horizontal capsule proportion`);
  }
  const capsule = blockSpan(CSS, '.dock-orb{').body;
  assert.match(capsule, /border-radius:calc\(var\(--dock-h\)\/2\)/, 'the capsule keeps a full pill radius');
  assert.doesNotMatch(capsule, /--dock-orb/, 'the old square orb variable is gone');
  assert.doesNotMatch(capsule, /border-radius:calc\([^)]*0\.33/, 'the 33% square-corner proportion is gone');

  // Edge anchoring: the host places the capsule at the work-area corner with a
  // small inset and clamps it with the capsule geometry, never centred as a
  // floating desktop surface.
  assert.match(mainWindow, /DockDefaultInsetDip = 12;/, 'the island keeps a small edge inset');
  assert.match(mainWindow, /DockGeometry\.PlaceDock\(leftPx, topPx, _dockWidth, _dockHeight, area, DockSnap\.EdgeMargin\)/,
    'the host clamps the capsule with its width and height');
  assert.match(mainWindow, /area\.Right - widthPx - insetPx, area\.Bottom - heightPx - insetPx/,
    'the default dock position is the bottom-inline work-area corner');
  assert.match(read('src/ShavinCalendar.Core/WindowSurface.cs'), /var radius = string\.Equals\(mode, "dock", StringComparison\.Ordinal\)\s*\? heightPx/,
    'the native region is a pill whose diameter is the window height');
});

test('the redesign keeps its visual evidence tooling', () => {
  // The screenshots and the browser suite are the acceptance evidence for the
  // redesign; removing a surface from either would silently drop the check.
  for (const surface of ['dock', 'popup', 'popup-states', 'full-month', 'settings', 'settings-appearance', 'settings-themes']) {
    assert.ok(SCREENSHOTS.includes(`name('${surface}')`), `scripts/ui-screenshots.mjs must capture the ${surface} surface`);
  }
  for (const theme of ['dark', 'light', 'high-contrast', 'obsidian', 'midnight', 'nordic']) {
    assert.ok(SCREENSHOTS.includes(`'${theme}'`), `scripts/ui-screenshots.mjs must cover the ${theme} theme by default`);
  }
  assert.match(SCREENSHOTS, /--locales/, 'the screenshot tool must cover both locales');
  assert.match(SCREENSHOTS, /--core-only/, 'the focused screenshot matrix must be reproducible without historical extras');
  for (const locale of ["'fa'", "'en'"]) {
    assert.ok(SCREENSHOTS.includes(locale), `scripts/ui-screenshots.mjs must declare the ${locale} locale`);
  }
  for (const marker of ["getElementById('dockBtn')", '#popupGrid', '.month-view .days-grid',
    '.full-toolbar', '#appearanceSection', "getElementById('popupNote')",
    'POPUP_SIZES', 'FULL_DIMENSIONS', 'TEXT_SIZES', 'DENSITIES', 'controlHeightSpread', 'measureContrast']) {
    assert.ok(VISUAL_SUITE.includes(marker), `tests-js/browser/visual-redesign.mjs must measure ${marker}`);
  }
});

test('visual polish regressions stay fixed across calendar, bidi and settings', () => {
  const monthDayRule = blockSpan(CSS, '.month-view .day{').body;
  assert.match(monthDayRule, /column-gap:\s*5px/);
  assert.doesNotMatch(monthDayRule, /(?:^|;)\s*gap\s*:\s*0\s*(?:;|$)/,
    'month day cell must not reset column-gap/row-gap back to zero');

  assert.match(blockSpan(CSS, '.popup .day .num{').body, /min-inline-size:\s*1\.45em/,
    'popup today badge must keep balanced horizontal pill proportions');
  assert.match(blockSpan(CSS, '.month-view .event-chip .chip-text{').body, /text-overflow:\s*ellipsis/);
  assert.match(blockSpan(CSS, '.month-view .event-chip .chip-text{').body, /unicode-bidi:\s*plaintext/);
  assert.match(blockSpan(CSS, '.quick-note textarea{').body, /unicode-bidi:\s*plaintext/);
  assert.match(blockSpan(CSS, '.note-editor textarea{').body, /unicode-bidi:\s*plaintext/);
  assert.match(blockSpan(CSS, '.event-main strong{').body, /unicode-bidi:\s*plaintext/);
  assert.match(blockSpan(CSS, '.appearance-segmented{').body, /flex:\s*0\s+1\s+auto/,
    'segmented appearance control must keep its reset button paired beside it');

  assert.match(read('src/ShavinCalendar.App/Web/js/ui/views.js'), /class:\s*'chip-text'/,
    'event chips must wrap text in an inner span so ellipsis works inside flex layout');
  assert.match(read('src/ShavinCalendar.App/Web/js/ui/app.js'), /text\('panelKicker',\s*this\.t\('selectedDay'\)\)/,
    'selected-day kicker must follow the active locale');
  assert.match(read('src/ShavinCalendar.App/Web/js/ui/settings.js'), /kindLabel !== label/,
    'profile rows must not duplicate name and kind label verbatim');
});

test('the focused identity matrix is persisted and indexed under ui-polish', () => {
  const directory = path.join('docs', 'screenshots', 'ui-polish', 'theme-identities');
  const index = read(path.join(directory, 'README.md'));
  const surfaces = ['dock', 'popup', 'popup-states', 'full-month', 'settings', 'settings-appearance', 'settings-themes'];
  const expected = Object.keys(THEMES).flatMap((theme) => ['fa', 'en'].flatMap((locale) =>
    surfaces.map((surface) => `${surface}-${locale}-${theme}.png`)));
  const files = fs.readdirSync(path.join(ROOT, directory)).filter((name) => name.endsWith('.png'));
  assert.deepEqual(files.sort(), expected.sort(), 'the canonical directory must contain exactly the focused matrix');
  const links = [...index.matchAll(/\[PNG\]\(([^)]+)\)/g)].map((match) => match[1]);
  assert.equal(links.length, expected.length, 'the index must link all 84 captures');
  assert.equal(new Set(links).size, expected.length, 'the index must not duplicate a capture');
  for (const name of expected) {
    assert.ok(links.includes(name), `the index must link ${name}`);
    const image = fs.readFileSync(path.join(ROOT, directory, name));
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${name} must be a PNG`);
    assert.ok(image.length > 100, `${name} must not be empty`);
  }
  assert.match(read('docs/screenshots/ui-polish/README.md'), /theme-identities\/README\.md/);
  assert.match(read('docs/screenshots/theme-identities/README.md'), /\.\.\/ui-polish\/theme-identities\/README\.md/);
  assert.match(SCREENSHOTS, /\.\.\.\(CORE_ONLY \? \['theme-identities'\] : \[\]\)/);
  assert.match(SCREENSHOTS, /REFERENCE_NOW = new Date\('2026-12-26T16:15:00Z'\)/);
  assert.match(SCREENSHOTS, /page\.clock\.setFixedTime\(REFERENCE_NOW\)/);
  assert.match(index, /node scripts\/ui-screenshots\.mjs --core-only/);
});

test('the reviewed evidence record stays with the reference frames', () => {
  // The images are only evidence while the review that read them is recorded.
  const records = fs.readdirSync(path.join(ROOT, 'docs', 'evidence'))
    .filter((name) => /^visual-review-.*\.md$/.test(name)).sort();
  assert.ok(records.length > 0, 'docs/evidence must keep a visual review record');
  const record = read(path.join('docs', 'evidence', records.at(-1)));
  assert.match(record, /NOT RUN/, 'the record must name what is not run');
  assert.match(record, /chromium/i, 'the record must say which renderer produced the frames');
  assert.match(record, /docs\/screenshots\/ui-polish\/theme-identities/, 'the latest review must link the canonical evidence');
  for (const surface of ['dock', 'popup', 'full-month', 'settings-appearance']) {
    assert.ok(record.includes(surface), `the review record must cover the ${surface} frames`);
  }
});
