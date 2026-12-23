// User-facing contract of the optional encrypted backup (BACKUP-UI-01).
//
// The container format, the work factor and every limit are owned by the host
// (BackupEncryptionPolicy.cs / EncryptedBackupContainer.cs).  This module only
// mirrors the passphrase rule the dialog has to check before a passphrase is
// sent, and maps the host's result codes to message keys so no raw code is ever
// shown to the user.  It is pure: no DOM, no storage, no network, no logging.
// A passphrase passed through these functions is never kept.

export const PASSPHRASE_MIN_LENGTH = 12;
export const PASSPHRASE_MAX_LENGTH = 1024;
export const CONTAINER_EXTENSION = '.enc';
export const CONTAINER_FORMAT_VERSION = 1;
export const CONTAINER_ITERATIONS = 600000;

// The host answers with a code, never a message.
export const PASSPHRASE_PROBLEMS = Object.freeze({
  missing: 'passphrase-missing',
  tooShort: 'passphrase-too-short',
  tooLong: 'passphrase-too-long',
  control: 'passphrase-control-character',
  edgeWhitespace: 'passphrase-edge-whitespace',
  repeated: 'passphrase-repeated-character'
});

// A confirmation field that does not match is a UI-only code: the host never
// receives a passphrase that was not typed twice.
export const PASSPHRASE_MISMATCH = 'passphrase-mismatch';

// The five warnings the host returns before the switch may move.
export const ENCRYPTED_BACKUP_WARNINGS = Object.freeze([
  'passphrase-is-the-only-key',
  'no-recovery-escrow',
  'plaintext-backup-is-the-recovery-path',
  'export-creates-plaintext',
  'rotation-cannot-recover-a-lost-passphrase'
]);

// .NET `char.IsWhiteSpace`: the JS `\s` class differs (it accepts U+FEFF and
// rejects U+0085), so the set is written out to keep the two rules identical.
function isHostWhitespace(code) {
  return (code >= 0x0009 && code <= 0x000d) || code === 0x0020 || code === 0x0085 ||
    code === 0x00a0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;
}

// .NET `char.IsControl`: the Cc category only.
function isHostControl(code) {
  return (code >= 0x0000 && code <= 0x001f) || (code >= 0x007f && code <= 0x009f);
}

/**
 * The reason a passphrase cannot be used to create a container, or `null`.
 * Opening a container does not apply this rule: an old passphrase must always
 * still open the file it sealed.
 */
export function passphraseProblem(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length === 0) return PASSPHRASE_PROBLEMS.missing;
  if (passphrase.length < PASSPHRASE_MIN_LENGTH) return PASSPHRASE_PROBLEMS.tooShort;
  if (passphrase.length > PASSPHRASE_MAX_LENGTH) return PASSPHRASE_PROBLEMS.tooLong;
  for (const character of passphrase) {
    if (isHostControl(character.codePointAt(0))) return PASSPHRASE_PROBLEMS.control;
  }
  if (isHostWhitespace(passphrase.charCodeAt(0)) ||
      isHostWhitespace(passphrase.charCodeAt(passphrase.length - 1))) {
    return PASSPHRASE_PROBLEMS.edgeWhitespace;
  }
  // Mirrors .NET `Distinct().Count() == 1`, which compares UTF-16 code units.
  let repeated = true;
  for (let index = 1; index < passphrase.length; index += 1) {
    if (passphrase[index] !== passphrase[0]) { repeated = false; break; }
  }
  if (repeated) return PASSPHRASE_PROBLEMS.repeated;
  return null;
}

/** `null` when the confirmation matches, otherwise the mismatch code. */
export function confirmationProblem(passphrase, confirmation) {
  return passphrase === confirmation ? null : PASSPHRASE_MISMATCH;
}

// One message key per result group.  A code this build does not know falls back
// to a generic failure, so a host code can never reach the screen unchanged.
const ERROR_MESSAGE_KEYS = Object.freeze({
  // The passphrase itself.
  'passphrase-missing': 'encryptedErrorPassphrase',
  'passphrase-too-short': 'encryptedErrorPassphraseTooShort',
  'passphrase-too-long': 'encryptedErrorPassphraseTooLong',
  'passphrase-control-character': 'encryptedErrorPassphraseControl',
  'passphrase-edge-whitespace': 'encryptedErrorPassphraseEdgeSpace',
  'passphrase-repeated-character': 'encryptedErrorPassphraseRepeated',
  'passphrase-mismatch': 'encryptedErrorPassphraseMismatch',
  // Authentication and integrity.
  'wrong-passphrase-or-corrupt': 'encryptedErrorWrongPassphrase',
  'damaged-ciphertext': 'encryptedErrorDamaged',
  'damaged-container': 'encryptedErrorDamaged',
  truncated: 'encryptedErrorDamaged',
  'unsupported-version': 'encryptedErrorUnsupportedVersion',
  'unsupported-kdf': 'encryptedErrorUnsupportedVersion',
  'unsupported-cipher': 'encryptedErrorUnsupportedVersion',
  'unsupported-kdf-parameters': 'encryptedErrorUnsupportedVersion',
  'container-path-invalid': 'encryptedErrorInvalidFile',
  'invalid-container-name': 'encryptedErrorInvalidFile',
  'container-exists': 'encryptedErrorContainerExists',
  'too-large': 'encryptedErrorTooLarge',
  // The restore target document.
  'invalid-document': 'encryptedErrorInvalidFile',
  'future-schema': 'encryptedErrorFutureSchema',
  // Source and destination.
  'container-not-found': 'encryptedErrorSource',
  'source-not-found': 'encryptedErrorSource',
  'source-not-verified': 'encryptedErrorSource',
  'not-found': 'encryptedErrorSource',
  'missing-manifest': 'encryptedErrorSource',
  'incomplete-backup': 'encryptedErrorSource',
  'size-mismatch': 'encryptedErrorDamaged',
  'hash-mismatch': 'encryptedErrorDamaged',
  'export-target-invalid': 'encryptedErrorTargetInvalid',
  'export-target-exists': 'encryptedErrorTargetExists',
  'export-target-unsafe': 'encryptedErrorTargetUnsafe',
  'plaintext-export-not-acknowledged': 'encryptedErrorTargetUnsafe',
  // Operation state.
  busy: 'encryptedErrorBusy',
  cancelled: 'encryptedErrorCancelled',
  'access-denied': 'encryptedErrorAccess',
  'io-error': 'encryptedErrorIo',
  unreadable: 'encryptedErrorIo',
  'write-verify-failed': 'encryptedErrorIo',
  'safety-backup-failed': 'encryptedErrorSafety',
  'safety-backup-unverified': 'encryptedErrorSafety',
  'invalid-settings': 'encryptedErrorUnavailable',
  'unsupported-mode': 'encryptedErrorUnavailable',
  'encryption-disabled': 'encryptedErrorUnavailable',
  'acknowledgement-required': 'encryptedErrorAcknowledge',
  'invalid-backup-name': 'encryptedErrorSource',
  'no-data': 'encryptedErrorSource',
  'backup-failed': 'encryptedErrorSource',
  unsupported: 'encryptedBackupUnsupported'
});

/** The localized message key for a host result code. */
export function errorMessageKey(code) {
  if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_MESSAGE_KEYS, code)) {
    return ERROR_MESSAGE_KEYS[code];
  }
  return 'encryptedBackupFailed';
}

/** Every host code the UI maps, for the contract test. */
export function knownErrorCodes() {
  return Object.keys(ERROR_MESSAGE_KEYS);
}
