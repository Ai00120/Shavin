using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>The persisted root selection (P2).  Missing or damaged means "use the default".</summary>
public sealed record DailyStorageSettings(
    int Version,
    string Root,
    bool IsCustom,
    string? Problem)
{
    public static DailyStorageSettings Default(string defaultRoot, string? problem = null) =>
        new(DailyStoragePolicy.SettingsVersion, defaultRoot, false, problem);
}

/// <summary>Result of validating a candidate storage root.</summary>
public sealed record DailyRootValidation(
    bool Ok,
    string Code,
    string? Root,
    bool Exists,
    bool Created,
    string? Detail);

/// <summary>One day's note as read from the store.</summary>
public sealed record DailyNoteRecord(
    string Iso,
    string Text,
    string? Sha256,
    long Bytes,
    string? Path);

/// <summary>Result of one note write or delete.</summary>
public sealed record DailyNoteSaveResult(
    bool Ok,
    string? Iso,
    string? Path,
    string? Sha256,
    long Bytes,
    bool CreatedFolder,
    bool Deleted,
    string? Error);

/// <summary>Result of storing one attachment inside a day folder.</summary>
public sealed record DailyAttachmentResult(
    bool Ok,
    string? Iso,
    string? Path,
    string? FileName,
    long Bytes,
    string? Sha256,
    string? Error);

/// <summary>
/// What one day folder holds.
///
/// `Text` is the note's own text, read back from <c>DailyNote.txt</c> in the
/// same pass that hashes it.  The page keeps an in-memory index of every note so
/// search, the weekly review, the activity view, the note dot in the month grid
/// and the note counter can still see a note whose one home is its day folder;
/// this is what refills that index at startup without a second copy on disk.
/// </summary>
public sealed record DailyDaySummary(
    string Iso,
    bool HasNote,
    long NoteBytes,
    string? NoteSha256,
    IReadOnlyList<string> Attachments,
    string? Text = null);

/// <summary>One legacy note the migration could not place, with the reason.</summary>
public sealed record DailyMigrationIssue(string Key, string Reason);

/// <summary>Outcome of the one-shot legacy note migration.</summary>
public sealed record DailyMigrationResult(
    IReadOnlyList<string> Migrated,
    IReadOnlyList<string> AlreadyPresent,
    IReadOnlyList<string> PreservedAsConflict,
    IReadOnlyList<DailyMigrationIssue> Failed);

/// <summary>
/// User-selectable daily storage (P2): the one authoritative home of daily
/// notes and the files the user attaches to a day.
///
/// Layout is deterministic — one folder per date named <c>yyyy-MM-dd</c> with
/// <c>DailyNote.txt</c>, optional <c>meta.json</c> and the day's attachments.
/// Nothing is created by opening the application, by viewing a day or by typing
/// an unsaved note: a folder appears only when a non-empty note or an
/// attachment is actually written, and it is removed again when its last saved
/// item is deleted and it holds no other file (<see
/// cref="DailyStoragePolicy.EmptyFolderPolicy"/>).
///
/// Every write is staged in a temporary file inside the day folder, flushed,
/// moved into place and then read back and hashed; a save is only reported as
/// successful when the bytes on disk match the bytes that were written.
/// </summary>
public sealed class DailyStorageService
{
    private static readonly JsonSerializerOptions MetaJson = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly JsonSerializerOptions SettingsJson = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Func<DateTimeOffset> _clock;
    private readonly Func<string> _defaultRoot;

    public DailyStorageService(
        string? settingsPath = null,
        Func<DateTimeOffset>? clock = null,
        Func<string>? defaultRoot = null)
    {
        SettingsPath = settingsPath ?? Path.Combine(AppPaths.RootPath, DailyStoragePolicy.SettingsFileName);
        _clock = clock ?? (() => DateTimeOffset.Now);
        _defaultRoot = defaultRoot ?? (() => DailyStoragePolicy.DefaultRoot);
    }

    /// <summary>Where the root selection is kept; beside the document, never inside the daily root.</summary>
    public string SettingsPath { get; }

    // --------------------------------------------------------------- settings

