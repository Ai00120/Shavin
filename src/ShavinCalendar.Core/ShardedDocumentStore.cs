using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// Write seam for one shard file.  Production writes a real file and flushes it
/// to disk; tests inject a writer that fails after N files to reproduce an
/// interrupted migration without adding branches to the production path.
/// </summary>
public interface IShardFileWriter
{
    Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken);
}

public sealed class DefaultShardFileWriter : IShardFileWriter
{
    public async Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
    {
        var directory = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
        await using var stream = new FileStream(
            path, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true);
        await stream.WriteAsync(content, cancellationToken);
        await stream.FlushAsync(cancellationToken);
        stream.Flush(flushToDisk: true);
    }
}

/// <summary>One stable issue code reported by the shard store (never user content).</summary>
public sealed record ShardIssue(string Code, string? File, string? Detail);

/// <summary>One shard file entry of the loaded manifest (host-only).</summary>
public sealed record ShardInventoryEntry(
    string Id,
    string Collection,
    int Year,
    string Path,
    long Bytes,
    int Records);

/// <summary>
/// The result of a sharded load.  <see cref="Data"/> is the unified logical
/// document the UI consumes: the <c>shards</c> manifest is removed and every
/// shard record is merged into <c>events</c>/<c>trades</c>, so no consumer needs
/// to know a physical path.  <see cref="ReadOnly"/> is fail-closed: a missing,
/// damaged or newer shard never produces a writable document.
/// </summary>
public sealed record ShardLoadResult(
    JsonElement Data,
    bool LoadedFromBackup,
    bool PrimaryInvalid,
    string? Warning,
    bool ReadOnly,
    string? ReadOnlyReason,
    string Layout,
    IReadOnlyList<ShardIssue> Issues,
    IReadOnlyList<ShardInventoryEntry> Shards)
{
    public static ShardLoadResult Empty { get; } = new(
        default, false, false, null, false, null, "none",
        Array.Empty<ShardIssue>(), Array.Empty<ShardInventoryEntry>());
}

/// <summary>
/// Result of a sharded save.  <c>Error</c> is a stable code such as
/// <c>shard-too-large</c> or <c>storage-total-too-large</c>; nothing is written
/// when it is not <c>Ok</c>.
/// </summary>
public sealed record ShardSaveResult(
    bool Ok,
    string? Error,
    string Layout,
    int Generation,
    int WrittenShards,
    long RootBytes,
    long TotalBytes)
{
    public static ShardSaveResult Failure(string error) =>
        new(false, error, "year", 0, 0, 0, 0);
}

/// <summary>Aggregate storage usage; the four buckets are reported separately.</summary>
public sealed record StorageUsage(
    long RootBytes,
    long ShardBytes,
    long AttachmentBytes,
    long TotalBytes,
    long TrashBytes,
    int TrashRecords,
    int ShardFiles,
    string? LargestFileId,
    long LargestFileBytes);

