// P4-02: the global quick-capture shortcut.  The gesture grammar, the
// documented default and the preference fallback are pure JavaScript; the last
// test reads the real C# parser so the two declarations cannot drift apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  HOTKEY_DEFAULT_GESTURE, HOTKEY_MAX_LENGTH, HOTKEY_NAMED_KEYS,
  normalizeHotkeyGesture, isValidHotkeyGesture, hotkeyStatusMessageKey, hotkeyStatusOk
} from '../src/ShavinCalendar.App/Web/js/core/hotkey.js';
import {
  defaultPreferences, normalizePreferences, describePreferenceIssues, createDefaultData
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

test('the default gesture is documented and used by default preferences', () => {
  assert.equal(HOTKEY_DEFAULT_GESTURE, 'Ctrl+Alt+S');
  const prefs = defaultPreferences();
  assert.equal(prefs.quickCaptureHotkey, HOTKEY_DEFAULT_GESTURE);
  assert.equal(prefs.quickCaptureEnabled, true, 'quick capture is on out of the box');
  assert.equal(normalizeHotkeyGesture(prefs.quickCaptureHotkey), HOTKEY_DEFAULT_GESTURE);
});

test('gestures normalise to one canonical text', () => {
  assert.equal(normalizeHotkeyGesture('ctrl+alt+s'), 'Ctrl+Alt+S');
  assert.equal(normalizeHotkeyGesture('  Ctrl + Alt + Enter  '), 'Ctrl+Alt+Enter');
  assert.equal(normalizeHotkeyGesture('Shift+Alt+F2'), 'Alt+Shift+F2');
  assert.equal(normalizeHotkeyGesture('ALT+SHIFT+F2'), 'Alt+Shift+F2');
  assert.equal(normalizeHotkeyGesture('windows+space'), 'Win+Space');
  assert.equal(normalizeHotkeyGesture('Control+Shift+7'), 'Ctrl+Shift+7');
  assert.equal(normalizeHotkeyGesture('Ctrl+Alt+PageDown'), 'Ctrl+Alt+PageDown');
});

test('unusable gestures are rejected instead of stored', () => {
  for (const value of [
    '', '   ', 'S', 'Ctrl+', 'Ctrl++S', 'Ctrl+Alt', 'Shift+S',
    'Ctrl+Alt+Ctrl+S', 'Ctrl+S+D', 'Ctrl+Alt+SS', 'Ctrl+Alt+F25', 'Ctrl+Alt+ä',
    null, undefined, 42, {}, []
  ]) {
    assert.equal(normalizeHotkeyGesture(value), null, `must reject ${JSON.stringify(value)}`);
    assert.equal(isValidHotkeyGesture(value), false);
  }
  assert.equal(normalizeHotkeyGesture('Ctrl+Alt+' + 'A'.repeat(HOTKEY_MAX_LENGTH)), null, 'overlong text is rejected');
});

test('a stored gesture is normalised and a damaged one falls back to the default', () => {
  const canonical = normalizePreferences({ quickCaptureHotkey: 'ctrl+shift+space' });
  assert.equal(canonical.quickCaptureHotkey, 'Ctrl+Shift+Space');

  const damaged = normalizePreferences({ quickCaptureHotkey: 'Shift+S' });
  assert.equal(damaged.quickCaptureHotkey, HOTKEY_DEFAULT_GESTURE, 'an unusable value never blocks startup');

  const wrongType = normalizePreferences({ quickCaptureHotkey: 12345, quickCaptureEnabled: 'yes' });
  assert.equal(wrongType.quickCaptureHotkey, HOTKEY_DEFAULT_GESTURE);
  assert.equal(wrongType.quickCaptureEnabled, true);

  const disabled = normalizePreferences({ quickCaptureEnabled: false });
  assert.equal(disabled.quickCaptureEnabled, false, 'turning the shortcut off is a valid choice');

  const issues = describePreferenceIssues({ quickCaptureHotkey: 'Shift+S' });
  assert.deepEqual(issues.invalid, ['quickCaptureHotkey']);
  assert.ok(!JSON.stringify(issues).includes('Shift+S'), 'the reported issue names the key only, never the value');
});

test('a document without the hotkey keys still loads with the defaults', () => {
  const data = createDefaultData();
  delete data.preferences.quickCaptureHotkey;
  delete data.preferences.quickCaptureEnabled;
  const normalized = normalizePreferences(data.preferences);
  assert.equal(normalized.quickCaptureHotkey, HOTKEY_DEFAULT_GESTURE);
  assert.equal(normalized.quickCaptureEnabled, true);
});

test('the registration state maps to one message key per failure', () => {
  assert.equal(hotkeyStatusMessageKey({ enabled: true, registered: true }), 'hotkeyRegistered');
  assert.equal(hotkeyStatusMessageKey({ enabled: false, registered: false }), 'hotkeyDisabled');
  assert.equal(hotkeyStatusMessageKey({ enabled: true, registered: false, reason: 'AlreadyRegistered' }), 'hotkeyConflict');
  assert.equal(hotkeyStatusMessageKey({ enabled: true, registered: false, reason: 'AccessDenied' }), 'hotkeyPermission');
  assert.equal(hotkeyStatusMessageKey({ enabled: true, registered: false, reason: 'InvalidGesture' }), 'hotkeyInvalid');
  assert.equal(hotkeyStatusMessageKey({ enabled: true, registered: false, reason: 'SomethingNew' }), 'hotkeyUnavailable');
  assert.equal(hotkeyStatusMessageKey(null), 'hotkeyUnknown');

  assert.equal(hotkeyStatusOk({ enabled: true, registered: true }), true);
  assert.equal(hotkeyStatusOk({ enabled: false, registered: false }), true);
  assert.equal(hotkeyStatusOk({ enabled: true, registered: false, reason: 'AlreadyRegistered' }), false);
  assert.equal(hotkeyStatusOk(null), false);
});

test('the JavaScript grammar matches the C# parser it mirrors', () => {
  const cs = read('src/ShavinCalendar.Core/HotkeyGesture.cs');

  const csDefault = cs.match(/DefaultText = "([^"]+)"/)[1];
  assert.equal(csDefault, HOTKEY_DEFAULT_GESTURE, 'the documented default must be the same on both sides');

  const csMax = Number(cs.match(/MaxTextLength = (\d+)/)[1]);
  assert.equal(csMax, HOTKEY_MAX_LENGTH, 'the length bound must be the same on both sides');

  const namedBlock = cs.slice(cs.indexOf('NamedKeys = new Dictionary'), cs.indexOf('};', cs.indexOf('NamedKeys = new Dictionary')));
  const csNamed = [...namedBlock.matchAll(/\["([A-Za-z]+)"\]/g)].map((match) => match[1]).sort();
  assert.deepEqual([...HOTKEY_NAMED_KEYS].sort(), csNamed, 'the named-key list must be the same on both sides');

  // Both parsers require one of these modifiers; Shift alone is typing.
  const csFormat = cs.slice(cs.indexOf('public static string Format'), cs.indexOf('public override string ToString'));
  const combos = { Ctrl: 'Control+Alt+S', Alt: 'Alt+Shift+S', Shift: 'Ctrl+Shift+S', Win: 'Win+Shift+S' };
  for (const [modifier, gesture] of Object.entries(combos)) {
    assert.ok(csFormat.includes(`"${modifier}"`), `C# Format must emit ${modifier}`);
    assert.ok(normalizeHotkeyGesture(gesture)?.split('+').includes(modifier), `JS must emit ${modifier}`);
  }
  assert.equal(normalizeHotkeyGesture('Shift+S'), null);
  assert.equal(normalizeHotkeyGesture('Alt+S'), 'Alt+S');
  assert.equal(normalizeHotkeyGesture('Win+S'), 'Win+S');
});
