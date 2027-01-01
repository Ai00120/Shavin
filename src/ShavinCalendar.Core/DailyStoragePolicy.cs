using System.Globalization;
using System.Text.RegularExpressions;

namespace ShavinCalendar.Core;

/// <summary>
/// Path, name and size policy of the user-selectable daily storage (P2).
///
/// The daily store is the one authoritative home of the user's daily notes and
/// of the files the user attaches to a day: one folder per date, named with the
/// stable Gregorian ISO date (<c>yyyy-MM-dd</c>), holding <c>DailyNote.txt</c>,
/// optional <c>meta.json</c> and the day's attachments.  Every value that
/// reaches the file system is produced here, so a crafted note key, file name or
/// root path can never escape its folder.
///
/// The pure rules are mirrored by <c>js/core/daily-storage.js</c>
/// (<c>DAILY_*</c> constants); <c>tests-js/daily-storage.test.js</c> compares
/// both declarations so a change on one side cannot drift from the other.
/// </summary>
public static partial class DailyStoragePolicy
{
    /// <summary>Sidecar that holds the selected root, beside the document.</summary>
    public const string SettingsFileName = "daily-storage.json";

    public const int SettingsVersion = 1;

    /// <summary>Folder created under the user's Documents when no root was chosen.</summary>
    public const string DefaultRootFolderName = "Shavin-Daily";

    /// <summary>The only folder name shape a day may use (Gregorian ISO date).</summary>
    public const string FolderFormat = "yyyy-MM-dd";

    public const string NoteFileName = "DailyNote.txt";

    /// <summary>Lightweight day metadata: recovery hashes and the attachment list.</summary>
    public const string MetaFileName = "meta.json";

    public const string MetaFormat = "shavin-daily-day";
    public const int MetaVersion = 1;

    /// <summary>Staging suffix; a leftover file is never a committed note.</summary>
    public const string TempSuffix = ".tmp";

    /// <summary>
    /// Suffix used when a day folder already holds a different <c>DailyNote.txt</c>
    /// and a legacy document note must be preserved without overwriting it.
    /// </summary>
    public const string LegacyImportMarker = ".legacy-import";

    public const int MaxRootLength = 240;
    public const int MaxFileNameLength = 120;

    /// <summary>Per-note cap: a daily note is also part of the document, so it keeps the document bound.</summary>
    public const long MaxNoteBytes = AppPaths.MaxDataBytes;

    /// <summary>Per-file attachment cap, identical to the managed attachment store (ADR-009).</summary>
    public const long MaxAttachmentBytes = AttachmentPolicy.MaxAttachmentBytes;

    /// <summary>Per-day attachment cap; the day folder is a note folder, not a file archive.</summary>
    public const int MaxAttachmentsPerDay = 50;

    /// <summary>
    /// Empty-folder retention policy (documented in docs/DAILY_STORAGE_FA.md):
    /// deleting the last saved item removes <c>DailyNote.txt</c> and
    /// <c>meta.json</c>, and removes the day folder itself only when it then
    /// holds no file at all.  A folder that still holds an attachment is kept.
    /// </summary>
    public const string EmptyFolderPolicy = "delete-when-empty";

    private static readonly char[] InvalidFileNameChars = BuildInvalidFileNameChars();