    /// <summary>
    /// Reads the selection.  A missing file means "no custom location"; an
    /// unreadable or damaged file is reported in <see cref="DailyStorageSettings.Problem"/>
    /// and falls back to the default, so a broken preference never blocks startup.
    /// </summary>
    public DailyStorageSettings ReadSettings()
    {
        var fallback = _defaultRoot();
        try
        {
            if (!File.Exists(SettingsPath)) return DailyStorageSettings.Default(fallback);
            using var document = JsonDocument.Parse(File.ReadAllText(SettingsPath, Encoding.UTF8));
            var root = document.RootElement.TryGetProperty("root", out var rootElement) && rootElement.ValueKind == JsonValueKind.String
                ? rootElement.GetString()
                : null;
            if (string.IsNullOrWhiteSpace(root)) return DailyStorageSettings.Default(fallback, "empty-root");
            if (!DailyStoragePolicy.IsAbsoluteRoot(root, out var reason))
                return DailyStorageSettings.Default(fallback, reason);
            var custom = document.RootElement.TryGetProperty("isCustom", out var flag) && flag.ValueKind == JsonValueKind.True;
            return new DailyStorageSettings(DailyStoragePolicy.SettingsVersion, root.Trim(), custom, null);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException)
        {
            return DailyStorageSettings.Default(fallback, "settings-unreadable");
        }
    }

    /// <summary>The root every note and attachment is written under, custom when selected, otherwise the default.</summary>
    public string Root
    {
        get
        {
            var settings = ReadSettings();
            return settings.Problem is null ? settings.Root : _defaultRoot();
        }
    }

    /// <summary>True when the user chose this location themselves.</summary>
    public bool IsCustomRoot => ReadSettings().IsCustom;

    // ------------------------------------------------------------- validation

    /// <summary>
    /// Validates a candidate root before it is accepted: structural rules first
    /// (absolute, no traversal, no reserved name, not the installation folder),
    /// then the volume and the folder itself.  A folder that does not exist yet
    /// is created only when <paramref name="createIfMissing"/> is set — which the
    /// folder picker does, because the user explicitly chose that place.
    /// Writability is proven by writing and deleting one probe file.
    /// </summary>
    public Task<DailyRootValidation> ValidateRootAsync(
        string? path, bool createIfMissing = false, CancellationToken cancellationToken = default) =>
        Task.Run(() => ValidateRoot(path, createIfMissing), cancellationToken);

    public DailyRootValidation ValidateRoot(string? path, bool createIfMissing = false)
    {
        if (!DailyStoragePolicy.IsAbsoluteRoot(path, out var reason))
            return new DailyRootValidation(false, reason, null, false, false, "The path is not an absolute storage root.");
        var root = path!.Trim();
        if (DailyStoragePolicy.IsInsideInstallDirectory(root))
            return new DailyRootValidation(false, "install-dir", null, false, false, "Files are never stored inside the application folder.");

        var volume = VolumeRoot(root);
        if (volume is not null && !VolumeAvailable(volume))
            return new DailyRootValidation(false, "drive-unavailable", root, false, false, $"Drive {volume} is not available.");

        var exists = Directory.Exists(root);
        if (File.Exists(root))
            return new DailyRootValidation(false, "not-a-directory", root, false, false, "The selected path is a file.");
        var created = false;
        if (!exists)
        {
            if (!createIfMissing)
                return new DailyRootValidation(false, "does-not-exist", root, false, false, "The selected folder does not exist yet.");
            try
            {
                Directory.CreateDirectory(root);
                created = true;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or NotSupportedException)
            {
                return new DailyRootValidation(false, "create-failed", root, false, false, "The folder could not be created.");
            }
        }

        var probe = Path.Combine(root, ".shavin-write-probe");
        try
        {
            File.WriteAllText(probe, "probe", new UTF8Encoding(false));
            var readBack = File.ReadAllText(probe, Encoding.UTF8);
            File.Delete(probe);
            if (readBack != "probe")
                return new DailyRootValidation(false, "read-back-failed", root, exists, created, "The written probe did not read back.");
            return new DailyRootValidation(true, "ok", root, exists, created, null);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            try { if (File.Exists(probe)) File.Delete(probe); } catch { /* best effort */ }
            // The folder was created by this call and the caller is refused:
            // an empty root left behind is removed again, so a rejected choice
            // leaves nothing to clean up.
            if (created)
            {
                try { Directory.Delete(root, recursive: false); } catch { /* best effort */ }
            }
            return new DailyRootValidation(false, "not-writable", root, exists, created, "The folder is not writable.");
        }
    }

