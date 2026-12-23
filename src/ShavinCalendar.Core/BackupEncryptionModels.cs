using System.Globalization;
using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// The one persisted switch of the optional encrypted backup (P8-05, ADR-015).
/// It lives in its own sidecar beside the document, exactly like
/// <c>reminders.plan.json</c>, so the calendar document keeps its exact bytes
/// and its schema version.  It never holds a passphrase, a key, a salt or a
/// hint: those exist only in the user's head and inside each container.
/// </summary>
public sealed record BackupEncryptionSettings(
    bool Enabled,
    string Mode,
    DateTimeOffset? AcknowledgedAt,
    DateTimeOffset? UpdatedAt,
    string? Problem)
{
    /// <summary>Absent, unreadable or damaged settings mean "off", never a startup failure.</summary>
    public static BackupEncryptionSettings Disabled { get; } =
        new(false, BackupEncryptionPolicy.ModePassphrase, null, null, null);

    public bool IsEnabled => Enabled && Problem is null;
}

/// <summary>
/// Metadata sidecar of one encrypted container.  It is advisory: the container
/// authenticates itself, so a stale sidecar is reported and never blocks a
/// restore.  No field carries the passphrase, a user name, a machine name or a
/// path, so the pair stays portable.
/// </summary>
public sealed class EncryptedBackupRecord
{
    public string FormatVersion { get; init; } =
        BackupEncryptionPolicy.FormatVersion.ToString(CultureInfo.InvariantCulture);
    public string Name { get; init; } = string.Empty;
    public string SourceName { get; init; } = string.Empty;
    public string SourceSha256 { get; init; } = string.Empty;
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset? RotatedAt { get; init; }
    public long SizeBytes { get; init; }
    public string Sha256 { get; init; } = string.Empty;
    public string Status { get; init; } = "complete";
    public bool Verified { get; init; }
    public string Mode { get; init; } = BackupEncryptionPolicy.ModePassphrase;
    public string Kdf { get; init; } = BackupEncryptionPolicy.KdfName;
    public int Iterations { get; init; } = BackupEncryptionPolicy.DefaultIterations;
    public string Cipher { get; init; } = BackupEncryptionPolicy.CipherName;
    public string? Error { get; init; }
}

public sealed record EncryptedBackupCreateResult(
    bool Ok,
    EncryptedBackupRecord? Record,
    string? Path,
    string? Error)
{
    public static EncryptedBackupCreateResult Failure(string error) => new(false, null, null, error);
}

/// <summary>
/// A decrypted container.  <see cref="Bytes"/> is the exact document the
/// container was sealed from; the caller owns it and must not persist it
/// without the explicit plaintext-export acknowledgement.
/// </summary>
public sealed record EncryptedBackupOpenResult(
    bool Ok,
    string? Error,
    byte[]? Bytes,
    JsonElement Data,
    EncryptedBackupRecord? Record,
    string? Warning)
{
    public static EncryptedBackupOpenResult Failure(string error) => new(false, error, null, default, null, null);
}

/// <summary>Outcome of an explicit, user-confirmed plaintext export.</summary>
public sealed record PlaintextExportResult(bool Ok, string? Error, string? Path, long SizeBytes)
{
    public static PlaintextExportResult Failure(string error) => new(false, error, null, 0);
}

/// <summary>
/// Outcome of copying one container to a location the user chose.  The file is
/// ciphertext: no key is derived and no plaintext is produced.
/// </summary>
public sealed record ContainerExportResult(bool Ok, string? Error, string? Path, long SizeBytes)
{
    public static ContainerExportResult Failure(string error) => new(false, error, null, 0);
}

/// <summary>
/// Outcome of restoring from a container file the user chose.  <see cref="Data"/>
/// is the already authenticated and validated document, and <see cref="SafetyBackup"/>
/// is the verified pre-restore backup the caller can point the user at.  Nothing
/// is written over the live document until the caller applies the data.
/// </summary>
public sealed record EncryptedBackupRestoreResult(
    bool Ok,
    string? Error,
    JsonElement Data,
    string? SafetyBackup)
{
    public static EncryptedBackupRestoreResult Failure(string error) => new(false, error, default, null);
}

/// <summary>What the enable flow shows before the switch may move.</summary>
public sealed record EncryptionEnablePlan(bool Allowed, IReadOnlyList<string> Warnings, string? Error)
{
    public static EncryptionEnablePlan Refused(string error, IReadOnlyList<string> warnings) =>
        new(false, warnings, error);
}

public sealed record EncryptedBackupInventoryEntry(
    string Name,
    string SourceName,
    DateTimeOffset CreatedAt,
    long SizeBytes,
    string State,
    string? Error);

public sealed record EncryptedBackupInventory(IReadOnlyList<EncryptedBackupInventoryEntry> Entries, string? Problem)
{
    public static EncryptedBackupInventory Empty { get; } = new(Array.Empty<EncryptedBackupInventoryEntry>(), null);
}