/// <summary>
/// Transactional annual sharding for `events` and `trades` (ADR-016, SHV-07).
///
/// The core document is the single commit point: shard files are written and
/// hashed first, the manifest is embedded in the core document, and only the
/// atomic replace of the core file publishes the new generation.  A crash before
/// that replace leaves only unreferenced files, never a half-loaded document.
///
/// Everything the UI sees is still one logical document.  The manifest is
/// host-owned and is removed from the document handed to the page, so the client
/// is never the authority on which files exist.
/// </summary>
public sealed class ShardedDocumentStore
{
    private static readonly JsonWriterOptions DocumentWriterOptions = new()
    {
        Indented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly DataFileStore _root;
    private readonly IShardFileWriter _writer;
    private readonly Func<DateTimeOffset> _clock;
    private readonly string _rootDirectory;
    private readonly string _shardsFolder;
    private readonly string _attachmentsFolder;

    private string _layout = "none";
    private ShardManifest? _manifest;
    private int _generation;
    private JsonElement _logical;
    private readonly Dictionary<string, StoredRecord> _index = new(StringComparer.Ordinal);

    private sealed record StoredRecord(string Collection, int Year, string Path, string Hash);
    private sealed record PartitionKey(string Collection, int Year);

    public ShardedDocumentStore(
        string? dataPath = null,
        string? shardsFolder = null,
        string? attachmentsFolder = null,
        DataFileStore? root = null,
        IShardFileWriter? writer = null,
        Func<DateTimeOffset>? clock = null)
    {
        var path = dataPath ?? AppPaths.DataPath;
        _root = root ?? new DataFileStore(path);
        _rootDirectory = Path.GetDirectoryName(Path.GetFullPath(path))!;
        _shardsFolder = shardsFolder ?? Path.Combine(_rootDirectory, ShardLayout.ShardsFolderName);
        _attachmentsFolder = attachmentsFolder ?? Path.Combine(_rootDirectory, "attachments");
        _writer = writer ?? new DefaultShardFileWriter();
        _clock = clock ?? (() => DateTimeOffset.Now);
    }

    public DataFileStore Root => _root;
    public string ShardsFolder => _shardsFolder;
    public string Layout => _layout;
    public int Generation => _generation;
    public IReadOnlyList<ShardInventoryEntry> CurrentShards =>
        _manifest?.Files
            .Select(file => new ShardInventoryEntry(
                file.Id, file.Collection, file.Year, file.Path, file.Bytes, file.Records))
            .ToList() ?? (IReadOnlyList<ShardInventoryEntry>)Array.Empty<ShardInventoryEntry>();

    // ------------------------------------------------------------------ load

    public async Task<ShardLoadResult> LoadAsync(CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var root = await _root.LoadAsync(cancellationToken);
            if (root.Data.ValueKind == JsonValueKind.Undefined)
            {
                ResetState();
                return ShardLoadResult.Empty with
                {
                    LoadedFromBackup = root.LoadedFromBackup,
                    PrimaryInvalid = root.PrimaryInvalid,
                    Warning = root.Warning
                };
            }

            if (!ShardManifest.TryParse(root.Data, out var manifest, out var manifestError))
            {
                if (manifestError is null)
                {
                    ResetState();
                    _layout = "inline";
                    _logical = root.Data;
                    return new ShardLoadResult(
                        root.Data, root.LoadedFromBackup, root.PrimaryInvalid, root.Warning,
                        false, null, "inline", Array.Empty<ShardIssue>(), Array.Empty<ShardInventoryEntry>());
                }
                ResetState();
                _layout = "year";
                _logical = StripManifest(root.Data);
                return new ShardLoadResult(
                    _logical, root.LoadedFromBackup, root.PrimaryInvalid, root.Warning,
                    true, manifestError,
                    "year", new[] { new ShardIssue(manifestError, null, null) },
                    Array.Empty<ShardInventoryEntry>());
            }

            var issues = new List<ShardIssue>();
            var events = new List<JsonElement>();
            var trades = new List<JsonElement>();
            var inventory = new List<ShardInventoryEntry>();
            var index = new Dictionary<string, StoredRecord>(StringComparer.Ordinal);
            var seen = new HashSet<string>(StringComparer.Ordinal);

            foreach (var file in manifest!.Sorted())
            {
                var read = ReadShard(file, out var path);
                if (!read.Ok)
                {
                    issues.Add(new ShardIssue(read.Error ?? "shard-damaged", file.Id, null));
                    continue;
                }
                inventory.Add(new ShardInventoryEntry(
                    file.Id, file.Collection, file.Year, path, file.Bytes, file.Records));
                var target = file.Collection == "events" ? events : trades;
                foreach (var record in read.Records)
                {
                    var id = record.TryGetProperty("id", out var idElement) ? idElement.GetString() : null;
                    var key = $"{file.Collection}:{id}";
                    if (id is null || !seen.Add(key))
                    {
                        issues.Add(new ShardIssue("shard-duplicate-id", file.Id, id));
                        continue;
                    }
                    target.Add(record);
                    index[key] = new StoredRecord(file.Collection, file.Year, file.Path, ShardLayout.RecordHash(record));
                }
            }

            ResetState();
            _layout = "year";
            _manifest = manifest;
            _generation = manifest.Generation;
            foreach (var pair in index) _index[pair.Key] = pair.Value;
            _logical = BuildLogical(root.Data, events, trades);

            var readOnly = issues.Count > 0;
            return new ShardLoadResult(
                _logical, root.LoadedFromBackup, root.PrimaryInvalid, root.Warning,
                readOnly, readOnly ? issues[0].Code : null,
                "year", issues, inventory);
        }
        finally
        {
            _gate.Release();
        }
    }

