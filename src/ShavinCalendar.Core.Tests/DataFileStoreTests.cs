using System.Text;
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

    // Persian text is two UTF-8 bytes per character, so the character count and
    // the byte count are not interchangeable.
    private const string PersianNote = "یادداشت فارسی ";

    private static JsonElement PersianDocument(long canonicalBytes)
    {
        var repeat = (int)(canonicalBytes / Encoding.UTF8.GetByteCount(PersianNote));
        var note = string.Concat(Enumerable.Repeat(PersianNote, Math.Max(1, repeat)));
        var json = $$"""{"schemaVersion":3,"preferences":{},"notes":{"1403/01/01":"{{note}}"},"events":[],"tasks":[]}""";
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
    public async Task Task_lifecycle_fields_survive_a_save_and_load_round_trip()
    {
        var json = """
        {
          "schemaVersion": 3,
          "preferences": {},
          "notes": {},
          "events": [],
          "tasks": [{
            "id": "task_1", "title": "خرید کتاب", "status": "in_progress", "done": false,
            "completedAt": null, "priority": "high", "dueDate": "2026-12-16", "dueTime": "18:00",
            "estimateMinutes": 45, "nextAction": "سفارش از کتاب‌فروشی",
            "links": [{ "kind": "event", "id": "evt_1" }, { "kind": "note", "id": "1405/09/25" }]
          }]
        }
        """;
        var saved = await _store.SaveAsync(DataShapeValidator.Parse(json));
        Assert.True(saved.Ok, saved.Error);

        var loaded = await _store.LoadAsync();
        Assert.False(loaded.LoadedFromBackup);
        var task = loaded.Data.GetProperty("tasks")[0];
        Assert.Equal("in_progress", task.GetProperty("status").GetString());
        Assert.False(task.GetProperty("done").GetBoolean());
        Assert.Equal(45, task.GetProperty("estimateMinutes").GetInt32());
        Assert.Equal("سفارش از کتاب‌فروشی", task.GetProperty("nextAction").GetString());
        Assert.Equal("event", task.GetProperty("links")[0].GetProperty("kind").GetString());
        Assert.Equal("1405/09/25", task.GetProperty("links")[1].GetProperty("id").GetString());

        // The stored bytes are not rewritten by the host: the UI owns the shape.
        var onDisk = DataShapeValidator.Parse(await File.ReadAllTextAsync(_dataPath));
        Assert.Equal(2, onDisk.GetProperty("tasks")[0].GetProperty("links").GetArrayLength());
    }

    [Fact]
    public async Task Unreadable_preferences_load_with_their_events_instead_of_being_quarantined()
    {
        var json = """
        {
          "schemaVersion": 3,
          "preferences": null,
          "notes": { "1404/01/01": "یادداشت" },
          "events": [ { "id": "e1", "title": "رویداد", "start": { "date": "2025-03-21", "time": "09:00", "tz": "UTC" }, "allDay": false, "durationMinutes": 60 } ],
          "tasks": []
        }
        """;
        await File.WriteAllTextAsync(_dataPath, json, new UTF8Encoding(false));
        var loaded = await _store.LoadAsync();
        Assert.False(loaded.PrimaryInvalid);
        Assert.False(loaded.LoadedFromBackup);
        Assert.Equal(JsonValueKind.Null, loaded.Data.GetProperty("preferences").ValueKind);
        Assert.Equal(1, loaded.Data.GetProperty("events").GetArrayLength());
        Assert.Equal("1404/01/01", loaded.Data.GetProperty("notes").EnumerateObject().First().Name);
        // Nothing was moved aside or rewritten, so the user's document is still in place.
        Assert.True(File.Exists(_dataPath));
        Assert.Equal(json, await File.ReadAllTextAsync(_dataPath));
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

    // SHV-04: a soft-deleted record is still user data. The host never filters,
    // rewrites or drops a record, so a `deletedAt` marker must survive the real
    // save/load path byte for byte; only the UI decides what a view shows.
    [Fact]
    public async Task Soft_deleted_records_survive_a_save_and_load_round_trip()
    {
        var json = """
        {
          "schemaVersion": 4,
          "preferences": {},
          "notes": {},
          "events": [
            { "id": "e1", "title": "trashed", "start": { "date": "2025-03-21", "time": "09:00", "tz": "UTC" },
              "allDay": false, "durationMinutes": 60, "deletedAt": "2026-12-29T10:00:00.000Z" }
          ],
          "tasks": [
            { "id": "t1", "title": "trashed", "deletedAt": "2026-12-29T10:00:00.000Z" }
          ],
          "trades": [
            { "id": "tr1", "setup": "trashed", "deletedAt": "2026-12-29T10:00:00.000Z" }
          ]
        }
        """;
        var data = DataShapeValidator.Parse(json);

        var result = await _store.SaveAsync(data);
        Assert.True(result.Ok, result.Error);

        var loaded = await _store.LoadAsync();
        Assert.Equal("2026-12-29T10:00:00.000Z",
            loaded.Data.GetProperty("events")[0].GetProperty("deletedAt").GetString());
        Assert.Equal("2026-12-29T10:00:00.000Z",
            loaded.Data.GetProperty("tasks")[0].GetProperty("deletedAt").GetString());
        Assert.Equal("2026-12-29T10:00:00.000Z",
            loaded.Data.GetProperty("trades")[0].GetProperty("deletedAt").GetString());
    }

    [Fact]
    public async Task Persian_document_within_the_canonical_cap_is_saved_as_raw_utf8()
    {
        var data = PersianDocument(AppPaths.MaxDataBytes - 8192);
        var canonical = DataFileStore.CanonicalByteCount(data);
        Assert.InRange(canonical, AppPaths.MaxDataBytes / 2, AppPaths.MaxDataBytes);

        var result = await _store.SaveAsync(data);
        Assert.True(result.Ok, result.Error);

        var bytes = await File.ReadAllBytesAsync(_dataPath);
        // The on-disk size is the canonical UTF-8 size: no \uXXXX expansion, so
        // the host enforces exactly the cap the UI enforces.
        Assert.Equal(canonical, (long)bytes.Length);
        var text = Encoding.UTF8.GetString(bytes);
        Assert.Contains("یادداشت", text);
        Assert.DoesNotContain("\\u06", text);
    }

    // P8-06 / PERF-01: the documented budget is "a 2 MB document saves in under
    // one second". The UI serialises and the host replaces the file, so the
    // second half of that path is measured here on the real store: the first
    // save creates the primary, the second replaces it and rotates the previous
    // file into .bak, which is the path every real edit takes. The ceiling is
    // deliberately generous - this is a regression guard, not a benchmark - and
    // the measured value is printed so it can be compared with the profile in
    // docs/PERFORMANCE_FA.md.
    [Theory]
    [InlineData(2)]
    [InlineData(5)]
    public async Task Saving_a_large_document_stays_inside_the_documented_budget(int megabytes)
    {
        // PersianDocument rounds up to a whole repeat, so a 5 MB request must
        // stay just under the cap or it would build a document the store refuses.
        var target = Math.Min(megabytes * 1024L * 1024L, AppPaths.MaxDataBytes - 8192);
        var data = PersianDocument(target);
        var canonical = DataFileStore.CanonicalByteCount(data);
        Assert.InRange(canonical, (long)(target * 0.9), AppPaths.MaxDataBytes);

        var clock = System.Diagnostics.Stopwatch.StartNew();
        var first = await _store.SaveAsync(data);
        var firstMs = clock.Elapsed.TotalMilliseconds;
        clock.Restart();
        var second = await _store.SaveAsync(data);
        var secondMs = clock.Elapsed.TotalMilliseconds;

        Assert.True(first.Ok, first.Error);
        Assert.True(second.Ok, second.Error);
        Assert.True(File.Exists(_dataPath));
        Assert.True(File.Exists(_dataPath + ".bak"));
        Assert.True(firstMs < 1000, $"first save of {megabytes} MB took {firstMs:F1} ms");
        Assert.True(secondMs < 1000, $"replacing save of {megabytes} MB took {secondMs:F1} ms");

        var loaded = await _store.LoadAsync();
        Assert.False(loaded.PrimaryInvalid);
        Assert.Equal(canonical, DataFileStore.CanonicalByteCount(loaded.Data));
        Console.WriteLine($"save budget: {megabytes} MB first {firstMs:F1} ms, replace {secondMs:F1} ms");
    }

    [Fact]
    public async Task Legacy_escaped_primary_above_the_canonical_cap_still_loads()
    {
        var data = PersianDocument(AppPaths.MaxDataBytes - 8192);
        var note = data.GetProperty("notes").GetProperty("1403/01/01").GetString();
        // The previous host build wrote \uXXXX escapes, which is ~3x the UTF-8 size.
        var escaped = JsonSerializer.Serialize(data, new JsonSerializerOptions { WriteIndented = true });
        var escapedBytes = Encoding.UTF8.GetByteCount(escaped);
        Assert.InRange((long)escapedBytes, AppPaths.MaxDataBytes + 1, AppPaths.MaxJsonImportBytes);
        await File.WriteAllTextAsync(_dataPath, escaped, new UTF8Encoding(false));

        var loaded = await _store.LoadAsync();

        Assert.False(loaded.PrimaryInvalid, loaded.Warning);
        Assert.Equal(note, loaded.Data.GetProperty("notes").GetProperty("1403/01/01").GetString());
    }

    [Fact]
    public async Task Primary_beyond_the_legacy_input_limit_is_rejected()
    {
        var json = $$"""{"schemaVersion":3,"preferences":{},"notes":{"k":"{{new string('x', (int)AppPaths.MaxJsonImportBytes + 1024)}}"},"events":[],"tasks":[]}""";
        await File.WriteAllTextAsync(_dataPath, json, new UTF8Encoding(false));

        var loaded = await _store.LoadAsync();

        Assert.True(loaded.PrimaryInvalid);
        Assert.Contains("20 MB", loaded.Warning);
    }

    [Fact]
    public async Task Legacy_primary_whose_canonical_form_exceeds_the_cap_is_rejected()
    {
        var data = PersianDocument((long)(AppPaths.MaxDataBytes * 1.1));
        var escaped = JsonSerializer.Serialize(data, new JsonSerializerOptions { WriteIndented = true });
        var escapedBytes = Encoding.UTF8.GetByteCount(escaped);
        Assert.InRange((long)escapedBytes, 1L, AppPaths.MaxJsonImportBytes);
        Assert.True(DataFileStore.CanonicalByteCount(data) > AppPaths.MaxDataBytes);
        await File.WriteAllTextAsync(_dataPath, escaped, new UTF8Encoding(false));

        var loaded = await _store.LoadAsync();

        Assert.True(loaded.PrimaryInvalid);
        Assert.Contains("5 MB", loaded.Warning);
    }

    [Fact]
    public async Task Rejected_save_leaves_the_primary_file_byte_identical()
    {
        await _store.SaveAsync(Document("keep"));
        var before = await File.ReadAllBytesAsync(_dataPath);

        var result = await _store.SaveAsync(Document(new string('x', (int)AppPaths.MaxDataBytes + 100)));

        Assert.False(result.Ok);
        Assert.Equal(before, await File.ReadAllBytesAsync(_dataPath));
        Assert.False(File.Exists(_dataPath + ".tmp"));
    }
}
