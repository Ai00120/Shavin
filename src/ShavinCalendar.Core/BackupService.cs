using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ShavinCalendar.Core;

/// <summary>
/// Write seam for a backup file.  Production writes a real file with a
/// flush-to-disk; tests inject a writer that fails or truncates to reproduce a
/// full disk, a denied target or an interrupted write without adding branches
/// to the production path.
/// </summary>
public interface IBackupFileWriter
{
    Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken);
}

public sealed class DefaultBackupFileWriter : IBackupFileWriter
{
    public async Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
    {
        await using var stream = new FileStream(
            path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true);
        await stream.WriteAsync(content, cancellationToken);
        await stream.FlushAsync(cancellationToken);
        stream.Flush(flushToDisk: true);
    }
}

/// <summary>
/// The backup lifecycle (P8-03): create → verify → inventory → retain →
/// restore.  Every write is staged, read back and hashed before it becomes a
/// backup, and the live document is only ever opened for reading.
///
/// Concurrency: one operation at a time.  A second request is refused with
/// <c>busy</c> instead of queueing, so a scheduled pass and a manual click can
/// never write the same set concurrently.
/// </summary>
public sealed class BackupService
{
    private static readonly JsonSerializerOptions ManifestJson = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Func<DateTimeOffset> _clock;
    private readonly IBackupFileWriter _writer;
    private readonly AttachmentStore _attachments;
    // A safety backup created for a restore stays pinned for the rest of the
    // session, so retention cannot remove the rollback point of a restore that
    // is still being applied.
    private readonly HashSet<string> _activeRecovery = new(StringComparer.Ordinal);

    public BackupService(
        string? backupsFolder = null,
        string? dataPath = null,
        AttachmentStore? attachments = null,
        Func<DateTimeOffset>? clock = null,
        IBackupFileWriter? writer = null)
    {
        BackupsFolder = backupsFolder ?? AppPaths.BackupsFolder;
        DataPath = dataPath ?? AppPaths.DataPath;
        _attachments = attachments ?? new AttachmentStore();
        _clock = clock ?? (() => DateTimeOffset.Now);
        _writer = writer ?? new DefaultBackupFileWriter();
    }

    public string BackupsFolder { get; }
    public string DataPath { get; }
    public bool IsBusy => _gate.CurrentCount == 0;

    /// <summary>
    /// Live shard folder (SHV-07).  A backup copies every shard the core document
    /// references from here, so the set is complete without the service needing
    /// to understand the shard format.
    /// </summary>
    public string ShardsFolder =>
        Path.Combine(Path.GetDirectoryName(Path.GetFullPath(DataPath))!, ShardLayout.ShardsFolderName);

    // ---------------------------------------------------------------- create

