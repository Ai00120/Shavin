// Dock hover-open contract (DCK-02): the pure state machine, the persisted
// on/off + delay preferences, and the host/UI handshake that keeps the popup
// from stealing focus.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createHoverOpenMachine, hoverOpenAllowed, clampHoverDelay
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

test('the bridge forwards activate/source and the host honours activate:false', () => {
  assert.match(bridgeJs, /mode\(mode, \{ activate = true, source = 'user' \} = \{\}\)/);
  assert.match(bridgeJs, /postMessage\(\{ protocol: 1, action: 'mode', mode, activate, source \}\)/);
  assert.match(mainWindow, /private void SetMode\(string\? mode, bool force = false, bool activate = true(?:, bool animate = true)?(?:, string source = "user")?\)/);
  assert.match(mainWindow, /activate: GetBool\(message\.Root, "activate", true\),\s*\n\s*source: GetString\(message\.Root, "source"\) \?\? "user"\);/);
  assert.match(mainWindow, /ShowActivated = next != "dock" && activate;/);
  assert.match(mainWindow, /if \(activate(?: [^)]*)?\) Activate\(\);/);
});
