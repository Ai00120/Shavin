using System.Text;
using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// SHV-03: the emergency journal writes and verifies one bounded container,
/// preserves an unreadable journal for inspection, and never writes the primary
/// document.  Recovery creates a verified safety backup first; only the UI's
/// normal save may then replace the primary.
/// </summary>
public sealed class EmergencyDocumentStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-emergency-" + Guid.NewGuid().ToString("N"));
    private readonly string _primaryPath;
    private readonly string _emergencyPath;
    private readonly DataFileStore _store;
    private readonly EmergencyDocumentStore _journal;

    public EmergencyDocumentStoreTests()
    {
        Directory.CreateDirectory(_root);
        _primaryPath = Path.Combine(_root, "ShavinCalendar.data.json");
        _emergencyPath = Path.Combine(_root, "ShavinCalendar.emergency.json");
        _store = new DataFileStore(_primaryPath);
        _journal = new EmergencyDocumentStore(_emergencyPath, _primaryPath);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    private static string DocumentJson(string note = "hello", int schemaVersion = 4) => $$"""
        {
          "schemaVersion": {{schemaVersion}},
          "preferences": { "uiLocale": "fa" },
          "notes": { "1404/01/01": "{{note}}" },
          "events": [],
          "tasks": []
        }
        """;

    private static JsonElement Envelope(string? createdAt = null, string note = "unsaved", int schemaVersion = 4)
    {
        var at = createdAt ?? DateTimeOffset.UtcNow.ToString("O");
        var json = $$"""
        {
          "format": "shavin-emergency",
          "version": 1,
          "schemaVersion": {{schemaVersion}},
          "createdAt": "{{at}}",
          "data": {{DocumentJson(note)}}
        }
        """;
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    private async Task WritePrimaryAsync(string note = "saved")
    {
        var result = await _store.SaveAsync(DataShapeValidator.Parse(DocumentJson(note)));
        Assert.True(result.Ok, result.Error);
    }

    [Fact]
    public async Task A_journal_is_written_verified_and_leaves_the_primary_untouched()
    {
        await WritePrimaryAsync("saved");
        var primaryBefore = await File.ReadAllTextAsync(_primaryPath);

        var result = await _journal.SaveAsync(Envelope());

        Assert.True(result.Ok, result.Error);
        Assert.True(result.Size > 0);
        Assert.Equal(_emergencyPath, result.Path);
        Assert.True(File.Exists(_emergencyPath));
        Assert.Equal(primaryBefore, await File.ReadAllTextAsync(_primaryPath));
        Assert.False(File.Exists(_emergencyPath + ".tmp"), "the staged file must not survive a successful write");
        Assert.False(File.Exists(_primaryPath + ".bak"), "a rescue write must not rotate the primary backup");
    }

    [Fact]
    public async Task An_envelope_with_the_wrong_container_contract_is_refused_and_writes_nothing()
    {
        var wrongFormat = JsonDocument.Parse("""
        { "format": "other", "version": 1, "schemaVersion": 4, "createdAt": "2026-12-29T00:00:00Z", "data": { "notes": {}, "events": [] } }
        """).RootElement.Clone();
        Assert.False((await _journal.SaveAsync(wrongFormat)).Ok);

        var newerSchema = Envelope(schemaVersion: DataShapeValidator.CurrentSchemaVersion + 1);
        var newerResult = await _journal.SaveAsync(newerSchema);
        Assert.False(newerResult.Ok);
        Assert.Equal("emergency-schema", newerResult.Error);

        Assert.False(File.Exists(_emergencyPath));
    }

    [Fact]
    public async Task A_journal_above_its_own_bound_is_refused()
    {
        // The journal exists to rescue an over-cap document, so its own bound is
        // the larger emergency cap.  One byte above it is still refused.
        var payloadBytes = AppPaths.MaxEmergencyBytes + 1024 * 1024;
        var note = new string('x', (int)payloadBytes);
        var result = await _journal.SaveAsync(Envelope(note: note));

        Assert.False(result.Ok);
        Assert.Equal("emergency-too-large", result.Error);
        Assert.False(File.Exists(_emergencyPath));
    }

    [Fact]
    public async Task A_corrupt_journal_is_reported_and_preserved()
    {
        await File.WriteAllTextAsync(_emergencyPath, "{ this is not json");

        var inspection = await _journal.InspectAsync();

        Assert.True(inspection.Exists);
        Assert.False(inspection.Valid);
        Assert.NotNull(inspection.Reason);
        Assert.True(File.Exists(_emergencyPath), "an unreadable journal is kept for inspection");
    }

    [Fact]
    public async Task A_journal_newer_than_the_primary_is_reported_as_such()
    {
        await WritePrimaryAsync();
        File.SetLastWriteTimeUtc(_primaryPath, DateTime.UtcNow.AddMinutes(-10));
        Assert.True((await _journal.SaveAsync(Envelope(DateTimeOffset.UtcNow.ToString("O")))).Ok);

        var newer = await _journal.InspectAsync();
        Assert.True(newer.Valid);
        Assert.True(newer.NewerThanPrimary);

        // The same journal is not newer than a primary written afterwards.
        await WritePrimaryAsync("later");
        File.SetLastWriteTimeUtc(_primaryPath, DateTime.UtcNow.AddMinutes(10));
        var older = await _journal.InspectAsync();
        Assert.True(older.Valid);
        Assert.False(older.NewerThanPrimary);
    }

    [Fact]
    public async Task Recovery_creates_a_verified_safety_backup_before_returning_data()
    {
        await WritePrimaryAsync("the saved document");
        Assert.True((await _journal.SaveAsync(Envelope(note: "the unsaved document"))).Ok);

        var result = await _journal.RecoverAsync(_store);

        Assert.True(result.Ok, result.Error);
        Assert.NotNull(result.SafetyBackup);
        Assert.True(File.Exists(result.SafetyBackup));
        Assert.Contains("pre-recovery", Path.GetFileName(result.SafetyBackup));
        // The recovered payload is the journal's document, and the primary still
        // holds the saved document: the service never writes it.
        Assert.Equal("the unsaved document",
            result.Data.GetProperty("notes").GetProperty("1404/01/01").GetString());
        Assert.Contains("the saved document", await File.ReadAllTextAsync(_primaryPath));
    }

    [Fact]
    public async Task Recovery_refuses_an_invalid_journal_and_leaves_everything_in_place()
    {
        await WritePrimaryAsync("saved");
        await File.WriteAllTextAsync(_emergencyPath, """{"format":"shavin-emergency","version":99}""");

        var result = await _journal.RecoverAsync(_store);

        Assert.False(result.Ok);
        Assert.NotNull(result.Error);
        Assert.True(File.Exists(_emergencyPath));
        Assert.Contains("saved", await File.ReadAllTextAsync(_primaryPath));
        Assert.Empty(_store.ListBackups());
    }

    [Fact]
    public async Task Recovery_refuses_a_journal_whose_document_shape_is_invalid()
    {
        await WritePrimaryAsync("saved");
        var json = """
        { "format": "shavin-emergency", "version": 1, "schemaVersion": 4, "createdAt": "2026-12-29T00:00:00Z",
          "data": { "notes": "not-an-object", "events": [] } }
        """;
        await File.WriteAllTextAsync(_emergencyPath, json);

        var result = await _journal.RecoverAsync(_store);

        Assert.False(result.Ok);
        Assert.True(File.Exists(_emergencyPath), "the journal is not deleted by a refused recovery");
    }

    [Fact]
    public async Task Discard_removes_only_the_journal()
    {
        await WritePrimaryAsync("saved");
        Assert.True((await _journal.SaveAsync(Envelope())).Ok);

        Assert.True(await _journal.DiscardAsync());

        Assert.False(File.Exists(_emergencyPath));
        Assert.True(File.Exists(_primaryPath));
    }

    [Fact]
    public async Task An_unreadable_journal_is_quarantined_before_a_new_write()
    {
        await File.WriteAllTextAsync(_emergencyPath, "{ broken");

        var result = await _journal.SaveAsync(Envelope(note: "new rescue"));

        Assert.True(result.Ok, result.Error);
        var quarantined = Directory.GetFiles(_root, "ShavinCalendar.emergency.json.invalid-*");
        Assert.Single(quarantined);
        Assert.Equal("{ broken", await File.ReadAllTextAsync(quarantined[0]));
        Assert.True((await _journal.InspectAsync()).Valid);
    }

    [Fact]
    public async Task The_safety_backup_reason_is_an_allow_listed_code()
    {
        await WritePrimaryAsync();
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(
            () => _store.CreateSafetyBackupAsync("pre-recovery; del *"));
        Assert.NotNull(await _store.CreateSafetyBackupAsync("pre-recovery"));
    }

    [Fact]
    public async Task A_rescued_over_cap_document_fits_the_emergency_bound_but_not_the_save_cap()
    {
        // A canonical document slightly above the 5 MB save cap cannot be saved
        // normally, which is exactly the case the journal must accept.
        var note = new string('ی', (int)(AppPaths.MaxDataBytes / 2) + 4096);
        var envelope = Envelope(note: note);
        var canonical = Encoding.UTF8.GetByteCount(
            JsonSerializer.Serialize(envelope.GetProperty("data"), new JsonSerializerOptions { WriteIndented = true }));
        Assert.True(canonical > AppPaths.MaxDataBytes);
        Assert.True(canonical < AppPaths.MaxEmergencyBytes);

        var result = await _journal.SaveAsync(envelope);

        Assert.True(result.Ok, result.Error);
        Assert.True((await _journal.InspectAsync()).Valid);
    }
}
