// Theme-switch and entrance-motion contract: the swap is a temporary root
// class with a short paint-only transition, reduced motion and high contrast
// skip it, and the surface/dialog entrance motion stays under 200 ms.  The
// browser suite (tests-js/browser/theme-motion.mjs) proves the runtime timing;
// this test keeps the declarations from drifting apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const css = read('src/ShavinCalendar.App/Web/style.css');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');

const RULE_START = 'html.theme-switching body,';
const ruleStart = css.indexOf(RULE_START);
const ruleEnd = css.indexOf('/* Entrance motion');
const themeRule = ruleStart >= 0 && ruleEnd > ruleStart ? css.slice(ruleStart, ruleEnd) : '';

const duration = Number(themeRule.match(/transition-duration:(\d+)ms/)?.[1]);
const appDuration = Number(appJs.match(/const THEME_SWITCH_MS = (\d+);/)?.[1]);
const clearDelay = Number(appJs.match(/const THEME_SWITCH_CLEAR_MS = THEME_SWITCH_MS \+ (\d+);/)?.[1]);

test('the theme transition is paint-only and inside the 150-220 ms window', () => {
  assert.ok(themeRule, 'style.css declares the temporary theme class rule');
  assert.ok(duration >= 150 && duration <= 220, `transition duration ${duration}ms is inside 150-220ms`);
  for (const property of ['color', 'background-color', 'border-color']) {
    assert.match(themeRule, new RegExp(property), `the transition covers ${property}`);
  }
  for (const property of ['width', 'height', 'margin', 'padding', 'top', 'left', 'right', 'bottom', 'font-size', 'transform']) {
    assert.doesNotMatch(themeRule, new RegExp(`(^|[^a-z-])${property}\\s*:`), `${property} is never animated`);
  }
});

test('the JS timer matches the CSS duration and clears after it', () => {
  assert.equal(appDuration, duration, 'app.js and style.css declare the same swap duration');
  assert.ok(clearDelay > 0, 'the class is removed after the transition finishes, not mid-interpolation');
  assert.match(appJs, /root\.classList\.add\('theme-switching'\)/);
  assert.match(appJs, /root\.classList\.remove\('theme-switching'\)/);
  assert.match(appJs, /document\.documentElement\.classList\.remove\('theme-switching'\)/,
    'the cancel path can always clear the class');
  assert.match(appJs, /clearTimeout\(this\._themeSwitchTimer\)/,
    'a repeated switch replaces the pending cleanup instead of leaving it behind');
});

test('reduced motion and high contrast keep the instant swap', () => {
  assert.match(themeRule, /body\[data-theme="high-contrast"\][^{]*\{transition:none!important\}/,
    'high contrast cancels the swap transition in CSS');
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\s*\*\{transition:none!important/,
    'the OS reduced-motion query cancels the swap transition');
  assert.match(css, /body\.reduced-motion \*\{transition:none!important/,
    'the stored reduced-motion preference cancels the swap transition');
  assert.match(appJs, /this\.prefs\.reducedMotion\) return false/,
    'the stored preference skips the swap class');
  assert.match(appJs, /prefers-reduced-motion: reduce/,
    'the OS query skips the swap class');
  assert.match(appJs, /=== 'high-contrast'\) return false/,
    'high contrast skips the swap class');
  assert.match(appJs, /if \(this\._themeMotionReady && this\._appliedTheme && this\._appliedTheme !== theme\)/,
    'only a real theme change after the first paint animates');
});

test('popup, full view and dialog entrance motion stays under 200 ms', () => {
  assert.match(css, /#popupView:not\(\.hidden\),#fullView:not\(\.hidden\)\{animation:surface-enter (\d+)ms/,
    'the two window surfaces share one entrance animation');
  assert.match(css, /\.modal-card\{animation:dialog-enter (\d+)ms/, 'the dialog has its own entrance animation');
  for (const match of css.matchAll(/(?:surface|dialog)-enter (\d+)ms/g)) {
    const ms = Number(match[1]);
    assert.ok(ms > 0 && ms < 200, `entrance motion ${ms}ms is under 200ms`);
  }
  for (const name of ['surface-enter', 'dialog-enter']) {
    assert.match(css, new RegExp(`@keyframes ${name}\\{from\\{opacity:0;transform:translateY\\(\\d+px\\)\\}to\\{opacity:1;transform:none\\}\\}`),
      `${name} is opacity plus a small translate, with no scale`);
  }
});