    /// <summary>
    /// Accepts a validated root and remembers it.  Returns the validation result
    /// so the caller can show why a selection was refused; a refused path never
    /// replaces the stored one.
    /// </summary>
    public async Task<DailyRootValidation> SetRootAsync(
        string? path, bool createIfMissing = true, CancellationToken cancellationToken = default)
    {
        var validation = await ValidateRootAsync(path, createIfMissing, cancellationToken);
        if (!validation.Ok || validation.Root is null) return validation;
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await WriteSettingsAsync(validation.Root, isCustom: true, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
        return validation;
    }

    /// <summary>Returns to the documented default location (the user's Documents folder).</summary>
    public async Task<DailyStorageSettings> ResetRootAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var defaultRoot = _defaultRoot();
            await WriteSettingsAsync(defaultRoot, isCustom: false, cancellationToken);
            return new DailyStorageSettings(DailyStoragePolicy.SettingsVersion, defaultRoot, false, null);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task WriteSettingsAsync(string root, bool isCustom, CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(SettingsPath)!);
        var payload = JsonSerializer.Serialize(new
        {
            version = DailyStoragePolicy.SettingsVersion,
            root,
            isCustom,
            updatedAt = _clock().ToUniversalTime().ToString("O", CultureInfo.InvariantCulture)
        }, SettingsJson);
        var temporary = SettingsPath + DailyStoragePolicy.TempSuffix;
        await File.WriteAllTextAsync(temporary, payload, new UTF8Encoding(false), cancellationToken);
        File.Move(temporary, SettingsPath, overwrite: true);
    }

    // ------------------------------------------------------------------ notes

    /// <summary>
    /// The current state of the store.  It never creates anything: an
    /// unavailable drive is reported as such instead of being created.
    /// </summary>
    public DailyStorageStatus Status()
    {
        var settings = ReadSettings();
        var root = settings.Problem is null ? settings.Root : _defaultRoot();
        var volume = VolumeRoot(root);
        var volumeAvailable = volume is null || VolumeAvailable(volume);
        var exists = Directory.Exists(root);
        return new DailyStorageStatus(
            root,
            settings.IsCustom,
            volumeAvailable,
            exists,
            volumeAvailable && exists,
            settings.Problem,
            volume);
    }