    private ShardReadResult ReadShard(ShardFileEntry file, out string relativePath)
    {
        relativePath = file.Path;
        if (!ShardLayout.IsSafeRelativePath(file.Path))
            return ShardReadResult.Failure("shard-path-invalid");
        var full = ResolveShardPath(file.Path);
        if (full is null || !IsInside(_rootDirectory, full))
            return ShardReadResult.Failure("shard-path-invalid");
        if (!File.Exists(full)) return ShardReadResult.Failure("shard-missing");
        byte[] bytes;
        try
        {
            bytes = File.ReadAllBytes(full);
        }
        catch (IOException) { return ShardReadResult.Failure("shard-damaged"); }
        catch (UnauthorizedAccessException) { return ShardReadResult.Failure("shard-damaged"); }

        if (bytes.LongLength != file.Bytes) return ShardReadResult.Failure("shard-damaged");
        var hash = Convert.ToHexString(SHA256.HashData(bytes));
        if (!string.Equals(hash, file.Sha256, StringComparison.OrdinalIgnoreCase))
            return ShardReadResult.Failure("shard-damaged");
        return ShardFileReader.Read(bytes, file.Collection, file.Year, DataShapeValidator.CurrentSchemaVersion);
    }

    // ------------------------------------------------------------------ save

    /// <summary>
    /// Writes one logical document.  A schema-v4 document is still written as a
    /// single inline file (the migration is the page's job), and a schema-v5
    /// document is partitioned into year shards.  A record whose date is not a
    /// valid ISO date or whose Jalali year is out of range refuses the whole
    /// save instead of inventing a shard key.
    /// </summary>
    public async Task<ShardSaveResult> SaveAsync(
        JsonElement data, bool migration = false, CancellationToken cancellationToken = default)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            DataShapeValidator.Validate(data);
            var schema = data.TryGetProperty("schemaVersion", out var schemaElement) &&
                         schemaElement.ValueKind == JsonValueKind.Number &&
                         schemaElement.TryGetInt32(out var version)
                ? version
                : 0;

            if (schema < ShardLayout.DocumentSchemaVersion)
            {
                // A pre-sharding document is not partitioned by this build.  The
                // page migrates it to v5 and the next save uses the sharded path.
                var legacy = await _root.SaveAsync(data, migration, cancellationToken);
                if (!legacy.Ok) return ShardSaveResult.Failure(legacy.Error ?? "save-failed");
                ResetState();
                _layout = "inline";
                _logical = data;
                return new ShardSaveResult(true, null, "inline", 0, 0,
                    DataFileStore.CanonicalByteCount(data), DataFileStore.CanonicalByteCount(data));
            }

            var partition = Partition(data, out var partitionError);
            if (partition is null) return ShardSaveResult.Failure(partitionError ?? "record-invalid");

            var generation = _generation + 1;
            var changed = new List<(PartitionKey Key, List<JsonElement> Records, byte[] Bytes, string Hash)>();
            var entries = new List<ShardFileEntry>();
            var shardBytesById = new Dictionary<string, long>(StringComparer.Ordinal);

            foreach (var (key, records) in partition.OrderBy(pair => ShardLayout.CollectionIndex(pair.Key.Collection))
                         .ThenBy(pair => pair.Key.Year))
            {
                var existing = _manifest?.Files.FirstOrDefault(
                    file => file.Collection == key.Collection && file.Year == key.Year);
                if (existing is not null && SameRecordSet(existing, key, records))
                {
                    entries.Add(existing);
                    shardBytesById[existing.Id] = existing.Bytes;
                    continue;
                }

                var now = _clock().ToUniversalTime().ToString("O");
                var shard = new ShardDocument
                {
                    Collection = key.Collection,
                    Year = key.Year,
                    SchemaVersion = schema,
                    Records = records,
                    CreatedAt = now,
                    UpdatedAt = now
                };
                var bytes = shard.Serialize();
                if (bytes.LongLength > ShardLayout.MaxShardBytes)
                    return ShardSaveResult.Failure("shard-too-large");
                var hash = Convert.ToHexString(SHA256.HashData(bytes));
                var path = ShardLayout.RelativePath(key.Collection, key.Year, generation);
                var id = ShardLayout.ShardId(key.Collection, key.Year);
                changed.Add((key, records, bytes, hash));
                entries.Add(new ShardFileEntry(id, key.Collection, key.Year, path, bytes.LongLength, hash, records.Count));
                shardBytesById[id] = bytes.LongLength;
            }

