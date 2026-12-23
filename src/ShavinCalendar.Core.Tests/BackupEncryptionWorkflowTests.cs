using System.Security.Cryptography;
using System.Text;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// BACKUP-UI-01: the user-facing encrypted-backup workflow around the existing
/// P8-05 container.  These tests prove that an exported container is a verbatim
/// copy that still opens with its passphrase, that a restore authenticates and
/// validates before anything is accepted, that a wrong passphrase, a damaged or
/// unsupported container and a cancelled operation leave the live document
/// byte-for-byte, that the passphrase never reaches a file, and that the
/// plaintext backup/restore path is unchanged.
/// </summary>
public sealed class BackupEncryptionWorkflowTests : IDisposable
{
    private const string Passphrase = "correct horse battery";
    private const string OtherPassphrase = "staple lantern orchard";

    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-ui-enc-" + Guid.NewGuid().ToString("N"));
    private readonly string _dataPath;
    private readonly string _backupsPath;
    private readonly string _settingsPath;
    private readonly string _attachmentsPath;
    private readonly string _exportRoot = Path.Combine(
        Path.GetTempPath(), "shavin-ui-export-" + Guid.NewGuid().ToString("N"));
    private readonly Clock _clock = new(new DateTimeOffset(2026, 12, 23, 10, 0, 0, TimeSpan.Zero));

    public BackupEncryptionWorkflowTests()
    {
        Directory.CreateDirectory(_root);
        Directory.CreateDirectory(_exportRoot);
        _dataPath = Path.Combine(_root, AppPaths.DataFileName);
        _backupsPath = Path.Combine(_root, "Backups");
        _settingsPath = Path.Combine(_root, BackupEncryptionPolicy.SettingsFileName);
        _attachmentsPath = Path.Combine(_root, "attachments");
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
        try { Directory.Delete(_exportRoot, recursive: true); } catch { }
    }

    // ------------------------------------------------------------- fixtures

    private sealed class Clock(DateTimeOffset now)
    {
        public DateTimeOffset Now { get; set; } = now;
        public DateTimeOffset Read() => Now;
    }

    private sealed record AttachmentFixture(string StoredId, string Extension, string Sha256, long SizeBytes);

    private static string DocumentJson(string note = "سلام", int schemaVersion = 4, params AttachmentFixture[] attachments)
    {
        var entries = attachments.Select(attachment => $$"""
            {"id":"a1","type":"file","name":"x.bin","storedId":"{{attachment.StoredId}}","extension":"{{attachment.Extension}}","mime":"application/octet-stream","sizeBytes":{{attachment.SizeBytes}},"sha256":"{{attachment.Sha256}}","addedAt":"2026-01-01T00:00:00.000Z"}
            """);
        return $$"""
        {
          "schemaVersion": {{schemaVersion}},
          "preferences": { "uiLocale": "fa" },
          "notes": { "1404/10/02": "{{note}}" },
          "events": [ { "id": "e1", "title": "A", "start": { "date": "2026-12-23", "time": "09:00", "tz": "UTC" }, "allDay": false, "durationMinutes": 60, "attachments": [{{string.Join(",", entries)}}] } ],
          "tasks": [],
          "inbox": [],
          "trades": [],
          "focus": { "targetMinutes": 120, "sessions": [], "active": null }
        }
        """;
    }

    private void WriteDocument(string json) => File.WriteAllText(_dataPath, json, new UTF8Encoding(false));

    private void WriteAttachment(string id, string extension, byte[] content)
    {
        Directory.CreateDirectory(_attachmentsPath);
        File.WriteAllBytes(AttachmentPolicy.ResolveStoredPath(_attachmentsPath, id, extension)!, content);
    }

    private BackupService Backups(IBackupFileWriter? writer = null) => new(
        backupsFolder: _backupsPath,
        dataPath: _dataPath,
        attachments: new AttachmentStore(_attachmentsPath),
        clock: _clock.Read,
        writer: writer);

    private BackupEncryptionService Service(
        IBackupFileWriter? writer = null, int iterations = BackupEncryptionPolicy.MinIterations) => new(
        backupsFolder: _backupsPath,
        settingsPath: _settingsPath,
        backups: Backups(writer),
        clock: _clock.Read,
        writer: writer,
        iterations: iterations);

    private sealed record ContainerFixture(BackupEncryptionService Service, string BackupName, string ContainerName);

