// SHV-01: startup duplication and the single-instance shutdown race.
//
// The host is WPF and cannot run on a Linux build host, so the decisions live in
// Core (InstanceSignalPlan, ActivationGuard, ShutdownLifecycle,
// StartupShortcutPolicy) and are executed by the Core test project. This file
// checks the wiring those tests cannot see: that App/MainWindow really call the
// policies, and in the right order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

const app = read('src/ShavinCalendar.App/App.xaml.cs');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const legacyShortcut = read('src/ShavinCalendar.App/LegacyStartupShortcut.cs');
const startupRegistration = read('src/ShavinCalendar.App/StartupRegistration.cs');
const installer = read('installer/ShavinCalendar.nsi');
const signals = read('src/ShavinCalendar.Core/InstanceSignals.cs');
const activation = read('src/ShavinCalendar.Core/ActivationGuard.cs');

function slice(source, start, end) {
  const startIndex = source.indexOf(start);
  assert.notEqual(startIndex, -1, `missing ${start}`);
  const endIndex = source.indexOf(end, startIndex + start.length);
  assert.notEqual(endIndex, -1, `missing ${end} after ${start}`);
  return source.slice(startIndex, endIndex);
}

function indexOfOrFail(source, needle) {
  const index = source.indexOf(needle);
  assert.notEqual(index, -1, `missing ${needle}`);
  return index;
}

const secondaryBranch = slice(app, 'if (!_ownsMutex)', '// Older preview builds');
const explicitQuitBranch = slice(app, 'if (e.Args.Any(arg => arg.Equals("--quit"', '// The activation event is created');
const onExit = slice(app, 'protected override void OnExit', 'private static void Wake');
const activationMethod = slice(mainWindow, 'public void ActivateFromExternalLaunch', 'private void OnSourceInitialized');
const onClosing = slice(mainWindow, 'private void OnClosing', 'private void OnClosed');
const shutdownApplication = slice(mainWindow, 'public async void ShutdownApplication', '// Windows logoff/shutdown raises SessionEnding');
const sessionEnding = slice(mainWindow, 'internal void HandleSessionEnding', 'private static class NativeMethods');

test('a second launch activates the primary and leaves without signalling quit', () => {
  assert.match(secondaryBranch, /_activateSignal\.Set\(\)/);
  assert.match(secondaryBranch, /Shutdown\(\);/);
  assert.doesNotMatch(secondaryBranch, /_quitSignal/, 'the secondary must not touch the primary quit event');

  // --quit is the documented installer contract and stays an explicit request.
  assert.match(explicitQuitBranch, /new EventWaitHandle\(false, EventResetMode\.AutoReset, quitName\)/);
  assert.match(explicitQuitBranch, /quit\.Set\(\);/);
});

test('OnExit wakes the shared events only as the mutex owner with live listeners', () => {
  assert.match(onExit, /InstanceSignalPlan\.ForExit\(\s*_ownsMutex,\s*_activationThread is \{ IsAlive: true \},\s*_quitThread is \{ IsAlive: true \},\s*_reminderTickThread is \{ IsAlive: true \}\)/);
  assert.match(onExit, /if \(signals\.SetActivate\) Wake\(_activateSignal, "ActivateSignalWake"\);/);
  assert.match(onExit, /if \(signals\.SetQuit\) Wake\(_quitSignal, "QuitSignalWake"\);/);
  assert.match(onExit, /if \(signals\.SetReminderTick\) Wake\(_reminderTickSignal, "ReminderTickSignalWake"\);/);
  assert.match(onExit, /if \(signals\.ReleaseMutex\) _instanceMutex\?\.ReleaseMutex\(\);/);
  assert.doesNotMatch(onExit, /_quitSignal\?\.Set\(\)/, 'OnExit must not set the quit event unconditionally');
  assert.doesNotMatch(onExit, /_activateSignal\?\.Set\(\)/);
});

test('the Core policy refuses every event for a non-owner', () => {
  assert.match(signals, /if \(!ownsInstanceMutex\) return None;/);
  assert.match(signals, /ReleaseMutex: true/);
});

test('activation is refused before SetMode or Activate can run', () => {
  const guard = indexOfOrFail(activationMethod, '_lifecycle.CanActivate(IsLoaded, Dispatcher.HasShutdownStarted)');
  const refusal = indexOfOrFail(activationMethod, 'ActivationBlockReason.None');
  const firstSetMode = indexOfOrFail(activationMethod, 'SetMode(_mode, force: true, activate: true);');
  const nativeActivate = indexOfOrFail(activationMethod, '            Activate();');

  assert.ok(guard < firstSetMode, 'the lifecycle guard must run before SetMode');
  assert.ok(guard < nativeActivate, 'the lifecycle guard must run before Activate');
  assert.ok(refusal < firstSetMode);
  assert.match(activationMethod, /External activation ignored\. Reason=\{ActivationGuard\.Describe\(reason\)\}/);
});

