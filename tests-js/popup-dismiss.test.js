// Dock -> Popup dismiss contract (DCK-03/DCK-04): grace period across the
// dock/popup gap, final-leave close, temporary and persisted pins, and the
// modal / context-menu / text-field suppression that keeps a popup open.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPopupDismissMachine, dismissSuppressed, nextPinState, normalizePin,
  clampCloseDelay, PIN_STATES, DOCK_HOVER_CROSSING_MIN_MS
} from '../src/ShavinCalendar.App/Web/js/ui/popup-dismiss.js';
import {
  defaultPreferences, normalizePreferences, describePreferenceIssues,
  createDefaultData, serializeData, parseDataJson, upgradeData,
  HOVER_CLOSE_DELAY_MIN_MS, HOVER_CLOSE_DELAY_MAX_MS, HOVER_CLOSE_DELAY_DEFAULT_MS, SCHEMA_VERSION
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const settingsJs = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
const styleCss = read('src/ShavinCalendar.App/Web/style.css');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');

function fakeTimers() {
  let seq = 0;
  const jobs = new Map();
  return {
    schedule(callback, ms) {
      const id = ++seq;
      jobs.set(id, { callback, ms });
      return id;
    },
    cancel(id) { jobs.delete(id); },
    delays() { return [...jobs.values()].map((job) => job.ms); },
    pending() { return jobs.size; },
    runAll() {
      const queued = [...jobs.values()];
      jobs.clear();
      for (const job of queued) job.callback();
    }
  };
}

function machineWith(overrides = {}) {
  const timers = fakeTimers();
  const closed = [];
  const machine = createPopupDismissMachine({
    schedule: timers.schedule,
    cancelSchedule: timers.cancel,
    onClose: () => closed.push(Date.now()),
    ...overrides
  });
  return { machine, timers, closed };
}

test('a hover open arms the crossing budget, not the close delay', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  assert.equal(machine.opened({ source: 'hover' }), true);
  assert.equal(machine.open, true);
  assert.equal(machine.source, 'hover');
  assert.equal(machine.entered, false);
  assert.deepEqual(timers.delays(), [DOCK_HOVER_CROSSING_MIN_MS], 'the gap crossing gets its own budget');
  assert.equal(machine.deadlineMs, DOCK_HOVER_CROSSING_MIN_MS);
  assert.equal(closed.length, 0, 'opening alone must not close the popup');
  timers.runAll();
  assert.equal(closed.length, 1);
  assert.equal(machine.open, false, 'a closed machine is no longer open');
});

test('a configured close delay longer than the crossing budget is honoured', () => {
  const { machine, timers } = machineWith({ closeDelayMs: 2400 });
  machine.opened({ source: 'hover' });
  assert.deepEqual(timers.delays(), [2400], 'the user may ask for a longer crossing');
});

test('the crossing budget is long enough for the documented dock -> popup gap', () => {
  // The popup edge is 56 DIP from the orb centre (12 DIP gap + half the dock),
  // and the page receives no pointer event in between, so the first deadline
  // has to cover a slow walk rather than a fast flick.
  assert.ok(DOCK_HOVER_CROSSING_MIN_MS >= 1000, 'a crossing needs at least a second');
  assert.ok(DOCK_HOVER_CROSSING_MIN_MS <= 3000, 'an ignored hover must not stay for long');
});

test('entering the popup cancels the crossing budget and the final leave uses the close delay', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  assert.equal(machine.enter(), true, 'entering cancels the pending close');
  assert.equal(machine.pointerInside, true);
  assert.equal(machine.entered, true, 'the pointer has been inside the panel this session');
  assert.equal(timers.pending(), 0);
  assert.equal(machine.leave(), true, 'the final leave arms a new deadline');
  assert.deepEqual(timers.delays(), [800], 'the final leave uses the configured delay');
  timers.runAll();
  assert.equal(closed.length, 1);
});

