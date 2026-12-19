// Static guards for the Settings cleanup and the overlay exit race.
//
// The Settings surface used to render the row label and the checkbox text from
// the same key, so every such row announced its name twice. The markup now has
// one wrapping label and an optional hint. The overlay scrim is pointer-
// transparent so the full "back to dock" and the popup close controls can be
// hit on the first click, while openModal swallows every other outside click.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const SETTINGS = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const DOM = read('src/ShavinCalendar.App/Web/js/ui/dom.js');
const HTML = read('src/ShavinCalendar.App/Web/index.html');
const CSS = read('src/ShavinCalendar.App/Web/style.css');
const I18N = read('src/ShavinCalendar.App/Web/js/core/i18n.js');

const CHECK_ROW_HINTS = {
  hoverOpen: 'hoverOpenHint',
  pinStickySetting: 'pinStickyHint',
  weekNumbers: 'weekNumbersHint',
  reducedMotion: 'reducedMotionHint',
  showHolidays: 'showHolidaysHint',
  remindersEnabled: 'remindersEnabledHint',
  notifications: 'notificationsHint',
  reminderQuietEnabled: 'reminderQuietEnabledHint',
  startup: 'startupHint',
  quickCaptureHotkeyEnabled: 'quickCaptureEnabledHint'
};

test('settings check rows use one label and an optional hint', () => {
  for (const [key, hintKey] of Object.entries(CHECK_ROW_HINTS)) {
    assert.match(SETTINGS, new RegExp(`checkRow\\('${key}', [^,]+, '${hintKey}'\\)`),
      `${key} must use the single-label check row with ${hintKey}`);
    assert.equal((SETTINGS.match(new RegExp(`formRow\\(t\\('${key}'\\), h\\('label'`, 'g')) || []).length, 0,
      `${key} must not render the row label and the checkbox text from the same key`);
  }
  assert.match(SETTINGS, /const checkRow = \(key, input, hintKey = ''\) => formRow\(/,
    'the settings surface keeps one shared check-row builder');
});

test('a labelled check-row wrapper is the only visible label', () => {
  assert.match(DOM, /if \(control\.textContent\.trim\(\)\) row\.append\(control\);/,
    'formRow must not repeat the label of a wrapper that already has text');
  assert.match(DOM, /control\.append\(h\('span', \{\}, labelText\)\);/,
    'a bare wrapper gets the row label as its own text');
  assert.match(DOM, /described\.setAttribute\('aria-describedby'/,
    'the hint is part of the control accessible description');
});

test('every settings hint exists in both locales', () => {
  for (const hintKey of Object.values(CHECK_ROW_HINTS)) {
    for (const locale of ['fa', 'en']) {
      assert.equal(typeof STRINGS[locale][hintKey], 'string', `${locale}.${hintKey} exists`);
      assert.ok(STRINGS[locale][hintKey].trim().length > 0, `${locale}.${hintKey} is not empty`);
    }
    assert.equal((I18N.match(new RegExp(`\\n    ${hintKey}: `, 'g')) || []).length, 2,
      `${hintKey} must be declared in fa and en`);
  }
});

test('the settings controls keep their ids and live-value handlers', () => {
  for (const id of [
    'timeZoneSelect', 'remindersEnabledSetting', 'notificationsEnabledSetting',
    'reminderQuietEnabled', 'hotkeyEnabled', 'accentColor', 'fontFamilySelect',
    'popupSizeSelect', 'windowOpacitySelect', 'reminderRepeatMode',
    'reminderRepeatInterval', 'reminderRepeatMax'
  ]) {
    assert.match(SETTINGS, new RegExp(`id: '${id}'`), `${id} must keep its id`);
  }
  assert.match(SETTINGS, /\.\.\.state\.prefs\.holidayCategories/,
    'a toggle still composes with the live value');
});

test('the overlay scrim is pointer-transparent and the card is not', () => {
  assert.match(CSS, /\.modal-backdrop\{[^}]*pointer-events:none/,
    'the scrim must not take the pointer itself');
  assert.match(CSS, /\.modal-card\{[^}]*pointer-events:auto/,
    'the dialog card must still take the pointer');
  assert.doesNotMatch(DOM, /backdrop\.addEventListener\('mousedown'/,
    'the old scrim mousedown handler is gone');
});

test('the global surface exits are marked and openModal owns outside presses', () => {
  assert.match(HTML, /id="fullClose"[^>]*data-overlay-exit/,
    'fullClose is a global overlay exit');
  assert.match(HTML, /id="popupClose"[^>]*data-overlay-exit/,
    'popupClose is a global overlay exit');
  assert.match(DOM, /event\.target\.closest\?\.\('\[data-overlay-exit\]'\)/,
    'an exit control keeps its own click after the dialog closes');
  assert.match(DOM, /pendingClickSwallow = true;/,
    'an outside press arms the one-click swallow');
  assert.match(DOM, /document\.addEventListener\('pointerdown', onPointerDown, true\);/,
    'openModal watches outside presses while it is open');
  assert.match(DOM, /document\.addEventListener\('pointerdown', clearPendingClickSwallow, true\);/,
    'the click guard is installed before the dialog handler');
  assert.match(DOM, /document\.addEventListener\('click', swallowPendingClick, true\);/,
    'the click that follows an outside press is swallowed');
  assert.match(DOM, /activeModalTeardown\?\.\(\);/,
    'a replaced dialog removes its old listeners');
});

test('the overlay exit controls are reachable and keep their accessible names', () => {
  assert.match(HTML, /id="fullClose" type="button" title="بازگشت به داک" aria-label="بازگشت به داک" data-overlay-exit/);
  assert.match(HTML, /id="popupClose" type="button" title="بستن" aria-label="بستن" data-overlay-exit/);
});
