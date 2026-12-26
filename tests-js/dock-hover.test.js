// Dock hover-open contract (DCK-02): the pure state machine, the persisted
// on/off + delay preferences, and the host/UI handshake that keeps the popup
// from stealing focus.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createHoverOpenMachine, hoverOpenAllowed, hoverPointerAllowed, clampHoverDelay
} from '../src/ShavinCalendar.App/Web/js/ui/dock-hover.js';
import {
  defaultPreferences, normalizePreferences, describePreferenceIssues,
  createDefaultData, serializeData, parseDataJson, upgradeData,
  HOVER_OPEN_DELAY_MIN_MS, HOVER_OPEN_DELAY_MAX_MS, HOVER_OPEN_DELAY_DEFAULT_MS, SCHEMA_VERSION
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const settingsJs = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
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
  const opened = [];
  const machine = createHoverOpenMachine({
    schedule: timers.schedule,
    cancelSchedule: timers.cancel,
    onOpen: () => opened.push(Date.now()),
    ...overrides
  });
  return { machine, timers, opened };
}

test('pointer enter arms the configured delay and opens only when it elapses', () => {
  const { machine, timers, opened } = machineWith({ delayMs: 300 });
  assert.equal(machine.pending(), false);
  assert.equal(machine.enter({ enabled: true }), true);
  assert.equal(machine.pending(), true);
  assert.deepEqual(timers.delays(), [300], 'the persisted delay is used, not a hard-coded one');
  assert.equal(opened.length, 0, 'entering alone must not open the popup');
  timers.runAll();
  assert.equal(opened.length, 1);
  assert.equal(machine.pending(), false, 'the deadline is cleared once it fired');
});

test('pointer leave before the delay cancels the pending open', () => {
  const { machine, timers, opened } = machineWith({ delayMs: 300 });
  machine.enter({ enabled: true });
  assert.equal(machine.leave(), true, 'leave reports that it cancelled a deadline');
  assert.equal(machine.pending(), false);
  assert.equal(timers.pending(), 0, 'the host timer is cleared, not left to fire');
  timers.runAll();
  assert.equal(opened.length, 0);
  assert.equal(machine.leave(), false, 'leaving with nothing pending is a no-op');
});

test('a repeated enter keeps the original deadline instead of restarting it', () => {
  const { machine, timers } = machineWith({ delayMs: 300 });
  machine.enter({ enabled: true });
  machine.enter({ enabled: true });
  assert.equal(timers.pending(), 1);
  assert.equal(machine.pending(), true);
});

test('hover is suppressed in full mode, behind a modal, and when disabled', () => {
  assert.equal(hoverOpenAllowed({ mode: 'dock', enabled: true, modalOpen: false }), true);
  assert.equal(hoverOpenAllowed({ mode: 'full', enabled: true, modalOpen: false }), false);
  assert.equal(hoverOpenAllowed({ mode: 'popup', enabled: true, modalOpen: false }), false);
  assert.equal(hoverOpenAllowed({ mode: 'dock', enabled: true, modalOpen: true }), false);
  assert.equal(hoverOpenAllowed({ mode: 'dock', enabled: false, modalOpen: false }), false);
  assert.equal(hoverOpenAllowed(), true, 'the dock default allows hover');
});

test('an enter while blocked never arms, and clears a deadline from before', () => {
  const { machine, timers, opened } = machineWith({ delayMs: 300 });
  machine.enter({ enabled: true });
  assert.equal(machine.enter({ enabled: false }), false);
  assert.equal(timers.pending(), 0);
  timers.runAll();
  assert.equal(opened.length, 0);
});

test('delay is clamped to the documented bounds', () => {
  assert.equal(clampHoverDelay(0), HOVER_OPEN_DELAY_MIN_MS);
  assert.equal(clampHoverDelay(-50), HOVER_OPEN_DELAY_MIN_MS);
  assert.equal(clampHoverDelay(99999), HOVER_OPEN_DELAY_MAX_MS);
  assert.equal(clampHoverDelay(250.6), 251);
  assert.equal(clampHoverDelay('not-a-number'), HOVER_OPEN_DELAY_DEFAULT_MS);
  const { machine, timers } = machineWith({ delayMs: 5000 });
  assert.equal(machine.delayMs, HOVER_OPEN_DELAY_MAX_MS);
  machine.setDelay(50);
  assert.equal(machine.delayMs, HOVER_OPEN_DELAY_MIN_MS);
  machine.enter({ enabled: true });
  assert.deepEqual(timers.delays(), [HOVER_OPEN_DELAY_MIN_MS]);
});