    private async Task<ContainerFixture> CreateContainerAsync(string note = "سلام")
    {
        WriteDocument(DocumentJson(note));
        var backup = await Backups().CreateAsync(BackupPolicy.Manual);
        Assert.True(backup.Ok, backup.Error);
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backup.Record!.Name, Passphrase, acknowledgeUnrecoverable: true);
        Assert.True(created.Ok, created.Error);
        return new ContainerFixture(service, backup.Record.Name, created.Record!.Name);
    }

    private string ContainerPath(string containerName) => Path.Combine(_backupsPath, containerName);

    private string ExportPath(string fileName = "shavin-backup.enc") => Path.Combine(_exportRoot, fileName);

    private static string Sha(string path) =>
        Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant();

    private static long ObjectCount(string directory) =>
        Directory.Exists(directory) ? Directory.GetFiles(directory).LongLength : 0;

    private sealed class FailingWriter : IBackupFileWriter
    {
        public Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken) =>
            throw new IOException("disk full");
    }

    private sealed class TruncatingWriter : IBackupFileWriter
    {
        public Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
        {
            File.WriteAllBytes(path, content[..(content.Length / 2)]);
            return Task.CompletedTask;
        }
    }

    // ----------------------------------------------------------------- export

    [Fact]
    public async Task ExportingAContainerCopiesItVerbatimAndKeepsTheManagedCopy()
    {
        var fixture = await CreateContainerAsync();
        var exported = await fixture.Service.ExportContainerAsync(fixture.ContainerName, ExportPath());

        Assert.True(exported.Ok, exported.Error);
        Assert.Equal(ExportPath(), exported.Path);
        Assert.Equal(new FileInfo(ContainerPath(fixture.ContainerName)).Length, exported.SizeBytes);
        Assert.Equal(Sha(ContainerPath(fixture.ContainerName)), Sha(ExportPath()));
        // The managed copy stays beside the plaintext backup, so the export is a
        // second artifact and never a move.
        Assert.True(File.Exists(ContainerPath(fixture.ContainerName)));
        Assert.True(File.Exists(Path.Combine(_backupsPath, fixture.BackupName)));
    }

    [Fact]
    public async Task ExportRefusesAnExistingTargetTheManagedFoldersAndARelativePath()
    {
        var fixture = await CreateContainerAsync();
        var first = await fixture.Service.ExportContainerAsync(fixture.ContainerName, ExportPath());
        Assert.True(first.Ok, first.Error);

        var again = await fixture.Service.ExportContainerAsync(fixture.ContainerName, ExportPath());
        Assert.Equal(BackupEncryptionErrors.ExportTargetExists, again.Error);

        var insideData = await fixture.Service.ExportContainerAsync(
            fixture.ContainerName, Path.Combine(_root, "copy.enc"));
        Assert.Equal(BackupEncryptionErrors.ExportTargetUnsafe, insideData.Error);

        var insideBackups = await fixture.Service.ExportContainerAsync(
            fixture.ContainerName, Path.Combine(_backupsPath, "copy.enc"));
        Assert.Equal(BackupEncryptionErrors.ExportTargetUnsafe, insideBackups.Error);

        var relative = await fixture.Service.ExportContainerAsync(fixture.ContainerName, "copy.enc");
        Assert.Equal(BackupEncryptionErrors.ExportTargetInvalid, relative.Error);

        var missing = await fixture.Service.ExportContainerAsync(
            AppPaths.DataFileName + ".20261223-110000-000.manual.bak.enc", ExportPath("missing.enc"));
        Assert.Equal(BackupEncryptionErrors.ContainerNotFound, missing.Error);

        var traversal = await fixture.Service.ExportContainerAsync("../escape.enc", ExportPath("escape.enc"));
        Assert.Equal(BackupEncryptionErrors.InvalidContainerName, traversal.Error);
        Assert.False(File.Exists(ExportPath("escape.enc")));
    }

    [Fact]
    public async Task AnInterruptedExportLeavesNoFileAndReportsFailure()
    {
        var fixture = await CreateContainerAsync();
        var failing = new BackupEncryptionService(
            backupsFolder: _backupsPath,
            settingsPath: _settingsPath,
            backups: Backups(),
            clock: _clock.Read,
            writer: new FailingWriter(),
            iterations: BackupEncryptionPolicy.MinIterations);

        var exported = await failing.ExportContainerAsync(fixture.ContainerName, ExportPath("interrupted.enc"));
        Assert.False(exported.Ok);
        Assert.Equal(BackupEncryptionErrors.IoError, exported.Error);
        Assert.Null(exported.Path);
        Assert.False(File.Exists(ExportPath("interrupted.enc")));

        // A truncating writer is caught by the read-back comparison.
        var truncating = new BackupEncryptionService(
            backupsFolder: _backupsPath,
            settingsPath: _settingsPath,
            backups: Backups(),
            clock: _clock.Read,
            writer: new TruncatingWriter(),
            iterations: BackupEncryptionPolicy.MinIterations);
        var shortWrite = await truncating.ExportContainerAsync(fixture.ContainerName, ExportPath("short.enc"));
        Assert.False(shortWrite.Ok);
        Assert.Equal(BackupEncryptionErrors.WriteVerifyFailed, shortWrite.Error);
        Assert.False(File.Exists(ExportPath("short.enc")));
    }

    [Fact]
    public async Task ExportRefusesAFileThatIsNotAContainer()
    {
        var fixture = await CreateContainerAsync();
        // A damaged container under a managed name is never copied out as if it
        // were a usable backup.
        var damagedName = AppPaths.DataFileName + ".20261223-100000-001.manual.bak.enc";
        File.WriteAllBytes(Path.Combine(_backupsPath, damagedName), Encoding.UTF8.GetBytes("not a container"));

        var exported = await fixture.Service.ExportContainerAsync(damagedName, ExportPath("damaged.enc"));
        Assert.Equal(BackupEncryptionErrors.DamagedContainer, exported.Error);
        Assert.False(File.Exists(ExportPath("damaged.enc")));
    }

    // ---------------------------------------------------------------- restore

    [Fact]
    public async Task AnExportedContainerRestoresTheDocumentAndKeepsAVerifiedSafetyBackup()
    {
        var fixture = await CreateContainerAsync("یادداشت");
        var exported = await fixture.Service.ExportContainerAsync(fixture.ContainerName, ExportPath());
        Assert.True(exported.Ok, exported.Error);

        var restored = await fixture.Service.PrepareRestoreAsync(ExportPath(), Passphrase);

        Assert.True(restored.Ok, restored.Error);
        Assert.Equal("یادداشت", restored.Data.GetProperty("notes").GetProperty("1404/10/02").GetString());
        Assert.False(string.IsNullOrEmpty(restored.SafetyBackup));
        Assert.True(File.Exists(Path.Combine(_backupsPath, restored.SafetyBackup!)));

        // The restore prepares data; it does not write the live document.  The
        // caller applies one replace after the user confirms.
        Assert.Equal(DocumentJson("یادداشت"), File.ReadAllText(_dataPath, Encoding.UTF8));
        // The container holds the document only, so no attachment copy is made.
        Assert.Empty(Directory.GetDirectories(_backupsPath, "*" + BackupPolicy.AttachmentsSuffix));
    }

    [Fact]
    public async Task AWrongPassphraseIsRefusedBeforeAnythingIsAccepted()
    {
        var fixture = await CreateContainerAsync();
        var exported = await fixture.Service.ExportContainerAsync(fixture.ContainerName, ExportPath());
        Assert.True(exported.Ok, exported.Error);
        var before = Sha(_dataPath);
        var backupsBefore = ObjectCount(_backupsPath);

        var refused = await fixture.Service.PrepareRestoreAsync(ExportPath(), OtherPassphrase);

        Assert.False(refused.Ok);
        Assert.Equal(BackupEncryptionErrors.WrongPassphraseOrCorrupt, refused.Error);
        Assert.Equal(System.Text.Json.JsonValueKind.Undefined, refused.Data.ValueKind);
        Assert.Null(refused.SafetyBackup);
        Assert.Equal(before, Sha(_dataPath));
        // No safety backup was created: the refusal happened before any write.
        Assert.Equal(backupsBefore, ObjectCount(_backupsPath));
    }

    [Fact]
    public async Task AModifiedTruncatedOrUnsupportedContainerIsRefused()
    {
        var fixture = await CreateContainerAsync();
        var exported = await fixture.Service.ExportContainerAsync(fixture.ContainerName, ExportPath());
        Assert.True(exported.Ok, exported.Error);
        var original = File.ReadAllBytes(ExportPath());
        var before = Sha(_dataPath);

        var tampered = original.ToArray();
        tampered[BackupEncryptionPolicy.HeaderBytes + 2] ^= 0xFF;
        Assert.Equal(
            BackupEncryptionErrors.DamagedCiphertext,
            (await fixture.Service.PrepareRestoreAsync(WriteExport("tampered.enc", tampered), Passphrase)).Error);

        var header = original.ToArray();
        header[16] ^= 0xFF; // salt: the key changes, so the key check fails first
        Assert.Equal(
            BackupEncryptionErrors.WrongPassphraseOrCorrupt,
            (await fixture.Service.PrepareRestoreAsync(WriteExport("header.enc", header), Passphrase)).Error);

        var version = original.ToArray();
        version[8] = 2;
        Assert.Equal(
            BackupEncryptionErrors.UnsupportedVersion,
            (await fixture.Service.PrepareRestoreAsync(WriteExport("version.enc", version), Passphrase)).Error);

        var truncated = original[..(original.Length - BackupEncryptionPolicy.TagBytes)];
        Assert.Equal(
            BackupEncryptionErrors.Truncated,
            (await fixture.Service.PrepareRestoreAsync(WriteExport("truncated.enc", truncated), Passphrase)).Error);

        Assert.Equal(before, Sha(_dataPath));
    }

    [Fact]
    public async Task ANonContainerFileIsNotSilentlyTreatedAsPlaintext()
    {
        var fixture = await CreateContainerAsync();
        var plaintextPath = ExportPath("document.json");
        File.WriteAllBytes(plaintextPath, Encoding.UTF8.GetBytes(DocumentJson("plain")));

        var refused = await fixture.Service.PrepareRestoreAsync(plaintextPath, Passphrase);
        Assert.False(refused.Ok);
        Assert.Equal(BackupEncryptionErrors.DamagedContainer, refused.Error);

        Assert.Equal(
            BackupEncryptionErrors.ContainerNotFound,
            (await fixture.Service.PrepareRestoreAsync(Path.Combine(_exportRoot, "absent.enc"), Passphrase)).Error);
        Assert.Equal(
            BackupEncryptionErrors.ContainerPathInvalid,
            (await fixture.Service.PrepareRestoreAsync("relative.enc", Passphrase)).Error);
    }

    [Fact]
    public async Task ARestoreRefusesANewerSchemaAndAnInvalidDocument()
    {
        var future = EncryptedBackupContainer.Seal(
            Encoding.UTF8.GetBytes(DocumentJson("future", schemaVersion: 5)), Passphrase,
            BackupEncryptionPolicy.MinIterations);
        var futurePath = WriteExport("future.enc", future);
        var fixture = await CreateContainerAsync();
        var before = Sha(_dataPath);

        var refused = await fixture.Service.PrepareRestoreAsync(futurePath, Passphrase);
        Assert.False(refused.Ok);
        Assert.Equal("future-schema", refused.Error);
        Assert.Equal(before, Sha(_dataPath));

        var invalid = EncryptedBackupContainer.Seal(
            Encoding.UTF8.GetBytes("{\"schemaVersion\":4}"), Passphrase, BackupEncryptionPolicy.MinIterations);
        var invalidPath = WriteExport("invalid.enc", invalid);
        Assert.Equal(
            "invalid-document",
            (await fixture.Service.PrepareRestoreAsync(invalidPath, Passphrase)).Error);
    }

    [Fact]
    public async Task ACancelledRestoreKeepsTheLiveDocument()
    {
        var fixture = await CreateContainerAsync();
        var exported = await fixture.Service.ExportContainerAsync(fixture.ContainerName, ExportPath());
        Assert.True(exported.Ok, exported.Error);
        var before = Sha(_dataPath);
        var backupsBefore = ObjectCount(_backupsPath);

        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        var cancelled = await fixture.Service.PrepareRestoreAsync(ExportPath(), Passphrase, cancellation.Token);

        Assert.False(cancelled.Ok);
        Assert.Equal(BackupEncryptionErrors.Cancelled, cancelled.Error);
        Assert.Equal(before, Sha(_dataPath));
        Assert.Equal(backupsBefore, ObjectCount(_backupsPath));
    }

    [Fact]
    public async Task ARestoreFromAContainerDoesNotRestoreAttachmentCopies()
    {
        var id = "att_" + Guid.NewGuid().ToString("N");
        var content = Encoding.UTF8.GetBytes("image bytes");
        WriteAttachment(id, ".png", content);
        WriteDocument(DocumentJson(
            "note", 4, new AttachmentFixture(id, ".png",
                Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant(), content.Length)));

        var backup = await Backups().CreateAsync(BackupPolicy.Manual);
        Assert.True(backup.Ok, backup.Error);
        Assert.Single(backup.Record!.Attachments);
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backup.Record.Name, Passphrase, acknowledgeUnrecoverable: true);
        Assert.True(created.Ok, created.Error);
        var exported = await service.ExportContainerAsync(created.Record!.Name, ExportPath());
        Assert.True(exported.Ok, exported.Error);

        // The copy is gone, and a container restore does not bring it back: the
        // container holds the document only (documented exclusion).
        File.Delete(AttachmentPolicy.ResolveStoredPath(_attachmentsPath, id, ".png")!);
        var fromContainer = await service.PrepareRestoreAsync(ExportPath(), Passphrase);
        Assert.True(fromContainer.Ok, fromContainer.Error);
        Assert.False(File.Exists(AttachmentPolicy.ResolveStoredPath(_attachmentsPath, id, ".png")));

        // The plaintext backup still carries the copy, so its own restore path is
        // unchanged and remains the attachment-capable recovery route.
        var fromBackup = await Backups().PrepareRestoreAsync(backup.Record.Name);
        Assert.True(fromBackup.Ok, fromBackup.Error);
        var restoredAttachment = Assert.Single(fromBackup.Attachments);
        Assert.Equal("restored", restoredAttachment.State);
        Assert.True(File.Exists(AttachmentPolicy.ResolveStoredPath(_attachmentsPath, id, ".png")));
    }

    [Fact]
    public async Task APlaintextBackupRestoreIsUnchangedByTheEncryptedWorkflow()
    {
        WriteDocument(DocumentJson("plain"));
        var backup = await Backups().CreateAsync(BackupPolicy.Manual);
        Assert.True(backup.Ok, backup.Error);
        WriteDocument(DocumentJson("changed"));

        var restored = await Backups().PrepareRestoreAsync(backup.Record!.Name);

        Assert.True(restored.Ok, restored.Error);
        Assert.Equal("plain", restored.Data.GetProperty("notes").GetProperty("1404/10/02").GetString());
        Assert.False(string.IsNullOrEmpty(restored.SafetyBackup));
        Assert.True(File.Exists(Path.Combine(_backupsPath, restored.SafetyBackup!)));
    }

    // ------------------------------------------------------------- passphrase

    [Fact]
    public async Task NoFileCarriesThePassphrase()
    {
        var fixture = await CreateContainerAsync();
        var exported = await fixture.Service.ExportContainerAsync(fixture.ContainerName, ExportPath());
        Assert.True(exported.Ok, exported.Error);

        var needle = Encoding.UTF8.GetBytes(Passphrase);
        foreach (var directory in new[] { _root, _exportRoot })
        {
            foreach (var file in Directory.GetFiles(directory, "*", SearchOption.AllDirectories))
            {
                var bytes = File.ReadAllBytes(file);
                Assert.True(
                    bytes.AsSpan().IndexOf(needle) < 0,
                    $"{Path.GetFileName(file)} must not contain the passphrase");
            }
        }

        // The switch file records only the acknowledged choice.  The mode name is
        // the literal "passphrase", so the check is for a stored value, not the
        // word.
        var settings = File.ReadAllText(_settingsPath, Encoding.UTF8);
        Assert.Contains("\"enabled\": true", settings);
        Assert.DoesNotContain("\"passphrase\":", settings, StringComparison.OrdinalIgnoreCase);
        // The sidecar is metadata only.
        var sidecar = File.ReadAllText(
            ContainerPath(fixture.ContainerName) + BackupPolicy.ManifestExtension, Encoding.UTF8);
        Assert.DoesNotContain("\"passphrase\":", sidecar, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(Passphrase, sidecar, StringComparison.Ordinal);
    }

    private string WriteExport(string fileName, byte[] bytes)
    {
        var path = ExportPath(fileName);
        File.WriteAllBytes(path, bytes);
        return path;
    }
}
