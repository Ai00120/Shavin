using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class DataFileStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-tests-" + Guid.NewGuid().ToString("N"));
    private readonly string _dataPath;
    private readonly DataFileStore _store;

    public DataFileStoreTests()
    {
        Directory.CreateDirectory(_root);
        _dataPath = Path.Combine(_root, "ShavinCalendar.data.json");
        _store = new DataFileStore(_dataPath);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    private static JsonElement Document(string note = "hello", string eventTitle = "A")
    {
        var json = $$"""
        {
          "schemaVersion": 3,
          "preferences": { "uiLocale": "fa" },
          "notes": { "1404/01/01": "{{note}}" },
          "events": [ { "id": "e1", "title": "{{eventTitle}}", "start": { "date": "2025-03-21", "time": "09:00", "tz": "UTC" }, "allDay": false, "durationMinutes": 60 } ],
          "tasks": []
        }
        """;
        return DataShapeValidator.Parse(json);
    }

    [Fact]
    public async Task First_save_creates_primary_without_backup()
    {
        var result = await _store.SaveAsync(Document());
        Assert.True(result.Ok, result.Error);
        Assert.True(File.Exists(_dataPath));
        Assert.False(File.Exists(_dataPath + ".bak"));
        var loaded = await _store.LoadAsync();
        Assert.False(loaded.LoadedFromBackup);
        Assert.Equal("hello", loaded.Data.GetProperty("notes").GetProperty("1404/01/01").GetString());
    }

    [Fact]
    public async Task Second_save_rotates_previous_document_into_bak()
    {
        await _store.SaveAsync(Document("first"));
        var result = await _store.SaveAsync(Document("second"));
        Assert.True(result.Ok, result.Error);
        Assert.True(File.Exists(_dataPath + ".bak"));
        var backup = DataShapeValidator.Parse(await File.ReadAllTextAsync(_dataPath + ".bak"));
        Assert.Equal("first", backup.GetProperty("notes").GetProperty("1404/01/01").GetString());
        var primary = DataShapeValidator.Parse(await File.ReadAllTextAsync(_dataPath));
        Assert.Equal("second", primary.GetProperty("notes").GetProperty("1404/01/01").GetString());
    }

    [Fact]
    public async Task Corrupt_primary_falls_back_to_backup_without_overwriting_primary()
    {
        await _store.SaveAsync(Document("first"));
        await _store.SaveAsync(Document("second"));
        await File.WriteAllTextAsync(_dataPath, "{ this is not json");
        var loaded = await _store.LoadAsync();
        Assert.True(loaded.LoadedFromBackup);
        Assert.True(loaded.PrimaryInvalid);
        Assert.Equal("first", loaded.Data.GetProperty("notes").GetProperty("1404/01/01").GetString());
        Assert.StartsWith("{ this is not json", await File.ReadAllTextAsync(_dataPath));
    }

    [Fact]
    public async Task Quarantine_then_save_preserves_the_known_good_backup()
    {
        await _store.SaveAsync(Document("first"));
        await _store.SaveAsync(Document("second"));
        await File.WriteAllTextAsync(_dataPath, "{ corrupt");
        var loaded = await _store.LoadAsync();
        Assert.True(loaded.PrimaryInvalid);
        var quarantine = await _store.QuarantinePrimaryAsync();
        Assert.NotNull(quarantine);
        Assert.True(File.Exists(quarantine));
        Assert.False(File.Exists(_dataPath));
        var saved = await _store.SaveAsync(Document("third"));
        Assert.True(saved.Ok, saved.Error);
        var backup = DataShapeValidator.Parse(await File.ReadAllTextAsync(_dataPath + ".bak"));
        Assert.Equal("first", backup.GetProperty("notes").GetProperty("1404/01/01").GetString());
        var primary = DataShapeValidator.Parse(await File.ReadAllTextAsync(_dataPath));
        Assert.Equal("third", primary.GetProperty("notes").GetProperty("1404/01/01").GetString());
    }

    [Fact]
    public async Task Missing_primary_uses_backup_and_preserves_it()
    {
        await _store.SaveAsync(Document("first"));
        await _store.SaveAsync(Document("second"));
        File.Delete(_dataPath);
        var loaded = await _store.LoadAsync();
        Assert.True(loaded.LoadedFromBackup);
        Assert.False(loaded.PrimaryInvalid);
        Assert.True(File.Exists(_dataPath + ".bak"));
    }

    [Fact]
    public async Task Invalid_document_is_rejected_without_touching_existing_data()
    {
        await _store.SaveAsync(Document("keep"));
        using var bad = JsonDocument.Parse("{\"notes\":[]}");
        var result = await _store.SaveAsync(bad.RootElement);
        Assert.False(result.Ok);
        var loaded = await _store.LoadAsync();
        Assert.Equal("keep", loaded.Data.GetProperty("notes").GetProperty("1404/01/01").GetString());
    }

    [Fact]
    public async Task Oversized_document_is_rejected()
    {
        var huge = new string('x', (int)AppPaths.MaxDataBytes + 100);
        var json = $$"""{"schemaVersion":3,"preferences":{},"notes":{"k":"{{huge}}"},"events":[],"tasks":[]}""";
        using var document = JsonDocument.Parse(json);
        var result = await _store.SaveAsync(document.RootElement);
        Assert.False(result.Ok);
        Assert.Contains("5 MB", result.Error);
    }

    [Fact]
    public async Task Timestamped_backup_and_restore_create_a_safety_copy()
    {
        await _store.SaveAsync(Document("original"));
        var backupPath = await _store.CreateTimestampedBackupAsync();
        Assert.NotNull(backupPath);
        Assert.True(File.Exists(backupPath));
        Assert.Equal(await File.ReadAllBytesAsync(_dataPath), await File.ReadAllBytesAsync(backupPath));
        await _store.SaveAsync(Document("changed"));
        var entries = _store.ListBackups();
        Assert.NotEmpty(entries);
        var target = Path.GetFileName(backupPath);
        var restore = await _store.RestoreAsync(target);
        Assert.True(restore.Ok, restore.Error);
        Assert.NotNull(restore.SafetyBackup);
        Assert.True(File.Exists(restore.SafetyBackup));
        Assert.Equal("original", restore.Data.GetProperty("notes").GetProperty("1404/01/01").GetString());
    }

    [Fact]
    public async Task Restore_rejects_path_traversal_and_foreign_files()
    {
        await _store.SaveAsync(Document());
        var result = await _store.RestoreAsync("../../etc/passwd");
        Assert.False(result.Ok);
        Assert.Contains("Invalid", result.Error);
    }

    [Fact]
    public async Task Migration_save_creates_a_pre_migration_backup()
    {
        await _store.SaveAsync(Document("legacy"));
        var result = await _store.SaveAsync(Document("migrated"), migration: true);
        Assert.True(result.Ok, result.Error);
        Assert.Contains(_store.ListBackups(), entry => entry.Name.Contains("pre-migration"));
    }
}