    private static readonly HashSet<string> ReservedDeviceNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"
    };

    [GeneratedRegex(@"^[A-Za-z]:[\\/]", RegexOptions.CultureInvariant)]
    private static partial Regex DriveRootPattern();

    [GeneratedRegex(@"^[A-Za-z]:(?![\\/])", RegexOptions.CultureInvariant)]
    private static partial Regex DriveRelativePattern();

    [GeneratedRegex(@"^\\\\[^\\/:*?""<>|]+\\[^\\/:*?""<>|]+", RegexOptions.CultureInvariant)]
    private static partial Regex UncRootPattern();

    [GeneratedRegex(@"^[A-Za-z]:\\\*\.\*$", RegexOptions.CultureInvariant)]
    private static partial Regex DriveComboPattern();

    [GeneratedRegex(@"^[0-9]{4}-[0-9]{2}-[0-9]{2}$", RegexOptions.CultureInvariant)]
    private static partial Regex IsoDatePattern();

    // The Windows invalid-character set is used on every platform, so a folder
    // created on Linux and copied to Windows keeps the same names.
    private static char[] BuildInvalidFileNameChars()
    {
        var chars = new HashSet<char> { '<', '>', ':', '"', '/', '\\', '|', '?', '*' };
        for (var c = 0; c < 32; c += 1) chars.Add((char)c);
        return chars.OrderBy(c => c).ToArray();
    }

    /// <summary>
    /// The default root: a user-owned Documents folder.  Nothing is created
    /// here; the folder appears only when the user saves content.
    /// </summary>
    public static string DefaultRoot
    {
        get
        {
            var documents = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            if (string.IsNullOrWhiteSpace(documents))
                documents = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (string.IsNullOrWhiteSpace(documents))
                documents = Path.GetTempPath();
            return Path.Combine(documents, DefaultRootFolderName);
        }
    }

    // ------------------------------------------------------------------ roots

    /// <summary>
    /// Structural check of a storage root.  It never touches the file system:
    /// it refuses an empty value, a relative path, a drive-relative path such as
    /// <c>F:Shavin-Daily</c> (which Windows resolves against that drive's current
    /// directory), any <c>..</c> segment, a control character, a reserved device
    /// name, a name Windows would silently trim, and an over-long path.
    /// A drive root such as <c>F:\Shavin-Daily</c> or a UNC share is accepted.
    /// </summary>
    public static bool IsAbsoluteRoot(string? path, out string reason)
    {
        reason = "ok";
        if (string.IsNullOrWhiteSpace(path)) { reason = "empty"; return false; }
        var value = path.Trim();
        if (value.Length > MaxRootLength) { reason = "too-long"; return false; }
        if (value.Any(ch => char.IsControl(ch))) { reason = "invalid-character"; return false; }
        if (DriveRelativePattern().IsMatch(value)) { reason = "drive-relative"; return false; }

        var isWindows = DriveRootPattern().IsMatch(value) || UncRootPattern().IsMatch(value);
        var isPosix = value.StartsWith('/') && !value.StartsWith("//", StringComparison.Ordinal);
        if (!isWindows && !isPosix) { reason = "not-absolute"; return false; }

        var normalized = isWindows ? value.Replace('/', '\\') : value.Replace('\\', '/');
        var separator = isWindows ? '\\' : '/';
        var body = isWindows
            ? (UncRootPattern().IsMatch(normalized) ? normalized[2..] : normalized[3..])
            : normalized.TrimStart('/');
        var segments = body.Split(separator, StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0 && !isWindows) { reason = "not-absolute"; return false; }
        foreach (var segment in segments)
        {
            if (segment == "." || segment == "..") { reason = "traversal"; return false; }
            if (isWindows)
            {
                if (segment.IndexOfAny(InvalidFileNameChars) >= 0) { reason = "invalid-character"; return false; }
                // Windows strips a trailing dot or space from a segment, which
                // would silently turn two different selections into one folder.
                if (segment[^1] is ' ' or '.') { reason = "invalid-character"; return false; }
                if (ReservedDeviceNames.Contains(segment)) { reason = "reserved-name"; return false; }
            }
        }
        return true;
    }

    /// <summary>
    /// True when <paramref name="path"/> is the installation directory or sits
    /// inside it.  User-generated files never live there, so a selection that
    /// points at the app folder is refused.
    /// </summary>
    public static bool IsInsideDirectory(string? path, string? directory)
    {
        if (string.IsNullOrWhiteSpace(path) || string.IsNullOrWhiteSpace(directory)) return false;
        var target = NormalizeForComparison(path);
        var root = NormalizeForComparison(directory);
        if (target.Length == 0 || root.Length == 0) return false;
        if (string.Equals(target, root, StringComparison.OrdinalIgnoreCase)) return true;
        var prefix = root.EndsWith('/') ? root : root + "/";
        return target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>True when the app's own installation folder would contain the root.</summary>
    public static bool IsInsideInstallDirectory(string? path, string? installDirectory = null) =>
        IsInsideDirectory(path, installDirectory ?? AppContext.BaseDirectory);

    private static string NormalizeForComparison(string path)
    {
        var value = path.Trim().Replace('\\', '/');
        while (value.Contains("//", StringComparison.Ordinal)) value = value.Replace("//", "/", StringComparison.Ordinal);
        return value.TrimEnd('/');
    }

    // ------------------------------------------------------------------ dates

    /// <summary>
    /// The one deterministic folder name of an ISO date, or <c>null</c> when the
    /// value is not a real Gregorian date.  Nothing else is ever used as a
    /// folder name, so two days can never share a folder and one day can never
    /// produce two.
    /// </summary>
    public static string? FolderNameForDate(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return null;
        if (!IsoDatePattern().IsMatch(iso)) return null;
        if (!DateOnly.TryParseExact(iso, FolderFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
            return null;
        return date.ToString(FolderFormat, CultureInfo.InvariantCulture);
    }

    /// <summary>Parses a day folder name back to its ISO date; anything else is refused.</summary>
    public static bool TryParseFolderName(string? name, out string iso)
    {
        iso = string.Empty;
        if (string.IsNullOrWhiteSpace(name)) return false;
        if (!IsoDatePattern().IsMatch(name)) return false;
        if (!DateOnly.TryParseExact(name, FolderFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            return false;
        iso = name;
        return true;
    }

    /// <summary>Full path of one day's folder, contained in <paramref name="root"/>.</summary>
    public static string? DayFolder(string root, string iso)
    {
        var folder = FolderNameForDate(iso);
        if (folder is null || string.IsNullOrWhiteSpace(root)) return null;
        var rootFull = Path.GetFullPath(root);
        var candidate = Path.GetFullPath(Path.Combine(rootFull, folder));
        return Contains(rootFull, candidate) ? candidate : null;
    }

    /// <summary>Full path of one day's note file, or <c>null</c> outside the root.</summary>
    public static string? NotePath(string root, string iso)
    {
        var folder = DayFolder(root, iso);
        return folder is null ? null : Path.Combine(folder, NoteFileName);
    }

    /// <summary>
    /// Legacy document notes are keyed by Jalali date (<c>1405/10/11</c>).  The
    /// conversion goes through the shared, deterministic Jalali algorithm, so the
    /// folder a note migrates to is the one the UI displays for that day.
    /// </summary>
    public static bool TryIsoFromJalaliKey(string? key, out string iso)
    {
        iso = string.Empty;
        if (string.IsNullOrWhiteSpace(key)) return false;
        var match = JalaliKeyPattern().Match(key.Trim());
        if (!match.Success) return false;
        var jy = int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
        var jm = int.Parse(match.Groups[2].Value, CultureInfo.InvariantCulture);
        var jd = int.Parse(match.Groups[3].Value, CultureInfo.InvariantCulture);
        try
        {
            var (gy, gm, gd) = ShardLayout.JalaliToGregorian(jy, jm, jd);
            var value = new DateOnly(gy, gm, gd).ToString(FolderFormat, CultureInfo.InvariantCulture);
            iso = value;
            return true;
        }
        catch (Exception error) when (error is ArgumentOutOfRangeException or OverflowException or FormatException)
        {
            return false;
        }
    }

    /// <summary>The Jalali key of an ISO date, the shape the document's notes map uses.</summary>
    public static string? JalaliKeyForIso(string? iso)
    {
        var folder = FolderNameForDate(iso);
        if (folder is null) return null;
        if (!ShardLayout.TryJalaliDateOfIso(folder, out var jy, out var jm, out var jd)) return null;
        return $"{jy:D4}/{jm:D2}/{jd:D2}";
    }

    [GeneratedRegex(@"^([0-9]{4})/([0-9]{2})/([0-9]{2})$", RegexOptions.CultureInvariant)]
    private static partial Regex JalaliKeyPattern();

    // ------------------------------------------------------------------ names

    /// <summary>
    /// A file name that is safe on Windows and on every other platform: the last
    /// path segment only, control and reserved characters replaced, trailing dots
    /// and spaces trimmed, reserved device names escaped, length capped.  The
    /// result never contains a separator, so it can only name a file inside the
    /// folder it is combined with.
    /// </summary>
    public static string SanitizeFileName(string? fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName)) return string.Empty;
        var value = fileName.Replace('\\', '/');
        var slash = value.LastIndexOf('/');
        if (slash >= 0) value = value[(slash + 1)..];
        var builder = new System.Text.StringBuilder(value.Length);
        foreach (var ch in value)
        {
            if (char.IsControl(ch) || InvalidFileNameChars.Contains(ch) || ch == '/') builder.Append('_');
            else builder.Append(ch);
        }
        var cleaned = builder.ToString().Trim().TrimEnd('.', ' ');
        if (cleaned.Length == 0) return string.Empty;
        if (cleaned.Length > MaxFileNameLength)
        {
            var extension = AttachmentPolicy.SanitizeExtension(cleaned);
            var stem = Path.GetFileNameWithoutExtension(cleaned);
            var keep = Math.Max(1, MaxFileNameLength - extension.Length);
            cleaned = stem[..Math.Min(stem.Length, keep)].TrimEnd('.', ' ') + extension;
        }
        var dot = cleaned.IndexOf('.');
        var stemPart = dot < 0 ? cleaned : cleaned[..dot];
        if (ReservedDeviceNames.Contains(stemPart.TrimEnd(' '))) cleaned = "_" + cleaned;
        return cleaned;
    }

    /// <summary>
    /// Collision-safe path for one file inside a day folder.  The first free
    /// name is used, so an existing user file is never overwritten: an already
    /// present name becomes <c>name (2).ext</c>, then <c>name (3).ext</c>, and so
    /// on, with a short hash suffix as the last resort.
    /// </summary>
    public static string? CollisionSafePath(string folder, string safeName, string contentHashHint = "")
    {
        if (string.IsNullOrWhiteSpace(folder) || string.IsNullOrWhiteSpace(safeName)) return null;
        var folderFull = Path.GetFullPath(folder);
        var stem = Path.GetFileNameWithoutExtension(safeName);
        var extension = Path.GetExtension(safeName);
        for (var index = 1; index <= 99; index += 1)
        {
            var candidate = index == 1 ? safeName : $"{stem} ({index}){extension}";
            var path = Path.GetFullPath(Path.Combine(folderFull, candidate));
            if (!Contains(folderFull, path)) return null;
            if (!File.Exists(path) && !Directory.Exists(path)) return path;
        }
        var hint = string.IsNullOrWhiteSpace(contentHashHint)
            ? Guid.NewGuid().ToString("N")[..8]
            : contentHashHint[..Math.Min(8, contentHashHint.Length)];
        var fallback = Path.GetFullPath(Path.Combine(folderFull, $"{stem} ({hint}){extension}"));
        return Contains(folderFull, fallback) && !File.Exists(fallback) ? fallback : null;
    }

    /// <summary>
    /// The name of the file a conflicting legacy note is preserved as, beside an
    /// existing <c>DailyNote.txt</c> the store is not allowed to overwrite.
    /// </summary>
    public static string LegacyImportName(int index)
    {
        var stem = Path.GetFileNameWithoutExtension(NoteFileName);
        var extension = Path.GetExtension(NoteFileName);
        return index <= 1 ? $"{stem}{LegacyImportMarker}{extension}" : $"{stem}{LegacyImportMarker} ({index}){extension}";
    }

    /// <summary>
    /// Path of a day attachment, or <c>null</c> when the name is not a plain
    /// file name or would leave the day folder.  The containment check is
    /// redundant with <see cref="SanitizeFileName"/> on purpose: a relaxation of
    /// one rule must not silently become a traversal hole.
    /// </summary>
    public static string? ResolveAttachmentPath(string root, string iso, string? fileName)
    {
        var folder = DayFolder(root, iso);
        if (folder is null) return null;
        var safe = SanitizeFileName(fileName);
        if (safe.Length == 0) return null;
        var candidate = Path.GetFullPath(Path.Combine(folder, safe));
        return Contains(folder, candidate) ? candidate : null;
    }

    /// <summary>Containment: <paramref name="candidate"/> is the folder itself or inside it.</summary>
    public static bool Contains(string folder, string candidate)
    {
        var root = Path.GetFullPath(folder);
        var prefix = root.EndsWith(Path.DirectorySeparatorChar) ? root : root + Path.DirectorySeparatorChar;
        var full = Path.GetFullPath(candidate);
        return full.StartsWith(prefix, StringComparison.Ordinal) ||
               string.Equals(full.TrimEnd(Path.DirectorySeparatorChar), root.TrimEnd(Path.DirectorySeparatorChar), StringComparison.Ordinal);
    }

    /// <summary>True when a note is worth its own folder: blank text never creates one.</summary>
    public static bool IsSavableNote(string? text) => !string.IsNullOrWhiteSpace(text);
}