test('a click open arms no deadline, and a later leave still schedules the close', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  assert.equal(machine.opened({ source: 'click' }), false);
  assert.equal(machine.source, 'click');
  assert.equal(machine.pending(), false);
  timers.runAll();
  assert.equal(closed.length, 0, 'a deliberate open stays open until it is dismissed');
  assert.equal(machine.leave(), true, 'leaving a click-opened popup still schedules the close');
  assert.equal(machine.deadlineMs, DOCK_HOVER_CROSSING_MIN_MS, 'the pointer was never inside the panel');
  timers.runAll();
  assert.equal(closed.length, 1);
});

test('lifting a suppression resumes the crossing budget of a popup never entered', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setSuppressed(true);
  assert.equal(machine.pending(), false, 'suppression cancels the deadline');
  machine.setSuppressed(false);
  assert.equal(machine.deadlineMs, DOCK_HOVER_CROSSING_MIN_MS, 'the crossing budget is still the right deadline');
  timers.runAll();
  assert.equal(closed.length, 1);
});

test('a pinned popup ignores the leave deadline until it is unpinned', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  assert.equal(machine.setPin('temp'), 'temp');
  assert.equal(machine.pending(), false, 'pinning cancels a pending close');
  assert.equal(machine.leave(), false, 'a pinned popup must not arm a close');
  timers.runAll();
  assert.equal(closed.length, 0);
  assert.equal(machine.setPin('none'), 'none');
  assert.equal(machine.leave(), true, 'unpinning restores the hover close');
});

test('the pin button cycles none -> temp -> sticky -> none', () => {
  assert.equal(nextPinState('none'), 'temp');
  assert.equal(nextPinState('temp'), 'sticky');
  assert.equal(nextPinState('sticky'), 'none');
  assert.equal(nextPinState('bogus'), 'temp');
  assert.equal(normalizePin('bogus'), 'none');
  assert.deepEqual([...PIN_STATES], ['none', 'temp', 'sticky']);
  const { machine } = machineWith();
  assert.equal(machine.pinned, 'none');
  assert.equal(machine.cyclePin(), 'temp');
  assert.equal(machine.cyclePin(), 'sticky');
  assert.equal(machine.cyclePin(), 'none');
});

test('a modal, the context menu or a focused text field suspends the close', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.enter();
  for (const gate of [{ modalOpen: true }, { modalClosing: true }, { contextMenuOpen: true }, { inputFocused: true }, { pin: 'sticky' }]) {
    assert.equal(dismissSuppressed(gate), true);
    machine.setSuppressed(dismissSuppressed(gate));
    assert.equal(machine.leave(), false, `${Object.keys(gate)[0]} must block the close`);
  }
  timers.runAll();
  assert.equal(closed.length, 0);
  machine.setSuppressed(dismissSuppressed({}));
  assert.equal(machine.pending(), true, 'lifting the suppression resumes the pending close');
  timers.runAll();
  assert.equal(closed.length, 1);
});

test('suppression alone never closes a popup that the pointer is inside', () => {
  const { machine, timers } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'click' });
  machine.enter();
  machine.setSuppressed(true);
  machine.setSuppressed(false);
  assert.equal(machine.pending(), false);
  assert.equal(timers.pending(), 0);
  assert.equal(dismissSuppressed(), false, 'the default gate allows dismissal');
});

test('closing a session clears the deadline, the pointer and the popup state', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  assert.equal(machine.closed(), true);
  assert.equal(machine.open, false);
  assert.equal(machine.pointerInside, false);
  assert.equal(timers.pending(), 0);
  timers.runAll();
  assert.equal(closed.length, 0, 'a cancelled deadline never fires');
  assert.equal(machine.leave(), false, 'leaving while closed is a no-op');
});

test('the close delay is clamped to the documented bounds', () => {
  assert.equal(clampCloseDelay(0), HOVER_CLOSE_DELAY_MIN_MS);
  assert.equal(clampCloseDelay(-100), HOVER_CLOSE_DELAY_MIN_MS);
  assert.equal(clampCloseDelay(99999), HOVER_CLOSE_DELAY_MAX_MS);
  assert.equal(clampCloseDelay(799.6), 800);
  assert.equal(clampCloseDelay('nope'), HOVER_CLOSE_DELAY_DEFAULT_MS);
  const { machine, timers } = machineWith({ closeDelayMs: 99999 });
  assert.equal(machine.delayMs, HOVER_CLOSE_DELAY_MAX_MS);
  machine.setDelay(50);
  assert.equal(machine.delayMs, HOVER_CLOSE_DELAY_MIN_MS);
  machine.opened({ source: 'hover' });
  assert.deepEqual(timers.delays(), [DOCK_HOVER_CROSSING_MIN_MS], 'the crossing budget is independent of the delay');
  machine.enter();
  machine.leave();
  assert.deepEqual(timers.delays(), [HOVER_CLOSE_DELAY_MIN_MS], 'the final leave uses the clamped delay');
});

