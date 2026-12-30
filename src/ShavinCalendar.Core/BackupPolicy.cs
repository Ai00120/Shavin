using System.Globalization;
using System.Text.RegularExpressions;

namespace ShavinCalendar.Core;

/// <summary>
/// Central, fixed backup lifecycle policy (P8-03).  These values are
/// implementation defaults, not user settings: there is no settings screen and
/// no document key for them.  <c>docs/DATA_AND_BACKUP_FA.md</c> documents them
/// and the tests assert them, so change both together.
/// </summary>
public static partial class BackupPolicy
{
    /// <summary>At least this many verified backups survive a retention pass.</summary>
    public const int MinRetainedVerifiedBackups = 10;

    /// <summary>Every verified backup younger than this survives a retention pass.</summary>
    public const int RetentionWindowDays = 30;

    /// <summary>One automatic backup per day while the application keeps running.</summary>
    public static readonly TimeSpan ScheduleInterval = TimeSpan.FromHours(24);

    /// <summary>
    /// A failed attempt waits this long before the scheduler retries, so a
    /// denied or full disk does not turn into a tight loop.
    /// </summary>
    public static readonly TimeSpan RetryInterval = TimeSpan.FromMinutes(30);

    public const string FormatVersion = "1";
    public const string HashAlgorithm = "SHA-256";

    /// <summary>Completed backup file suffix.</summary>
    public const string Extension = ".bak";

    /// <summary>In-progress staging suffix; a leftover file is never a backup.</summary>
    public const string PartialExtension = ".partial";

    /// <summary>Per-backup metadata sidecar suffix.</summary>
    public const string ManifestExtension = ".meta.json";

    /// <summary>Directory suffix of the attachment copies that belong to one backup.</summary>
    public const string AttachmentsSuffix = ".attachments";

    /// <summary>Directory suffix of the shard copies that belong to one backup (SHV-07).</summary>
    public const string ShardsSuffix = ".shards";

    public const string Scheduled = "scheduled";
    public const string Manual = "manual";
    public const string PreRestore = "pre-restore";
    public const string PreMigration = "pre-migration";
    public const string Rehearsal = "rehearsal";

    [GeneratedRegex("^[a-z][a-z-]{0,23}$", RegexOptions.CultureInvariant)]
    private static partial Regex ReasonPattern();

    private static readonly Regex NamePattern = new(
        "^" + Regex.Escape(AppPaths.DataFileName) +
        @"\.\d{8}-\d{6}-\d{3}\.[a-z][a-z-]{0,23}(-\d{1,3})?\.bak$",
        RegexOptions.CultureInvariant | RegexOptions.Compiled);

    /// <summary>A reason becomes part of a file name, so only a short lower-case word is allowed.</summary>
    public static bool IsSafeReason(string? reason) =>
        !string.IsNullOrEmpty(reason) && ReasonPattern().IsMatch(reason);

    /// <summary>
    /// Full backup file name.  <paramref name="suffix"/> disambiguates two
    /// backups created in the same millisecond; it stays inside the pattern.
    /// </summary>
    public static string BackupName(DateTimeOffset timestamp, string reason, int suffix = 0)
    {
        if (!IsSafeReason(reason)) throw new ArgumentException("Backup reason is not safe.", nameof(reason));
        if (suffix is < 0 or > 999) throw new ArgumentOutOfRangeException(nameof(suffix));
        var tail = suffix == 0 ? string.Empty : "-" + suffix.ToString(CultureInfo.InvariantCulture);
        return $"{AppPaths.DataFileName}.{timestamp:yyyyMMdd-HHmmss-fff}.{reason}{tail}{Extension}";
    }

    /// <summary>
    /// A backup name is accepted only when it is a bare file name that this
    /// policy itself could have produced; a manifest or a caller can never point
    /// a restore or a delete outside the backup folder.
    /// </summary>
    public static bool IsSafeBackupName(string? name) =>
        !string.IsNullOrEmpty(name) && NamePattern.IsMatch(name);

    /// <summary>Creation instant encoded in the name, as local time; <c>null</c> when the name is not a backup.</summary>
    public static DateTimeOffset? ParseTimestamp(string? name)
    {
        if (!IsSafeBackupName(name)) return null;
        var prefix = AppPaths.DataFileName + ".";
        var start = prefix.Length;
        var stamp = name!.Substring(start, Math.Min(19, name.Length - start));
        return DateTimeOffset.TryParseExact(
            stamp, "yyyyMMdd-HHmmss-fff", CultureInfo.InvariantCulture,
            DateTimeStyles.AssumeLocal, out var parsed)
            ? parsed
            : null;
    }
}
