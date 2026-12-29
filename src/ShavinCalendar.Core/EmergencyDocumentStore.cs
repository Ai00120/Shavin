using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// What the host found at the emergency path.  <see cref="Reason"/> is a stable
/// code (<c>emergency-format</c>, <c>emergency-too-large</c>, …), never a
/// message that could carry user content.
/// </summary>
public sealed record EmergencyInspection(
    bool Exists,
    bool Valid,
    string? Reason,
    DateTimeOffset? CreatedAt,
    long Size,
    bool NewerThanPrimary,
    string? Path);

public sealed record EmergencySaveResult(bool Ok, string? Path, long Size, string? Error);

public sealed record EmergencyRecoveryResult(bool Ok, JsonElement Data, string? SafetyBackup, string? Error);

/// <summary>
/// The emergency journal (SHV-03): one bounded container holding the complete
/// dirty document that the normal save path refused, so a failed write, a full
/// disk or an over-cap document is never lost with the process.
///
/// The journal is deliberately separate from <see cref="DataFileStore"/>: it
/// never writes the primary document, never rotates its <c>.bak</c>, never
/// touches the managed backup set and never deletes a valid primary.  A write
/// is staged, verified by reading the staged bytes back and comparing SHA-256,
/// and only then moved into place.  A corrupt journal is preserved for
/// inspection, and recovery creates a verified safety backup of the current
/// primary before any data is handed back to the UI.
/// </summary>
public sealed class EmergencyDocumentStore
{
    public const string Format = "shavin-emergency";
    public const int Version = 1;
    // The journal rescues an over-cap document, so its bound is the documented
    // emergency cap, not the 5 MB save cap.
    public const long MaxBytes = AppPaths.MaxEmergencyBytes;

    private static readonly JsonSerializerOptions CanonicalJsonOptions = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private readonly string _path;
    private readonly string _primaryPath;

    public EmergencyDocumentStore(string? path = null, string? primaryPath = null)
    {
        _path = path ?? AppPaths.EmergencyPath;
        _primaryPath = primaryPath ?? AppPaths.DataPath;
    }

    public string Path => _path;