test('hover on/off and delay are validated preferences with stable defaults', () => {
  assert.equal(defaultPreferences().hoverOpenEnabled, true);
  assert.equal(defaultPreferences().hoverOpenDelayMs, HOVER_OPEN_DELAY_DEFAULT_MS);
  assert.equal(normalizePreferences({ hoverOpenEnabled: false }).hoverOpenEnabled, false);
  assert.equal(normalizePreferences({ hoverOpenDelayMs: 500 }).hoverOpenDelayMs, 500);
  assert.equal(normalizePreferences({ hoverOpenDelayMs: 10 }).hoverOpenDelayMs, HOVER_OPEN_DELAY_DEFAULT_MS);
  assert.equal(normalizePreferences({ hoverOpenDelayMs: '500' }).hoverOpenDelayMs, HOVER_OPEN_DELAY_DEFAULT_MS);
  assert.equal(normalizePreferences({ hoverOpenEnabled: 'yes' }).hoverOpenEnabled, true);
  assert.deepEqual(describePreferenceIssues({ hoverOpenDelayMs: 99999 }).invalid, ['hoverOpenDelayMs']);
});

test('a damaged hover key does not poison the rest of the settings', () => {
  const preferences = normalizePreferences({ hoverOpenDelayMs: -1, hoverOpenEnabled: false, dockSize: 'large', theme: 'light' });
  assert.equal(preferences.hoverOpenDelayMs, HOVER_OPEN_DELAY_DEFAULT_MS);
  assert.equal(preferences.hoverOpenEnabled, false);
  assert.equal(preferences.dockSize, 'large');
  assert.equal(preferences.theme, 'light');
});

test('hover preferences survive a save/load round-trip without a schema change', () => {
  const data = createDefaultData();
  data.preferences.hoverOpenEnabled = false;
  data.preferences.hoverOpenDelayMs = 500;
  const restored = upgradeData(parseDataJson(serializeData(data)));
  assert.equal(restored.schemaVersion, SCHEMA_VERSION);
  assert.equal(restored.preferences.hoverOpenEnabled, false);
  assert.equal(restored.preferences.hoverOpenDelayMs, 500);
});

