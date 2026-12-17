using System.Security.Cryptography;
using System.Text;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// P8-03 backup lifecycle: a backup is only valid after an independent hash
/// check, retention never removes the last recovery point or acts on an
/// uncertain inventory, a restore refuses to touch the source before a verified
/// safety backup exists, and the live document is only ever read.
/// </summary>
public sealed class BackupServiceTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-backup-" + Guid.NewGuid().ToString("N"));
    private readonly string _dataPath;
    private readonly string _backupsPath;
    private readonly string _attachmentsPath;
    private readonly Clock _clock = new(new DateTimeOffset(2026, 12, 17, 10, 0, 0, TimeSpan.Zero));

    public BackupServiceTests()
    {
        Directory.CreateDirectory(_root);
        _dataPath = Path.Combine(_root, AppPaths.DataFileName);
        _backupsPath = Path.Combine(_root, "Backups");
        _attachmentsPath = Path.Combine(_root, "attachments");
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_backupsPath))
                File.SetUnixFileMode(_backupsPath, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
        catch { }
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    // ------------------------------------------------------------- fixtures

    private sealed class Clock(DateTimeOffset now)
    {
        public DateTimeOffset Now { get; set; } = now;
        public DateTimeOffset Read() => Now;
        public void Advance(TimeSpan by) => Now += by;
    }

    private sealed record AttachmentFixture(string StoredId, string Extension, string Sha256, long SizeBytes);

    private static string DocumentJson(string note = "hello", params AttachmentFixture[] attachments)
    {
        var entries = attachments.Select(attachment => $$"""
            {"id":"a1","type":"file","name":"x.bin","storedId":"{{attachment.StoredId}}","extension":"{{attachment.Extension}}","mime":"application/octet-stream","sizeBytes":{{attachment.SizeBytes}},"sha256":"{{attachment.Sha256}}","addedAt":"2026-01-01T00:00:00.000Z"}
            """);
        return $$"""
        {
          "schemaVersion": 4,
          "preferences": { "uiLocale": "fa" },
          "notes": { "1404/01/01": "{{note}}" },
          "events": [ { "id": "e1", "title": "A", "start": { "date": "2025-03-21", "time": "09:00", "tz": "UTC" }, "allDay": false, "durationMinutes": 60, "attachments": [{{string.Join(",", entries)}}] } ],
          "tasks": [],
          "inbox": [],
          "trades": [],
          "focus": { "targetMinutes": 120, "sessions": [], "active": null }
        }
        """;
    }

    private void WriteDocument(string json) => File.WriteAllText(_dataPath, json, new UTF8Encoding(false));

    private BackupService Service(IBackupFileWriter? writer = null) => new(
        backupsFolder: _backupsPath,
        dataPath: _dataPath,
        attachments: new AttachmentStore(_attachmentsPath),
        clock: _clock.Read,
        writer: writer);

    private string WriteAttachment(string id, string extension, byte[] content)
    {
        Directory.CreateDirectory(_attachmentsPath);
        var path = AttachmentPolicy.ResolveStoredPath(_attachmentsPath, id, extension)!;
        File.WriteAllBytes(path, content);
        return path;
    }

    private static string Sha(byte[] content) => Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant();

    private static string Sha(string path) => Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant();

    private string[] BackupFiles() =>
        Directory.Exists(_backupsPath)
            ? Directory.GetFiles(_backupsPath, "*" + BackupPolicy.Extension).OrderBy(path => path).ToArray()
            : Array.Empty<string>();

    // -------------------------------------------------------------- writers

    private sealed class TruncatingWriter : IBackupFileWriter
    {
        public Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
        {
            File.WriteAllBytes(path, content[..(content.Length / 2)]);
            return Task.CompletedTask;
        }
    }

    private sealed class CorruptingWriter : IBackupFileWriter
    {
        public Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
        {
            var copy = content.ToArray();
            copy[^1] ^= 0xFF;
            File.WriteAllBytes(path, copy);
            return Task.CompletedTask;
        }
    }

    /// <summary>Reproduces a full disk: the file is opened, half written, then the write fails.</summary>
    private sealed class FailingWriter : IBackupFileWriter
    {
        public Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
        {
            File.WriteAllBytes(path, content[..(content.Length / 2)]);
            throw new IOException("No space left on device.");
        }
    }

    private sealed class SwitchableWriter : IBackupFileWriter
    {
        private readonly DefaultBackupFileWriter _inner = new();
        public bool Fail { get; set; }
        public Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken) =>
            Fail ? throw new IOException("Denied.") : _inner.WriteAsync(path, content, cancellationToken);
    }

    private sealed class BlockingWriter : IBackupFileWriter
    {
        private readonly DefaultBackupFileWriter _inner = new();
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Gate { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public async Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
        {
            Started.TrySetResult();
            await Gate.Task;
            await _inner.WriteAsync(path, content, cancellationToken);
        }
    }

    // --------------------------------------------------------------- create

    [Fact]
    public async Task A_backup_is_hash_verified_and_leaves_the_source_untouched()
    {
        WriteDocument(DocumentJson("note"));
        var before = Sha(_dataPath);

        var result = await Service().CreateAsync(BackupPolicy.Scheduled);

        Assert.True(result.Ok, result.Error);
        Assert.NotNull(result.Record);
        Assert.True(result.Record!.Verified);
        Assert.Equal(BackupStatus.Complete, result.Record.Status);
        Assert.Equal(BackupPolicy.HashAlgorithm, result.Record.HashAlgorithm);
        Assert.Equal(BackupPolicy.FormatVersion, result.Record.FormatVersion);
        Assert.True(BackupPolicy.IsSafeBackupName(result.Record.Name));
        Assert.True(File.Exists(result.Path));
        Assert.Equal(before, Sha(result.Path!));
        Assert.Equal(before, Sha(_dataPath));
        Assert.Equal(result.Record.SizeBytes, new FileInfo(result.Path!).Length);
        Assert.Empty(Directory.GetFiles(_backupsPath, "*" + BackupPolicy.PartialExtension));
        Assert.Single(BackupFiles());
    }

    [Fact]
    public async Task A_missing_document_is_not_a_backup_and_creates_nothing()
    {
        var result = await Service().CreateAsync(BackupPolicy.Scheduled);

        Assert.False(result.Ok);
        Assert.Equal("no-data", result.Error);
        Assert.False(Directory.Exists(_backupsPath) && BackupFiles().Length > 0);
    }

    [Fact]
    public async Task A_short_write_is_rejected_and_leaves_no_backup()
    {
        WriteDocument(DocumentJson());

        var result = await Service(new TruncatingWriter()).CreateAsync(BackupPolicy.Scheduled);

        Assert.False(result.Ok);
        Assert.Equal("hash-mismatch", result.Error);
        Assert.Empty(BackupFiles());
        Assert.False(Directory.Exists(_backupsPath) && Directory.GetFiles(_backupsPath).Length > 0);
    }

    [Fact]
    public async Task A_write_with_different_bytes_is_rejected()
    {
        WriteDocument(DocumentJson());

        var result = await Service(new CorruptingWriter()).CreateAsync(BackupPolicy.Scheduled);

        Assert.False(result.Ok);
        Assert.Equal("hash-mismatch", result.Error);
        Assert.Empty(BackupFiles());
    }

    [Fact]
    public async Task A_failed_write_keeps_no_partial_file()
    {
        WriteDocument(DocumentJson());

        var result = await Service(new FailingWriter()).CreateAsync(BackupPolicy.Scheduled);

        Assert.False(result.Ok);
        Assert.Equal("io-error", result.Error);
        Assert.Empty(BackupFiles());
        Assert.Empty(Directory.GetFiles(_backupsPath));
    }

    [Fact]
    public async Task A_read_only_destination_reports_an_io_failure()
    {
        WriteDocument(DocumentJson());
        File.WriteAllText(_backupsPath, "not a directory");

        var result = await Service().CreateAsync(BackupPolicy.Scheduled);

        Assert.False(result.Ok);
        Assert.Equal("io-error", result.Error);
        Assert.True(File.Exists(_dataPath));
    }

    [Fact]
    public async Task An_unsupported_size_is_refused_before_anything_is_written()
    {
        // The document parser caps the file at 20 MB of legacy input; a larger
        // file is refused instead of being read into memory.
        WriteDocument(DocumentJson());
        await using (var stream = new FileStream(_dataPath, FileMode.Append, FileAccess.Write))
        {
            stream.SetLength(AppPaths.MaxJsonImportBytes + 1);
        }

        var result = await Service().CreateAsync(BackupPolicy.Scheduled);

        Assert.False(result.Ok);
        Assert.Equal("too-large", result.Error);
        Assert.Empty(BackupFiles());
    }

    [Fact]
    public async Task A_large_supported_document_is_backed_up_and_verified()
    {
        // 3 MB of Persian text stays inside the 5 MB canonical cap.
        var note = string.Concat(Enumerable.Repeat("یادداشت فارسی ", 120_000));
        WriteDocument(DocumentJson(note));

        var result = await Service().CreateAsync(BackupPolicy.Scheduled);

        Assert.True(result.Ok, result.Error);
        Assert.True(result.Record!.SizeBytes > 2 * 1024 * 1024);
        Assert.Equal(Sha(_dataPath), Sha(result.Path!));
    }

    [Fact]
    public async Task An_invalid_document_is_never_backed_up()
    {
        WriteDocument("{ \"schemaVersion\": 4 }");

        var result = await Service().CreateAsync(BackupPolicy.Scheduled);

        Assert.False(result.Ok);
        Assert.Equal("invalid-document", result.Error);
        Assert.Empty(BackupFiles());
    }

    [Fact]
    public async Task Concurrent_creates_are_refused_instead_of_overlapping()
    {
        WriteDocument(DocumentJson());
        var writer = new BlockingWriter();
        var service = Service(writer);

        var first = service.CreateAsync(BackupPolicy.Scheduled);
        await writer.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var second = await service.CreateAsync(BackupPolicy.Manual);

        Assert.True(second.Busy);
        Assert.Equal("busy", second.Error);
        Assert.True(service.IsBusy);

        writer.Gate.TrySetResult();
        var finished = await first;
        Assert.True(finished.Ok, finished.Error);
        Assert.Single(BackupFiles());
    }

    // ------------------------------------------------------------- inventory

    [Fact]
    public async Task The_inventory_verifies_every_managed_backup()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        var created = await service.CreateAsync(BackupPolicy.Scheduled);

        var inventory = service.Inspect();

        var entry = Assert.Single(inventory.Entries);
        Assert.True(inventory.Trusted);
        Assert.Equal(BackupFileState.Verified, entry.State);
        Assert.True(entry.Managed);
        Assert.Equal(created.Record!.Sha256, entry.Sha256);
    }

    [Fact]
    public async Task A_changed_backup_file_is_reported_as_corrupt()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        var created = await service.CreateAsync(BackupPolicy.Scheduled);
        var bytes = File.ReadAllBytes(created.Path!);
        bytes[^2] ^= 0xFF;
        File.WriteAllBytes(created.Path!, bytes);

        var inventory = service.Inspect();

        Assert.False(inventory.Trusted);
        Assert.Equal(BackupFileState.Corrupt, Assert.Single(inventory.Entries).State);
        Assert.Equal("hash-mismatch", inventory.Problem);
    }

    [Fact]
    public async Task A_backup_without_its_metadata_is_never_trusted()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        var created = await service.CreateAsync(BackupPolicy.Scheduled);
        File.Delete(created.Path + BackupPolicy.ManifestExtension);

        var inventory = service.Inspect();

        Assert.False(inventory.Trusted);
        Assert.Equal("missing-manifest", Assert.Single(inventory.Entries).Error);
    }

    [Fact]
    public void An_interrupted_backup_is_reported_and_recovered()
    {
        Directory.CreateDirectory(_backupsPath);
        var partial = Path.Combine(_backupsPath, BackupPolicy.BackupName(_clock.Now, BackupPolicy.Scheduled) + BackupPolicy.PartialExtension);
        File.WriteAllText(partial, "{ half a doc");
        WriteDocument(DocumentJson());
        var service = Service();

        var inventory = service.Inspect();
        Assert.False(inventory.Trusted);
        Assert.Equal(BackupFileState.Incomplete, Assert.Single(inventory.Entries).State);

        var removed = service.RecoverIncomplete();

        Assert.Equal(1, removed);
        Assert.False(File.Exists(partial));
        Assert.True(service.Inspect().Trusted);
    }

    [Fact]
    public void A_legacy_timestamped_backup_is_listed_but_never_managed()
    {
        WriteDocument(DocumentJson());
        var legacy = Path.Combine(_root, BackupPolicy.BackupName(_clock.Now.AddDays(-2), BackupPolicy.Manual));
        File.WriteAllText(legacy, DocumentJson("legacy"));

        var inventory = Service().Inspect();

        var entry = Assert.Single(inventory.Entries);
        Assert.False(entry.Managed);
        Assert.Equal(BackupFileState.Unverified, entry.State);
        Assert.True(inventory.Trusted);
    }

    // ------------------------------------------------------------- retention

    [Fact]
    public async Task Retention_keeps_every_backup_inside_the_window()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        for (var index = 0; index < 4; index++)
        {
            _clock.Advance(TimeSpan.FromHours(1));
            Assert.True((await service.CreateAsync(BackupPolicy.Scheduled)).Ok);
        }

        var outcome = await service.ApplyRetentionAsync();

        Assert.True(outcome.Applied);
        Assert.Equal("nothing-to-do", outcome.Reason);
        Assert.Empty(outcome.Deleted);
        Assert.Equal(4, BackupFiles().Length);
    }

    [Fact]
    public async Task Retention_keeps_the_ten_newest_verified_backups()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        var start = _clock.Now;
        var offsets = new[] { -60, -59, -58, -57, -56, -55, -54, -53, -52, -51, -1, 0 };
        foreach (var offset in offsets)
        {
            _clock.Now = start.AddDays(offset);
            Assert.True((await service.CreateAsync(BackupPolicy.Scheduled)).Ok);
        }
        _clock.Now = start;

        var outcome = await service.ApplyRetentionAsync();

        Assert.True(outcome.Applied, outcome.Reason);
        Assert.Equal(2, outcome.Deleted.Count);
        Assert.Equal(10, BackupFiles().Length);
        // The two oldest are the only eligible ones.
        Assert.Contains(outcome.Deleted, name => name.Contains(start.AddDays(-60).ToString("yyyyMMdd"), StringComparison.Ordinal));
        Assert.Contains(outcome.Deleted, name => name.Contains(start.AddDays(-59).ToString("yyyyMMdd"), StringComparison.Ordinal));
        Assert.Equal(10, service.Inspect().Entries.Count(entry => entry.State == BackupFileState.Verified));
    }

    [Fact]
    public async Task Retention_never_deletes_the_only_recovery_point()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        _clock.Advance(TimeSpan.FromDays(-100));
        Assert.True((await service.CreateAsync(BackupPolicy.Scheduled)).Ok);
        _clock.Advance(TimeSpan.FromDays(100));

        var outcome = await service.ApplyRetentionAsync();

        Assert.True(outcome.Applied);
        Assert.Empty(outcome.Deleted);
        Assert.Single(BackupFiles());
    }

    [Fact]
    public async Task Retention_does_nothing_when_the_inventory_is_uncertain()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        var start = _clock.Now;
        var created = new List<string>();
        foreach (var offset in new[] { -60, -59, -58, -57, -56, -55, -54, -53, -52, -51, -1, 0 })
        {
            _clock.Now = start.AddDays(offset);
            var result = await service.CreateAsync(BackupPolicy.Scheduled);
            created.Add(result.Path!);
        }
        _clock.Now = start;
        var bytes = File.ReadAllBytes(created[0]);
        bytes[^2] ^= 0xFF;
        File.WriteAllBytes(created[0], bytes);

        var outcome = await service.ApplyRetentionAsync();

        Assert.False(outcome.Applied);
        Assert.Equal("inventory-untrusted", outcome.Reason);
        Assert.Empty(outcome.Deleted);
        Assert.Equal(12, BackupFiles().Length);
    }

    [Fact]
    public async Task Retention_refuses_to_delete_when_the_newest_backup_is_unverified()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        var start = _clock.Now;
        string newestPath = string.Empty;
        foreach (var offset in new[] { -60, -59, -58, -57, -56, -55, -54, -53, -52, -51, -1, 0 })
        {
            _clock.Now = start.AddDays(offset);
            newestPath = (await service.CreateAsync(BackupPolicy.Scheduled)).Path!;
        }
        _clock.Now = start;
        File.Delete(newestPath + BackupPolicy.ManifestExtension);

        var outcome = await service.ApplyRetentionAsync();

        Assert.False(outcome.Applied);
        Assert.Contains(outcome.Reason, new[] { "newest-unverified", "inventory-untrusted" });
        Assert.Empty(outcome.Deleted);
        Assert.Equal(12, BackupFiles().Length);
    }

    [Fact]
    public async Task Retention_never_deletes_a_backup_an_active_recovery_needs()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        var start = _clock.Now;
        var oldest = string.Empty;
        foreach (var offset in new[] { -60, -59, -58, -57, -56, -55, -54, -53, -52, -51, -1, 0 })
        {
            _clock.Now = start.AddDays(offset);
            var result = await service.CreateAsync(BackupPolicy.Scheduled);
            if (offset == -60) oldest = result.Record!.Name;
        }
        _clock.Now = start;

        var outcome = await service.ApplyRetentionAsync(new[] { oldest });

        Assert.True(outcome.Applied, outcome.Reason);
        Assert.DoesNotContain(oldest, outcome.Deleted);
        Assert.Contains(BackupFiles(), path => Path.GetFileName(path) == oldest);
        Assert.Single(outcome.Deleted);
    }

    [Fact]
    public async Task Retention_never_touches_a_legacy_backup()
    {
        WriteDocument(DocumentJson());
        var service = Service();
        var start = _clock.Now;
        foreach (var offset in new[] { -60, -59, -58, -57, -56, -55, -54, -53, -52, -51, -1, 0 })
        {
            _clock.Now = start.AddDays(offset);
            Assert.True((await service.CreateAsync(BackupPolicy.Scheduled)).Ok);
        }
        _clock.Now = start;
        var legacy = Path.Combine(_root, BackupPolicy.BackupName(start.AddDays(-90), BackupPolicy.Manual));
        File.WriteAllText(legacy, DocumentJson("legacy"));

        var outcome = await service.ApplyRetentionAsync();

        Assert.True(outcome.Applied, outcome.Reason);
        Assert.True(File.Exists(legacy));
        Assert.Equal(2, outcome.Deleted.Count);
    }

    [Fact]
    public async Task A_failed_deletion_is_reported_and_stops_the_pass()
    {
        if (OperatingSystem.IsWindows()) return; // chmod is not modelled on Windows.
        WriteDocument(DocumentJson());
        var service = Service();
        var start = _clock.Now;
        foreach (var offset in new[] { -60, -59, -58, -57, -56, -55, -54, -53, -52, -51, -1, 0 })
        {
            _clock.Now = start.AddDays(offset);
            Assert.True((await service.CreateAsync(BackupPolicy.Scheduled)).Ok);
        }
        _clock.Now = start;
        File.SetUnixFileMode(_backupsPath, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        try
        {
            var outcome = await service.ApplyRetentionAsync();

            Assert.False(outcome.Applied);
            Assert.Equal("delete-failed", outcome.Reason);
            Assert.Single(outcome.Failed);
            Assert.Empty(outcome.Deleted);
            Assert.Equal(12, BackupFiles().Length);
        }
        finally
        {
            File.SetUnixFileMode(_backupsPath, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    [Fact]
    public async Task Retention_is_refused_while_a_backup_is_running()
    {
        WriteDocument(DocumentJson());
        var writer = new BlockingWriter();
        var service = Service(writer);
        var creating = service.CreateAsync(BackupPolicy.Scheduled);
        await writer.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));

        var outcome = await service.ApplyRetentionAsync();

        Assert.False(outcome.Applied);
        Assert.Equal("busy", outcome.Reason);

        writer.Gate.TrySetResult();
        Assert.True((await creating).Ok);
    }

    // --------------------------------------------------------------- restore

    [Fact]
    public async Task A_restore_creates_a_verified_safety_backup_before_returning_data()
    {
        WriteDocument(DocumentJson("original"));
        var service = Service();
        var created = await service.CreateAsync(BackupPolicy.Scheduled);
        WriteDocument(DocumentJson("changed since the backup"));
        var liveBefore = Sha(_dataPath);

        var restore = await service.PrepareRestoreAsync(created.Record!.Name);

        Assert.True(restore.Ok, restore.Error);
        Assert.Equal("original", restore.Data.GetProperty("notes").GetProperty("1404/01/01").GetString());
        Assert.NotNull(restore.SafetyBackup);
        var safety = await service.VerifyAsync(restore.SafetyBackup!);
        Assert.True(safety.Ok, safety.Error);
        // Nothing was written over the live document.
        Assert.Equal(liveBefore, Sha(_dataPath));
        Assert.Contains(
            service.Inspect().Entries,
            entry => entry.Name == restore.SafetyBackup && entry.Reason == BackupPolicy.PreRestore);
    }

    [Fact]
    public async Task A_failed_safety_backup_blocks_the_restore()
    {
        WriteDocument(DocumentJson("original"));
        var writer = new SwitchableWriter();
        var service = Service(writer);
        var created = await service.CreateAsync(BackupPolicy.Scheduled);
        WriteDocument(DocumentJson("changed"));
        var liveBefore = Sha(_dataPath);
        writer.Fail = true;

        var restore = await service.PrepareRestoreAsync(created.Record!.Name);

        Assert.False(restore.Ok);
        Assert.Equal("io-error", restore.Error);
        Assert.Null(restore.SafetyBackup);
        Assert.Equal(liveBefore, Sha(_dataPath));
        Assert.Empty(service.Inspect().Entries.Where(entry => entry.Reason == BackupPolicy.PreRestore));
    }

    [Fact]
    public async Task A_corrupt_backup_cannot_be_restored()
    {
        WriteDocument(DocumentJson("original"));
        var service = Service();
        var created = await service.CreateAsync(BackupPolicy.Scheduled);
        var bytes = File.ReadAllBytes(created.Path!);
        bytes[^2] ^= 0xFF;
        File.WriteAllBytes(created.Path!, bytes);

        var restore = await service.PrepareRestoreAsync(created.Record!.Name);

        Assert.False(restore.Ok);
        Assert.Equal("hash-mismatch", restore.Error);
        Assert.Null(restore.SafetyBackup);
        Assert.Empty(service.Inspect().Entries.Where(entry => entry.Reason == BackupPolicy.PreRestore));
    }

    [Theory]
    [InlineData("../escape.bak")]
    [InlineData("..\\escape.bak")]
    [InlineData("/etc/passwd")]
    [InlineData("ShavinCalendar.data.json.bak")]
    [InlineData("")]
    public async Task An_unsafe_backup_name_is_refused(string name)
    {
        WriteDocument(DocumentJson());
        var service = Service();
        await service.CreateAsync(BackupPolicy.Scheduled);

        var restore = await service.PrepareRestoreAsync(name);

        Assert.False(restore.Ok);
        Assert.Equal("invalid-name", restore.Error);
    }

    [Fact]
    public async Task A_backup_from_a_newer_schema_is_refused()
    {
        WriteDocument(DocumentJson().Replace("\"schemaVersion\": 4", "\"schemaVersion\": 99"));
        var service = Service();
        var created = await service.CreateAsync(BackupPolicy.Scheduled);

        var restore = await service.PrepareRestoreAsync(created.Record!.Name);

        Assert.False(restore.Ok);
        Assert.Equal("future-schema", restore.Error);
    }

    [Fact]
    public async Task A_restore_on_a_fresh_install_needs_no_safety_backup()
    {
        WriteDocument(DocumentJson("archived"));
        var service = Service();
        var created = await service.CreateAsync(BackupPolicy.Scheduled);
        File.Delete(_dataPath);

        var restore = await service.PrepareRestoreAsync(created.Record!.Name);

        Assert.True(restore.Ok, restore.Error);
        Assert.Null(restore.SafetyBackup);
        Assert.Equal("archived", restore.Data.GetProperty("notes").GetProperty("1404/01/01").GetString());
        Assert.False(File.Exists(_dataPath));
    }

    [Fact]
    public async Task A_legacy_timestamped_backup_can_still_be_restored_with_a_safety_backup()
    {
        WriteDocument(DocumentJson("live"));
        var legacy = Path.Combine(_root, BackupPolicy.BackupName(_clock.Now.AddDays(-1), BackupPolicy.Manual));
        File.WriteAllText(legacy, DocumentJson("legacy"), new UTF8Encoding(false));
        var service = Service();

        var restore = await service.PrepareRestoreAsync(Path.GetFileName(legacy));

        Assert.True(restore.Ok, restore.Error);
        Assert.Equal("legacy", restore.Data.GetProperty("notes").GetProperty("1404/01/01").GetString());
        Assert.NotNull(restore.SafetyBackup);
    }

    // ----------------------------------------------------------- attachments

    [Fact]
    public async Task Referenced_attachments_are_copied_and_hash_verified()
    {
        var content = Encoding.UTF8.GetBytes("attachment bytes");
        var id = "att_" + Guid.NewGuid().ToString("N");
        WriteAttachment(id, ".png", content);
        WriteDocument(DocumentJson("note", new AttachmentFixture(id, ".png", Sha(content), content.Length)));
        var service = Service();

        var created = await service.CreateAsync(BackupPolicy.Scheduled);

        Assert.True(created.Ok, created.Error);
        var attachment = Assert.Single(created.Record!.Attachments);
        Assert.Equal(BackupAttachmentState.Ok, attachment.State);
        Assert.Equal(Sha(content), attachment.Sha256);
        var copied = Path.Combine(created.Path + BackupPolicy.AttachmentsSuffix, id + ".png");
        Assert.True(File.Exists(copied));
        Assert.Equal(Sha(content), Sha(copied));
        var entry = Assert.Single(service.Inspect().Entries);
        Assert.Equal(1, entry.AttachmentCount);
        Assert.Equal(0, entry.MissingAttachmentCount);
    }

    [Fact]
    public async Task A_missing_attachment_is_reported_without_losing_the_backup()
    {
        var id = "att_" + Guid.NewGuid().ToString("N");
        WriteDocument(DocumentJson("note", new AttachmentFixture(id, ".png", new string('a', 64), 4)));
        var service = Service();

        var created = await service.CreateAsync(BackupPolicy.Scheduled);

        Assert.True(created.Ok, created.Error);
        Assert.Equal(BackupAttachmentState.Missing, Assert.Single(created.Record!.Attachments).State);
        var entry = Assert.Single(service.Inspect().Entries);
        Assert.Equal(1, entry.MissingAttachmentCount);
    }

    [Fact]
    public async Task A_changed_attachment_is_not_copied_as_if_it_matched()
    {
        var id = "att_" + Guid.NewGuid().ToString("N");
        WriteAttachment(id, ".png", Encoding.UTF8.GetBytes("new bytes"));
        WriteDocument(DocumentJson("note", new AttachmentFixture(id, ".png", Sha(Encoding.UTF8.GetBytes("old bytes")), 9)));
        var service = Service();

        var created = await service.CreateAsync(BackupPolicy.Scheduled);

        Assert.True(created.Ok, created.Error);
        Assert.Equal(BackupAttachmentState.Changed, Assert.Single(created.Record!.Attachments).State);
        Assert.False(Directory.Exists(created.Path + BackupPolicy.AttachmentsSuffix) &&
                     Directory.GetFiles(created.Path + BackupPolicy.AttachmentsSuffix).Length > 0);
    }

    [Fact]
    public async Task An_attachment_id_that_is_not_a_store_id_is_ignored()
    {
        WriteDocument(DocumentJson().Replace(
            "\"attachments\": []",
            "\"attachments\": [ { \"storedId\": \"att_../../escape\", \"extension\": \".png\", \"sha256\": \"" + new string('a', 64) + "\", \"sizeBytes\": 1 } ]"));
        var service = Service();

        var created = await service.CreateAsync(BackupPolicy.Scheduled);

        Assert.True(created.Ok, created.Error);
        Assert.Empty(created.Record!.Attachments);
        Assert.Empty(Directory.GetDirectories(_backupsPath, "*" + BackupPolicy.AttachmentsSuffix));
    }

    [Fact]
    public async Task Restoring_attachments_copies_only_missing_files_and_never_overwrites()
    {
        var content = Encoding.UTF8.GetBytes("attachment bytes");
        var id = "att_" + Guid.NewGuid().ToString("N");
        WriteAttachment(id, ".png", content);
        WriteDocument(DocumentJson("note", new AttachmentFixture(id, ".png", Sha(content), content.Length)));
        var service = Service();
        var created = await service.CreateAsync(BackupPolicy.Scheduled);
        var freshRoot = Path.Combine(_root, "fresh-attachments");

        var restored = await service.RestoreAttachmentsAsync(created.Record, new AttachmentStore(freshRoot));
        Assert.Equal("restored", Assert.Single(restored).State);
        Assert.Equal(Sha(content), Sha(Path.Combine(freshRoot, id + ".png")));

        // A second restore finds the copy and leaves it alone.
        var again = await service.RestoreAttachmentsAsync(created.Record, new AttachmentStore(freshRoot));
        Assert.Equal("present", Assert.Single(again).State);

        // A different file with the same id is a conflict, not an overwrite.
        File.WriteAllBytes(Path.Combine(freshRoot, id + ".png"), Encoding.UTF8.GetBytes("different"));
        var conflict = await service.RestoreAttachmentsAsync(created.Record, new AttachmentStore(freshRoot));
        Assert.Equal("conflict", Assert.Single(conflict).State);
        Assert.Equal(Sha(Encoding.UTF8.GetBytes("different")), Sha(Path.Combine(freshRoot, id + ".png")));
    }

    [Fact]
    public async Task A_traversing_backup_record_cannot_write_outside_the_store()
    {
        var service = Service();
        var record = new BackupRecord
        {
            Name = "../escape",
            Status = BackupStatus.Complete,
            Verified = true,
            Sha256 = new string('a', 64),
            Attachments = [new BackupAttachmentRecord("att_" + new string('b', 32), ".png", 1, new string('a', 64), BackupAttachmentState.Ok)]
        };
        var storeRoot = Path.Combine(_root, "store");
        Directory.CreateDirectory(storeRoot);

        var results = await service.RestoreAttachmentsAsync(record, new AttachmentStore(storeRoot));

        Assert.Equal("missing", Assert.Single(results).State);
        Assert.Empty(Directory.GetFiles(storeRoot));
    }

    // ------------------------------------------------------------- rehearsal

    [Fact]
    public async Task An_isolated_rehearsal_restores_the_fixture_and_keeps_it_unchanged()
    {
        var content = Encoding.UTF8.GetBytes("rehearsal attachment");
        var id = "att_" + Guid.NewGuid().ToString("N");
        var fixture = Encoding.UTF8.GetBytes(DocumentJson("fixture", new AttachmentFixture(id, ".png", Sha(content), content.Length)));

        var result = await BackupRehearsal.RunAsync(
            fixture,
            new Dictionary<string, byte[]> { [id + ".png"] = content },
            _clock.Read);

        Assert.True(result.Ok, result.Error);
        Assert.Contains("backup-verified", result.Steps);
        Assert.Contains("safety-backup-verified", result.Steps);
        Assert.Contains("restored-content-matches", result.Steps);
        Assert.Contains("attachments-restored", result.Steps);
        Assert.Contains("source-unchanged", result.Steps);
        Assert.Contains("metadata-consistent", result.Steps);
    }

    [Fact]
    public async Task A_rehearsal_without_a_document_is_refused()
    {
        var result = await BackupRehearsal.RunAsync(Array.Empty<byte>());

        Assert.False(result.Ok);
        Assert.Equal("empty-fixture", result.Error);
    }
}
