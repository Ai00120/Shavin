// Dock -> Popup dismiss contract (DCK-03/DCK-04): grace period across the
// dock/popup gap, final-leave close, temporary and persisted pins, and the
// modal / context-menu / text-field suppression that keeps a popup open.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPopupDismissMachine, dismissSuppressed, nextPinState, normalizePin,
  clampCloseDelay, PIN_STATES, DOCK_HOVER_CROSSING_MIN_MS,
  normalizePointerRegion, POINTER_REGIONS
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

test('the host keeps the popup open while the pointer is still on the dock', () => {
  // UX-DOCK-01 root cause: the crossing budget started when the popup opened,
  // so a pointer resting on the orb for longer than that closed the popup
  // before the user even started moving. A host sample supersedes the budget.
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  assert.deepEqual(timers.delays(), [DOCK_HOVER_CROSSING_MIN_MS], 'the layout budget is the fallback');
  assert.equal(machine.setPointerRegion('dock'), 'dock');
  assert.equal(machine.region, 'dock');
  assert.equal(machine.hostTracked, true);
  assert.equal(machine.pending(), false, 'a pointer on the dock arms no deadline');
  timers.runAll();
  assert.equal(closed.length, 0, 'the cancelled crossing budget cannot close the popup');
  assert.equal(machine.open, true);
});

test('the crossing corridor and the popup are safe host regions', () => {
  const { machine, timers } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('crossing');
  assert.equal(machine.pending(), false, 'the gap between the two boxes is a safe region');
  machine.setPointerRegion('popup');
  assert.equal(machine.pending(), false, 'the popup box is a safe region');
  assert.equal(machine.entered, true);
  assert.equal(machine.pointerInside, true);
  assert.equal(timers.pending(), 0);
});

test('a host outside sample arms the configured close delay, not the crossing budget', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 1200 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('dock');
  assert.equal(machine.setPointerRegion('outside'), 'outside');
  assert.equal(machine.pending(), true);
  assert.equal(machine.deadlineMs, 1200, 'the user delay owns a real leave');
  timers.runAll();
  assert.equal(closed.length, 1);
});

test('a page leave does not race the host with a second deadline', () => {
  const { machine } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('popup');
  machine.enter();
  assert.equal(machine.leave(), false, 'the host sample decides while it is tracking');
  assert.equal(machine.pending(), false);
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), true, 'the final host region arms the close');
  assert.equal(machine.deadlineMs, 800);
});

test('rapid host regions keep a single deadline and no stale close', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  for (const region of ['dock', 'crossing', 'outside', 'popup', 'outside', 'dock', 'outside']) {
    machine.setPointerRegion(region);
    assert.ok(timers.pending() <= 1, 'never more than one dismissal deadline');
  }
  assert.equal(machine.pending(), true);
  timers.runAll();
  assert.equal(closed.length, 1, 'a cancelled deadline never closes a later region');
});

test('an unknown host region falls back to the layout crossing budget', () => {
  const { machine } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('dock');
  assert.equal(machine.setPointerRegion('unknown'), 'unknown');
  assert.equal(machine.hostTracked, false);
  assert.equal(machine.pending(), true);
  assert.equal(machine.deadlineMs, DOCK_HOVER_CROSSING_MIN_MS, 'the browser-style budget returns');
});

test('a region sample after the session closed arms nothing and the next open resets it', () => {
  const { machine, timers } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.closed();
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), false, 'a closed machine never arms');
  assert.equal(timers.pending(), 0);
  machine.opened({ source: 'hover' });
  assert.equal(machine.region, 'unknown', 'a new session starts without a stale region');
  assert.deepEqual(timers.delays(), [DOCK_HOVER_CROSSING_MIN_MS]);
});

test('a click-opened popup ignores an outside sample the pointer never entered', () => {
  const { machine } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'click' });
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), false, 'a deliberate open is only closed after a real visit');
  machine.setPointerRegion('popup');
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), true, 'once visited, a real leave still closes it');
});