test('close delay and sticky pin are validated preferences with stable defaults', () => {
  assert.equal(defaultPreferences().hoverCloseDelayMs, HOVER_CLOSE_DELAY_DEFAULT_MS);
  assert.equal(defaultPreferences().popupPinSticky, false);
  assert.equal(normalizePreferences({ hoverCloseDelayMs: 500 }).hoverCloseDelayMs, 500);
  assert.equal(normalizePreferences({ hoverCloseDelayMs: 10 }).hoverCloseDelayMs, HOVER_CLOSE_DELAY_DEFAULT_MS);
  assert.equal(normalizePreferences({ hoverCloseDelayMs: '500' }).hoverCloseDelayMs, HOVER_CLOSE_DELAY_DEFAULT_MS);
  assert.equal(normalizePreferences({ popupPinSticky: true }).popupPinSticky, true);
  assert.equal(normalizePreferences({ popupPinSticky: 'yes' }).popupPinSticky, false);
  assert.deepEqual(describePreferenceIssues({ hoverCloseDelayMs: 99999 }).invalid, ['hoverCloseDelayMs']);
});

test('a damaged dismiss key does not poison the rest of the settings', () => {
  const preferences = normalizePreferences({
    hoverCloseDelayMs: -1, popupPinSticky: 'true', hoverOpenDelayMs: 500, dockSize: 'large'
  });
  assert.equal(preferences.hoverCloseDelayMs, HOVER_CLOSE_DELAY_DEFAULT_MS);
  assert.equal(preferences.popupPinSticky, false);
  assert.equal(preferences.hoverOpenDelayMs, 500);
  assert.equal(preferences.dockSize, 'large');
});

test('dismiss preferences survive a save/load round-trip without a schema change', () => {
  const data = createDefaultData();
  data.preferences.hoverCloseDelayMs = 1200;
  data.preferences.popupPinSticky = true;
  const restored = upgradeData(parseDataJson(serializeData(data)));
  assert.equal(restored.schemaVersion, SCHEMA_VERSION);
  assert.equal(restored.preferences.hoverCloseDelayMs, 1200);
  assert.equal(restored.preferences.popupPinSticky, true);
});

