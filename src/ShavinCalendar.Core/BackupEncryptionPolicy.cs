namespace ShavinCalendar.Core;

/// <summary>
/// Fixed policy of the optional encrypted-backup container (P8-05 / SEC-04,
/// ADR-015).  These are implementation constants, not user settings: the only
/// user choice is the passphrase, and the only switch is
/// <see cref="BackupEncryptionSettings"/>.  <c>docs/BACKUP_ENCRYPTION_FA.md</c>
/// documents every value here and the tests assert them, so change both
/// together.
/// </summary>
public static class BackupEncryptionPolicy
{
    /// <summary>Container format this build writes and the only one it opens.</summary>
    public const int FormatVersion = 1;

    /// <summary>Eight ASCII bytes at offset 0.  A wrong magic is "not our file", not a key error.</summary>
    public const string Magic = "SHVNBK01";

    /// <summary>Header length in bytes; the header is also the GCM associated data.</summary>
    public const int HeaderBytes = 64;

    public const byte KdfPbkdf2Sha256 = 1;
    public const byte CipherAes256Gcm = 2;

    public const int KeyBytes = 32;
    public const int SaltBytes = 16;
    public const int NonceBytes = 12;
    public const int TagBytes = 16;
    public const int KeyCheckBytes = 16;

    /// <summary>PBKDF2 work factor written into every container this build creates.</summary>
    public const int DefaultIterations = 600_000;

    /// <summary>
    /// Lower bound accepted on open.  A container below it was not produced by
    /// this build, so it is refused instead of silently trusted.
    /// </summary>
    public const int MinIterations = 100_000;

    /// <summary>
    /// Upper bound accepted on open.  The iteration count is read before the
    /// key is derived, so a tampered header cannot turn a restore into an
    /// unbounded CPU burn.
    /// </summary>
    public const int MaxIterations = 2_000_000;

    public const int MinPassphraseLength = 12;
    public const int MaxPassphraseLength = 1024;

    /// <summary>Plaintext cap mirrors the import cap: a backup is a document.</summary>
    public const int MaxPlaintextBytes = (int)AppPaths.MaxJsonImportBytes;

    /// <summary>Header + plaintext + tag, so a truncated file is caught by length.</summary>
    public const int MaxContainerBytes = MaxPlaintextBytes + HeaderBytes + TagBytes;

    public const string ContainerExtension = ".enc";
    public const string SettingsFileName = "backup-encryption.json";
    public const int SettingsVersion = 1;

    /// <summary>The only key mode this build implements.  Kept as a field so a second mode stays additive.</summary>
    public const string ModePassphrase = "passphrase";

    public const string KdfName = "pbkdf2-hmac-sha256";
    public const string CipherName = "aes-256-gcm";

    /// <summary>Domain-separation string of the key-check value; never a secret.</summary>
    public const string KeyCheckLabel = "shavin-backup-key-check:v1";

    /// <summary>Staging suffix of a create; a leftover file is never a container.</summary>
    public const string StagingSuffix = ".staging";

    /// <summary>Staging suffix of a rotation; the original stays in place until the commit.</summary>
    public const string RotatingSuffix = ".rotating";

    public static string ContainerName(string backupName) => backupName + ContainerExtension;

    /// <summary>
    /// A container name is a backup name plus <c>.enc</c>.  The backup policy
    /// already rejects separators and traversal, so one rule covers both.
    /// </summary>
    public static bool IsSafeContainerName(string? name)
    {
        if (string.IsNullOrEmpty(name) || !name.EndsWith(ContainerExtension, StringComparison.Ordinal)) return false;
        var backupName = name[..^ContainerExtension.Length];
        return BackupPolicy.IsSafeBackupName(backupName);
    }

    /// <summary>
    /// Passphrase policy: length, no control characters, no invisible edge
    /// whitespace and no single repeated character.  There is deliberately no
    /// strength meter and no dictionary: the work factor is the defence, and a
    /// hidden rule that rejects a remembered phrase is a recovery hazard.
    /// </summary>
    public static bool IsSafePassphrase(string? passphrase) => PassphraseProblem(passphrase) is null;

    /// <summary><c>null</c> when the passphrase is usable, otherwise the reason code.</summary>
    public static string? PassphraseProblem(string? passphrase)
    {
        if (string.IsNullOrEmpty(passphrase)) return BackupEncryptionErrors.PassphraseMissing;
        if (passphrase.Length < MinPassphraseLength) return BackupEncryptionErrors.PassphraseTooShort;
        if (passphrase.Length > MaxPassphraseLength) return BackupEncryptionErrors.PassphraseTooLong;
        foreach (var character in passphrase)
            if (char.IsControl(character)) return BackupEncryptionErrors.PassphraseControlCharacter;
        if (char.IsWhiteSpace(passphrase[0]) || char.IsWhiteSpace(passphrase[^1]))
            return BackupEncryptionErrors.PassphraseEdgeWhitespace;
        if (passphrase.Distinct().Count() == 1) return BackupEncryptionErrors.PassphraseRepeatedCharacter;
        return null;
    }

