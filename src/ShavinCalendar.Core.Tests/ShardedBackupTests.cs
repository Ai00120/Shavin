using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// SHV-07: a backup of a sharded document is the complete core document plus
/// every referenced shard.  A missing or changed shard is a corrupt backup, and
/// a restore is all-or-nothing.
/// </summary>
public sealed class ShardedBackupTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-shard-bak-" + Guid.NewGuid().ToString("N"));

    public ShardedBackupTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { /* best effort */ }
    }

    private string DataPath => Path.Combine(_root, AppPaths.DataFileName);
    private string BackupsFolder => Path.Combine(_root, "Backups");

    private ShardedDocumentStore NewStore() =>
        new(DataPath, Path.Combine(_root, "shards"), Path.Combine(_root, "attachments"),
            root: new DataFileStore(DataPath), clock: () => new DateTimeOffset(2026, 12, 30, 8, 0, 0, TimeSpan.Zero));

    private BackupService NewBackups() =>
        new(BackupsFolder, DataPath, new AttachmentStore(Path.Combine(_root, "attachments")),
            () => new DateTimeOffset(2026, 12, 30, 9, 0, 0, TimeSpan.Zero));

    private static JsonElement Doc(string events, string trades = "[]") =>
        DataShapeValidator.Parse(
            "{\"schemaVersion\":5,\"preferences\":{},\"notes\":{},\"events\":" + events +
            ",\"tasks\":[],\"inbox\":[],\"trades\":" + trades + ",\"meta\":{}}");

    private static string Event(string id, string date) =>
        $$"""{"id":"{{id}}","title":"t","start":{"date":"{{date}}","time":"09:00","tz":"Asia/Tehran"},"allDay":false}""";

    private static string Trade(string id, string date) =>
        $$"""{"id":"{{id}}","state":"draft","date":"{{date}}"}""";

    private async Task<string> CreateShardedSetAsync()
    {
        var store = NewStore();
        var result = await store.SaveAsync(Doc(
            $"[{Event("evt_1404", "2025-06-01")},{Event("evt_1405", "2026-06-01")}]",
            $"[{Trade("trade_1405", "2026-06-02")}]"));
        Assert.True(result.Ok, result.Error);
        var created = await NewBackups().CreateAsync(BackupPolicy.Manual);
        Assert.True(created.Ok, created.Error);
        return created.Record!.Name;
    }

    [Fact]
    public async Task A_backup_of_a_sharded_set_copies_every_referenced_shard()
    {
        var name = await CreateShardedSetAsync();
        var shardsFolder = Path.Combine(BackupsFolder, name + BackupPolicy.ShardsSuffix);
        Assert.True(File.Exists(Path.Combine(shardsFolder, "g000001", "events-1404.json")));
        Assert.True(File.Exists(Path.Combine(shardsFolder, "g000001", "events-1405.json")));
        Assert.True(File.Exists(Path.Combine(shardsFolder, "g000001", "trades-1405.json")));

        var inventory = NewBackups().Inspect();
        var entry = inventory.Entries.Single(row => row.Name == name);
        Assert.Equal(BackupFileState.Verified, entry.State);
        Assert.Equal(3, entry.ShardCount);
        Assert.Equal(0, entry.MissingShardCount);
    }

    [Fact]
    public async Task A_missing_shard_copy_makes_the_backup_corrupt()
    {
        var name = await CreateShardedSetAsync();
        File.Delete(Path.Combine(BackupsFolder, name + BackupPolicy.ShardsSuffix, "g000001", "events-1405.json"));

        var verification = await NewBackups().VerifyAsync(name);
        Assert.False(verification.Ok);
        Assert.Equal("shard-missing", verification.Error);

        var entry = NewBackups().Inspect().Entries.Single(row => row.Name == name);
        Assert.Equal(BackupFileState.Corrupt, entry.State);
    }

    [Fact]
    public async Task A_changed_shard_copy_makes_the_backup_corrupt()
    {
        var name = await CreateShardedSetAsync();
        var path = Path.Combine(BackupsFolder, name + BackupPolicy.ShardsSuffix, "g000001", "events-1404.json");
        var bytes = File.ReadAllBytes(path);
        bytes[^3] ^= 0xFF;
        File.WriteAllBytes(path, bytes);

        var verification = await NewBackups().VerifyAsync(name);
        Assert.False(verification.Ok);
        Assert.Equal("shard-damaged", verification.Error);
    }

    [Fact]
    public async Task Restoring_a_sharded_backup_returns_one_logical_document()
    {
        var name = await CreateShardedSetAsync();
        var restore = await NewBackups().PrepareRestoreAsync(name);
        Assert.True(restore.Ok, restore.Error);

        var data = restore.Data;
        Assert.False(data.TryGetProperty("shards", out _), "the UI restores the unified document");
        Assert.Equal(2, data.GetProperty("events").GetArrayLength());
        Assert.Equal(1, data.GetProperty("trades").GetArrayLength());
        var ids = data.GetProperty("events").EnumerateArray()
            .Select(record => record.GetProperty("id").GetString()).OrderBy(id => id).ToArray();
        Assert.Equal(new[] { "evt_1404", "evt_1405" }, ids);
    }

    [Fact]
    public async Task A_restore_is_all_or_nothing_when_a_shard_copy_is_missing()
    {
        var name = await CreateShardedSetAsync();
        File.Delete(Path.Combine(BackupsFolder, name + BackupPolicy.ShardsSuffix, "g000001", "events-1404.json"));
        var liveBefore = Convert.ToHexString(File.ReadAllBytes(DataPath));

        var restore = await NewBackups().PrepareRestoreAsync(name);
        Assert.False(restore.Ok);
        Assert.Equal("shard-missing", restore.Error);
        Assert.Equal(liveBefore, Convert.ToHexString(File.ReadAllBytes(DataPath)));
    }

    [Fact]
    public async Task A_v4_inline_backup_still_restores()
    {
        // A document written before sharding has no `shards` key and no sidecar.
        var legacy = DataShapeValidator.Parse(
            "{\"schemaVersion\":4,\"preferences\":{},\"notes\":{},\"events\":[" +
            Event("evt_old", "2026-06-01") + "],\"tasks\":[],\"inbox\":[],\"trades\":[],\"meta\":{}}");
        await File.WriteAllTextAsync(DataPath, legacy.GetRawText());

        var created = await NewBackups().CreateAsync(BackupPolicy.Manual);
        Assert.True(created.Ok, created.Error);
        Assert.Empty(created.Record!.Shards);

        var restore = await NewBackups().PrepareRestoreAsync(created.Record.Name);
        Assert.True(restore.Ok, restore.Error);
        Assert.Equal(4, restore.Data.GetProperty("schemaVersion").GetInt32());
        Assert.Equal(1, restore.Data.GetProperty("events").GetArrayLength());
    }

    [Fact]
    public async Task A_generation_a_backup_still_needs_is_kept()
    {
        var name = await CreateShardedSetAsync();
        var generations = NewBackups().ReferencedShardGenerations();
        Assert.NotNull(generations);
        Assert.Contains("g000001", generations!);
    }

    [Fact]
    public async Task An_untrusted_inventory_reports_no_generations_to_keep()
    {
        var name = await CreateShardedSetAsync();
        // A damaged managed backup makes the inventory untrusted, so the shard
        // store must delete nothing.
        var path = Path.Combine(BackupsFolder, name + BackupPolicy.ShardsSuffix, "g000001", "events-1404.json");
        File.Delete(path);
        Assert.Null(NewBackups().ReferencedShardGenerations());
    }
}
