using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace ShavinCalendar.Core;

public sealed record LoadResult(
    JsonElement Data,
    bool LoadedFromBackup,
    bool PrimaryInvalid,
    string? Warning);

public sealed record BackupEntry(string Name, string Path, long Size, DateTimeOffset Modified);

public sealed record SaveResult(bool Ok, string? Path, string? QuarantinePath, string? Error);

/// <summary>
/// Single-writer, backup-first persistence for the calendar document.
/// A failed write never truncates the primary file; the previous valid primary
/// is rotated into <c>.bak</c> only after the new document has been staged and
/// validated.
/// </summary>
public sealed class DataFileStore
{
    /// <summary>
    /// Canonical on-disk form of the document.  <c>UnsafeRelaxedJsonEscaping</c>
    /// keeps Persian/Arabic/emoji as raw UTF-8 instead of \uXXXX escapes, so the
    /// byte count the host enforces is the same canonical UTF-8 count the UI
    /// enforces (JSON.stringify with two-space indentation).
    /// </summary>
    private static readonly JsonSerializerOptions CanonicalJsonOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly string _dataPath;
    private readonly string _backupPath;

    public DataFileStore(string? dataPath = null)
    {
        _dataPath = dataPath ?? AppPaths.DataPath;
        _backupPath = _dataPath + ".bak";
    }

    public string DataPath => _dataPath;
    public string BackupPath => _backupPath;

    public async Task<LoadResult> LoadAsync(CancellationToken cancellationToken = default)
    {
        AppPaths.EnsureRoot();
        if (!File.Exists(_dataPath) && !File.Exists(_backupPath))
            return new LoadResult(default, false, false, null);

        if (File.Exists(_dataPath))
        {
            try
            {
                var data = await ReadValidatedAsync(_dataPath, cancellationToken);
                return new LoadResult(data, false, false, null);
            }
            catch (Exception primaryError)
            {
                if (!File.Exists(_backupPath))
                    return new LoadResult(default, false, true, primaryError.Message);
                try
                {
                    var data = await ReadValidatedAsync(_backupPath, cancellationToken);
                    return new LoadResult(data, true, true,
                        "Primary data was unreadable; the verified backup was loaded and the primary file was left untouched.");
                }
                catch (Exception backupError)
                {
                    return new LoadResult(default, false, true,
                        $"Primary and backup data are unreadable: {backupError.Message}");
                }
            }
        }

        try
        {
            var data = await ReadValidatedAsync(_backupPath, cancellationToken);
            return new LoadResult(data, true, false, "Primary data file was missing; the backup was loaded.");
        }
        catch (Exception error)
        {
            return new LoadResult(default, false, true, error.Message);
        }
    }

    private static async Task<JsonElement> ReadValidatedAsync(string path, CancellationToken cancellationToken)
    {
        var info = new FileInfo(path);
        // A legacy document may be pretty-printed or \uXXXX-escaped and therefore
        // larger than the canonical cap while its canonical form still fits.
        if (info.Length > AppPaths.MaxJsonImportBytes)
            throw new InvalidDataException(
                $"Calendar data file exceeds the {AppPaths.MaxJsonImportBytes / (1024 * 1024)} MB legacy input limit.");
        var text = await File.ReadAllTextAsync(path, new UTF8Encoding(false), cancellationToken);
        var data = DataShapeValidator.Parse(text);
        if (info.Length > AppPaths.MaxDataBytes && CanonicalByteCount(data) > AppPaths.MaxDataBytes)
            throw new InvalidDataException("Calendar data exceeds the 5 MB safety limit.");
        return data;
    }