test('the pointer region input is validated', () => {
  assert.deepEqual([...POINTER_REGIONS], ['unknown', 'dock', 'crossing', 'popup', 'outside']);
  assert.equal(normalizePointerRegion('dock'), 'dock');
  assert.equal(normalizePointerRegion('POPUP'), 'unknown');
  assert.equal(normalizePointerRegion(null), 'unknown');
  assert.equal(normalizePointerRegion(42), 'unknown');
});

test('a host region keeps a pinned popup closed only while the pin lasts', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('dock');
  machine.setPin('temp');
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), false, 'a pin suspends a real leave');
  timers.runAll();
  assert.equal(closed.length, 0);
  machine.setPin('none');
  assert.equal(machine.pending(), false, 'unpinning does not invent a close without a region change');
  // The click on the pin button is inside the panel, so the next samples are
  // "popup" and then a real leave.
  machine.setPointerRegion('popup');
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), true, 'a real leave after the pin is lifted closes again');
  timers.runAll();
  assert.equal(closed.length, 1);
});

test('a host popup region stays safe against a page leave and a resumed suppression', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('popup');
  machine.setSuppressed(true);
  machine.leave();
  assert.equal(machine.pointerInside, false);
  machine.setSuppressed(false);
  assert.equal(machine.pending(), false, 'the host still sees the pointer on the popup');
  timers.runAll();
  assert.equal(closed.length, 0);
});

test('moving from the popup back to the dock keeps the popup open', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('popup');
  assert.equal(machine.pointerInside, true);
  machine.setPointerRegion('crossing');
  assert.equal(machine.pending(), false);
  machine.setPointerRegion('dock');
  assert.equal(machine.pending(), false, 'the dock is a safe region on the way back too');
  assert.equal(machine.region, 'dock');
  timers.runAll();
  assert.equal(closed.length, 0);
});

test('a fast jump from the dock straight into the popup arms nothing', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('dock');
  // No corridor sample: the pointer crossed faster than the 100 ms host poll.
  machine.setPointerRegion('popup');
  assert.equal(machine.pending(), false, 'the destination region is enough');
  assert.equal(machine.entered, true);
  timers.runAll();
  assert.equal(closed.length, 0);
  // A jump from the popup straight outside still arms exactly once.
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), true);
  timers.runAll();
  assert.equal(closed.length, 1);
});

// UX-DOCK-04: a popup the user dragged away from the dock is reached through
// the same corridor. The host reports `crossing` for the whole travel (the Core
// HoverCrossing corridor bridges the facing edges of the two boxes, whatever
// their relative position), so no sample on that path may arm a deadline, and a
// real leave must still close the popup after the user's delay.
const MOVED_POPUP_TRAVEL = Object.freeze(['dock', 'crossing', 'crossing', 'crossing', 'crossing', 'popup']);

test('a pointer travelling to a moved popup is never treated as a leave', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  for (const region of MOVED_POPUP_TRAVEL) {
    machine.setPointerRegion(region);
    assert.equal(machine.pending(), false, `the ${region} region arms no deadline`);
    assert.ok(timers.pending() <= 1, 'never more than one dismissal deadline');
  }
  assert.equal(machine.region, 'popup');
  assert.equal(machine.entered, true);
  timers.runAll();
  assert.equal(closed.length, 0, 'the popup stays open for the whole travel');
});

test('a moved popup still closes after the pointer leaves both boxes', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  for (const region of MOVED_POPUP_TRAVEL) machine.setPointerRegion(region);
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), true, 'a real leave still arms the close');
  assert.equal(machine.deadlineMs, 800, 'the user delay owns the leave');
  timers.runAll();
  assert.equal(closed.length, 1);
  assert.equal(machine.open, false);
});