test('the UI owns the dismiss machine and the crossing pointer events', () => {
  assert.match(appJs, /createPopupDismissMachine\(\{/);
  assert.match(appJs, /onClose: \(\) => this\.closePopupFromHover\(\)/);
  assert.match(appJs, /popupView\.addEventListener\('pointerenter'/);
  assert.match(appJs, /popupView\.addEventListener\('pointerleave'/);
  assert.match(appJs, /this\._dismiss\.opened\(\{ source: this\._lastOpenSource \}\)/);
  assert.match(appJs, /if \(!bridge\.isHost\) this\._dismiss\.enter\(\)/);
  assert.match(appJs, /this\.openPopup\(\{ source: 'hover', activate: false \}\)/);
  assert.match(appJs, /click\('popupPin', \(\) => this\.cyclePin\(\)\)/);
  assert.match(appJs, /this\._dismiss\.setDelay\(this\.prefs\.hoverCloseDelayMs\)/);
});

test('a move or a press inside the panel counts as arriving in it', () => {
  // The host moves the window under a stationary pointer, so pointerenter is
  // not guaranteed; without these the crossing deadline could expire while the
  // pointer is already on the panel.
  assert.match(appJs, /const enterPopup = \(\) => \{[\s\S]*?this\._dismiss\.enter\(\);[\s\S]*?\};/);
  assert.match(appJs, /popupView\.addEventListener\('pointermove', enterPopup\)/);
  assert.match(appJs, /popupView\.addEventListener\('pointerdown', enterPopup\)/);
  assert.equal((appJs.match(/this\._dismiss\.enter\(\)/g) || []).length, 2, 'one helper plus the browser fallback');
});

test('the open source reaches the machine so only a hover open starts with a deadline', () => {
  assert.match(appJs, /openPopup\(\{ source = 'user', activate = true \} = \{\}\) \{\s*\n\s*this\._lastOpenSource = source;/);
  assert.match(appJs, /this\.openPopup\(\{ source: 'click' \}\)/);
  assert.match(appJs, /this\._lastOpenSource = 'user';/);
});

test('the dismiss gate covers the modal, the context menu and text fields', () => {
  assert.match(appJs, /modalOpen: Boolean\(document\.querySelector\('#modalRoot \.modal-backdrop'\)\)/);
  assert.match(appJs, /contextMenuOpen: this\._contextMenuOpen/);
  assert.match(appJs, /inputFocused: this\.inputFocused\(\)/);
  assert.match(appJs, /new MutationObserver\(\(\) => this\.syncDismissSuppression\(\)\)/);
  assert.match(appJs, /popupView\.addEventListener\('contextmenu'/);
  assert.match(appJs, /addEventListener\('focusin', \(\) => this\.syncDismissSuppression\(\)\)/);
  assert.match(appJs, /popupView\.addEventListener\('pointerleave', \(\) => this\._dismiss\.leave\(\)\)/);
});

test('a hover close blocks an immediate reopen until the pointer leaves the orb', () => {
  assert.match(appJs, /this\._hoverReopenBlocked = true;/);
  assert.match(appJs, /if \(this\._hoverReopenBlocked\) return;/);
  assert.match(appJs, /this\._hoverReopenBlocked = false;\s*\n\s*this\._hoverOpen\.leave\(\);/);
});

test('Escape leaves a text field before it dismisses the popup', () => {
  assert.match(appJs, /if \(event\.key === 'Escape' && event\.target\.matches\('input,textarea,select'\)\) \{\s*\n\s*event\.target\.blur\(\);/);
  // Genuine fullscreen owns Escape first, then the popup dismiss runs.
  assert.match(appJs, /if \(event\.key === 'Escape'\) \{[\s\S]*?if \(this\._fullscreen\) \{\s*event\.preventDefault\(\);\s*bridge\.fullscreen\(false\);\s*return;\s*\}\s*this\.dismissPopup\(\);\s*return;\s*\}/);
});

test('the pin is reported to the host and honoured by its deactivation path', () => {
  assert.match(appJs, /bridge\.uiState\(\{ popupPinned: this\._dismiss\.pinned !== 'none' \}\)/);
  assert.match(appJs, /bridge\.uiState\(\{ popupPinned: false \}\)/);
  assert.match(bridgeJs, /uiState\(state = \{\}\)/);
  assert.match(bridgeJs, /postMessage\(\{ protocol: 1, action: 'uiState', \.\.\.state \}\)/);
  assert.match(bridgeJs, /overlay\(open\) \{\s*\n\s*this\.uiState\(\{ overlayOpen: Boolean\(open\) \}\)/);
  assert.match(mainWindow, /private bool _popupPinned;/);
  assert.match(mainWindow, /if \(message\.Root\.TryGetProperty\("popupPinned", out var popupPinned\)\)/);
  assert.match(mainWindow, /_mode == "popup" && !_overlayOpen && !_dialogOpen && !_popupPinned/);
});

test('the popup exposes an accessible pin control', () => {
  assert.match(indexHtml, /id="popupPin"[^>]*aria-pressed="false"[^>]*data-pin="none"/);
  assert.match(indexHtml, /class="icon-btn pin-btn" id="popupPin"/);
  assert.match(styleCss, /\.pin-btn\.pinned\{/);
  assert.match(styleCss, /\.pin-btn\.sticky\{/);
  assert.match(appJs, /btn\.setAttribute\('aria-pressed', String\(pin !== 'none'\)\)/);
  assert.match(settingsJs, /hoverCloseDelayMs/);
  assert.match(settingsJs, /popupPinSticky/);
});
