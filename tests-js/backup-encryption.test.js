// BACKUP-UI-01 — the user-facing encrypted backup contract.
//
// The cryptography and the container format stay in Core (ADR-015); this suite
// guards the UI half: the passphrase rule mirrors the host, every host result
// code has a localized message, the dialogs never store or log a passphrase,
// and a restore cannot replace the live document without the shared
// confirmation step.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CONTAINER_EXTENSION,
  CONTAINER_FORMAT_VERSION,
  CONTAINER_ITERATIONS,
  ENCRYPTED_BACKUP_WARNINGS,
  PASSPHRASE_MAX_LENGTH,
  PASSPHRASE_MIN_LENGTH,
  PASSPHRASE_MISMATCH,
  confirmationProblem,
  errorMessageKey,
  knownErrorCodes,
  passphraseProblem
} from '../src/ShavinCalendar.App/Web/js/core/backup-encryption.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';
import { defaultPreferences, createDefaultData, serializeData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const policyCs = read('src/ShavinCalendar.Core/BackupEncryptionPolicy.cs');
const containerCs = read('src/ShavinCalendar.Core/EncryptedBackupContainer.cs');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const settingsJs = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const dialogJs = read('src/ShavinCalendar.App/Web/js/ui/backup-encryption.js');
const coreJs = read('src/ShavinCalendar.App/Web/js/core/backup-encryption.js');

const csConstant = (name, pattern = `public const (?:int|string) ${name} = ([^;]+);`) => {
  const match = policyCs.match(new RegExp(pattern));
  assert.ok(match, `BackupEncryptionPolicy must declare ${name}`);
  return match[1].trim().replace(/_/g, '');
};

// Every result code the service can return, read from the real C# source.
const hostErrorCodes = (() => {
  const start = policyCs.indexOf('public static class BackupEncryptionErrors');
  const end = policyCs.indexOf('}', start);
  assert.ok(start > 0 && end > start, 'BackupEncryptionErrors must be declared');
  return [...policyCs.slice(start, end).matchAll(/public const string \w+ = "([a-z0-9-]+)";/g)]
    .map((match) => match[1]);
})();

const translatedKeys = (file) => {
  const keys = new Set();
  for (const match of file.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)) keys.add(match[1]);
  for (const match of file.matchAll(/errorMessageKey\(/g)) keys.add('errorMessageKey');
  return keys;
};

const hasBoth = (key) =>
  Object.prototype.hasOwnProperty.call(STRINGS.fa, key) && Object.prototype.hasOwnProperty.call(STRINGS.en, key);

test('the passphrase and container limits mirror the host policy', () => {
  assert.equal(PASSPHRASE_MIN_LENGTH, Number(csConstant('MinPassphraseLength')));
  assert.equal(PASSPHRASE_MAX_LENGTH, Number(csConstant('MaxPassphraseLength')));
  assert.equal(CONTAINER_FORMAT_VERSION, Number(csConstant('FormatVersion')));
  assert.equal(CONTAINER_ITERATIONS, Number(csConstant('DefaultIterations')));
  assert.equal(`"${CONTAINER_EXTENSION}"`, csConstant('ContainerExtension'));
  // The documented work factor is the default the container writes.
  assert.match(policyCs, /DefaultIterations = 600_000/);
  assert.match(containerCs, /int iterations = BackupEncryptionPolicy\.DefaultIterations/);
});

test('the passphrase rule matches the host and refuses the predictable mistakes', () => {
  assert.equal(passphraseProblem(''), 'passphrase-missing');
  assert.equal(passphraseProblem(null), 'passphrase-missing');
  assert.equal(passphraseProblem('short'), 'passphrase-too-short');
  assert.equal(passphraseProblem('a'.repeat(11)), 'passphrase-too-short');
  assert.equal(passphraseProblem('a'.repeat(PASSPHRASE_MAX_LENGTH + 1)), 'passphrase-too-long');
  assert.equal(passphraseProblem('correct horse\u0007battery'), 'passphrase-control-character');
  assert.equal(passphraseProblem(' correct horse battery'), 'passphrase-edge-whitespace');
  assert.equal(passphraseProblem('correct horse battery '), 'passphrase-edge-whitespace');
  assert.equal(passphraseProblem('aaaaaaaaaaaa'), 'passphrase-repeated-character');
  assert.equal(passphraseProblem('correct horse battery'), null);
  assert.equal(passphraseProblem('ab'.repeat(PASSPHRASE_MAX_LENGTH / 2)), null, 'the maximum length is accepted');
  // A surrogate pair is two UTF-16 units, exactly as the host counts it.
  assert.equal(passphraseProblem('😀'.repeat(5)), 'passphrase-too-short', '10 UTF-16 units is too short');
  assert.equal(passphraseProblem('😀'.repeat(6)), null, '12 UTF-16 units is accepted');
});

test('the confirmation must match before a passphrase is sent', () => {
  assert.equal(confirmationProblem('correct horse battery', 'correct horse battery'), null);
  assert.equal(confirmationProblem('correct horse battery', 'correct horse batterY'), PASSPHRASE_MISMATCH);
  assert.equal(errorMessageKey(PASSPHRASE_MISMATCH), 'encryptedErrorPassphraseMismatch');
});

test('every host result code has its own localized message in both languages', () => {
  assert.ok(hostErrorCodes.length >= 20, `expected the real code list, found ${hostErrorCodes.length}`);
  for (const code of hostErrorCodes) {
    const key = errorMessageKey(code);
    assert.notEqual(key, 'encryptedBackupFailed', `host code "${code}" must not fall back to the generic text`);
    assert.ok(hasBoth(key), `message key "${key}" for "${code}" must exist in fa and en`);
  }
  assert.ok(knownErrorCodes().length >= hostErrorCodes.length);
  // An unknown code is a generic failure, never the raw code.
  assert.equal(errorMessageKey('something-new'), 'encryptedBackupFailed');
  assert.equal(errorMessageKey(undefined), 'encryptedBackupFailed');
  assert.ok(hasBoth('encryptedBackupFailed'));
});

test('the enable warnings the host returns are the ones the dialog explains', () => {
  const start = policyCs.indexOf('EnableWarnings { get; }');
  const end = policyCs.indexOf('};', start);
  const declared = [...policyCs.slice(start, end).matchAll(/BackupEncryptionWarnings\.(\w+)/g)].length;
  assert.equal(declared, ENCRYPTED_BACKUP_WARNINGS.length, 'the host and the UI must list the same warnings');
  for (const code of ENCRYPTED_BACKUP_WARNINGS) {
    assert.match(policyCs, new RegExp(`"${code}"`), `BackupEncryptionWarnings must declare ${code}`);
  }
});

test('every string the dialogs use exists in both languages', () => {
  const keys = new Set([...translatedKeys(settingsJs), ...translatedKeys(dialogJs)]);
  keys.delete('errorMessageKey');
  assert.ok(keys.size > 30, `expected the real dialog text, found ${keys.size}`);
  for (const key of keys) {
    if (key.startsWith('encrypted')) assert.ok(hasBoth(key), `${key} must exist in fa and en`);
  }
  // Every message the error mapping can produce is a real key as well.
  for (const code of [...hostErrorCodes, PASSPHRASE_MISMATCH, 'unsupported']) {
    assert.ok(hasBoth(errorMessageKey(code)), `${errorMessageKey(code)} must exist in fa and en`);
  }
});

test('the encrypted backup is a separate, labelled option beside the plaintext one', () => {
  assert.match(settingsJs, /dataset: \{ encryptedBackupCreate: '' \}/);
  assert.match(settingsJs, /dataset: \{ encryptedBackupRestore: '' \}/);
  assert.match(settingsJs, /openEncryptedBackupCreate\(state, \{ reopen:/);
  assert.match(settingsJs, /openEncryptedBackupRestore\(state, \{ reopen:/);
  // The plaintext actions are untouched and stay the default path.
  assert.match(settingsJs, /bridge\.backupNow\(\)/);
  assert.match(settingsJs, /bridge\.restoreBackup\(backupSelect\.value\)/);
  assert.match(settingsJs, /encryptedBackupPlaintextHint/);
});

test('the dialogs use password fields and clear them before the bridge call', () => {
  assert.ok((dialogJs.match(/field\('password'/g) || []).length >= 1, 'the passphrase is typed into a password field');
  assert.equal((dialogJs.match(/passwordField\(/g) || []).length, 3, 'three password fields are built by one helper');
  assert.match(dialogJs, /passwordField\('encryptedBackupPassword', 'new-password'\)/);
  assert.match(dialogJs, /passwordField\('encryptedBackupConfirm', 'new-password'\)/);
  assert.match(dialogJs, /passwordField\('encryptedBackupRestorePassword', 'current-password'\)/);
  assert.match(dialogJs, /autocomplete,/);
  assert.match(dialogJs, /password\.value = '';/);
  assert.match(dialogJs, /confirmation\.value = '';/);
  // Cleared before the request, not after it.
  const submit = dialogJs.slice(dialogJs.indexOf('async function submit()'));
  const clearAt = submit.indexOf("password.value = '';");
  const callAt = submit.indexOf('bridge.createEncryptedBackup');
  assert.ok(clearAt > 0 && callAt > clearAt, 'the field is cleared before the passphrase is sent');
});

test('nothing in the UI stores, logs, or renders a passphrase', () => {
  for (const source of [dialogJs, coreJs]) {
    for (const sink of ['localStorage', 'sessionStorage', 'console.', 'fetch(', 'XMLHttpRequest', '.innerHTML', 'document.cookie']) {
      assert.ok(!source.includes(sink), `the encrypted backup UI must not use ${sink}`);
    }
    assert.doesNotMatch(source, /updatePrefs\(/, 'no preference write belongs to this workflow');
    assert.doesNotMatch(source, /persist\(/, 'the workflow never saves the document itself');
  }
  // The bridge only posts the passphrase as a request field.
  // The host receives the acknowledgement the user gave, not a hardcoded one.
  assert.match(bridgeJs, /request\('createEncryptedBackup', \{ passphrase, acknowledgeUnrecoverable: acknowledgeUnrecoverable === true \}/);
  assert.match(dialogJs, /bridge\.createEncryptedBackup\(passphrase, acknowledged\)/);
  assert.match(bridgeJs, /request\('restoreEncryptedBackup', \{ passphrase \}/);
  // The document and its defaults never gain a passphrase field.
  const preferences = defaultPreferences();
  for (const key of Object.keys(preferences)) assert.doesNotMatch(key, /passphrase|passwd|secret/i);
  assert.doesNotMatch(serializeData(createDefaultData()), /"passphrase"/i);
});

test('the host never logs a passphrase and only allow-lists the two actions', () => {
  for (const match of mainWindow.matchAll(/AppLog\.\w+\([^;]*\)/gs)) {
    assert.doesNotMatch(match[0], /passphrase/i, 'a log line must never carry the passphrase');
  }
  const allowed = validator.slice(
    validator.indexOf('AllowedActions = new HashSet<string>'),
    validator.indexOf('};', validator.indexOf('AllowedActions = new HashSet<string>')));
  assert.match(allowed, /"createEncryptedBackup"/);
  assert.match(allowed, /"restoreEncryptedBackup"/);
  // The host validates the passphrase, the acknowledgement and the enable plan
  // before creating anything.
  assert.match(mainWindow, /BackupEncryptionPolicy\.PassphraseProblem\(passphrase\)/);
  assert.match(mainWindow, /PlanEnable\(acknowledgeUnrecoverable: true\)/);
});

test('a restore is confirmed before the live document is replaced', () => {
  const restore = dialogJs.slice(dialogJs.indexOf('export function openEncryptedBackupRestore'));
  const confirmAt = restore.indexOf('openConfirm(');
  const replaceAt = restore.indexOf('state.replaceData(');
  assert.ok(confirmAt > 0, 'the restore dialog must ask for confirmation');
  assert.ok(replaceAt > confirmAt, 'replaceData must only run after the confirmation');
  assert.match(restore, /if \(!confirmed\)/);
  // The confirmation text says a safety backup was created.
  assert.ok(hasBoth('encryptedBackupRestoreConfirm'));
  assert.ok(hasBoth('encryptedBackupRestoreKept'));
});

test('the browser build reports the feature as unavailable instead of pretending', () => {
  assert.match(bridgeJs, /createEncryptedBackup\(passphrase, acknowledgeUnrecoverable\) \{[\s\S]*?\{ ok: false, unsupported: true \}/);
  assert.match(bridgeJs, /restoreEncryptedBackup\(passphrase\) \{[\s\S]*?\{ ok: false, unsupported: true \}/);
  assert.ok(hasBoth('encryptedBackupUnsupported'));
  // The settings buttons refuse before opening a dialog without a host.
  assert.match(settingsJs, /if \(!bridge\.isHost\) \{ showToast\(t\('encryptedBackupUnsupported'\), 'error'\); return; \}/);
});