test('unrelated movement never keeps a moved popup open indefinitely', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('dock');
  assert.equal(machine.setPointerRegion('outside'), 'outside');
  assert.equal(timers.pending(), 1);
  // Repeated outside samples must not postpone the armed deadline.
  machine.setPointerRegion('outside');
  machine.setPointerRegion('outside');
  assert.equal(timers.pending(), 1);
  assert.equal(machine.deadlineMs, 800);
  timers.runAll();
  assert.equal(closed.length, 1);
});

test('a modal still holds a moved popup open against a travel sample', () => {
  const { machine, timers } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('dock');
  machine.setSuppressed(true);
  machine.setPointerRegion('outside');
  assert.equal(machine.pending(), false, 'the dialog holds the popup');
  assert.equal(machine.suppressed, true);
  machine.setSuppressed(false);
  assert.equal(machine.pending(), true, 'the leave resumes once the dialog closes');
  timers.runAll();
});

test('a host sample never reopens a popup that already closed', () => {
  const { machine, timers, closed } = machineWith({ closeDelayMs: 800 });
  machine.opened({ source: 'hover' });
  machine.setPointerRegion('popup');
  machine.closed();
  const before = closed.length;
  for (const region of ['dock', 'crossing', 'popup', 'outside']) {
    machine.setPointerRegion(region);
    assert.equal(machine.open, false, 'a late sample is inert');
  }
  assert.equal(timers.pending(), 0);
  assert.equal(closed.length, before);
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

test('the host cursor sample reaches the dismiss machine (UX-DOCK-01)', () => {
  // The Windows host is the only layer that can see the pointer in the desktop
  // gap, so its region has to override the layout budget, and a sample number
  // keeps a region queued before a close from arming the next session.
  assert.match(appJs, /else if \(type === 'hover-pointer-region'\) \{\s*\n\s*this\.applyHoverPointerRegion\(payload\);/);
  assert.match(appJs, /applyHoverPointerRegion\(payload\) \{/);
  assert.match(appJs, /seq > 0 && seq <= this\._hoverRegionSeq/);
  assert.match(appJs, /this\._dismiss\.setPointerRegion\(payload\?\.region\)/);
  assert.match(bridgeJs, /hoverPointerRegion\(region, seq = 0\)/);
  assert.match(bridgeJs, /notifyListeners\('hover-pointer-region', \{/);
  assert.match(mainWindow, /HoverCrossing\.RegionName\(HoverCrossing\.Classify\(/);
  assert.match(mainWindow, /NativeMethods\.TryGetCursorPosition\(out var x, out var y\)/);
  assert.match(mainWindow, /window\.ShavinHost && window\.ShavinHost\.hoverPointerRegion\('\{region\}', \{seq\}\)/);
  assert.match(mainWindow, /source: GetString\(message\.Root, "source"\) \?\? "user"/);
  assert.match(mainWindow, /previousMode == "dock" && IsVisible && TryReadWindowPixels\(out hoverDockRect\)/);
  assert.match(mainWindow, /_mode != "popup" \|\| !IsLoaded \|\| _nativeDragActive/);
  assert.match(mainWindow, /_nativeDragActive \|\| _overlayOpen \|\| _dialogOpen/);
  assert.match(mainWindow, /StopHoverPointerTracking\(\);/);
  // Dragging the dock is not a hover sample: the gesture cancels hover first.
  assert.match(appJs, /beginDockDrag\(detail = \{\}\) \{\s*\n\s*this\._hoverOpen\.cancel\(\)/);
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
  // Escape in a field blurs it first; the search page is the one exception,
  // because its Escape is the way back to the page it was opened from.
  assert.match(appJs, /if \(event\.key === 'Escape' && event\.target\.matches\('input,textarea,select'\)\) \{[\s\S]*?event\.target\.blur\(\);\s*return;/);
  assert.match(appJs, /if \(isSearchView\(this\.viewMode\) && this\._mode === 'full'\) \{\s*\n\s*event\.preventDefault\(\);\s*\n\s*this\.closeSearchView\(\);/);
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