test('a late activation failure is logged locally, not raised as a dispatcher error', () => {
  assert.match(activationMethod, /try\s*\{[\s\S]*?\}\s*catch \(Exception error\)\s*\{[\s\S]*?AppLog\.Exception\("ExternalActivation", error\);/);
  assert.match(app, /window\.ActivateFromExternalLaunch\(\);[\s\S]*?catch \(Exception error\)[\s\S]*?AppLog\.Exception\("SingleInstanceActivationDispatch", error\);/);
});

test('closing the surface returns to the dock without committing the exit', () => {
  assert.match(onClosing, /if \(_lifecycle\.ExitCommitted\) return;/);
  assert.match(onClosing, /e\.Cancel = true;/);
  assert.doesNotMatch(onClosing, /BeginShutdown|CommitExit|CancelShutdown/);
});

test('the shutdown paths own the lifecycle transitions', () => {
  assert.match(shutdownApplication, /if \(!_lifecycle\.BeginShutdown\(\)\) return;/);
  assert.match(shutdownApplication, /_lifecycle\.CancelShutdown\(\);/, 'declining the save prompt keeps the window activatable');
  assert.match(shutdownApplication, /_lifecycle\.CommitExit\(\);/);
  assert.match(sessionEnding, /_lifecycle\.CommitExit\(\);/);
});

test('a legacy startup shortcut is verified before it is deleted', () => {
  const ownership = indexOfOrFail(legacyShortcut, 'StartupShortcutPolicy.IsOwnedShortcut(path, target, Environment.ProcessPath)');
  const deletion = indexOfOrFail(legacyShortcut, 'File.Delete(path);');
  assert.ok(ownership < deletion, 'the owned-shortcut policy must run before the delete');
  assert.match(legacyShortcut, /Type\.GetTypeFromProgID\("WScript\.Shell"\)/);
  assert.match(legacyShortcut, /"CreateShortcut"/);
  assert.match(legacyShortcut, /"TargetPath"/);
  assert.match(legacyShortcut, /if \(string\.IsNullOrWhiteSpace\(startup\)\) return;/);
  assert.match(legacyShortcut, /Legacy startup shortcut kept\. Reason=not-owned/);

  const secondaryEnd = indexOfOrFail(app, 'if (!_ownsMutex)');
  const cleanup = indexOfOrFail(app, 'LegacyStartupShortcut.RemoveIfOwned();');
  assert.ok(cleanup > secondaryEnd, 'only the instance owner runs the cleanup');
});

test('startup stays one HKCU Run entry with one value name', () => {
  const appValueName = startupRegistration.match(/ValueName = "([^"]+)"/)?.[1];
  const installerValueName = installer.match(/WriteRegStr HKCU "\$\{RUN_REG\}" "([^"]+)"/)?.[1];
  assert.equal(appValueName, 'ShavinCalendar');
  assert.equal(installerValueName, appValueName, 'the app and the installer write the same Run value');
  assert.match(installer, /!define RUN_REG "Software\\Microsoft\\Windows\\CurrentVersion\\Run"/);
  assert.doesNotMatch(installer, /CreateShortcut "\$APPDATA[\s\S]*?Startup/i, 'the installer never creates a second startup mechanism');
  assert.doesNotMatch(startupRegistration, /SpecialFolder\.Startup/, 'the settings toggle never writes a Startup-folder shortcut');
});

test('the Core policies declare the close-versus-activate precedence once', () => {
  assert.match(activation, /public enum ActivationBlockReason/);
  const committed = indexOfOrFail(activation, 'if (exitCommitted) return ActivationBlockReason.ExitCommitted;');
  const shutdown = indexOfOrFail(activation, 'if (shutdownInProgress) return ActivationBlockReason.ShutdownInProgress;');
  const notLoaded = indexOfOrFail(activation, 'if (!isLoaded) return ActivationBlockReason.WindowNotLoaded;');
  assert.ok(committed < shutdown, 'a committed exit is the strongest refusal');
  assert.ok(shutdown < notLoaded);
  assert.match(activation, /public sealed class ShutdownLifecycle/);
});