    /// <summary>
    /// The warnings the enable flow must show before the switch moves.  The
    /// codes are stable; the text lives in the UI and in the docs so a
    /// translation never changes behaviour.
    /// </summary>
    public static IReadOnlyList<string> EnableWarnings { get; } = new[]
    {
        BackupEncryptionWarnings.PassphraseIsTheOnlyKey,
        BackupEncryptionWarnings.NoRecoveryEscrow,
        BackupEncryptionWarnings.PlaintextBackupIsTheRecoveryPath,
        BackupEncryptionWarnings.ExportCreatesPlaintext,
        BackupEncryptionWarnings.RotationCannotRecoverALostPassphrase
    };
}

/// <summary>
/// Result codes of the encrypted-backup lifecycle.  Every failure is a code,
/// never a message: the log and the UI both consume the code, and no code
/// carries passphrase material.
/// </summary>
public static class BackupEncryptionErrors
{
    public const string EncryptionDisabled = "encryption-disabled";
    public const string AcknowledgementRequired = "acknowledgement-required";
    public const string InvalidBackupName = "invalid-backup-name";
    public const string InvalidContainerName = "invalid-container-name";
    public const string ContainerExists = "container-exists";
    public const string ContainerNotFound = "container-not-found";
    public const string SourceNotFound = "source-not-found";
    public const string SourceNotVerified = "source-not-verified";
    public const string InvalidDocument = "invalid-document";
    public const string TooLarge = "too-large";
    public const string Busy = "busy";
    public const string Cancelled = "cancelled";
    public const string AccessDenied = "access-denied";
    public const string IoError = "io-error";

    public const string PassphraseMissing = "passphrase-missing";
    public const string PassphraseTooShort = "passphrase-too-short";
    public const string PassphraseTooLong = "passphrase-too-long";
    public const string PassphraseControlCharacter = "passphrase-control-character";
    public const string PassphraseEdgeWhitespace = "passphrase-edge-whitespace";
    public const string PassphraseRepeatedCharacter = "passphrase-repeated-character";

    /// <summary>The file is not a container of this build (magic, version, KDF or cipher).</summary>
    public const string DamagedContainer = "damaged-container";
    public const string UnsupportedVersion = "unsupported-version";
    public const string UnsupportedKdf = "unsupported-kdf";
    public const string UnsupportedCipher = "unsupported-cipher";
    public const string UnsupportedKdfParameters = "unsupported-kdf-parameters";
    public const string Truncated = "truncated";

    /// <summary>GCM authentication failed while the key check matched: the key is right, the bytes are not.</summary>
    public const string DamagedCiphertext = "damaged-ciphertext";

    /// <summary>
    /// GCM authentication failed and the key check did not match.  A wrong
    /// passphrase and a container damaged in a way that also breaks the key
    /// check cannot be told apart by construction, so the code names both.
    /// </summary>
    public const string WrongPassphraseOrCorrupt = "wrong-passphrase-or-corrupt";

    public const string WriteVerifyFailed = "write-verify-failed";
    public const string PlaintextExportNotAcknowledged = "plaintext-export-not-acknowledged";
    public const string ExportTargetUnsafe = "export-target-unsafe";
    public const string ExportTargetExists = "export-target-exists";
    public const string ExportTargetInvalid = "export-target-invalid";

    /// <summary>The user-selected container file is not an absolute path or cannot be resolved.</summary>
    public const string ContainerPathInvalid = "container-path-invalid";
}

/// <summary>Stable warning codes: the enable flow (<see cref="BackupEncryptionPolicy.EnableWarnings"/>) and the open path.</summary>
public static class BackupEncryptionWarnings
{
    public const string PassphraseIsTheOnlyKey = "passphrase-is-the-only-key";
    public const string NoRecoveryEscrow = "no-recovery-escrow";
    public const string PlaintextBackupIsTheRecoveryPath = "plaintext-backup-is-the-recovery-path";
    public const string ExportCreatesPlaintext = "export-creates-plaintext";
    public const string RotationCannotRecoverALostPassphrase = "rotation-cannot-recover-a-lost-passphrase";

    /// <summary>A container's metadata sidecar does not describe the file it sits next to.</summary>
    public const string SidecarMismatch = "sidecar-mismatch";
}