    public async Task<BackupCreateResult> CreateAsync(
        string reason = BackupPolicy.Scheduled, CancellationToken cancellationToken = default)
    {
        if (!BackupPolicy.IsSafeReason(reason)) return BackupCreateResult.Failure("invalid-reason");
        if (!await _gate.WaitAsync(0, cancellationToken)) return BackupCreateResult.BusyResult();
        try
        {
            return await CreateCoreAsync(reason, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Creates and verifies one backup.  The source is read once into memory
    /// (the document is capped at 5 MB), written to a <c>.partial</c> file, read
    /// back from disk and hashed again, and only then committed with an atomic
    /// rename.  A failed write, a short write or a hash mismatch leaves no
    /// backup behind.
    /// </summary>
    private async Task<BackupCreateResult> CreateCoreAsync(string reason, CancellationToken cancellationToken)
    {
        byte[] source;
        try
        {
            if (!File.Exists(DataPath)) return BackupCreateResult.Failure("no-data");
            if (new FileInfo(DataPath).Length > AppPaths.MaxJsonImportBytes)
                return BackupCreateResult.Failure("too-large");
            source = await File.ReadAllBytesAsync(DataPath, cancellationToken);
            DataShapeValidator.Parse(Encoding.UTF8.GetString(source));
        }
        catch (OperationCanceledException) { return BackupCreateResult.Failure("cancelled"); }
        catch (UnauthorizedAccessException) { return BackupCreateResult.Failure("access-denied"); }
        catch (IOException) { return BackupCreateResult.Failure("io-error"); }
        catch (JsonException) { return BackupCreateResult.Failure("invalid-document"); }
        catch (InvalidDataException) { return BackupCreateResult.Failure("invalid-document"); }

        var createdAt = _clock();
        string? partialPath = null;
        string? attachmentsPath = null;
        string? shardsPath = null;
        var committed = false;
        try
        {
            Directory.CreateDirectory(BackupsFolder);
            var name = NextName(createdAt, reason);
            var finalPath = Path.Combine(BackupsFolder, name);
            partialPath = finalPath + BackupPolicy.PartialExtension;
            attachmentsPath = finalPath + BackupPolicy.AttachmentsSuffix;
            shardsPath = finalPath + BackupPolicy.ShardsSuffix;

            await _writer.WriteAsync(partialPath, source, cancellationToken);

            // Independent verification: the bytes are read back from the file
            // that was just written, not compared in memory.
            var staged = await File.ReadAllBytesAsync(partialPath, cancellationToken);
            var stagedHash = Sha256Hex(staged);
            if (staged.LongLength != source.LongLength ||
                !string.Equals(stagedHash, Sha256Hex(source), StringComparison.OrdinalIgnoreCase))
                throw new BackupIntegrityException("hash-mismatch");
            DataShapeValidator.Parse(Encoding.UTF8.GetString(staged));

            var attachments = await CopyAttachmentsAsync(attachmentsPath, source, cancellationToken);
            var shards = await CopyShardsAsync(shardsPath, source, cancellationToken);
            var record = new BackupRecord
            {
                Name = name,
                Reason = reason,
                CreatedAt = createdAt,
                SizeBytes = staged.LongLength,
                Sha256 = stagedHash,
                Status = BackupStatus.Complete,
                Verified = true,
                Attachments = attachments,
                Shards = shards
            };
            await WriteManifestAsync(finalPath, record, cancellationToken);

            // Commit point: the backup file only appears once its metadata and
            // attachment copies are on disk and verified.
            File.Move(partialPath, finalPath);
            partialPath = null;
            committed = true;
            return new BackupCreateResult(true, false, record, finalPath, null);
        }
        catch (OperationCanceledException)
        {
            return BackupCreateResult.Failure("cancelled");
        }
        catch (BackupIntegrityException error)
        {
            return BackupCreateResult.Failure(error.Code);
        }
        catch (UnauthorizedAccessException) { return BackupCreateResult.Failure("access-denied"); }
        catch (IOException) { return BackupCreateResult.Failure("io-error"); }
        catch (JsonException) { return BackupCreateResult.Failure("invalid-document"); }
        catch (InvalidDataException) { return BackupCreateResult.Failure("invalid-document"); }
        finally
        {
            if (!committed)
            {
                if (partialPath is not null) TryDeleteFile(partialPath);
                if (attachmentsPath is not null) TryDeleteDirectory(attachmentsPath);
                if (shardsPath is not null) TryDeleteDirectory(shardsPath);
            }
        }
    }

    private string NextName(DateTimeOffset timestamp, string reason)
    {
        for (var suffix = 0; suffix <= 999; suffix++)
        {
            var name = BackupPolicy.BackupName(timestamp, reason, suffix);
            if (!File.Exists(Path.Combine(BackupsFolder, name))) return name;
        }
        throw new BackupIntegrityException("name-exhausted");
    }

    /// <summary>
    /// Copies the store files the document references into the backup.  A
    /// missing or changed source file is recorded per attachment instead of
    /// failing the whole backup (the document itself is still complete), while a
    /// write failure fails the backup: a half-copied attachment set is not a
    /// backup.
    /// </summary>
    private async Task<IReadOnlyList<BackupAttachmentRecord>> CopyAttachmentsAsync(
        string directory, byte[] documentBytes, CancellationToken cancellationToken)
    {
        var references = BackupDocumentReferences.Read(documentBytes);
        if (references.Count == 0) return Array.Empty<BackupAttachmentRecord>();

        Directory.CreateDirectory(directory);
        var results = new List<BackupAttachmentRecord>(references.Count);
        foreach (var reference in references)
        {
            var sourcePath = _attachments.ResolveStoredPath(reference.StoredId, reference.Extension);
            if (sourcePath is null || !IsInside(_attachments.Root, sourcePath))
            {
                results.Add(new(reference.StoredId, reference.Extension, 0, string.Empty, BackupAttachmentState.Unsafe));
                continue;
            }
            if (!File.Exists(sourcePath))
            {
                results.Add(new(reference.StoredId, reference.Extension, 0, string.Empty, BackupAttachmentState.Missing));
                continue;
            }

            var bytes = await File.ReadAllBytesAsync(sourcePath, cancellationToken);
            var hash = Sha256Hex(bytes);
            if (reference.Sha256 is { Length: 64 } expected &&
                !string.Equals(expected, hash, StringComparison.OrdinalIgnoreCase))
            {
                results.Add(new(reference.StoredId, reference.Extension, bytes.LongLength, hash, BackupAttachmentState.Changed));
                continue;
            }

            var target = Path.Combine(
                directory, reference.StoredId + AttachmentPolicy.SanitizeExtension(reference.Extension));
            if (!IsInside(directory, target))
            {
                results.Add(new(reference.StoredId, reference.Extension, bytes.LongLength, hash, BackupAttachmentState.Unsafe));
                continue;
            }

            await _writer.WriteAsync(target, bytes, cancellationToken);
            var copied = await File.ReadAllBytesAsync(target, cancellationToken);
            var copiedHash = Sha256Hex(copied);
            if (copied.LongLength != bytes.LongLength ||
                !string.Equals(copiedHash, hash, StringComparison.OrdinalIgnoreCase))
                throw new BackupIntegrityException("attachment-hash-mismatch");

            results.Add(new(reference.StoredId, reference.Extension, copied.LongLength, copiedHash, BackupAttachmentState.Ok));
        }
        return results;
    }

    /// <summary>
    /// Path of one shard inside a backup's <c>.shards</c> folder.  The manifest
    /// path always starts with <c>shards/</c>; the sidecar folder already carries
    /// that role, so only <c>g…/collection-year.json</c> is repeated inside it.
    /// </summary>
    private static string SidecarRelative(string relative)
    {
        var prefix = ShardLayout.ShardsFolderName + Path.DirectorySeparatorChar;
        return relative.StartsWith(prefix, StringComparison.Ordinal) ? relative[prefix.Length..] : relative;
    }

    /// <summary>
    /// Copies every shard file the core document references into the backup set.
    /// A missing or changed source is recorded per shard instead of failing the
    /// whole backup (the core document is still complete), while a write failure
    /// fails the backup: a half-copied shard set is not a backup.  A backup of a
    /// sharded document is therefore the complete core document plus every shard.
    /// </summary>
    private async Task<IReadOnlyList<BackupShardRecord>> CopyShardsAsync(
        string directory, byte[] documentBytes, CancellationToken cancellationToken)
    {
        JsonElement document;
        try
        {
            document = DataShapeValidator.Parse(Encoding.UTF8.GetString(documentBytes));
        }
        catch (Exception error) when (error is JsonException or InvalidDataException)
        {
            return Array.Empty<BackupShardRecord>();
        }
        if (!ShardManifest.TryParse(document, out var manifest, out var manifestError) || manifest is null)
        {
            if (manifestError is not null) throw new BackupIntegrityException(manifestError);
            return Array.Empty<BackupShardRecord>();
        }
        if (manifest.Files.Count == 0) return Array.Empty<BackupShardRecord>();

        Directory.CreateDirectory(directory);
        var results = new List<BackupShardRecord>(manifest.Files.Count);
        foreach (var file in manifest.Sorted())
        {
            if (!ShardLayout.IsSafeRelativePath(file.Path))
            {
                results.Add(new(file.Path, string.Empty, 0, file.Records, BackupShardState.Unsafe));
                continue;
            }
            var relative = SidecarRelative(file.Path.Replace('/', Path.DirectorySeparatorChar));
            var sourcePath = Path.Combine(ShardsFolder, relative);
            if (!IsInside(ShardsFolder, sourcePath))
            {
                results.Add(new(file.Path, string.Empty, 0, file.Records, BackupShardState.Unsafe));
                continue;
            }
            if (!File.Exists(sourcePath))
            {
                results.Add(new(file.Path, string.Empty, 0, file.Records, BackupShardState.Missing));
                continue;
            }

            var bytes = await File.ReadAllBytesAsync(sourcePath, cancellationToken);
            var hash = Sha256Hex(bytes);
            if (bytes.LongLength != file.Bytes ||
                !string.Equals(hash, file.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                results.Add(new(file.Path, hash, bytes.LongLength, file.Records, BackupShardState.Changed));
                continue;
            }

            var target = Path.Combine(directory, SidecarRelative(relative));
            if (!IsInside(directory, target))
            {
                results.Add(new(file.Path, hash, bytes.LongLength, file.Records, BackupShardState.Unsafe));
                continue;
            }
            var targetDirectory = Path.GetDirectoryName(target);
            if (!string.IsNullOrEmpty(targetDirectory)) Directory.CreateDirectory(targetDirectory);

            await _writer.WriteAsync(target, bytes, cancellationToken);
            var copied = await File.ReadAllBytesAsync(target, cancellationToken);
            var copiedHash = Sha256Hex(copied);
            if (copied.LongLength != bytes.LongLength ||
                !string.Equals(copiedHash, hash, StringComparison.OrdinalIgnoreCase))
                throw new BackupIntegrityException("shard-hash-mismatch");

            results.Add(new(file.Path, copiedHash, copied.LongLength, file.Records, BackupShardState.Ok));
        }
        return results;
    }

    private async Task WriteManifestAsync(string backupPath, BackupRecord record, CancellationToken cancellationToken)
    {
        var manifestPath = backupPath + BackupPolicy.ManifestExtension;
        var temporaryPath = manifestPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        var json = JsonSerializer.Serialize(record, ManifestJson);
        try
        {
            await _writer.WriteAsync(temporaryPath, Encoding.UTF8.GetBytes(json), cancellationToken);
            File.Move(temporaryPath, manifestPath, overwrite: true);
        }
        finally
        {
            TryDeleteFile(temporaryPath);
        }
    }

    // ---------------------------------------------------------------- verify

    public async Task<BackupVerification> VerifyAsync(string name, CancellationToken cancellationToken = default)
    {
        var path = ResolveManagedPath(name);
        if (path is null) return new(false, "not-found", 0, null);
        var record = ReadManifest(path);
        if (record is null) return new(false, "missing-manifest", 0, null);
        return await VerifyAsync(record, cancellationToken);
    }

    public async Task<BackupVerification> VerifyAsync(BackupRecord record, CancellationToken cancellationToken = default)
    {
        var path = ResolveManagedPath(record.Name);
        if (path is null) return new(false, "not-found", 0, null);
        try
        {
            var bytes = await File.ReadAllBytesAsync(path, cancellationToken);
            var hash = Sha256Hex(bytes);
            if (bytes.LongLength != record.SizeBytes) return new(false, "size-mismatch", bytes.LongLength, hash);
            if (!string.Equals(hash, record.Sha256, StringComparison.OrdinalIgnoreCase))
                return new(false, "hash-mismatch", bytes.LongLength, hash);
            DataShapeValidator.Parse(Encoding.UTF8.GetString(bytes));
            var shards = VerifyShards(record);
            if (!shards.Ok) return new(false, shards.Error, bytes.LongLength, hash);
            return new(true, null, bytes.LongLength, hash);
        }
        catch (OperationCanceledException) { return new(false, "cancelled", 0, null); }
        catch (UnauthorizedAccessException) { return new(false, "access-denied", 0, null); }
        catch (IOException) { return new(false, "unreadable", 0, null); }
        catch (JsonException) { return new(false, "invalid-document", 0, null); }
        catch (InvalidDataException) { return new(false, "invalid-document", 0, null); }
    }

    /// <summary>
    /// Re-hashes every shard copy of a backup.  A missing, changed or unsafe
    /// shard makes the backup corrupt: a backup of a sharded document is only
    /// complete when the core document and every referenced shard verify.
    /// </summary>
    private (bool Ok, string? Error) VerifyShards(BackupRecord record)
    {
        if (record.Shards.Count == 0) return (true, null);
        var directory = Path.Combine(BackupsFolder, record.Name + BackupPolicy.ShardsSuffix);
        foreach (var shard in record.Shards)
        {
            if (shard.State != BackupShardState.Ok) return (false, "shard-" + shard.State);
            if (!ShardLayout.IsSafeRelativePath(shard.Path)) return (false, "shard-path-invalid");
            var path = Path.Combine(directory, SidecarRelative(shard.Path.Replace('/', Path.DirectorySeparatorChar)));
            if (!IsInside(directory, path) || !File.Exists(path)) return (false, "shard-missing");
            byte[] bytes;
            try { bytes = File.ReadAllBytes(path); }
            catch (IOException) { return (false, "shard-unreadable"); }
            catch (UnauthorizedAccessException) { return (false, "shard-unreadable"); }
            if (bytes.LongLength != shard.Bytes) return (false, "shard-size-mismatch");
            if (!string.Equals(Sha256Hex(bytes), shard.Sha256, StringComparison.OrdinalIgnoreCase))
                return (false, "shard-damaged");
        }
        return (true, null);
    }

    // ------------------------------------------------------------- inventory

    /// <summary>
    /// Enumerates the managed backups and the timestamped <c>.bak</c> files an
    /// older build left beside the document.  Every managed entry is re-hashed,
    /// so a backup that was changed on disk is reported as corrupt instead of
    /// being trusted because its metadata says it is fine.
    /// </summary>
    public BackupInventory Inspect()
    {
        var entries = new List<BackupInventoryEntry>();
        try
        {
            if (Directory.Exists(BackupsFolder))
            {
                foreach (var file in Directory.EnumerateFiles(BackupsFolder))
                {
                    var name = Path.GetFileName(file);
                    if (name.EndsWith(BackupPolicy.PartialExtension, StringComparison.Ordinal))
                    {
                        entries.Add(new BackupInventoryEntry(
                            name, file, SafeModified(file), "unknown", SafeLength(file),
                            BackupFileState.Incomplete, null, true, "incomplete-write", 0, 0));
                        continue;
                    }
                    if (!BackupPolicy.IsSafeBackupName(name)) continue;
                    entries.Add(InspectManaged(file, name));
                }
            }
            entries.AddRange(InspectLegacy());
        }
        catch (UnauthorizedAccessException)
        {
            return new BackupInventory(entries, false, "inventory-unreadable");
        }
        catch (IOException)
        {
            return new BackupInventory(entries, false, "inventory-unreadable");
        }

        var ordered = entries
            .OrderByDescending(entry => entry.CreatedAt)
            .ThenBy(entry => entry.Name, StringComparer.Ordinal)
            .ToList();
        var broken = ordered.FirstOrDefault(
            entry => entry.State is BackupFileState.Corrupt or BackupFileState.Incomplete);
        return new BackupInventory(ordered, broken is null, broken?.Error);
    }

    private BackupInventoryEntry InspectManaged(string path, string name)
    {
        var fallbackTime = BackupPolicy.ParseTimestamp(name) ?? SafeModified(path);
        var record = ReadManifest(path, out var manifestError);
        if (record is null)
            return new BackupInventoryEntry(
                name, path, fallbackTime, "unknown", SafeLength(path),
                BackupFileState.Corrupt, null, true, manifestError, 0, 0);

        var createdAt = record.CreatedAt == default ? fallbackTime : record.CreatedAt;
        var attachmentCount = record.Attachments.Count;
        var missing = record.Attachments.Count(attachment => attachment.State != BackupAttachmentState.Ok);
        if (record.Status != BackupStatus.Complete || !record.Verified)
            return new BackupInventoryEntry(
                name, path, createdAt, record.Reason, record.SizeBytes,
                BackupFileState.Incomplete, record.Sha256, true, record.Error ?? "incomplete-record",
                attachmentCount, missing);

        try
        {
            var bytes = File.ReadAllBytes(path);
            var hash = Sha256Hex(bytes);
            if (bytes.LongLength != record.SizeBytes)
                return new BackupInventoryEntry(
                    name, path, createdAt, record.Reason, bytes.LongLength,
                    BackupFileState.Corrupt, hash, true, "size-mismatch", attachmentCount, missing);
            if (!string.Equals(hash, record.Sha256, StringComparison.OrdinalIgnoreCase))
                return new BackupInventoryEntry(
                    name, path, createdAt, record.Reason, bytes.LongLength,
                    BackupFileState.Corrupt, hash, true, "hash-mismatch", attachmentCount, missing);
            DataShapeValidator.Parse(Encoding.UTF8.GetString(bytes));
            var shards = VerifyShards(record);
            var shardCount = record.Shards.Count;
            var missingShards = record.Shards.Count(shard => shard.State != BackupShardState.Ok);
            if (!shards.Ok)
                return new BackupInventoryEntry(
                    name, path, createdAt, record.Reason, bytes.LongLength,
                    BackupFileState.Corrupt, hash, true, shards.Error,
                    attachmentCount, missing, shardCount, missingShards);
            return new BackupInventoryEntry(
                name, path, createdAt, record.Reason, bytes.LongLength,
                BackupFileState.Verified, hash, true, null, attachmentCount, missing,
                shardCount, missingShards);
        }
        catch (UnauthorizedAccessException)
        {
            return new BackupInventoryEntry(
                name, path, createdAt, record.Reason, record.SizeBytes,
                BackupFileState.Corrupt, null, true, "access-denied", attachmentCount, missing);
        }
        catch (IOException)
        {
            return new BackupInventoryEntry(
                name, path, createdAt, record.Reason, record.SizeBytes,
                BackupFileState.Corrupt, null, true, "unreadable", attachmentCount, missing);
        }
        catch (JsonException)
        {
            return new BackupInventoryEntry(
                name, path, createdAt, record.Reason, record.SizeBytes,
                BackupFileState.Corrupt, record.Sha256, true, "invalid-document", attachmentCount, missing);
        }
        catch (InvalidDataException)
        {
            return new BackupInventoryEntry(
                name, path, createdAt, record.Reason, record.SizeBytes,
                BackupFileState.Corrupt, record.Sha256, true, "invalid-document", attachmentCount, missing);
        }
    }

    /// <summary>
    /// Timestamped backups from an older build.  They carry no metadata, so they
    /// are listed as unverified and are never a deletion candidate; a readable
    /// one stays restorable, an unreadable one makes the inventory untrusted.
    /// </summary>
    private IEnumerable<BackupInventoryEntry> InspectLegacy()
    {
        var directory = Path.GetDirectoryName(DataPath);
        if (string.IsNullOrEmpty(directory) || !Directory.Exists(directory)) yield break;
        foreach (var path in Directory.EnumerateFiles(directory, AppPaths.DataFileName + "*.bak"))
        {
            var name = Path.GetFileName(path);
            if (!BackupPolicy.IsSafeBackupName(name)) continue;
            var created = BackupPolicy.ParseTimestamp(name) ?? SafeModified(path);
            string? error = null;
            try
            {
                DataShapeValidator.Parse(File.ReadAllText(path));
            }
            catch (Exception exception) when (
                exception is JsonException or InvalidDataException or IOException or UnauthorizedAccessException)
            {
                error = exception is IOException or UnauthorizedAccessException ? "unreadable" : "invalid-document";
            }
            yield return new BackupInventoryEntry(
                name, path, created, "legacy", SafeLength(path),
                error is null ? BackupFileState.Unverified : BackupFileState.Corrupt,
                null, false, error, 0, 0);
        }
    }

    // ------------------------------------------------------------- retention

    public async Task<RetentionOutcome> ApplyRetentionAsync(
        IEnumerable<string>? activeNames = null, CancellationToken cancellationToken = default)
    {
        if (!await _gate.WaitAsync(0, cancellationToken)) return RetentionOutcome.Blocked("busy");
        try
        {
            var active = new HashSet<string>(activeNames ?? Array.Empty<string>(), StringComparer.Ordinal);
            active.UnionWith(_activeRecovery);
            var inventory = Inspect();
            if (!inventory.Trusted) return RetentionOutcome.Blocked("inventory-untrusted");
            var plan = BackupRetentionPlanner.Plan(inventory.Entries, _clock(), active);
            if (!plan.Safe) return RetentionOutcome.Blocked(plan.Reason);

            var deleted = new List<string>();
            foreach (var name in plan.Delete)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (!TryDeleteBackup(name, out var error))
                    return new RetentionOutcome(false, "delete-failed", deleted, [name], error);
                deleted.Add(name);
            }
            return new RetentionOutcome(true, plan.Reason, deleted, Array.Empty<string>(), null);
        }
        catch (OperationCanceledException)
        {
            return RetentionOutcome.Blocked("cancelled");
        }
        finally
        {
            _gate.Release();
        }
    }

    private bool TryDeleteBackup(string name, out string? error)
    {
        error = null;
        if (!BackupPolicy.IsSafeBackupName(name))
        {
            error = "invalid-name";
            return false;
        }
        var path = Path.Combine(BackupsFolder, name);
        if (!IsInside(BackupsFolder, path))
        {
            error = "unsafe-path";
            return false;
        }
        try
        {
            if (File.Exists(path)) File.Delete(path);
            var manifest = path + BackupPolicy.ManifestExtension;
            if (File.Exists(manifest)) File.Delete(manifest);
            var attachments = path + BackupPolicy.AttachmentsSuffix;
            if (Directory.Exists(attachments)) Directory.Delete(attachments, recursive: true);
            var shards = path + BackupPolicy.ShardsSuffix;
            if (Directory.Exists(shards)) Directory.Delete(shards, recursive: true);
            return true;
        }
        catch (UnauthorizedAccessException) { error = "access-denied"; return false; }
        catch (IOException) { error = "io-error"; return false; }
    }

    /// <summary>
    /// Removes leftovers of an interrupted create (a staging file or an
    /// attachment folder whose backup never appeared).  A partial file was never
    /// a backup, so this cannot lose a recovery point.
    /// </summary>
    public int RecoverIncomplete()
    {
        var removed = 0;
        try
        {
            if (!Directory.Exists(BackupsFolder)) return 0;
            foreach (var file in Directory.EnumerateFiles(BackupsFolder))
            {
                var name = Path.GetFileName(file);
                if (name.EndsWith(BackupPolicy.PartialExtension, StringComparison.Ordinal))
                {
                    if (TryDeleteFile(file)) removed++;
                    continue;
                }
                if (name.Contains(BackupPolicy.ManifestExtension, StringComparison.Ordinal) &&
                    name.EndsWith(".tmp", StringComparison.Ordinal) && TryDeleteFile(file))
                    removed++;
            }
            var staleBefore = DateTime.UtcNow - TimeSpan.FromHours(1);
            foreach (var directory in Directory.EnumerateDirectories(BackupsFolder))
            {
                var name = Path.GetFileName(directory);
                var suffix = name.EndsWith(BackupPolicy.AttachmentsSuffix, StringComparison.Ordinal)
                    ? BackupPolicy.AttachmentsSuffix
                    : name.EndsWith(BackupPolicy.ShardsSuffix, StringComparison.Ordinal)
                        ? BackupPolicy.ShardsSuffix
                        : null;
                if (suffix is null) continue;
                var backupName = name[..^suffix.Length];
                if (File.Exists(Path.Combine(BackupsFolder, backupName))) continue;
                if (Directory.GetLastWriteTimeUtc(directory) > staleBefore) continue;
                if (TryDeleteDirectory(directory)) removed++;
            }
        }
        catch (UnauthorizedAccessException) { /* reported by the next inventory */ }
        catch (IOException) { /* reported by the next inventory */ }
        return removed;
    }

    // --------------------------------------------------------------- restore

    /// <summary>
    /// Validates the selected backup, verifies its hash and structure, creates a
    /// safety backup of the live document and verifies that safety backup — and
    /// only then returns the data.  Nothing here writes over the source: the
    /// caller performs the single replace after a successful result, and a
    /// failed safety backup refuses the restore.
    /// </summary>
    public async Task<BackupRestoreResult> PrepareRestoreAsync(
        string name, CancellationToken cancellationToken = default)
    {
        if (!BackupPolicy.IsSafeBackupName(name)) return BackupRestoreResult.Failure("invalid-name");
        if (!await _gate.WaitAsync(0, cancellationToken)) return BackupRestoreResult.Failure("busy");
        try
        {
            var managed = ResolveManagedPath(name);
            var legacy = managed is null ? ResolveLegacyPath(name) : null;
            if (managed is null && legacy is null) return BackupRestoreResult.Failure("not-found");
            var path = managed ?? legacy!;

            byte[] bytes;
            BackupRecord? record = null;
            try
            {
                bytes = await File.ReadAllBytesAsync(path, cancellationToken);
                if (bytes.LongLength > AppPaths.MaxJsonImportBytes)
                    return BackupRestoreResult.Failure("too-large");
            }
            catch (OperationCanceledException) { return BackupRestoreResult.Failure("cancelled"); }
            catch (UnauthorizedAccessException) { return BackupRestoreResult.Failure("access-denied"); }
            catch (IOException) { return BackupRestoreResult.Failure("unreadable"); }

            if (managed is not null)
            {
                record = ReadManifest(path);
                if (record is null) return BackupRestoreResult.Failure("missing-manifest");
                if (record.Status != BackupStatus.Complete || !record.Verified)
                    return BackupRestoreResult.Failure("incomplete-backup");
                var hash = Sha256Hex(bytes);
                if (bytes.LongLength != record.SizeBytes) return BackupRestoreResult.Failure("size-mismatch");
                if (!string.Equals(hash, record.Sha256, StringComparison.OrdinalIgnoreCase))
                    return BackupRestoreResult.Failure("hash-mismatch");
            }

            return await PrepareRestoreCoreAsync(bytes, record, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// The same restore procedure for a document that did not come from a
    /// managed backup file, such as the decrypted payload of an encrypted
    /// container.  No manifest exists for those bytes, so the document shape and
    /// the schema version are the integrity gate, and the pre-restore safety
    /// backup is still created and verified before any data is returned.  The
    /// container carries the document only, so no attachment copy is restored
    /// (<c>record</c> is <c>null</c>).
    /// </summary>
    public async Task<BackupRestoreResult> PrepareRestoreFromBytesAsync(
        byte[] bytes, CancellationToken cancellationToken = default)
    {
        if (bytes is null || bytes.Length == 0) return BackupRestoreResult.Failure("invalid-document");
        if (bytes.LongLength > AppPaths.MaxJsonImportBytes) return BackupRestoreResult.Failure("too-large");
        if (!await _gate.WaitAsync(0, cancellationToken)) return BackupRestoreResult.Failure("busy");
        try
        {
            return await PrepareRestoreCoreAsync(bytes, null, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Turns a backup's core document plus its shard copies into the unified
    /// logical document the UI restores.  The <c>shards</c> manifest is removed,
    /// so the restored document is a plain inline v5 document that the next save
    /// partitions again into a fresh generation.
    /// </summary>
    private async Task<(bool Ok, string? Error, JsonElement Data)> MergeBackupShardsAsync(
        JsonElement document, BackupRecord? record, CancellationToken cancellationToken)
    {
        if (!ShardManifest.TryParse(document, out var manifest, out var manifestError))
        {
            if (manifestError is not null) return (false, manifestError, default);
            return (true, null, document);
        }
        if (manifest is null || manifest.Files.Count == 0) return (true, null, StripManifest(document));
        if (record is null) return (false, "shards-not-in-backup", default);

        var directory = Path.Combine(BackupsFolder, record.Name + BackupPolicy.ShardsSuffix);
        var events = new List<JsonElement>();
        var trades = new List<JsonElement>();
        foreach (var file in manifest.Sorted())
        {
            if (!ShardLayout.IsSafeRelativePath(file.Path)) return (false, "shard-path-invalid", default);
            var path = Path.Combine(directory, SidecarRelative(file.Path.Replace('/', Path.DirectorySeparatorChar)));
            if (!IsInside(directory, path) || !File.Exists(path)) return (false, "shard-missing", default);
            byte[] bytes;
            try { bytes = await File.ReadAllBytesAsync(path, cancellationToken); }
            catch (OperationCanceledException) { throw; }
            catch (IOException) { return (false, "shard-unreadable", default); }
            catch (UnauthorizedAccessException) { return (false, "shard-unreadable", default); }
            if (bytes.LongLength != file.Bytes ||
                !string.Equals(Sha256Hex(bytes), file.Sha256, StringComparison.OrdinalIgnoreCase))
                return (false, "shard-damaged", default);
            var read = ShardFileReader.Read(bytes, file.Collection, file.Year, DataShapeValidator.CurrentSchemaVersion);
            if (!read.Ok) return (false, read.Error, default);
            (file.Collection == "events" ? events : trades).AddRange(read.Records);
        }
        return (true, null, BuildLogicalRestore(document, events, trades));
    }

    private static JsonElement StripManifest(JsonElement document) =>
        BuildLogicalRestore(document, Array.Empty<JsonElement>(), Array.Empty<JsonElement>(), keepArrays: true);

    private static JsonElement BuildLogicalRestore(
        JsonElement document,
        IReadOnlyList<JsonElement> events,
        IReadOnlyList<JsonElement> trades,
        bool keepArrays = false)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, new JsonWriterOptions
               {
                   Indented = true,
                   Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
               }))
        {
            writer.WriteStartObject();
            foreach (var property in document.EnumerateObject())
            {
                if (property.NameEquals("shards")) continue;
                if (!keepArrays && (property.NameEquals("events") || property.NameEquals("trades"))) continue;
                property.WriteTo(writer);
            }
            if (!keepArrays)
            {
                writer.WriteStartArray("events");
                foreach (var record in events) record.WriteTo(writer);
                writer.WriteEndArray();
                writer.WriteStartArray("trades");
                foreach (var record in trades) record.WriteTo(writer);
                writer.WriteEndArray();
            }
            writer.WriteEndObject();
        }
        using var parsed = JsonDocument.Parse(buffer.ToArray());
        return parsed.RootElement.Clone();
    }

    /// <summary>
    /// Generation folders that at least one verified managed backup still needs.
    /// Returns <c>null</c> when the inventory is not trusted, so the shard store
    /// deletes nothing in that case (ADR-016 section 8.4).
    /// </summary>
    public IReadOnlySet<string>? ReferencedShardGenerations()
    {
        var inventory = Inspect();
        if (!inventory.Trusted) return null;
        var generations = new HashSet<string>(StringComparer.Ordinal);
        foreach (var entry in inventory.Entries)
        {
            if (!entry.Managed || entry.Path is null) continue;
            var record = ReadManifest(entry.Path);
            if (record is null) return null;
            foreach (var shard in record.Shards)
            {
                if (!ShardLayout.IsSafeRelativePath(shard.Path)) continue;
                generations.Add(shard.Path.Split('/')[1]);
            }
        }
        return generations;
    }

    /// <summary>
    /// Validates a candidate restore document, creates and verifies the safety
    /// backup of the live document when one exists, and only then returns the
    /// data.  The caller performs the single replace; nothing here writes over
    /// the source.  The gate is already held by the caller.
    /// </summary>
    private async Task<BackupRestoreResult> PrepareRestoreCoreAsync(
        byte[] bytes, BackupRecord? record, CancellationToken cancellationToken)
    {
        JsonElement data;
        try
        {
            data = DataShapeValidator.Parse(Encoding.UTF8.GetString(bytes));
        }
        catch (JsonException) { return BackupRestoreResult.Failure("invalid-document"); }
        catch (InvalidDataException) { return BackupRestoreResult.Failure("invalid-document"); }

        if (data.TryGetProperty("schemaVersion", out var schema) &&
            schema.ValueKind == JsonValueKind.Number &&
            schema.TryGetInt32(out var version) &&
            version > DataShapeValidator.CurrentSchemaVersion)
            return BackupRestoreResult.Failure("future-schema");

        // A sharded backup is restored all-or-nothing: every referenced shard
        // copy is re-hashed and merged, and one missing or damaged shard refuses
        // the whole restore instead of returning a partial calendar.
        var merged = await MergeBackupShardsAsync(data, record, cancellationToken);
        if (!merged.Ok) return BackupRestoreResult.Failure(merged.Error ?? "shard-restore-failed");
        data = merged.Data;

        // The safety backup is the rollback point of the operation, so a
        // failure here stops the restore instead of risking the live data.
        // A fresh install has no live document: nothing can be lost, so the
        // restore is the first write and needs no rollback point.
        string? safetyName = null;
        if (File.Exists(DataPath))
        {
            var safety = await CreateCoreAsync(BackupPolicy.PreRestore, cancellationToken);
            if (!safety.Ok || safety.Record is null)
                return BackupRestoreResult.Failure(safety.Error ?? "safety-backup-failed");
            var verification = await VerifyAsync(safety.Record, cancellationToken);
            if (!verification.Ok)
                return BackupRestoreResult.Failure("safety-backup-unverified");
            _activeRecovery.Add(safety.Record.Name);
            safetyName = safety.Record.Name;
        }

        var attachments = await RestoreAttachmentsAsync(record, _attachments, cancellationToken);
        return new BackupRestoreResult(true, null, data, safetyName, attachments);
    }

    /// <summary>
    /// Restores the attachment copies that belong to a backup into a managed
    /// store.  A target is only written when it is absent: an existing file with
    /// the same hash is left alone and an existing file with another hash is
    /// reported as a conflict instead of being overwritten, so a restore can
    /// never silently replace an unrelated file.
    /// </summary>
    public async Task<IReadOnlyList<BackupAttachmentRestore>> RestoreAttachmentsAsync(
        BackupRecord? record, AttachmentStore? target = null, CancellationToken cancellationToken = default)
    {
        if (record?.Attachments is null || record.Attachments.Count == 0)
            return Array.Empty<BackupAttachmentRestore>();
        var store = target ?? _attachments;
        var directory = Path.Combine(BackupsFolder, record.Name + BackupPolicy.AttachmentsSuffix);
        var results = new List<BackupAttachmentRestore>(record.Attachments.Count);
        foreach (var attachment in record.Attachments)
        {
            if (!AttachmentPolicy.IsValidStoreId(attachment.StoredId))
            {
                results.Add(new(attachment.StoredId, "unsafe", "invalid-store-id"));
                continue;
            }
            if (attachment.State != BackupAttachmentState.Ok)
            {
                results.Add(new(attachment.StoredId, "missing", attachment.State));
                continue;
            }
            var source = Path.Combine(
                directory, attachment.StoredId + AttachmentPolicy.SanitizeExtension(attachment.Extension));
            if (!IsInside(directory, source) || !File.Exists(source))
            {
                results.Add(new(attachment.StoredId, "missing", "not-in-backup"));
                continue;
            }

            byte[] bytes;
            try
            {
                bytes = await File.ReadAllBytesAsync(source, cancellationToken);
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                results.Add(new(attachment.StoredId, "missing", "unreadable"));
                continue;
            }
            if (!string.Equals(Sha256Hex(bytes), attachment.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                results.Add(new(attachment.StoredId, "hash-mismatch", "hash-mismatch"));
                continue;
            }

            var targetPath = store.ResolveStoredPath(attachment.StoredId, attachment.Extension);
            if (targetPath is null || !IsInside(store.Root, targetPath))
            {
                results.Add(new(attachment.StoredId, "unsafe", "path-outside-store"));
                continue;
            }
            try
            {
                if (File.Exists(targetPath))
                {
                    var existing = Sha256Hex(await File.ReadAllBytesAsync(targetPath, cancellationToken));
                    results.Add(new(attachment.StoredId,
                        string.Equals(existing, attachment.Sha256, StringComparison.OrdinalIgnoreCase) ? "present" : "conflict",
                        null));
                    continue;
                }
                Directory.CreateDirectory(store.Root);
                await _writer.WriteAsync(targetPath, bytes, cancellationToken);
                var copied = Sha256Hex(await File.ReadAllBytesAsync(targetPath, cancellationToken));
                results.Add(new(attachment.StoredId,
                    string.Equals(copied, attachment.Sha256, StringComparison.OrdinalIgnoreCase) ? "restored" : "hash-mismatch",
                    null));
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                results.Add(new(attachment.StoredId, "write-failed", "io-error"));
            }
        }
        return results;
    }

    // ---------------------------------------------------------------- health

    public BackupHealth Health(BackupSchedulerState? scheduler) =>
        BackupHealthReport.Build(Inspect(), scheduler, _clock());

    // ---------------------------------------------------------------- helpers

    private string? ResolveManagedPath(string? name)
    {
        if (!BackupPolicy.IsSafeBackupName(name)) return null;
        var path = Path.Combine(BackupsFolder, name!);
        return IsInside(BackupsFolder, path) && File.Exists(path) ? path : null;
    }

    private string? ResolveLegacyPath(string? name)
    {
        if (!BackupPolicy.IsSafeBackupName(name)) return null;
        var directory = Path.GetDirectoryName(DataPath);
        if (string.IsNullOrEmpty(directory)) return null;
        var path = Path.Combine(directory, name!);
        return IsInside(directory, path) && File.Exists(path) ? path : null;
    }

    private BackupRecord? ReadManifest(string backupPath) => ReadManifest(backupPath, out _);

    private static BackupRecord? ReadManifest(string backupPath, out string? error)
    {
        error = null;
        var manifestPath = backupPath + BackupPolicy.ManifestExtension;
        if (!File.Exists(manifestPath))
        {
            error = "missing-manifest";
            return null;
        }
        try
        {
            var record = JsonSerializer.Deserialize<BackupRecord>(File.ReadAllText(manifestPath), ManifestJson);
            if (record is null || string.IsNullOrWhiteSpace(record.Name) || string.IsNullOrWhiteSpace(record.Sha256))
            {
                error = "invalid-manifest";
                return null;
            }
            if (!string.Equals(record.HashAlgorithm, BackupPolicy.HashAlgorithm, StringComparison.OrdinalIgnoreCase))
            {
                error = "unsupported-hash";
                return null;
            }
            return record;
        }
        catch (JsonException) { error = "invalid-manifest"; return null; }
        catch (UnauthorizedAccessException) { error = "manifest-unreadable"; return null; }
        catch (IOException) { error = "manifest-unreadable"; return null; }
    }

    /// <summary>Containment check; both paths are made absolute first.</summary>
    internal static bool IsInside(string? directory, string? candidate)
    {
        if (string.IsNullOrWhiteSpace(directory) || string.IsNullOrWhiteSpace(candidate)) return false;
        var root = Path.GetFullPath(directory);
        var prefix = root.EndsWith(Path.DirectorySeparatorChar) ? root : root + Path.DirectorySeparatorChar;
        var full = Path.GetFullPath(candidate);
        return full.StartsWith(prefix, StringComparison.Ordinal);
    }

    internal static string Sha256Hex(byte[] content) =>
        Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant();

    private static DateTimeOffset SafeModified(string path)
    {
        try { return new DateTimeOffset(File.GetLastWriteTimeUtc(path), TimeSpan.Zero); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return DateTimeOffset.UnixEpoch;
        }
    }

    private static long SafeLength(string path)
    {
        try { return new FileInfo(path).Length; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return 0; }
    }

    private static bool TryDeleteFile(string path)
    {
        try
        {
            if (!File.Exists(path)) return false;
            File.Delete(path);
            return true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return false; }
    }

    private static bool TryDeleteDirectory(string path)
    {
        try
        {
            if (!Directory.Exists(path)) return false;
            Directory.Delete(path, recursive: true);
            return true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return false; }
    }

    /// <summary>Internal failure with a stable, content-free code.</summary>
    private sealed class BackupIntegrityException(string code) : Exception(code)
    {
        public string Code { get; } = code;
    }
}
