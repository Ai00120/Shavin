using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>Stored backup lifecycle status.</summary>
public static class BackupStatus
{
    public const string Complete = "complete";
    public const string Failed = "failed";
}

/// <summary>State of one entry in the backup inventory.</summary>
public static class BackupFileState
{
    /// <summary>Completed backup whose independent hash check passed.</summary>
    public const string Verified = "verified";

    /// <summary>Readable backup without metadata (a timestamped <c>.bak</c> from an older build).</summary>
    public const string Unverified = "unverified";

    /// <summary>Metadata or content does not match; the entry is never a deletion candidate.</summary>
    public const string Corrupt = "corrupt";

    /// <summary>A staging file or an unfinished record; never a deletion candidate.</summary>
    public const string Incomplete = "incomplete";
}

/// <summary>State of one attachment copy inside a backup or a restore.</summary>
public static class BackupAttachmentState
{
    public const string Ok = "ok";
    public const string Missing = "missing";
    public const string Changed = "changed";
    public const string Unsafe = "unsafe";
}

/// <summary>State of one shard copy inside a backup (SHV-07, ADR-016).</summary>
public static class BackupShardState
{
    public const string Ok = "ok";
    public const string Missing = "missing";
    public const string Changed = "changed";
    public const string Unsafe = "unsafe";
}

/// <summary>
/// One shard file that belongs to a backup.  <see cref="Path"/> is the manifest's
/// relative path (<c>shards/g000001/events-1405.json</c>), never an absolute one.
/// </summary>
public sealed record BackupShardRecord(
    string Path,
    string Sha256,
    long Bytes,
    int Records,
    string State);

/// <summary>One attachment copy that belongs to a backup (metadata only, never a path).</summary>
public sealed record BackupAttachmentRecord(
    string StoredId,
    string Extension,
    long SizeBytes,
    string Sha256,
    string State);

/// <summary>
/// Metadata sidecar of one backup.  It is written beside the backup file and
/// never inside the calendar document, so no schema version changes for it.
/// </summary>
public sealed class BackupRecord
{
    public string FormatVersion { get; init; } = BackupPolicy.FormatVersion;
    public string Name { get; init; } = string.Empty;
    public string Reason { get; init; } = BackupPolicy.Manual;
    public DateTimeOffset CreatedAt { get; init; }
    public long SizeBytes { get; init; }
    public string HashAlgorithm { get; init; } = BackupPolicy.HashAlgorithm;
    public string Sha256 { get; init; } = string.Empty;
    public string Status { get; init; } = BackupStatus.Failed;
    public bool Verified { get; init; }
    public string? Error { get; init; }
    public IReadOnlyList<BackupAttachmentRecord> Attachments { get; init; } = Array.Empty<BackupAttachmentRecord>();
    /// <summary>
    /// Shard files that belong to a v5 backup (SHV-07).  A backup is the complete
    /// core document plus every referenced shard, so a missing or changed copy
    /// makes the backup corrupt instead of "healthy with a warning".
    /// </summary>
    public IReadOnlyList<BackupShardRecord> Shards { get; init; } = Array.Empty<BackupShardRecord>();
}

public sealed record BackupCreateResult(bool Ok, bool Busy, BackupRecord? Record, string? Path, string? Error)
{
    public static BackupCreateResult BusyResult() => new(false, true, null, null, "busy");
    public static BackupCreateResult Failure(string error) => new(false, false, null, null, error);
}

public sealed record BackupVerification(bool Ok, string? Error, long SizeBytes, string? Sha256);

/// <summary>One inventory row.  <c>Path</c> is host-only and never sent to the UI.</summary>
public sealed record BackupInventoryEntry(
    string Name,
    string? Path,
    DateTimeOffset CreatedAt,
    string Reason,
    long SizeBytes,
    string State,
    string? Sha256,
    bool Managed,
    string? Error,
    int AttachmentCount,
    int MissingAttachmentCount,
    int ShardCount = 0,
    int MissingShardCount = 0)
{
    public bool IsVerified => State == BackupFileState.Verified;
}

public sealed record BackupInventory(IReadOnlyList<BackupInventoryEntry> Entries, bool Trusted, string? Problem)
{
    public static BackupInventory Empty { get; } =
        new(Array.Empty<BackupInventoryEntry>(), true, null);
}

/// <summary>
/// Result of a retention pass.  <c>Reason</c> is one of <c>applied</c>,
/// <c>nothing-to-do</c>, <c>busy</c>, <c>inventory-untrusted</c>,
/// <c>no-verified-backup</c>, <c>newest-unverified</c> or <c>would-remove-last</c>.
/// </summary>
public sealed record RetentionOutcome(
    bool Applied,
    string Reason,
    IReadOnlyList<string> Deleted,
    IReadOnlyList<string> Failed,
    string? Error)
{
    public static RetentionOutcome Blocked(string reason) =>
        new(false, reason, Array.Empty<string>(), Array.Empty<string>(), null);
}

/// <summary>One attachment outcome of a restore.</summary>
public sealed record BackupAttachmentRestore(string StoredId, string State, string? Error);

/// <summary>
/// A prepared restore.  Nothing has been written over the source yet: the
/// caller receives validated data and the name of the verified safety backup,
/// and a destructive write may only happen after <c>Ok</c>.
/// </summary>
public sealed record BackupRestoreResult(
    bool Ok,
    string? Error,
    JsonElement Data,
    string? SafetyBackup,
    IReadOnlyList<BackupAttachmentRestore> Attachments)
{
    public static BackupRestoreResult Failure(string error) =>
        new(false, error, default, null, Array.Empty<BackupAttachmentRestore>());
}

/// <summary>Result of an isolated restore rehearsal.</summary>
public sealed record BackupRehearsalResult(bool Ok, string? Error, IReadOnlyList<string> Steps)
{
    public static BackupRehearsalResult Failure(string error, IReadOnlyList<string> steps) =>
        new(false, error, steps);
}
