using System.Text;
using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// SHV-07: the transactional shard store.  These run on Linux and prove the
/// load/save/migration/GC contract from ADR-016 without a Windows host.
/// </summary>
public sealed class ShardedDocumentStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-shard-" + Guid.NewGuid().ToString("N"));

    public ShardedDocumentStoreTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { /* best effort */ }
    }

    private string DataPath => Path.Combine(_root, AppPaths.DataFileName);
    private string ShardsFolder => Path.Combine(_root, ShardLayout.ShardsFolderName);

    private ShardedDocumentStore NewStore(IShardFileWriter? writer = null) =>
        new(DataPath, ShardsFolder, Path.Combine(_root, "attachments"),
            root: new DataFileStore(DataPath), writer: writer,
            clock: () => new DateTimeOffset(2026, 12, 30, 8, 0, 0, TimeSpan.Zero));

    private static JsonElement Doc(int schema, string events = "[]", string trades = "[]") =>
        DataShapeValidator.Parse(
            "{\"schemaVersion\":" + schema +
            ",\"preferences\":{},\"notes\":{},\"events\":" + events +
            ",\"tasks\":[],\"inbox\":[],\"trades\":" + trades + ",\"meta\":{}}");

    private static string Event(string id, string date) =>
        $$"""{"id":"{{id}}","title":"t","start":{"date":"{{date}}","time":"09:00","tz":"Asia/Tehran"},"allDay":false}""";

    private static string Trade(string id, string date) =>
        $$"""{"id":"{{id}}","state":"draft","date":"{{date}}"}""";

    private static string[] EventIds(JsonElement data) =>
        data.GetProperty("events").EnumerateArray().Select(e => e.GetProperty("id").GetString()!).ToArray();

    private static string[] TradeIds(JsonElement data) =>
        data.GetProperty("trades").EnumerateArray().Select(e => e.GetProperty("id").GetString()!).ToArray();

    // ------------------------------------------------------------ round trip

    [Fact]
    public async Task Save_partitions_events_and_trades_by_jalali_year_and_load_merges_them()
    {
        var store = NewStore();
        var data = Doc(5,
            events: $"[{Event("evt_a", "2026-03-20")},{Event("evt_b", "2026-03-21")}]",
            trades: $"[{Trade("trade_a", "2027-01-02")}]");

        var saved = await store.SaveAsync(data);
        Assert.True(saved.Ok, saved.Error);
        Assert.Equal("year", saved.Layout);
        Assert.Equal(3, saved.WrittenShards);

        Assert.True(File.Exists(Path.Combine(ShardsFolder, "g000001", "events-1404.json")));
        Assert.True(File.Exists(Path.Combine(ShardsFolder, "g000001", "events-1405.json")));
        Assert.True(File.Exists(Path.Combine(ShardsFolder, "g000001", "trades-1405.json")));

        // The core document is the manifest only; the arrays are empty on disk.
        var onDisk = DataShapeValidator.Parse(File.ReadAllText(DataPath));
        Assert.Equal(0, onDisk.GetProperty("events").GetArrayLength());
        Assert.Equal(0, onDisk.GetProperty("trades").GetArrayLength());
        Assert.Equal(3, onDisk.GetProperty("shards").GetProperty("files").GetArrayLength());

        var loaded = await NewStore().LoadAsync();
        Assert.False(loaded.ReadOnly, loaded.ReadOnlyReason);
        Assert.Equal("year", loaded.Layout);
        Assert.Equal(new[] { "evt_a", "evt_b" }, EventIds(loaded.Data).OrderBy(id => id).ToArray());
        Assert.Equal(new[] { "trade_a" }, TradeIds(loaded.Data));
        // The UI never sees the host-owned manifest.
        Assert.False(loaded.Data.TryGetProperty("shards", out _));
    }

    [Fact]
    public async Task A_second_unchanged_save_writes_no_shard_file()
    {
        var store = NewStore();
        var data = Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]");
        Assert.True((await store.SaveAsync(data)).Ok);

        var second = await store.SaveAsync(data);
        Assert.True(second.Ok, second.Error);
        Assert.Equal(0, second.WrittenShards);
        // Generation is a counter, so the manifest path stays on generation 1.
        Assert.True(File.Exists(Path.Combine(ShardsFolder, "g000001", "events-1405.json")));
        Assert.False(Directory.Exists(Path.Combine(ShardsFolder, "g000002")));
    }

    [Fact]
    public async Task One_edit_rewrites_only_the_active_year()
    {
        var store = NewStore();
        var first = Doc(5,
            events: $"[{Event("evt_old", "2024-06-01")},{Event("evt_now", "2026-06-01")}]");
        Assert.True((await store.SaveAsync(first)).Ok);

        var edited = Doc(5,
            events: $"[{Event("evt_old", "2024-06-01")},{Event("evt_now", "2026-06-02")}]");
        var second = await store.SaveAsync(edited);
        Assert.True(second.Ok, second.Error);
        Assert.Equal(1, second.WrittenShards);

        var manifest = DataShapeValidator.Parse(File.ReadAllText(DataPath)).GetProperty("shards");
        var oldShard = manifest.GetProperty("files").EnumerateArray()
            .Single(file => file.GetProperty("id").GetString() == "events-1403");
        var newShard = manifest.GetProperty("files").EnumerateArray()
            .Single(file => file.GetProperty("id").GetString() == "events-1405");
        Assert.StartsWith("shards/g000001/", oldShard.GetProperty("path").GetString());
        Assert.StartsWith("shards/g000002/", newShard.GetProperty("path").GetString());
    }

    [Fact]
    public async Task Removing_the_last_record_of_a_year_drops_its_shard()
    {
        var store = NewStore();
        Assert.True((await store.SaveAsync(Doc(5, events: $"[{Event("evt_a", "2026-03-21")},{Event("evt_b", "2024-06-01")}]"))).Ok);

        var reduced = Doc(5, events: $"[{Event("evt_b", "2024-06-01")}]");
        Assert.True((await store.SaveAsync(reduced)).Ok);

        var manifest = DataShapeValidator.Parse(File.ReadAllText(DataPath)).GetProperty("shards");
        var ids = manifest.GetProperty("files").EnumerateArray()
            .Select(file => file.GetProperty("id").GetString()).ToArray();
        Assert.DoesNotContain("events-1405", ids);
        Assert.Contains("events-1403", ids);
    }

    [Fact]
    public async Task A_recurring_master_and_its_override_stay_in_one_shard()
    {
        var master = """
        {"id":"evt_r","title":"r","start":{"date":"2026-12-30","time":"09:00","tz":"Asia/Tehran"},
         "recurrence":{"freq":"DAILY","interval":1,"count":10},
         "overrides":[{"date":"2027-01-02","start":{"date":"2027-01-02","time":"11:00"}}]}
        """;
        var store = NewStore();
        Assert.True((await store.SaveAsync(Doc(5, events: $"[{master}]"))).Ok);

        Assert.True(File.Exists(Path.Combine(ShardsFolder, "g000001", "events-1405.json")));
        Assert.False(File.Exists(Path.Combine(ShardsFolder, "g000001", "events-1406.json")));
        var loaded = await NewStore().LoadAsync();
        Assert.Single(loaded.Data.GetProperty("events").EnumerateArray());
    }

    [Fact]
    public async Task A_record_without_a_valid_date_refuses_the_whole_save()
    {
        var store = NewStore();
        var result = await store.SaveAsync(Doc(5, events: $"[{Event("evt_a", "1405/01/01")}]"));
        Assert.False(result.Ok);
        Assert.Equal("record-date-invalid", result.Error);
        Assert.False(File.Exists(DataPath), "nothing is written when the partition is refused");
    }

    // --------------------------------------------------------- fail closed

    [Fact]
    public async Task A_missing_shard_opens_read_only_and_writes_nothing()
    {
        Assert.True((await NewStore().SaveAsync(Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]"))).Ok);
        var shardPath = Path.Combine(ShardsFolder, "g000001", "events-1405.json");
        var rootBefore = File.ReadAllBytes(DataPath);
        File.Delete(shardPath);

        var loaded = await NewStore().LoadAsync();
        Assert.True(loaded.ReadOnly);
        Assert.Equal("shard-missing", loaded.ReadOnlyReason);
        Assert.Empty(loaded.Data.GetProperty("events").EnumerateArray());
        Assert.Equal(rootBefore, File.ReadAllBytes(DataPath));
    }

    [Fact]
    public async Task A_damaged_shard_opens_read_only()
    {
        Assert.True((await NewStore().SaveAsync(Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]"))).Ok);
        var shardPath = Path.Combine(ShardsFolder, "g000001", "events-1405.json");
        var bytes = File.ReadAllBytes(shardPath);
        bytes[^5] ^= 0xFF;
        File.WriteAllBytes(shardPath, bytes);

        var loaded = await NewStore().LoadAsync();
        Assert.True(loaded.ReadOnly);
        Assert.Equal("shard-damaged", loaded.ReadOnlyReason);
    }

    [Fact]
    public async Task A_shard_from_a_newer_schema_opens_read_only()
    {
        Assert.True((await NewStore().SaveAsync(Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]"))).Ok);
        var shardPath = Path.Combine(ShardsFolder, "g000001", "events-1405.json");
        var text = File.ReadAllText(shardPath).Replace("\"schemaVersion\": 5", "\"schemaVersion\": 99");
        File.WriteAllText(shardPath, text);

        // Recompute the manifest hash so the newer schema, not the hash, is the
        // reason the set is refused.
        var store = NewStore();
        var root = DataShapeValidator.Parse(File.ReadAllText(DataPath));
        var files = root.GetProperty("shards").GetProperty("files").EnumerateArray().ToList();
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(shardPath)));
        var patched = File.ReadAllText(DataPath)
            .Replace(files[0].GetProperty("sha256").GetString()!, hash)
            .Replace($"\"bytes\": {files[0].GetProperty("bytes").GetInt64()}", $"\"bytes\": {new FileInfo(shardPath).Length}");
        File.WriteAllText(DataPath, patched);

        var loaded = await store.LoadAsync();
        Assert.True(loaded.ReadOnly);
        Assert.Equal("shard-schema-newer", loaded.ReadOnlyReason);
    }

    [Fact]
    public async Task A_manifest_path_that_escapes_the_shards_folder_opens_read_only()
    {
        Assert.True((await NewStore().SaveAsync(Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]"))).Ok);
        var text = File.ReadAllText(DataPath).Replace(
            "\"path\": \"shards/g000001/events-1405.json\"",
            "\"path\": \"shards/../../events-1405.json\"");
        File.WriteAllText(DataPath, text);

        var loaded = await NewStore().LoadAsync();
        Assert.True(loaded.ReadOnly);
        Assert.Equal("shard-path-invalid", loaded.ReadOnlyReason);
    }

    [Fact]
    public async Task A_duplicate_id_across_shards_opens_read_only()
    {
        Assert.True((await NewStore().SaveAsync(Doc(5,
            events: $"[{Event("evt_a", "2026-03-21")},{Event("evt_a", "2024-06-01")}]"))).Ok);

        var loaded = await NewStore().LoadAsync();
        Assert.True(loaded.ReadOnly);
        Assert.Equal("shard-duplicate-id", loaded.ReadOnlyReason);
    }

    // ------------------------------------------------------- interruption

    [Fact]
    public async Task An_interrupted_save_publishes_nothing()
    {
        var store = NewStore();
        Assert.True((await store.SaveAsync(Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]"))).Ok);
        var rootBefore = File.ReadAllBytes(DataPath);

        // Two changed years, but the writer fails on the second file.
        var failing = new FailingShardWriter(1);
        var interrupted = NewStore(failing);
        await interrupted.LoadAsync();
        var result = await interrupted.SaveAsync(Doc(5,
            events: $"[{Event("evt_a", "2026-03-22")},{Event("evt_b", "2024-06-01")}]"));

        Assert.False(result.Ok);
        Assert.Equal(Convert.ToHexString(rootBefore), Convert.ToHexString(File.ReadAllBytes(DataPath)));
        Assert.False(Directory.Exists(Path.Combine(ShardsFolder, "g000002")), "an unreferenced generation is removed");

        var reloaded = await NewStore().LoadAsync();
        Assert.False(reloaded.ReadOnly);
        Assert.Equal(new[] { "evt_a" }, EventIds(reloaded.Data));
    }

    [Fact]
    public async Task A_leftover_staging_file_is_removed_and_never_loaded()
    {
        Assert.True((await NewStore().SaveAsync(Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]"))).Ok);
        var stray = Path.Combine(ShardsFolder, "g000001", "events-1405.json.tmp");
        File.WriteAllText(stray, "{ broken");

        var store = NewStore();
        var loaded = await store.LoadAsync();
        Assert.False(loaded.ReadOnly);
        var removed = store.RecoverIncomplete();
        Assert.True(removed >= 1);
        Assert.False(File.Exists(stray));
    }

    // --------------------------------------------------------- migration

    [Fact]
    public async Task Migrating_a_v4_document_creates_a_verified_pre_migration_backup_first()
    {
        var legacy = Doc(4, events: $"[{Event("evt_a", "2026-03-21")}]");
        await File.WriteAllTextAsync(DataPath, legacy.GetRawText());

        var store = NewStore();
        await store.LoadAsync();
        var migrated = Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]");
        var result = await store.SaveAsync(migrated, migration: true);
        Assert.True(result.Ok, result.Error);

        var backups = Directory.EnumerateFiles(_root, "*.pre-migration.bak").ToList();
        Assert.Single(backups);
        var backupJson = DataShapeValidator.Parse(File.ReadAllText(backups[0]));
        Assert.Equal(4, backupJson.GetProperty("schemaVersion").GetInt32());
        Assert.Equal(1, backupJson.GetProperty("events").GetArrayLength());
    }

    [Fact]
    public async Task The_first_sharded_save_keeps_the_inline_document_even_without_the_migration_reason()
    {
        // A v4 document whose v3->v4 ledger entry is already confirmed reaches
        // the host with reason=change, so the layout, not the reason code, has
        // to decide that the inline file is preserved before the first sharded
        // commit.
        var legacy = Doc(4, events: $"[{Event("evt_a", "2026-03-21")}]");
        await File.WriteAllTextAsync(DataPath, legacy.GetRawText());

        var store = NewStore();
        await store.LoadAsync();
        var result = await store.SaveAsync(
            Doc(5, events: $"[{Event("evt_a", "2026-03-21")}]"), migration: false);
        Assert.True(result.Ok, result.Error);

        var backups = Directory.EnumerateFiles(_root, "*.pre-migration.bak").ToList();
        Assert.Single(backups);
        Assert.Equal(4, DataShapeValidator.Parse(File.ReadAllText(backups[0]))
            .GetProperty("schemaVersion").GetInt32());
    }

    [Fact]
    public async Task A_second_migration_save_is_a_fixed_point_for_the_records()
    {
        var store = NewStore();
        var data = Doc(5, events: $"[{Event("evt_a", "2026-03-21")},{Event("evt_b", "2024-06-01")}]");
        var first = await store.SaveAsync(data, migration: true);
        Assert.True(first.Ok, first.Error);
        var shardBytes = Directory.EnumerateFiles(ShardsFolder, "*.json", SearchOption.AllDirectories)
            .ToDictionary(path => Path.GetFileName(path), File.ReadAllBytes);

        var second = await store.SaveAsync(data, migration: true);
        Assert.True(second.Ok, second.Error);
        Assert.Equal(0, second.WrittenShards);

        var loaded = await NewStore().LoadAsync();
        Assert.Equal(2, loaded.Data.GetProperty("events").GetArrayLength());
        foreach (var (name, bytes) in shardBytes)
        {
            Assert.Equal(bytes, File.ReadAllBytes(
                Directory.EnumerateFiles(ShardsFolder, name, SearchOption.AllDirectories).Single()));
        }
    }

    // ------------------------------------------------------------- usage

    [Fact]
    public async Task Usage_reports_root_shards_and_trash_separately()
    {
        var store = NewStore();
        var deleted = """{"id":"evt_d","title":"d","start":{"date":"2026-03-21","time":"09:00","tz":"Asia/Tehran"},"deletedAt":"2026-03-22T00:00:00Z"}""";
        Assert.True((await store.SaveAsync(Doc(5,
            events: $"[{Event("evt_a", "2026-03-21")},{deleted}]"))).Ok);

        var usage = NewStore().UsageAfterLoad();
        Assert.True(usage.RootBytes > 0);
        Assert.True(usage.ShardBytes > 0);
        Assert.Equal(usage.RootBytes + usage.ShardBytes, usage.TotalBytes);
        Assert.Equal(1, usage.TrashRecords);
        Assert.True(usage.TrashBytes > 0);
        Assert.Equal(1, usage.ShardFiles);
    }

    [Fact]
    public async Task An_empty_year_creates_no_shard_file()
    {
        var store = NewStore();
        Assert.True((await store.SaveAsync(Doc(5))).Ok);
        Assert.False(Directory.Exists(Path.Combine(ShardsFolder, "g000001")), "no records means no shard file");
        var loaded = await NewStore().LoadAsync();
        Assert.False(loaded.ReadOnly);
        Assert.Equal("year", loaded.Layout);
    }

    private sealed class FailingShardWriter : IShardFileWriter
    {
        private readonly DefaultShardFileWriter _inner = new();
        private int _remaining;

        public FailingShardWriter(int succeedWrites) => _remaining = succeedWrites;

        public async Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
        {
            if (_remaining-- <= 0) throw new IOException("injected disk full");
            await _inner.WriteAsync(path, content, cancellationToken);
        }
    }
}

internal static class ShardedDocumentStoreTestExtensions
{
    /// <summary>Load (so the manifest and logical document are in memory) and return usage.</summary>
    public static StorageUsage UsageAfterLoad(this ShardedDocumentStore store)
    {
        store.LoadAsync().GetAwaiter().GetResult();
        return store.Usage();
    }
}
