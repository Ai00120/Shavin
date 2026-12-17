namespace ShavinCalendar.Core;

public sealed record RetentionPlan(bool Safe, string Reason, IReadOnlyList<string> Delete, IReadOnlyList<string> Keep)
{
    public static RetentionPlan Blocked(string reason, IEnumerable<string> keep) =>
        new(false, reason, Array.Empty<string>(), keep.ToList());
}

/// <summary>
/// Deterministic retention policy (P8-03).  Pure: it reads an inventory and a
/// clock and returns names, so it never touches the file system and every rule
/// is unit-testable.
///
/// Rules, in order:
/// <list type="number">
/// <item>Any corrupt, incomplete or unclassifiable managed backup blocks the
/// whole pass — an unreadable backup is never evidence that another one is safe
/// to delete.</item>
/// <item>Every verified backup inside <see cref="BackupPolicy.RetentionWindowDays"/>
/// is kept.</item>
/// <item>The newest <see cref="BackupPolicy.MinRetainedVerifiedBackups"/> verified
/// backups are kept, even when they are older than the window.</item>
/// <item>The newest verified backup and any backup an active recovery operation
/// needs are always kept.</item>
/// <item>A timestamped <c>.bak</c> from an older build is unmanaged: it is never
/// a deletion candidate.</item>
/// </list>
/// </summary>
public static class BackupRetentionPlanner
{
    public static RetentionPlan Plan(
        IReadOnlyList<BackupInventoryEntry> entries,
        DateTimeOffset now,
        IEnumerable<string>? activeNames = null)
    {
        var list = entries ?? Array.Empty<BackupInventoryEntry>();
        var managed = list.Where(entry => entry.Managed).ToList();
        var allNames = managed.Select(entry => entry.Name).ToList();
        if (managed.Count == 0)
            return new RetentionPlan(true, "nothing-to-do", Array.Empty<string>(), Array.Empty<string>());

        var broken = managed
            .Where(entry => entry.State is BackupFileState.Corrupt or BackupFileState.Incomplete)
            .ToList();
        if (broken.Count > 0)
            return RetentionPlan.Blocked("inventory-untrusted", allNames);

        var verified = managed
            .Where(entry => entry.State == BackupFileState.Verified)
            .OrderByDescending(entry => entry.CreatedAt)
            .ThenBy(entry => entry.Name, StringComparer.Ordinal)
            .ToList();
        if (verified.Count == 0)
            return RetentionPlan.Blocked("no-verified-backup", allNames);

        var newest = managed.OrderByDescending(entry => entry.CreatedAt).ThenBy(entry => entry.Name, StringComparer.Ordinal).First();
        if (newest.State != BackupFileState.Verified)
            return RetentionPlan.Blocked("newest-unverified", allNames);

        var keep = new HashSet<string>(StringComparer.Ordinal);
        var windowStart = now - TimeSpan.FromDays(BackupPolicy.RetentionWindowDays);
        foreach (var entry in verified.Where(entry => entry.CreatedAt >= windowStart))
            keep.Add(entry.Name);
        foreach (var entry in verified.Take(BackupPolicy.MinRetainedVerifiedBackups))
            keep.Add(entry.Name);
        keep.Add(verified[0].Name);
        foreach (var name in activeNames ?? Array.Empty<string>())
            if (allNames.Contains(name, StringComparer.Ordinal)) keep.Add(name);

        var delete = verified
            .Where(entry => !keep.Contains(entry.Name))
            .OrderBy(entry => entry.CreatedAt)
            .ThenBy(entry => entry.Name, StringComparer.Ordinal)
            .Select(entry => entry.Name)
            .ToList();

        if (verified.Count - delete.Count < 1)
            return RetentionPlan.Blocked("would-remove-last", allNames);

        return new RetentionPlan(
            true,
            delete.Count == 0 ? "nothing-to-do" : "applied",
            delete,
            keep.OrderBy(name => name, StringComparer.Ordinal).ToList());
    }
}
