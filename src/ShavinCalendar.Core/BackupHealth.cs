namespace ShavinCalendar.Core;

/// <summary>
/// One read-only health snapshot for the settings surface (P8-03 / AC-4).  It
/// carries timestamps, counts and a sanitized error code — never record content
/// and never a file path.
/// </summary>
public sealed record BackupHealth(
    string State,
    DateTimeOffset? LastSuccessAt,
    DateTimeOffset? LastAttemptAt,
    string? LastError,
    bool Running,
    bool Verified,
    string? LatestName,
    DateTimeOffset? NextDueAt,
    int VerifiedCount,
    int CorruptCount,
    int TotalCount,
    long TotalBytes);

/// <summary>
/// Derives the health state from the inventory and the scheduler state.  Pure,
/// so the state machine is tested without a file system or a timer.
/// </summary>
public static class BackupHealthReport
{
    public const string Ok = "ok";
    public const string Stale = "stale";
    public const string Failed = "failed";
    public const string Running = "running";
    public const string Unverified = "unverified";
    public const string NoBackup = "no-backup";

    public static BackupHealth Build(
        BackupInventory inventory,
        BackupSchedulerState? scheduler,
        DateTimeOffset now)
    {
        var entries = inventory?.Entries ?? Array.Empty<BackupInventoryEntry>();
        var managed = entries.Where(entry => entry.Managed).ToList();
        var verified = managed
            .Where(entry => entry.State == BackupFileState.Verified)
            .OrderByDescending(entry => entry.CreatedAt)
            .ToList();
        // Only a managed entry can be the "latest backup": a timestamped .bak
        // from an older build sits beside the document and is never hashed, so
        // it must not make the managed set look unverified.
        var newest = managed
            .OrderByDescending(entry => entry.CreatedAt)
            .ThenBy(entry => entry.Name, StringComparer.Ordinal)
            .FirstOrDefault();

        var lastSuccess = verified.Count > 0 ? verified[0].CreatedAt : (DateTimeOffset?)null;
        if (scheduler?.LastSuccessAt is { } fromScheduler && (lastSuccess is null || fromScheduler > lastSuccess))
            lastSuccess = fromScheduler;

        var corrupt = managed.Count(entry => entry.State is BackupFileState.Corrupt or BackupFileState.Incomplete);
        var latestVerified = newest is not null && newest.State == BackupFileState.Verified;
        var running = scheduler?.Running == true;

        string state;
        if (running) state = Running;
        else if (corrupt > 0 || scheduler?.LastError is not null) state = Failed;
        else if (lastSuccess is null) state = NoBackup;
        else if (!latestVerified) state = Failed;
        else if (now - lastSuccess.Value > BackupPolicy.ScheduleInterval) state = Stale;
        else state = Ok;

        // A verified newest backup is the only thing that may be reported as
        // verified; an unmanaged legacy file is readable but was never hashed.
        var reportedVerified = latestVerified || (newest is null && verified.Count > 0);

        return new BackupHealth(
            state,
            lastSuccess,
            scheduler?.LastAttemptAt ?? newest?.CreatedAt,
            scheduler?.LastError,
            running,
            reportedVerified,
            newest?.Name,
            scheduler?.NextDueAt,
            verified.Count,
            corrupt,
            entries.Count,
            entries.Sum(entry => entry.SizeBytes));
    }
}