            var manifest = new ShardManifest { Generation = generation, Files = entries };
            var rootElement = BuildRoot(data, manifest);
            var rootBytes = DataFileStore.CanonicalByteCount(rootElement);
            if (rootBytes > AppPaths.MaxDataBytes) return ShardSaveResult.Failure("document-too-large");
            var totalBytes = rootBytes + shardBytesById.Values.Sum();
            if (totalBytes > ShardLayout.TotalMaxBytes) return ShardSaveResult.Failure("storage-total-too-large");

            // A verified pre-migration copy exists before the first v5 commit.
            // This is decided by the on-disk layout, not by the page's reason
            // code: a v4 document whose v3->v4 ledger entry was already
            // confirmed still needs its inline file preserved before the first
            // sharded commit replaces it.  Only an inline document can be
            // migrated, so a root-only copy is the complete set at this point.
            if (_layout != "year")
            {
                var backup = await _root.CreateMigrationBackupAsync(cancellationToken);
                if (backup is null && File.Exists(_root.DataPath))
                    return ShardSaveResult.Failure("migration-backup-failed");
            }

            var writtenPaths = new List<string>();
            try
            {
                foreach (var (key, _, bytes, hash) in changed)
                {
                    var relative = ShardLayout.RelativePath(key.Collection, key.Year, generation);
                    var full = ResolveShardPath(relative)!;
                    var temporary = full + ".tmp";
                    await _writer.WriteAsync(temporary, bytes, cancellationToken);
                    var written = await File.ReadAllBytesAsync(temporary, cancellationToken);
                    var writtenHash = Convert.ToHexString(SHA256.HashData(written));
                    if (written.LongLength != bytes.LongLength ||
                        !string.Equals(writtenHash, hash, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("shard-hash-mismatch");
                    File.Move(temporary, full, overwrite: true);
                    writtenPaths.Add(full);
                }

                // Commit point: the core document.  Until this succeeds no
                // manifest references the new generation.
                var saved = await _root.SaveAsync(rootElement, migration: false, cancellationToken);
                if (!saved.Ok) throw new InvalidDataException(saved.Error ?? "save-failed");
            }
            catch (Exception error)
            {
                TryDeleteGeneration(generation);
                foreach (var path in writtenPaths) TryDeleteFile(path);
                return ShardSaveResult.Failure(error is InvalidDataException ? error.Message : "save-failed");
            }

            _layout = "year";
            _manifest = manifest;
            _generation = generation;
            _logical = data;
            RebuildIndex(partition);
            CollectGenerations(null);
            return new ShardSaveResult(true, null, "year", generation, changed.Count, rootBytes, totalBytes);
        }
        catch (Exception error)
        {
            return ShardSaveResult.Failure(error is InvalidDataException ? error.Message : "save-failed");
        }
        finally
        {
            _gate.Release();
        }
    }

    private Dictionary<PartitionKey, List<JsonElement>>? Partition(JsonElement data, out string? error)
    {
        error = null;
        var result = new Dictionary<PartitionKey, List<JsonElement>>();
        foreach (var collection in ShardLayout.Collections)
        {
            if (!data.TryGetProperty(collection, out var list) || list.ValueKind != JsonValueKind.Array)
                continue;
            foreach (var record in list.EnumerateArray())
            {
                if (record.ValueKind != JsonValueKind.Object) { error = "record-invalid"; return null; }
                if (!record.TryGetProperty("id", out var idElement) ||
                    idElement.ValueKind != JsonValueKind.String ||
                    string.IsNullOrWhiteSpace(idElement.GetString()))
                {
                    error = "record-invalid";
                    return null;
                }
                var iso = RecordDate(collection, record);
                if (!ShardLayout.TryYearOfIso(iso, out var year)) { error = "record-date-invalid"; return null; }
                var key = new PartitionKey(collection, year);
                if (!result.TryGetValue(key, out var bucket))
                {
                    bucket = new List<JsonElement>();
                    result[key] = bucket;
                }
                bucket.Add(record);
            }
        }
        return result;
    }

