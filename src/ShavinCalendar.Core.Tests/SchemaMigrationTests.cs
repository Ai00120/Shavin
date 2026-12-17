using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// Host side of the v3 -> v4 contract (P8-02 / DAT-02, DAT-04, ADR-014).  The UI
/// builds the migrated candidate; the host must prove the backup before it
/// replaces the file, must never rewrite what it does not understand, and must
/// leave the primary byte-identical when a migration save fails.
/// </summary>
public sealed class SchemaMigrationTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-migration-" + Guid.NewGuid().ToString("N"));
    private readonly string _dataPath;
    private readonly DataFileStore _store;

    public SchemaMigrationTests()
    {
        Directory.CreateDirectory(_root);
        _dataPath = Path.Combine(_root, "ShavinCalendar.data.json");
        _store = new DataFileStore(_dataPath);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    private static JsonElement V3Document() => DataShapeValidator.Parse("""
        {
          "schemaVersion": 3,
          "preferences": { "uiLocale": "fa", "timeZoneId": "Asia/Tehran" },
          "notes": { "1405/09/22": "یادداشت روز" },
          "events": [
            { "id": "evt_v3", "title": "جلسه", "allDay": false,
              "start": { "date": "2026-12-07", "time": "09:00", "tz": "Asia/Tehran" },
              "durationMinutes": 60 }
          ],
          "tasks": []
        }
        """);

    /// <summary>The candidate the UI writes after `migrateV3ToV4`.</summary>
    private static JsonElement V4Document(string note = "یادداشت روز") => DataShapeValidator.Parse($$"""
        {
          "schemaVersion": 4,
          "appVersion": "4.0.0-preview.1",
          "preferences": { "uiLocale": "fa", "timeZoneId": "Asia/Tehran" },
          "notes": { "1405/09/22": "{{note}}" },
          "events": [
            { "id": "evt_v3", "title": "جلسه", "allDay": false,
              "start": { "date": "2026-12-07", "time": "09:00", "tz": "Asia/Tehran" },
              "durationMinutes": 60,
              "recurrence": { "freq": "WEEKLY", "interval": 1, "count": 4, "until": null,
                "byDay": [{ "day": "MO", "ordinal": null }], "byMonth": [], "byMonthDay": [],
                "wkst": "MO", "unsupported": ["BYSETPOS=1"] } }
          ],
          "tasks": [],
          "inbox": [],
          "trades": [],
          "focus": { "targetMinutes": 120, "sessions": [], "active": null },
          "x-legacyWidget": { "layout": "wide" },
          "meta": {
            "createdAt": "2026-12-01T08:00:00.000Z",
            "updatedAt": "2026-12-17T09:00:00.000Z",
            "schemaMigrations": [
              { "key": "v3-to-v4", "from": 3, "to": 4, "at": "2026-12-17T09:00:00.000Z",
                "backup": "pending", "unknownTopLevelKeys": ["x-legacyWidget"],
                "unknownRecordKeys": { "events": [], "tasks": [], "inbox": [], "trades": [] } }
            ]
          }
        }
        """);

    private static string Sha256(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes));

    [Fact]
    public void The_current_contract_is_version_four_and_a_newer_document_is_still_accepted()
    {
        Assert.Equal(4, DataShapeValidator.CurrentSchemaVersion);
        // A newer document must reach the UI so it can open read-only; the host
        // must not reject (or downgrade) it.
        var newer = DataShapeValidator.Parse("""{"schemaVersion":5,"notes":{},"events":[],"tasks":[]}""");
        Assert.Equal(5, newer.GetProperty("schemaVersion").GetInt32());
    }

    [Fact]
    public void A_damaged_ledger_container_is_rejected_before_it_can_be_written()
    {
        var error = Assert.Throws<InvalidDataException>(() => DataShapeValidator.Parse("""
            {"schemaVersion":4,"notes":{},"events":[],"tasks":[],
             "meta":{"schemaMigrations":"v3-to-v4"}}
            """));
        Assert.Contains("schemaMigrations", error.Message);
    }

    [Fact]
    public async Task A_migration_save_creates_a_backup_whose_hash_equals_the_source()
    {
        Assert.True((await _store.SaveAsync(V3Document())).Ok);
        var sourceBytes = await File.ReadAllBytesAsync(_dataPath);
        var sourceHash = Sha256(sourceBytes);

        var result = await _store.SaveAsync(V4Document(), migration: true);
        Assert.True(result.Ok, result.Error);

        var backup = Assert.Single(_store.ListBackups(), entry => entry.Name.Contains("pre-migration"));
        var backupHash = Sha256(await File.ReadAllBytesAsync(backup.Path));
        Assert.Equal(sourceHash, backupHash);

        // The primary is now the migrated document and it still validates.
        var loaded = await _store.LoadAsync();
        Assert.False(loaded.LoadedFromBackup);
        Assert.Equal(4, loaded.Data.GetProperty("schemaVersion").GetInt32());
    }

    [Fact]
    public async Task A_failed_migration_save_leaves_the_primary_byte_identical()
    {
        Assert.True((await _store.SaveAsync(V3Document())).Ok);
        var before = await File.ReadAllBytesAsync(_dataPath);

        // A migrated candidate that breaks the 5 MB cap is refused before the
        // backup and before any write: nothing may be replaced and no staged
        // file may be left behind.
        var tooLarge = DataShapeValidator.Parse(
            """{"schemaVersion":4,"notes":{},"events":[],"tasks":[]}""".Replace(
                "\"notes\":{}",
                "\"notes\":{\"1405/09/22\":\"" + new string('ی', (int)(AppPaths.MaxDataBytes / 2)) + "\"}"));
        var result = await _store.SaveAsync(tooLarge, migration: true);

        Assert.False(result.Ok);
        Assert.NotNull(result.Error);
        Assert.Equal(before, await File.ReadAllBytesAsync(_dataPath));
        Assert.False(File.Exists(_dataPath + ".tmp"));
        Assert.DoesNotContain(_store.ListBackups(), entry => entry.Name.Contains("pre-migration"));
    }

    [Fact]
    public async Task An_interrupted_migration_write_keeps_the_source_and_its_verified_backup()
    {
        Assert.True((await _store.SaveAsync(V3Document())).Ok);
        var sourceBytes = await File.ReadAllBytesAsync(_dataPath);
        var sourceHash = Sha256(sourceBytes);

        // Occupy the staging path so the write fails after the backup step.
        Directory.CreateDirectory(_dataPath + ".tmp");
        var result = await _store.SaveAsync(V4Document(), migration: true);

        Assert.False(result.Ok);
        Assert.Equal(sourceBytes, await File.ReadAllBytesAsync(_dataPath));
        var backup = Assert.Single(_store.ListBackups(), entry => entry.Name.Contains("pre-migration"));
        Assert.Equal(sourceHash, Sha256(await File.ReadAllBytesAsync(backup.Path)));
        // Rollback is the backup itself: restoring it returns the untouched v3 file.
        var restored = await _store.RestoreAsync(backup.Name);
        Assert.True(restored.Ok, restored.Error);
        Assert.Equal(3, restored.Data.GetProperty("schemaVersion").GetInt32());
    }

    [Fact]
    public async Task The_host_preserves_unknown_keys_and_the_ledger_verbatim()
    {
        var result = await _store.SaveAsync(V4Document());
        Assert.True(result.Ok, result.Error);

        var text = await File.ReadAllTextAsync(_dataPath, new UTF8Encoding(false));
        Assert.Contains("\"x-legacyWidget\"", text);
        Assert.Contains("\"BYSETPOS=1\"", text);

        var loaded = await _store.LoadAsync();
        var root = loaded.Data;
        Assert.Equal("wide", root.GetProperty("x-legacyWidget").GetProperty("layout").GetString());
        var ledger = root.GetProperty("meta").GetProperty("schemaMigrations");
        Assert.Equal(1, ledger.GetArrayLength());
        Assert.Equal("v3-to-v4", ledger[0].GetProperty("key").GetString());
        Assert.Equal("pending", ledger[0].GetProperty("backup").GetString());
        Assert.Equal("x-legacyWidget", ledger[0].GetProperty("unknownTopLevelKeys")[0].GetString());
        // A reload must not rewrite what it does not understand.
        Assert.Equal(JsonSerializer.Serialize(V4Document()), JsonSerializer.Serialize(root));
    }
}