    /// <summary>Reads one day's note; a missing file is an empty note, never an error.</summary>
    public async Task<DailyNoteRecord?> ReadNoteAsync(string iso, CancellationToken cancellationToken = default)
    {
        var path = DailyStoragePolicy.NotePath(Root, iso);
        if (path is null) return null;
        var folder = DailyStoragePolicy.FolderNameForDate(iso);
        if (!File.Exists(path)) return new DailyNoteRecord(folder!, string.Empty, null, 0, null);
        try
        {
            var bytes = await File.ReadAllBytesAsync(path, cancellationToken);
            if (bytes.LongLength > DailyStoragePolicy.MaxNoteBytes) return null;
            var text = new UTF8Encoding(false).GetString(bytes);
            return new DailyNoteRecord(folder!, text, Sha256Hex(bytes), bytes.LongLength, path);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    /// <summary>
    /// Saves one day's note.  Blank text deletes the note and applies the
    /// documented empty-folder policy.  A non-empty note creates the day folder,
    /// stages the text in a temporary file, moves it into place, then reads the
    /// file back and compares hashes: a save that did not verify is reported as a
    /// failure, never as success.
    /// </summary>
    public async Task<DailyNoteSaveResult> SaveNoteAsync(
        string iso, string? text, CancellationToken cancellationToken = default)
    {
        var folderName = DailyStoragePolicy.FolderNameForDate(iso);
        if (folderName is null)
            return new DailyNoteSaveResult(false, null, null, null, 0, false, false, "invalid-date");
        var root = Root;
        var validation = ValidateRoot(root);
        if (!validation.Ok)
        {
            // A disconnected drive is reported, never silently recreated: the
            // caller keeps the unsaved text and offers retry or a new location.
            var code = validation.Code == "does-not-exist" ? "root-missing" : validation.Code;
            return new DailyNoteSaveResult(false, folderName, null, null, 0, false, false, code);
        }
        if (string.IsNullOrWhiteSpace(text))
            return await DeleteNoteAsync(folderName, cancellationToken);

        var notePath = DailyStoragePolicy.NotePath(root, folderName);
        if (notePath is null)
            return new DailyNoteSaveResult(false, folderName, null, null, 0, false, false, "invalid-date");
        var dayFolder = Path.GetDirectoryName(notePath)!;
        var bytes = new UTF8Encoding(false).GetBytes(text);
        if (bytes.LongLength > DailyStoragePolicy.MaxNoteBytes)
            return new DailyNoteSaveResult(false, folderName, null, null, 0, false, false, "too-large");

        await _gate.WaitAsync(cancellationToken);
        var createdFolder = false;
        var temporary = notePath + DailyStoragePolicy.TempSuffix;
        try
        {
            if (!Directory.Exists(dayFolder))
            {
                Directory.CreateDirectory(dayFolder);
                createdFolder = true;
            }
            await File.WriteAllBytesAsync(temporary, bytes, cancellationToken);
            // The move is the commit point: a crash before it leaves the old
            // DailyNote.txt (if any) and one ignorable .tmp file behind.
            File.Move(temporary, notePath, overwrite: true);
            temporary = null;

            var written = await File.ReadAllBytesAsync(notePath, cancellationToken);
            if (bytes.LongLength != written.LongLength || !bytes.AsSpan().SequenceEqual(written))
            {
                return new DailyNoteSaveResult(false, folderName, null, null, 0, createdFolder, false, "verify-failed");
            }

            var hash = Sha256Hex(written);
            await WriteDayMetaAsync(root, folderName, hash, written.LongLength, cancellationToken);
            return new DailyNoteSaveResult(true, folderName, notePath, hash, written.LongLength, createdFolder, false, null);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            if (temporary is not null)
            {
                try { if (File.Exists(temporary)) File.Delete(temporary); } catch { /* best effort */ }
            }
            // A folder this call created holds nothing else, so it is removed
            // again: a failed save leaves no empty daily folder behind.
            if (createdFolder) TryDeleteEmptyFolder(dayFolder);
            return new DailyNoteSaveResult(false, folderName, null, null, 0, createdFolder, false, "write-failed");
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Deletes one day's note.  The documented retention policy is applied:
    /// <c>DailyNote.txt</c> and <c>meta.json</c> are removed, and the day folder
    /// itself only when no other file — an attachment, for instance — remains.
    /// </summary>
    public async Task<DailyNoteSaveResult> DeleteNoteAsync(string iso, CancellationToken cancellationToken = default)
    {
        var folderName = DailyStoragePolicy.FolderNameForDate(iso);
        if (folderName is null)
            return new DailyNoteSaveResult(false, null, null, null, 0, false, false, "invalid-date");
        var root = Root;
        var notePath = DailyStoragePolicy.NotePath(root, folderName);
        var dayFolder = DailyStoragePolicy.DayFolder(root, folderName);
        if (notePath is null || dayFolder is null)
            return new DailyNoteSaveResult(false, folderName, null, null, 0, false, false, "invalid-date");
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var existed = File.Exists(notePath);
            // A staging file left by an interrupted save is dropped with the note.
            var stale = notePath + DailyStoragePolicy.TempSuffix;
            try { if (File.Exists(stale)) File.Delete(stale); } catch { /* best effort */ }
            if (existed) File.Delete(notePath);
            var metaPath = Path.Combine(dayFolder, DailyStoragePolicy.MetaFileName);
            if (File.Exists(metaPath))
            {
                // With an attachment left behind the metadata is rewritten
                // without the note; otherwise it goes with the note.
                if (OtherFilesThan(dayFolder, DailyStoragePolicy.MetaFileName).Any())
                {
                    await WriteDayMetaAsync(root, folderName, null, 0, cancellationToken);
                }
                else
                {
                    File.Delete(metaPath);
                }
            }
            TryDeleteEmptyFolder(dayFolder);
            return new DailyNoteSaveResult(true, folderName, existed ? notePath : null, null, 0, false, existed, null);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return new DailyNoteSaveResult(false, folderName, null, null, 0, false, false, "delete-failed");
        }
        finally
        {
            _gate.Release();
        }
    }

    // ------------------------------------------------------------ attachments

    /// <summary>
    /// Stores one user file inside the day folder.  The source is opened
    /// read-only and never moved or rewritten; the copy is staged, verified by
    /// SHA-256 and recorded in the day's <c>meta.json</c>.  An existing file with
    /// the same name is never overwritten: the copy gets the next free name
    /// (<c>name (2).ext</c>, …), which is the documented collision rule.
    /// </summary>
    public async Task<DailyAttachmentResult> ImportAttachmentAsync(
        string iso, string? sourcePath, CancellationToken cancellationToken = default)
    {
        var folderName = DailyStoragePolicy.FolderNameForDate(iso);
        if (folderName is null) return new DailyAttachmentResult(false, null, null, null, 0, null, "invalid-date");
        if (string.IsNullOrWhiteSpace(sourcePath)) return new DailyAttachmentResult(false, folderName, null, null, 0, null, "missing-source");
        if (Directory.Exists(sourcePath)) return new DailyAttachmentResult(false, folderName, null, null, 0, null, "source-not-a-file");
        if (!File.Exists(sourcePath)) return new DailyAttachmentResult(false, folderName, null, null, 0, null, "missing-source");

        var info = new FileInfo(sourcePath);
        if (info.Length == 0) return new DailyAttachmentResult(false, folderName, null, null, 0, null, "empty-file");
        if (info.Length > DailyStoragePolicy.MaxAttachmentBytes)
            return new DailyAttachmentResult(false, folderName, null, null, 0, null, "too-large");
        if (AttachmentPolicy.IsBlockedExtension(info.Name))
            return new DailyAttachmentResult(false, folderName, null, null, 0, null, "unsafe-type");

        var root = Root;
        var validation = ValidateRoot(root);
        if (!validation.Ok)
        {
            var code = validation.Code == "does-not-exist" ? "root-missing" : validation.Code;
            return new DailyAttachmentResult(false, folderName, null, null, 0, null, code);
        }
        var dayFolder = DailyStoragePolicy.DayFolder(root, folderName);
        if (dayFolder is null) return new DailyAttachmentResult(false, folderName, null, null, 0, null, "invalid-date");

        await _gate.WaitAsync(cancellationToken);
        string? temporary = null;
        var createdFolder = false;
        try
        {
            if (!Directory.Exists(dayFolder))
            {
                Directory.CreateDirectory(dayFolder);
                createdFolder = true;
            }
            var safeName = DailyStoragePolicy.SanitizeFileName(info.Name);
            if (safeName.Length == 0) safeName = "attachment";
            // DailyNote.txt keeps its reserved name: an attachment never
            // replaces the note file of the same day.
            if (string.Equals(safeName, DailyStoragePolicy.NoteFileName, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(safeName, DailyStoragePolicy.MetaFileName, StringComparison.OrdinalIgnoreCase))
                safeName = "file-" + safeName;
            var target = DailyStoragePolicy.CollisionSafePath(dayFolder, safeName);
            if (target is null)
                return new DailyAttachmentResult(false, folderName, null, null, 0, null, "no-free-name");

            temporary = target + DailyStoragePolicy.TempSuffix;
            var sha256 = await CopyVerifiedAsync(sourcePath, temporary, info.Length, cancellationToken);
            File.Move(temporary, target);
            temporary = null;
            var name = Path.GetFileName(target);
            await WriteDayMetaAsync(root, folderName, null, 0, cancellationToken, new DailyAttachmentMeta(
                name, sha256, info.Length, _clock().ToUniversalTime().ToString("O", CultureInfo.InvariantCulture)), replaceAttachments: false);
            return new DailyAttachmentResult(true, folderName, target, name, info.Length, sha256, null);
        }
        catch (OperationCanceledException)
        {
            return new DailyAttachmentResult(false, folderName, null, null, 0, null, "cancelled");
        }
        catch (InvalidDataException)
        {
            return new DailyAttachmentResult(false, folderName, null, null, 0, null, "copy-failed");
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            if (createdFolder) TryDeleteEmptyFolder(dayFolder);
            return new DailyAttachmentResult(false, folderName, null, null, 0, null, "write-failed");
        }
        finally
        {
            if (temporary is not null)
            {
                try { if (File.Exists(temporary)) File.Delete(temporary); } catch { /* best effort */ }
            }
            _gate.Release();
        }
    }

    private static async Task<string> CopyVerifiedAsync(
        string sourcePath, string temporaryPath, long expectedBytes, CancellationToken cancellationToken)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        long total = 0;
        await using (var source = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true))
        await using (var target = new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true))
        {
            var buffer = new byte[81920];
            int read;
            while ((read = await source.ReadAsync(buffer, cancellationToken)) > 0)
            {
                await target.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                hash.AppendData(buffer, 0, read);
                total += read;
                if (total > DailyStoragePolicy.MaxAttachmentBytes) throw new InvalidDataException("too-large");
            }
            await target.FlushAsync(cancellationToken);
        }
        if (total != expectedBytes) throw new InvalidDataException("size-mismatch");
        return Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant();
    }

    // -------------------------------------------------------------- day views

    /// <summary>What one day folder holds, without creating it.</summary>
    public DailyDaySummary? ListDay(string iso)
    {
        var folderName = DailyStoragePolicy.FolderNameForDate(iso);
        if (folderName is null) return null;
        var root = Root;
        var dayFolder = DailyStoragePolicy.DayFolder(root, folderName);
        if (dayFolder is null) return null;
        var notePath = DailyStoragePolicy.NotePath(root, folderName)!;
        var exists = Directory.Exists(dayFolder);
        var hasNote = exists && File.Exists(notePath);
        long noteBytes = 0;
        string? noteSha = null;
        string? noteText = null;
        if (hasNote)
        {
            // One read serves both the hash and the text the page indexes.  A
            // note that cannot be read is reported as holding no note rather
            // than as an empty one: an unreadable file must never look like a
            // note the user cleared.
            var bytes = ReadNoteBytes(notePath);
            if (bytes is not null)
            {
                noteBytes = bytes.Length;
                noteSha = Sha256Hex(bytes);
                noteText = Encoding.UTF8.GetString(bytes);
            }
            else
            {
                hasNote = false;
            }
        }
        var attachments = exists
            ? OtherFilesThan(dayFolder, DailyStoragePolicy.NoteFileName)
                .Where(name => !name.EndsWith(DailyStoragePolicy.TempSuffix, StringComparison.OrdinalIgnoreCase))
                .Where(name => !string.Equals(name, DailyStoragePolicy.MetaFileName, StringComparison.OrdinalIgnoreCase))
                .OrderBy(name => name, StringComparer.Ordinal)
                .ToList()
            : new List<string>();
        return new DailyDaySummary(folderName, hasNote, noteBytes, noteSha, attachments, noteText);
    }

    /// <summary>
    /// Every day folder the store currently holds, oldest first.  The scan is
    /// read-only and returns an empty list when the root or drive is missing, so
    /// a disconnected drive is never recreated by listing it.
    /// </summary>
    public IReadOnlyList<DailyDaySummary> ListDays()
    {
        var root = Root;
        if (!Directory.Exists(root)) return Array.Empty<DailyDaySummary>();
        var days = new List<DailyDaySummary>();
        try
        {
            foreach (var directory in Directory.EnumerateDirectories(root))
            {
                var name = Path.GetFileName(directory);
                if (!DailyStoragePolicy.TryParseFolderName(name, out var iso)) continue;
                var summary = ListDay(iso);
                if (summary is not null && (summary.HasNote || summary.Attachments.Count > 0)) days.Add(summary);
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return days;
        }
        days.Sort((left, right) => string.CompareOrdinal(left.Iso, right.Iso));
        return days;
    }

    /// <summary>
    /// Removes staging files an interrupted save left behind.  Called once at
    /// startup; it never touches a committed note, an attachment or the metadata.
    /// </summary>
    public int RecoverTempFiles()
    {
        var root = Root;
        if (!Directory.Exists(root)) return 0;
        var removed = 0;
        try
        {
            foreach (var directory in Directory.EnumerateDirectories(root))
            {
                if (!DailyStoragePolicy.TryParseFolderName(Path.GetFileName(directory), out _)) continue;
                foreach (var file in Directory.EnumerateFiles(directory))
                {
                    if (!file.EndsWith(DailyStoragePolicy.TempSuffix, StringComparison.OrdinalIgnoreCase)) continue;
                    try
                    {
                        File.Delete(file);
                        removed += 1;
                    }
                    catch (Exception error) when (error is IOException or UnauthorizedAccessException)
                    {
                        // A file that cannot be removed stays; it is ignored by
                        // every read path anyway.
                    }
                }
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return removed;
        }
        return removed;
    }

    // -------------------------------------------------------------- migration

    /// <summary>
    /// One controlled migration of the notes the document stored (ADR-014
    /// schema, keyed by Jalali date) into the daily folders.
    ///
    /// It is idempotent and never destructive: a note that already reached its
    /// folder is recognised by its hash and skipped, an existing file with
    /// different content is never overwritten (the legacy text is preserved
    /// beside it as <c>DailyNote.legacy-import.txt</c>), and a note whose key is
    /// not a valid Jalali date is reported instead of being dropped.  Only a
    /// verified write counts as migrated, so the caller can remove exactly those
    /// keys from the document; anything reported as failed or unmappable stays
    /// where it was.
    /// </summary>
    public async Task<DailyMigrationResult> MigrateLegacyNotesAsync(
        IReadOnlyDictionary<string, string>? notes, CancellationToken cancellationToken = default)
    {
        var migrated = new List<string>();
        var present = new List<string>();
        var conflicts = new List<string>();
        var failed = new List<DailyMigrationIssue>();
        if (notes is null || notes.Count == 0)
            return new DailyMigrationResult(migrated, present, conflicts, failed);

        var root = Root;
        var validation = ValidateRoot(root);
        if (!validation.Ok)
        {
            var code = validation.Code == "does-not-exist" ? "root-missing" : validation.Code;
            foreach (var key in notes.Keys) failed.Add(new DailyMigrationIssue(key, code));
            return new DailyMigrationResult(migrated, present, conflicts, failed);
        }

        foreach (var (key, text) in notes.OrderBy(pair => pair.Key, StringComparer.Ordinal))
        {
            if (string.IsNullOrWhiteSpace(text)) continue;
            if (!DailyStoragePolicy.TryIsoFromJalaliKey(key, out var iso))
            {
                failed.Add(new DailyMigrationIssue(key, "unmappable-key"));
                continue;
            }
            var notePath = DailyStoragePolicy.NotePath(root, iso);
            var dayFolder = DailyStoragePolicy.DayFolder(root, iso);
            if (notePath is null || dayFolder is null)
            {
                failed.Add(new DailyMigrationIssue(key, "invalid-date"));
                continue;
            }
            try
            {
                var legacyBytes = new UTF8Encoding(false).GetBytes(text);
                if (File.Exists(notePath))
                {
                    var existing = await File.ReadAllBytesAsync(notePath, cancellationToken);
                    if (existing.AsSpan().SequenceEqual(legacyBytes))
                    {
                        // The same text is already in its folder: this is an
                        // earlier run of the migration, not a second import.
                        present.Add(key);
                        continue;
                    }
                    // The day folder holds a different note.  It is never
                    // overwritten; the legacy text is preserved beside it.
                    var preserved = DailyStoragePolicy.CollisionSafePath(
                        dayFolder, DailyStoragePolicy.LegacyImportName(1));
                    if (preserved is null)
                    {
                        failed.Add(new DailyMigrationIssue(key, "conflict-unresolved"));
                        continue;
                    }
                    await File.WriteAllBytesAsync(preserved, legacyBytes, cancellationToken);
                    var back = await File.ReadAllBytesAsync(preserved, cancellationToken);
                    if (!back.AsSpan().SequenceEqual(legacyBytes))
                    {
                        failed.Add(new DailyMigrationIssue(key, "verify-failed"));
                        continue;
                    }
                    conflicts.Add(key);
                    continue;
                }

                var saved = await SaveNoteAsync(iso, text, cancellationToken);
                if (saved.Ok) migrated.Add(key);
                else failed.Add(new DailyMigrationIssue(key, saved.Error ?? "write-failed"));
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or NotSupportedException)
            {
                failed.Add(new DailyMigrationIssue(key, "write-failed"));
            }
        }
        return new DailyMigrationResult(migrated, present, conflicts, failed);
    }

    // -------------------------------------------------------------- day meta

    private sealed record DailyAttachmentMeta(string Name, string Sha256, long Bytes, string AddedAt);

    private async Task WriteDayMetaAsync(
        string root, string iso, string? noteSha256, long noteBytes,
        CancellationToken cancellationToken, DailyAttachmentMeta? addAttachment = null, bool replaceAttachments = true)
    {
        var dayFolder = DailyStoragePolicy.DayFolder(root, iso);
        if (dayFolder is null) return;
        if (!Directory.Exists(dayFolder)) return;
        var metaPath = Path.Combine(dayFolder, DailyStoragePolicy.MetaFileName);
        var attachments = new List<object>();
        try
        {
            if (File.Exists(metaPath))
            {
                using var existing = JsonDocument.Parse(await File.ReadAllTextAsync(metaPath, cancellationToken));
                if (existing.RootElement.TryGetProperty("attachments", out var list) && list.ValueKind == JsonValueKind.Array)
                {
                    foreach (var item in list.EnumerateArray())
                    {
                        if (item.ValueKind != JsonValueKind.Object) continue;
                        var name = item.TryGetProperty("name", out var nameElement) ? nameElement.GetString() : null;
                        var sha = item.TryGetProperty("sha256", out var shaElement) ? shaElement.GetString() : null;
                        if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(sha)) continue;
                        // An attachment file that no longer exists is not
                        // carried into the new metadata: the record describes
                        // what the folder holds.
                        var candidate = Path.Combine(dayFolder, DailyStoragePolicy.SanitizeFileName(name));
                        if (!File.Exists(candidate)) continue;
                        attachments.Add(new
                        {
                            name,
                            sha256 = sha,
                            bytes = item.TryGetProperty("bytes", out var bytesElement) && bytesElement.TryGetInt64(out var parsed) ? parsed : new FileInfo(candidate).Length,
                            addedAt = item.TryGetProperty("addedAt", out var addedElement) ? addedElement.GetString() : null
                        });
                    }
                }
            }
        }
        catch (Exception error) when (error is IOException or JsonException)
        {
            // A damaged metadata file is rebuilt from what the folder holds; it
            // is a recovery aid, never a second copy of the note.
        }
        if (addAttachment is not null)
        {
            attachments.Add(new
            {
                name = addAttachment.Name,
                sha256 = addAttachment.Sha256,
                bytes = addAttachment.Bytes,
                addedAt = addAttachment.AddedAt
            });
        }
        var payload = JsonSerializer.Serialize(new
        {
            format = DailyStoragePolicy.MetaFormat,
            version = DailyStoragePolicy.MetaVersion,
            date = iso,
            note = noteSha256 is null ? null : new { file = DailyStoragePolicy.NoteFileName, sha256 = noteSha256, bytes = noteBytes },
            attachments,
            updatedAt = _clock().ToUniversalTime().ToString("O", CultureInfo.InvariantCulture)
        }, MetaJson);
        var temporary = metaPath + DailyStoragePolicy.TempSuffix;
        await File.WriteAllTextAsync(temporary, payload, new UTF8Encoding(false), cancellationToken);
        File.Move(temporary, metaPath, overwrite: true);
    }

    // ---------------------------------------------------------------- helpers

    /// <summary>The volume root of an absolute path on this platform, or <c>null</c>.</summary>
    public static string? VolumeRoot(string path)
    {
        try
        {
            var value = path.Trim();
            if (value.Length >= 2 && char.IsLetter(value[0]) && value[1] == ':')
                return char.ToUpperInvariant(value[0]) + ":";
            if (value.StartsWith("\\\\", StringComparison.Ordinal))
                return value;
            if (!OperatingSystem.IsWindows())
                return Path.GetPathRoot(value);
            return null;
        }
        catch (Exception error) when (error is ArgumentException or NotSupportedException)
        {
            return null;
        }
    }

    /// <summary>True when the volume a root lives on is currently reachable.</summary>
    public static bool VolumeAvailable(string volume)
    {
        try
        {
            if (volume.Length == 2 && volume[1] == ':')
            {
                if (!OperatingSystem.IsWindows())
                {
                    // A Windows drive path cannot be probed on Linux; the drive
                    // check is therefore reported as "available" and the folder
                    // itself is still checked for existence.
                    return true;
                }
                return new DriveInfo(volume).IsReady;
            }
            if (volume.StartsWith("\\\\", StringComparison.Ordinal))
            {
                if (!OperatingSystem.IsWindows()) return true;
                var share = volume.Split('\\', StringSplitOptions.RemoveEmptyEntries);
                return share.Length >= 2 && Directory.Exists("\\\\" + share[0] + "\\" + share[1]);
            }
            return Directory.Exists(volume) || File.Exists(volume);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return false;
        }
    }

    private static IEnumerable<string> OtherFilesThan(string folder, string fileName)
    {
        try
        {
            if (!Directory.Exists(folder)) return Array.Empty<string>();
            return Directory.EnumerateFiles(folder)
                .Select(Path.GetFileName)
                .Where(name => name is not null && !string.Equals(name, fileName, StringComparison.OrdinalIgnoreCase))
                .Select(name => name!)!
                .ToList();
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return Array.Empty<string>();
        }
    }

    private static bool TryDeleteEmptyFolder(string folder)
    {
        try
        {
            if (!Directory.Exists(folder)) return true;
            if (Directory.EnumerateFileSystemEntries(folder).Any()) return false;
            Directory.Delete(folder, recursive: false);
            return true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    private static string Sha256Hex(byte[] bytes) =>
        Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    /// <summary>
    /// Reads a note file bounded by the documented note cap.  A file over the cap
    /// is refused rather than read whole, so a damaged or over-sized file can
    /// never exhaust memory while the day list is scanned.  Returns null when the
    /// file cannot be read at all.
    /// </summary>
    private static byte[]? ReadNoteBytes(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (info.Length > DailyStoragePolicy.MaxNoteBytes) return null;
            return File.ReadAllBytes(path);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

}

/// <summary>Reported state of the daily store.  Never creates anything.</summary>
public sealed record DailyStorageStatus(
    string Root,
    bool IsCustom,
    bool VolumeAvailable,
    bool RootExists,
    bool Writable,
    string? Problem,
    string? Volume)
{
    public string State => Problem is not null ? "problem"
        : !VolumeAvailable ? "drive-unavailable"
        : !RootExists ? "root-missing"
        : "ok";
}