    private static string? RecordDate(string collection, JsonElement record)
    {
        if (collection == "events")
            return record.TryGetProperty("start", out var start) &&
                   start.ValueKind == JsonValueKind.Object &&
                   start.TryGetProperty("date", out var date) &&
                   date.ValueKind == JsonValueKind.String
                ? date.GetString()
                : null;
        return record.TryGetProperty("date", out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;
    }

    private bool SameRecordSet(ShardFileEntry existing, PartitionKey key, List<JsonElement> records)
    {
        if (existing.Records != records.Count) return false;
        foreach (var record in records)
        {
            var id = record.GetProperty("id").GetString();
            if (!_index.TryGetValue($"{key.Collection}:{id}", out var stored)) return false;
            if (stored.Year != key.Year) return false;
            if (!string.Equals(stored.Path, existing.Path, StringComparison.Ordinal)) return false;
            if (!string.Equals(stored.Hash, ShardLayout.RecordHash(record), StringComparison.Ordinal)) return false;
        }
        return true;
    }

    private void RebuildIndex(Dictionary<PartitionKey, List<JsonElement>> partition)
    {
        _index.Clear();
        foreach (var (key, records) in partition)
        {
            var entry = _manifest!.Files.First(file => file.Collection == key.Collection && file.Year == key.Year);
            foreach (var record in records)
            {
                var id = record.GetProperty("id").GetString()!;
                _index[$"{key.Collection}:{id}"] =
                    new StoredRecord(key.Collection, key.Year, entry.Path, ShardLayout.RecordHash(record));
            }
        }
    }

    // ------------------------------------------------------------------- gc

    /// <summary>
    /// Removes leftovers of an interrupted write.  A <c>*.tmp</c> was never a
    /// shard, so it can always go.  A whole generation is removed only when the
    /// caller proves that no verified backup references it; with no predicate
    /// (the default after a save) only staging files are removed.
    /// </summary>
    public int CollectGenerations(Func<IReadOnlySet<string>>? referencedByBackups)
    {
        var removed = 0;
        if (!Directory.Exists(_shardsFolder)) return 0;
        try
        {
            foreach (var file in Directory.EnumerateFiles(_shardsFolder, "*.tmp", SearchOption.AllDirectories))
                if (TryDeleteFile(file)) removed++;

            if (referencedByBackups is null) return removed;
            var referenced = referencedByBackups();
            if (referenced is null) return removed;
            var keep = new HashSet<string>(referenced, StringComparer.Ordinal);
            foreach (var entry in _manifest?.Files ?? Array.Empty<ShardFileEntry>())
            {
                var segments = entry.Path.Split('/');
                if (segments.Length == 3) keep.Add(segments[1]);
            }
            if (_manifest is not null) keep.Add(ShardLayout.GenerationFolder(_manifest.Generation));

            foreach (var directory in Directory.EnumerateDirectories(_shardsFolder))
            {
                var name = Path.GetFileName(directory);
                if (!ShardLayout.IsGenerationFolder(name) || keep.Contains(name)) continue;
                if (TryDeleteDirectory(directory)) removed++;
            }
        }
        catch (IOException) { /* reported by the next load */ }
        catch (UnauthorizedAccessException) { /* reported by the next load */ }
        return removed;
    }

    /// <summary>
    /// Startup recovery: removes staging files and generations the current
    /// manifest does not reference.  It never touches a referenced shard, so a
    /// damaged set stays exactly as it is for a backup restore.
    /// </summary>
    public int RecoverIncomplete(Func<IReadOnlySet<string>>? referencedByBackups = null)
    {
        if (_layout != "year" || _manifest is null) return CollectGenerations(referencedByBackups);
        // The manifest's own generations are always kept by CollectGenerations;
        // the predicate adds the generations a verified backup still needs.  No
        // predicate (or an untrusted inventory) means "remove staging files
        // only", never a generation.
        return CollectGenerations(referencedByBackups);
    }

    // --------------------------------------------------------------- usage

    public StorageUsage Usage()
    {
        var rootBytes = File.Exists(_root.DataPath) ? new FileInfo(_root.DataPath).Length : 0;
        var shardBytes = _manifest?.Files.Sum(file => file.Bytes) ?? 0;
        var largest = _manifest?.Files.OrderByDescending(file => file.Bytes).FirstOrDefault();
        var attachmentBytes = 0L;
        if (Directory.Exists(_attachmentsFolder))
        {
            try
            {
                attachmentBytes = Directory.EnumerateFiles(_attachmentsFolder, "*", SearchOption.TopDirectoryOnly)
                    .Where(path => !path.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase))
                    .Sum(path => new FileInfo(path).Length);
            }
            catch (IOException) { attachmentBytes = 0; }
            catch (UnauthorizedAccessException) { attachmentBytes = 0; }
        }

        long trashBytes = 0;
        var trashRecords = 0;
        if (_logical.ValueKind == JsonValueKind.Object)
        {
            foreach (var collection in ShardLayout.Collections)
            {
                if (!_logical.TryGetProperty(collection, out var list) || list.ValueKind != JsonValueKind.Array)
                    continue;
                foreach (var record in list.EnumerateArray())
                {
                    if (!record.TryGetProperty("deletedAt", out var deletedAt) ||
                        deletedAt.ValueKind != JsonValueKind.String) continue;
                    trashRecords += 1;
                    trashBytes += JsonSerializer.SerializeToUtf8Bytes(record, CompactOptions).LongLength;
                }
            }
        }

        return new StorageUsage(
            rootBytes, shardBytes, attachmentBytes, rootBytes + shardBytes,
            trashBytes, trashRecords, _manifest?.Files.Count ?? 0,
            largest?.Id, largest?.Bytes ?? 0);
    }