    /// <summary>
    /// Structural contract of the envelope.  Only the container is checked here;
    /// the document shape is checked when a recovery is requested.
    /// </summary>
    public static void ValidateEnvelope(JsonElement envelope)
    {
        if (envelope.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("emergency-format");
        if (!envelope.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String ||
            !string.Equals(format.GetString(), Format, StringComparison.Ordinal))
            throw new InvalidDataException("emergency-format");
        if (!envelope.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number ||
            version.GetInt32() != Version)
            throw new InvalidDataException("emergency-version");
        if (!envelope.TryGetProperty("schemaVersion", out var schema) || schema.ValueKind != JsonValueKind.Number ||
            !schema.TryGetInt32(out var schemaVersion) || schemaVersion < 2 ||
            schemaVersion > DataShapeValidator.CurrentSchemaVersion)
            throw new InvalidDataException("emergency-schema");
        if (!envelope.TryGetProperty("createdAt", out var createdAt) || createdAt.ValueKind != JsonValueKind.String ||
            !DateTimeOffset.TryParse(createdAt.GetString(), out _))
            throw new InvalidDataException("emergency-created-at");
        if (!envelope.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("emergency-data");
    }

    public async Task<EmergencySaveResult> SaveAsync(JsonElement envelope, CancellationToken cancellationToken = default)
    {
        string? temporaryPath = null;
        try
        {
            ValidateEnvelope(envelope);
            var json = JsonSerializer.Serialize(envelope, CanonicalJsonOptions);
            var bytes = Encoding.UTF8.GetByteCount(json);
            if (bytes > MaxBytes)
                return new EmergencySaveResult(false, null, bytes, "emergency-too-large");

            // The journal's own folder only: a rescue write must not create or
            // touch the product root beyond the file it owns.
            var directory = System.IO.Path.GetDirectoryName(_path);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            temporaryPath = _path + ".tmp";
            await File.WriteAllTextAsync(temporaryPath, json, new UTF8Encoding(false), cancellationToken);

            // Read the staged copy back before it replaces anything: a partial
            // write must never become the journal.
            var written = await File.ReadAllTextAsync(temporaryPath, cancellationToken);
            if (!string.Equals(Sha256(written), Sha256(json), StringComparison.OrdinalIgnoreCase))
                return new EmergencySaveResult(false, null, bytes, "emergency-verify-failed");

            // A previous journal that cannot be read is preserved for
            // inspection instead of being silently overwritten.
            if (File.Exists(_path))
            {
                var previous = await InspectFileAsync(_path, cancellationToken);
                if (!previous.Valid)
                    QuarantineExistingJournal();
            }

            File.Move(temporaryPath, _path, overwrite: true);
            temporaryPath = null;
            return new EmergencySaveResult(true, _path, bytes, null);
        }
        catch (Exception error)
        {
            return new EmergencySaveResult(false, null, 0, SafeError(error));
        }
        finally
        {
            if (temporaryPath is not null)
            {
                try { if (File.Exists(temporaryPath)) File.Delete(temporaryPath); } catch { /* best effort */ }
            }
        }
    }

    public async Task<EmergencyInspection> InspectAsync(CancellationToken cancellationToken = default)
    {
        if (!File.Exists(_path))
            return new EmergencyInspection(false, false, null, null, 0, false, _path);
        return await InspectFileAsync(_path, cancellationToken);
    }

    /// <summary>
    /// Reads and validates the journal, then creates a verified
    /// <c>pre-recovery</c> safety backup of the current primary.  The primary is
    /// never written here; the UI performs the single save after the user
    /// confirms, and only that save may delete the journal.
    /// </summary>
    public async Task<EmergencyRecoveryResult> RecoverAsync(DataFileStore store, CancellationToken cancellationToken = default)
    {
        try
        {
            var inspection = await InspectAsync(cancellationToken);
            if (!inspection.Exists) return new EmergencyRecoveryResult(false, default, null, "emergency-absent");
            if (!inspection.Valid) return new EmergencyRecoveryResult(false, default, null, inspection.Reason);

            var text = await File.ReadAllTextAsync(_path, new UTF8Encoding(false), cancellationToken);
            using var document = JsonDocument.Parse(text, DataShapeValidator.ParseOptions);
            var data = document.RootElement.GetProperty("data").Clone();
            DataShapeValidator.Validate(data);

            var primaryExists = File.Exists(_primaryPath);
            var safety = await store.CreateSafetyBackupAsync("pre-recovery", cancellationToken);
            if (primaryExists && safety is null)
                return new EmergencyRecoveryResult(false, default, null, "emergency-safety-backup-failed");
            return new EmergencyRecoveryResult(true, data, safety, null);
        }
        catch (InvalidDataException error)
        {
            return new EmergencyRecoveryResult(false, default, null, error.Message);
        }
        catch (Exception error)
        {
            return new EmergencyRecoveryResult(false, default, null, SafeError(error));
        }
    }

    /// <summary>Deletes the journal.  Only a confirmed recovery calls this.</summary>
    public Task<bool> DiscardAsync()
    {
        try
        {
            if (File.Exists(_path)) File.Delete(_path);
            return Task.FromResult(true);
        }
        catch
        {
            return Task.FromResult(false);
        }
    }

    private async Task<EmergencyInspection> InspectFileAsync(string path, CancellationToken cancellationToken)
    {
        try
        {
            var info = new FileInfo(path);
            if (info.Length > MaxBytes)
                return new EmergencyInspection(true, false, "emergency-too-large", null, info.Length, false, path);

            var text = await File.ReadAllTextAsync(path, new UTF8Encoding(false), cancellationToken);
            using var document = JsonDocument.Parse(text, DataShapeValidator.ParseOptions);
            ValidateEnvelope(document.RootElement);
            var createdAt = DateTimeOffset.Parse(document.RootElement.GetProperty("createdAt").GetString()!);
            var newerThanPrimary = IsNewerThanPrimary(createdAt);
            return new EmergencyInspection(true, true, null, createdAt, info.Length, newerThanPrimary, path);
        }
        catch (InvalidDataException error)
        {
            return new EmergencyInspection(true, false, error.Message, null, Length(path), false, path);
        }
        catch (Exception)
        {
            return new EmergencyInspection(true, false, "emergency-unreadable", null, Length(path), false, path);
        }
    }

    private bool IsNewerThanPrimary(DateTimeOffset createdAt)
    {
        if (!File.Exists(_primaryPath)) return true;
        var primaryModified = new DateTimeOffset(File.GetLastWriteTimeUtc(_primaryPath), TimeSpan.Zero);
        return createdAt > primaryModified;
    }

    private void QuarantineExistingJournal()
    {
        var destination = $"{_path}.invalid-{DateTimeOffset.Now:yyyyMMdd-HHmmss-fff}";
        File.Move(_path, destination);
    }

    private static long Length(string path)
    {
        try { return new FileInfo(path).Length; } catch { return 0; }
    }

    private static string Sha256(string text) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    // Only codes and file-system error types are logged; a message could embed a
    // path or a value from the document.
    private static string SafeError(Exception error) => error switch
    {
        UnauthorizedAccessException => "emergency-access-denied",
        IOException => "emergency-io",
        InvalidDataException => error.Message,
        _ => "emergency-failed"
    };
}