    /// <summary>UTF-8 size of the canonical serialised document.</summary>
    public static long CanonicalByteCount(JsonElement data) =>
        Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(data, CanonicalJsonOptions));

    public async Task<SaveResult> SaveAsync(JsonElement data, bool migration = false, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        string? temporaryPath = null;
        try
        {
            AppPaths.EnsureRoot();
            DataShapeValidator.Validate(data);
            var json = JsonSerializer.Serialize(data, CanonicalJsonOptions);
            if (Encoding.UTF8.GetByteCount(json) > AppPaths.MaxDataBytes)
                throw new InvalidDataException("Calendar data exceeds the 5 MB safety limit.");

            if (migration && File.Exists(_dataPath))
                await CreateTimestampedBackupCoreAsync("pre-migration", cancellationToken);

            temporaryPath = _dataPath + ".tmp";
            await File.WriteAllTextAsync(temporaryPath, json, new UTF8Encoding(false), cancellationToken);

            if (!File.Exists(_dataPath))
            {
                File.Move(temporaryPath, _dataPath);
                temporaryPath = null;
                return new SaveResult(true, _dataPath, null, null);
            }

            try
            {
                File.Replace(temporaryPath, _dataPath, _backupPath, ignoreMetadataErrors: true);
                temporaryPath = null;
            }
            catch (Exception error) when (error is IOException or PlatformNotSupportedException or UnauthorizedAccessException)
            {
                // Backup-first fallback: keep the previous primary as .bak and
                // never delete the only readable copy.
                var staged = temporaryPath ?? throw new InvalidOperationException("Staged data file is missing.");
                File.Copy(_dataPath, _backupPath, overwrite: true);
                File.Move(staged, _dataPath, overwrite: true);
                temporaryPath = null;
            }

            return new SaveResult(true, _dataPath, null, null);
        }
        catch (Exception error)
        {
            if (temporaryPath is not null)
            {
                try { if (File.Exists(temporaryPath)) File.Delete(temporaryPath); } catch { /* best effort */ }
            }
            return new SaveResult(false, null, null, error.Message);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<string?> CreateTimestampedBackupAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            return await CreateTimestampedBackupCoreAsync("backup", cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Verified safety backup taken before a restore or an emergency recovery.
    /// The reason is an allow-listed code, so it can never inject text into the
    /// file name or the log, and a copy that fails its SHA-256 comparison is
    /// removed instead of being reported as a backup.
    /// </summary>
    public async Task<string?> CreateSafetyBackupAsync(string reason, CancellationToken cancellationToken = default)
    {
        if (reason is not ("pre-recovery" or "pre-restore"))
            throw new ArgumentOutOfRangeException(nameof(reason), "Unsupported safety backup reason.");
        await _gate.WaitAsync(cancellationToken);
        try
        {
            return await CreateTimestampedBackupCoreAsync(reason, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Verified pre-migration copy (ADR-014, ADR-016).  The shard store calls it
    /// before it writes any shard file, so the v4 document is on disk as a
    /// verified backup before the first v5 commit.
    /// </summary>
    public async Task<string?> CreateMigrationBackupAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            return await CreateTimestampedBackupCoreAsync("pre-migration", cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<string?> CreateTimestampedBackupCoreAsync(string reason, CancellationToken cancellationToken)
    {
        if (!File.Exists(_dataPath)) return null;
        var destination = Path.Combine(Path.GetDirectoryName(_dataPath)!,
            $"{Path.GetFileName(_dataPath)}.{DateTimeOffset.Now:yyyyMMdd-HHmmss-fff}.{reason}.bak");
        await using var source = new FileStream(_dataPath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        await using var target = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true);
        await source.CopyToAsync(target, cancellationToken);
        await target.FlushAsync(cancellationToken);
        await target.DisposeAsync();
        var sourceHash = await ComputeSha256Async(_dataPath, cancellationToken);
        var destinationHash = await ComputeSha256Async(destination, cancellationToken);
        if (!string.Equals(sourceHash, destinationHash, StringComparison.OrdinalIgnoreCase))
        {
            try { File.Delete(destination); } catch { /* best effort */ }
            throw new InvalidDataException("Backup verification failed: the copied file does not match the source.");
        }
        return destination;
    }

    /// <summary>
    /// Moves a corrupt primary aside so a subsequent save cannot rotate it over
    /// the known-good .bak file.  Returns the quarantine path, if any.
    /// </summary>
    public async Task<string?> QuarantinePrimaryAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (!File.Exists(_dataPath)) return null;
            var destination = Path.Combine(Path.GetDirectoryName(_dataPath)!,
                $"{Path.GetFileName(_dataPath)}.corrupt-{DateTimeOffset.Now:yyyyMMdd-HHmmss-fff}");
            File.Move(_dataPath, destination);
            return destination;
        }
        catch
        {
            return null;
        }
        finally
        {
            _gate.Release();
        }
    }

    private static async Task<string> ComputeSha256Async(string path, CancellationToken cancellationToken)
    {
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        var hash = await SHA256.HashDataAsync(stream, cancellationToken);
        return Convert.ToHexString(hash);
    }

    public IReadOnlyList<BackupEntry> ListBackups()
    {
        var directory = Path.GetDirectoryName(_dataPath)!;
        if (!Directory.Exists(directory)) return Array.Empty<BackupEntry>();
        var prefix = Path.GetFileName(_dataPath);
        return Directory.EnumerateFiles(directory, prefix + "*.bak")
            .Select(path => new FileInfo(path))
            .OrderByDescending(info => info.LastWriteTimeUtc)
            .Select(info => new BackupEntry(info.Name, info.FullName, info.Length, info.LastWriteTimeUtc))
            .ToList();
    }

    public async Task<(bool Ok, JsonElement Data, string? SafetyBackup, string? Error)> RestoreAsync(
        string backupFileName, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var directory = Path.GetDirectoryName(_dataPath)!;
            var name = Path.GetFileName(backupFileName);
            if (!name.StartsWith(Path.GetFileName(_dataPath), StringComparison.Ordinal) ||
                !name.EndsWith(".bak", StringComparison.OrdinalIgnoreCase))
                return (false, default, null, "Invalid backup file name.");
            var path = Path.Combine(directory, name);
            if (!File.Exists(path)) return (false, default, null, "Backup file was not found.");

            var data = await ReadValidatedAsync(path, cancellationToken);
            var safety = await CreateTimestampedBackupCoreAsync("pre-restore", cancellationToken);
            return (true, data, safety, null);
        }
        catch (Exception error)
        {
            return (false, default, null, error.Message);
        }
        finally
        {
            _gate.Release();
        }
    }
}