    private static readonly JsonSerializerOptions CompactOptions = new()
    {
        WriteIndented = false,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    // ------------------------------------------------------------- helpers

    private void ResetState()
    {
        _layout = "none";
        _manifest = null;
        _generation = 0;
        _logical = default;
        _index.Clear();
    }

    private string? ResolveShardPath(string relative)
    {
        if (!ShardLayout.IsSafeRelativePath(relative)) return null;
        var full = Path.GetFullPath(Path.Combine(
            _rootDirectory, relative.Replace('/', Path.DirectorySeparatorChar)));
        return IsInside(_rootDirectory, full) ? full : null;
    }

    private static bool IsInside(string root, string candidate)
    {
        var normalizedRoot = Path.GetFullPath(root)
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var normalized = Path.GetFullPath(candidate);
        return normalized.StartsWith(normalizedRoot, StringComparison.OrdinalIgnoreCase);
    }

    private static JsonElement StripManifest(JsonElement document)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, DocumentWriterOptions))
        {
            writer.WriteStartObject();
            foreach (var property in document.EnumerateObject())
            {
                if (property.NameEquals("shards")) continue;
                property.WriteTo(writer);
            }
            writer.WriteEndObject();
        }
        using var parsed = JsonDocument.Parse(buffer.ToArray());
        return parsed.RootElement.Clone();
    }

    private static JsonElement BuildLogical(
        JsonElement root, IReadOnlyList<JsonElement> events, IReadOnlyList<JsonElement> trades)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, DocumentWriterOptions))
        {
            writer.WriteStartObject();
            foreach (var property in root.EnumerateObject())
            {
                if (property.NameEquals("shards") ||
                    property.NameEquals("events") ||
                    property.NameEquals("trades")) continue;
                property.WriteTo(writer);
            }
            writer.WriteStartArray("events");
            foreach (var record in events) record.WriteTo(writer);
            writer.WriteEndArray();
            writer.WriteStartArray("trades");
            foreach (var record in trades) record.WriteTo(writer);
            writer.WriteEndArray();
            writer.WriteEndObject();
        }
        using var parsed = JsonDocument.Parse(buffer.ToArray());
        return parsed.RootElement.Clone();
    }

    private static JsonElement BuildRoot(JsonElement logical, ShardManifest manifest)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, DocumentWriterOptions))
        {
            writer.WriteStartObject();
            foreach (var property in logical.EnumerateObject())
            {
                if (property.NameEquals("events") ||
                    property.NameEquals("trades") ||
                    property.NameEquals("shards")) continue;
                property.WriteTo(writer);
            }
            writer.WriteStartArray("events");
            writer.WriteEndArray();
            writer.WriteStartArray("trades");
            writer.WriteEndArray();
            writer.WritePropertyName("shards");
            manifest.WriteTo(writer);
            writer.WriteEndObject();
        }
        using var parsed = JsonDocument.Parse(buffer.ToArray());
        return parsed.RootElement.Clone();
    }

    private void TryDeleteGeneration(int generation)
    {
        var directory = Path.Combine(_shardsFolder, ShardLayout.GenerationFolder(generation));
        TryDeleteDirectory(directory);
    }

    private static bool TryDeleteFile(string path)
    {
        try
        {
            if (!File.Exists(path)) return false;
            File.Delete(path);
            return true;
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    private static bool TryDeleteDirectory(string path)
    {
        try
        {
            if (!Directory.Exists(path)) return false;
            Directory.Delete(path, recursive: true);
            return true;
        }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }
}