test('the UI wires pointer enter/leave to the machine and keeps click immediate', () => {
  assert.match(appJs, /dockOrb\.addEventListener\('pointerenter'/);
  assert.match(appJs, /dockOrb\.addEventListener\('pointerleave'/);
  assert.match(appJs, /this\._hoverOpen\.enter\(\{ enabled: hoverOpenAllowed\(this\.hoverGate\(\)\) \}\)/);
  assert.match(appJs, /click\('dockBtn', \(event\) => \{[\s\S]*?this\._hoverReopenBlocked = false;[\s\S]*?this\.openPopup\(\{ source: 'click' \}\);/);
  assert.match(appJs, /this\.openPopup\(\{ source: 'hover', activate: false \}\)/);
});

test('hover settings are editable and applied', () => {
  assert.match(settingsJs, /hoverOpenEnabled/);
  assert.match(settingsJs, /hoverOpenDelayMs/);
  assert.match(appJs, /syncHoverSettings\(\)/);
  assert.match(appJs, /this\._hoverOpen\.setDelay\(this\.prefs\.hoverOpenDelayMs\)/);
});

test('the lifecycle is bounded and every state is one of the six', () => {
  const { machine, timers } = machineWith({ delayMs: 300 });
  const seen = new Set();
  const observe = () => { seen.add(machine.state); assert.ok(
    ['idle', 'pending', 'opening', 'open', 'closing', 'dragging'].includes(machine.state),
    `unknown hover state ${machine.state}`); };
  observe();
  machine.enter({ enabled: true }); observe();
  timers.runAll(); observe();
  assert.equal(machine.state, 'opening', 'the request is sent but not yet confirmed');
  assert.equal(machine.confirmOpened(), true); observe();
  assert.equal(machine.state, 'open');
  assert.equal(machine.beginClosing(), true); observe();
  assert.equal(machine.confirmClosed(), true); observe();
  assert.equal(machine.state, 'idle');
  assert.equal(machine.beginDrag(), true); observe();
  assert.equal(machine.state, 'dragging');
  assert.equal(machine.endDrag(), true); observe();
  assert.equal(seen.has('idle') && seen.has('pending') && seen.has('opening') &&
    seen.has('open') && seen.has('closing') && seen.has('dragging'), true);
});

test('one hover session sends exactly one opening request', () => {
  const { machine, timers, opened } = machineWith({ delayMs: 300 });
  machine.enter({ enabled: true });
  // Repeated boundary events, a slow approach and a stationary pointer all
  // arrive as more enter calls; none may add a request.
  machine.enter({ enabled: true });
  machine.enter({ enabled: true });
  assert.equal(timers.pending(), 1, 'one deadline, not one per event');
  timers.runAll();
  assert.equal(opened.length, 1);
  // The machine is opening: every further enter is refused until the host
  // confirms, so a delayed acknowledgement cannot produce a second request.
  assert.equal(machine.enter({ enabled: true }), false);
  assert.equal(opened.length, 1);
  machine.confirmOpened();
  assert.equal(machine.state, 'open');
  assert.equal(machine.enter({ enabled: true }), false, 'an open popup is not a new hover session');
  machine.beginClosing();
  machine.confirmClosed();
  assert.equal(machine.enter({ enabled: true }), true, 'a new session may arm after confirmation');
});

test('the opening guard is released by confirmation, cancellation or failure only', () => {
  const { machine, timers, opened } = machineWith({ delayMs: 300 });
  machine.enter({ enabled: true });
  timers.runAll();
  assert.equal(machine.state, 'opening');
  // A leave while the request is in flight is not a cancellation: the host
  // still has the request and the UI must wait for its answer.
  assert.equal(machine.leave(), false);
  assert.equal(machine.state, 'opening');
  assert.equal(machine.confirmOpened(), true);
  assert.equal(machine.state, 'open');
  // A second confirmation is a no-op, not a new transition.
  assert.equal(machine.confirmOpened(), false);
  // A genuine failure returns to idle and lets a later session arm again.
  machine.beginClosing();
  assert.equal(machine.confirmClosed(), true);
  machine.enter({ enabled: true });
  timers.runAll();
  assert.equal(machine.state, 'opening');
  assert.equal(machine.failOpening(), true);
  assert.equal(machine.state, 'idle');
  assert.equal(machine.enter({ enabled: true }), true);
  // The failed session's request was still the one request of that session,
  // and the next session may arm again.
  assert.equal(opened.length, 2, 'each session sent its single request exactly once');
});

test('a refused request releases the pending delay without holding the guard', () => {
  // onOpen returns false when the gate closes between the deadline and the
  // request (a modal opened, the mode changed). The machine must go back to
  // idle rather than sit in opening forever.
  const { machine, timers } = machineWith({
    delayMs: 300,
    onOpen: () => false
  });
  machine.enter({ enabled: true });
  timers.runAll();
  assert.equal(machine.state, 'idle');
  assert.equal(machine.enter({ enabled: true }), true);
});

test('hover ignores touch and accepts mouse and hover-capable pen', () => {
  assert.equal(hoverPointerAllowed('mouse'), true);
  assert.equal(hoverPointerAllowed('pen'), true);
  assert.equal(hoverPointerAllowed('touch'), false);
  assert.equal(hoverPointerAllowed('MOUSE'), true, 'the engine casing is not significant');
  assert.equal(hoverPointerAllowed(undefined), true, 'a synthetic event keeps the documented default');
  assert.equal(hoverPointerAllowed(''), true);
});

test('the gate also honours the transition guard and the drag state', () => {
  const base = { mode: 'dock', enabled: true, modalOpen: false };
  assert.equal(hoverOpenAllowed({ ...base, surfaceSwitching: true }), false);
  assert.equal(hoverOpenAllowed({ ...base, opening: true }), false);
  assert.equal(hoverOpenAllowed({ ...base, dragging: true }), false);
  assert.equal(hoverOpenAllowed({ ...base, surfaceSwitching: false, opening: false, dragging: false }), true);
});

test('the controller gate exposes the guard, the switch and the drag state', () => {
  assert.match(appJs, /surfaceSwitching: this\._surfaceSwitchTarget !== null/);
  assert.match(appJs, /opening: this\._hoverOpening/);
  assert.match(appJs, /dragging: Boolean\(this\._activeDockDragId\) \|\| this\._dockDrag\.dragging/);
});

test('the controller sends one guarded request and releases it on host confirmation', () => {
  assert.match(appJs, /if \(this\._hoverOpening\) return false;/);
  assert.match(appJs, /this\._hoverOpening = true;/);
  assert.match(appJs, /this\._hoverOpeningSession = sessionId;/);
  assert.match(appJs, /releaseHoverOpening\(\{ confirmed = true \} = \{\}\) \{/);
  assert.match(appJs, /this\._hoverOpen\.confirmOpened\(\);[\s\S]*?this\.releaseHoverOpening\(\{ confirmed: true \}\);/);
  assert.match(appJs, /this\._hoverOpen\.confirmClosed\(\);[\s\S]*?this\.releaseHoverOpening\(\{ confirmed: true \}\);/);
  // A host answer for another surface cancels the pending hover request.
  assert.match(appJs, /else if \(this\._hoverOpening && next !== 'popup'\) \{[\s\S]*?this\.releaseHoverOpening\(\{ confirmed: false \}\);/);
  // The failure detector releases the guard without confirming the popup.
  assert.match(appJs, /releaseHoverOpening\(\{ confirmed: false \}\)/);
  assert.match(appJs, /if \(!confirmed\) this\._hoverOpen\.failOpening\(\);/);
});

test('the orb arms hover only for a hover-capable pointer and tracks the drag state', () => {
  assert.match(appJs, /if \(!hoverPointerAllowed\(event\.pointerType\)\) return;/);
  assert.match(appJs, /this\._hoverOpen\.beginDrag\(\);/);
  assert.match(appJs, /this\._hoverOpen\.endDrag\(\);/);
});

test('a drag cannot be mistaken for a fresh hover approach', () => {
  const { machine, timers, opened } = machineWith({ delayMs: 300 });
  machine.enter({ enabled: true });
  assert.equal(machine.beginDrag(), true, 'a press during the delay owns the pointer');
  assert.equal(timers.pending(), 0, 'the pending deadline is dropped');
  timers.runAll();
  assert.equal(opened.length, 0);
  assert.equal(machine.state, 'dragging');
  assert.equal(machine.enter({ enabled: true }), false);
  machine.endDrag();
  assert.equal(machine.enter({ enabled: true }), true);
});

test('twenty consecutive hover sessions each produce exactly one request', () => {
  const { machine, timers, opened } = machineWith({ delayMs: 100 });
  for (let cycle = 0; cycle < 20; cycle += 1) {
    machine.enter({ enabled: true });
    machine.enter({ enabled: true });
    timers.runAll();
    assert.equal(opened.length, cycle + 1, `cycle ${cycle + 1} produced ${opened.length} requests`);
    machine.confirmOpened();
    machine.beginClosing();
    machine.confirmClosed();
    assert.equal(machine.state, 'idle');
  }
  assert.equal(opened.length, 20);
});

test('the host tracker owns one session, coalesces samples and drops stale replies', () => {
  assert.match(mainWindow, /private int _hoverPointerSession;/);
  assert.match(mainWindow, /private bool _hoverPointerInFlight;/);
  assert.match(mainWindow, /_hoverPointerSession\+\+;/);
  // A new session invalidates in-flight work from the previous one.
  assert.match(mainWindow, /if \(session != _hoverPointerSession\) return;/);
  // Identical regions are not reported again.
  assert.match(mainWindow, /if \(string\.Equals\(region, _hoverPointerRegion, StringComparison\.Ordinal\)\) return;/);
  // One send at a time; the newest sample is coalesced instead of queued.
  assert.match(mainWindow, /if \(_hoverPointerInFlight\)[\s\S]*?_hoverPointerPendingRegion = region;/);
  // Stopping clears the queue and the in-flight flag.
  assert.match(mainWindow, /_hoverPointerPendingRegion = null;[\s\S]*?_hoverPointerSession\+\+;[\s\S]*?_hoverPointerInFlight = false;/);
  // Tracking is only started for a hover-opened popup from the dock.
  assert.match(mainWindow, /next == "popup" && !activate &&[\s\S]*?source, "hover", StringComparison\.Ordinal\) &&[\s\S]*?previousMode == "dock"/);
  // A non-popup mode stops the tracker, and a suppressed tick keeps the last
  // region instead of reporting "outside".
  assert.match(mainWindow, /if \(next != "popup"\) StopHoverPointerTracking\(\);/);
  assert.match(mainWindow, /if \(!IsLoaded \|\| _nativeDragActive \|\| _overlayOpen \|\| _dialogOpen \|\|\r?\n\s*WindowState == WindowState\.Minimized\) return;/);
  assert.doesNotMatch(mainWindow, /HoverPointerPollMs = \d{4,}/, 'the poll interval is not inflated to hide the problem');
});

test('the bridge forwards activate/source and the host honours activate:false', () => {
  assert.match(bridgeJs, /mode\(mode, \{ activate = true, source = 'user' \} = \{\}\)/);
  assert.match(bridgeJs, /postMessage\(\{ protocol: 1, action: 'mode', mode, activate, source \}\)/);
  assert.match(mainWindow, /private void SetMode\(string\? mode, bool force = false, bool activate = true(?:, bool animate = true)?(?:, string source = "user")?\)/);
  assert.match(mainWindow, /activate: GetBool\(message\.Root, "activate", true\),\s*\n\s*source: GetString\(message\.Root, "source"\) \?\? "user"\);/);
  assert.match(mainWindow, /ShowActivated = next != "dock" && activate;/);
  assert.match(mainWindow, /if \(activate(?: [^)]*)?\) Activate\(\);/);
});
