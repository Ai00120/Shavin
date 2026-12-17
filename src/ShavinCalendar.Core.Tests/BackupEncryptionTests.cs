using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// P8-05 / SEC-04 (ADR-015): the encrypted backup is optional and off by
/// default, the passphrase is the only key and is never stored, a lost
/// passphrase loses only the containers while the plaintext backup remains the
/// documented recovery path, rotation, a wrong passphrase and a damaged file
/// each have one defined result, and a plaintext export only happens on an
/// explicit, acknowledged request outside the managed folders.
/// </summary>
public sealed class BackupEncryptionTests : IDisposable
{
    private const string Passphrase = "correct horse battery";
    private const string OtherPassphrase = "staple lantern orchard";

    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-enc-" + Guid.NewGuid().ToString("N"));
    private readonly string _dataPath;
    private readonly string _backupsPath;
    private readonly string _settingsPath;
    private readonly string _attachmentsPath;
    // Anywhere outside the managed data folder is a valid export destination.
    private readonly string _exportRoot = Path.Combine(
        Path.GetTempPath(), "shavin-export-" + Guid.NewGuid().ToString("N"));
    private readonly Clock _clock = new(new DateTimeOffset(2026, 12, 17, 9, 30, 0, TimeSpan.Zero));

    public BackupEncryptionTests()
    {
        Directory.CreateDirectory(_root);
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

    private static string DocumentJson(string note = "سلام") => $$"""
        {
          "schemaVersion": 4,
          "preferences": { "uiLocale": "fa" },
          "notes": { "1404/09/26": "{{note}}" },
          "events": [],
          "tasks": [],
          "inbox": [],
          "trades": [],
          "focus": { "targetMinutes": 120, "sessions": [], "active": null }
        }
        """;

    private void WriteDocument(string json) => File.WriteAllText(_dataPath, json, new UTF8Encoding(false));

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

    private async Task<string> CreatePlaintextBackupAsync(string note = "سلام")
    {
        WriteDocument(DocumentJson(note));
        var created = await Backups().CreateAsync(BackupPolicy.Manual);
        Assert.True(created.Ok, created.Error);
        return created.Record!.Name;
    }

    private static string Sha(string path) =>
        Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant();

    private string ContainerPath(string backupName) =>
        Path.Combine(_backupsPath, BackupEncryptionPolicy.ContainerName(backupName));

    private static byte[] Flip(byte[] bytes, int index)
    {
        var copy = bytes.ToArray();
        copy[index] ^= 0xFF;
        return copy;
    }

    private sealed class TruncatingWriter : IBackupFileWriter
    {
        public Task WriteAsync(string path, byte[] content, CancellationToken cancellationToken)
        {
            File.WriteAllBytes(path, content[..(content.Length / 2)]);
            return Task.CompletedTask;
        }
    }

    // -------------------------------------------------------------- settings

    [Fact]
    public void DefaultSettingsAreOffAndAMissingFileIsNotAProblem()
    {
        var settings = Service().ReadSettings();
        Assert.False(settings.Enabled);
        Assert.False(settings.IsEnabled);
        Assert.Null(settings.Problem);
        Assert.Equal(BackupEncryptionPolicy.ModePassphrase, settings.Mode);
    }

    [Fact]
    public async Task EnablingWithoutTheAcknowledgementIsRefusedAndWritesNothing()
    {
        var service = Service();
        var plan = service.PlanEnable(acknowledgeUnrecoverable: false);

        Assert.False(plan.Allowed);
        Assert.Equal(BackupEncryptionErrors.AcknowledgementRequired, plan.Error);
        Assert.Equal(BackupEncryptionPolicy.EnableWarnings, plan.Warnings);

        var settings = await service.EnableAsync(acknowledgeUnrecoverable: false);
        Assert.False(settings.Enabled);
        Assert.False(File.Exists(_settingsPath));
    }

    [Fact]
    public async Task EnablingWritesOnlyTheSwitchAndKeepsThePassphraseOutOfEveryFile()
    {
        var service = Service();
        var settings = await service.EnableAsync(acknowledgeUnrecoverable: true);

        Assert.True(settings.Enabled);
        Assert.True(settings.IsEnabled);
        Assert.NotNull(settings.AcknowledgedAt);

        var text = File.ReadAllText(_settingsPath);
        Assert.Contains("\"enabled\": true", text);
        Assert.DoesNotContain(Passphrase, text);
        Assert.DoesNotContain("\"passphrase\":", text, StringComparison.OrdinalIgnoreCase);
        Assert.False(Directory.Exists(_backupsPath));
    }

    [Fact]
    public void DamagedOrNewerSettingsFallBackToOffWithAProblem()
    {
        File.WriteAllText(_settingsPath, "{ not json");
        Assert.Equal("invalid-settings", Service().ReadSettings().Problem);

        File.WriteAllText(_settingsPath, """{"version":99,"enabled":true}""");
        Assert.Equal("unsupported-version", Service().ReadSettings().Problem);
        Assert.False(Service().ReadSettings().IsEnabled);

        File.WriteAllText(_settingsPath, """{"version":1,"enabled":true,"mode":"dpapi"}""");
        var unknownMode = Service().ReadSettings();
        Assert.Equal("unsupported-mode", unknownMode.Problem);
        Assert.False(unknownMode.IsEnabled);
    }

    // ---------------------------------------------------------------- create

    [Fact]
    public async Task EncryptedBackupIsRefusedWhileTheFeatureIsOff()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var result = await Service().CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        Assert.False(result.Ok);
        Assert.Equal(BackupEncryptionErrors.EncryptionDisabled, result.Error);
        Assert.False(File.Exists(ContainerPath(backupName)));
    }

    [Fact]
    public async Task CreateSealsTheVerifiedBackupAndLeavesItByteForByte()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var before = Sha(Path.Combine(_backupsPath, backupName));
        var documentBefore = Sha(_dataPath);

        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        Assert.True(created.Ok, created.Error);
        Assert.Equal(documentBefore, Sha(_dataPath));
        Assert.True(File.Exists(ContainerPath(backupName)));
        Assert.True(File.Exists(ContainerPath(backupName) + BackupPolicy.ManifestExtension));
        Assert.Equal(before, Sha(Path.Combine(_backupsPath, backupName)));
        Assert.Equal(backupName, created.Record!.SourceName);
        Assert.True(created.Record.Verified);
        Assert.Equal(BackupEncryptionPolicy.MinIterations, created.Record.Iterations);
        Assert.Empty(Directory.GetFiles(_backupsPath, "*" + BackupEncryptionPolicy.StagingSuffix));
    }

    [Fact]
    public async Task CreateRequiresTheAcknowledgementAndAVerifiedSource()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);

        var unacknowledged = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: false);
        Assert.Equal(BackupEncryptionErrors.AcknowledgementRequired, unacknowledged.Error);

        var missing = await service.CreateAsync(
            BackupPolicy.BackupName(_clock.Now, BackupPolicy.Manual, 7), Passphrase, acknowledgeUnrecoverable: true);
        Assert.Equal(BackupEncryptionErrors.SourceNotFound, missing.Error);

        // A backup whose bytes no longer match its sidecar is not a source.
        var path = Path.Combine(_backupsPath, backupName);
        File.WriteAllBytes(path, Flip(File.ReadAllBytes(path), 10));
        var unverified = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);
        Assert.Equal(BackupEncryptionErrors.SourceNotVerified, unverified.Error);
        Assert.False(File.Exists(ContainerPath(backupName)));
    }

    [Fact]
    public async Task CreateRefusesToOverwriteAnExistingContainer()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        Assert.True((await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true)).Ok);
        var first = Sha(ContainerPath(backupName));

        var second = await service.CreateAsync(backupName, OtherPassphrase, acknowledgeUnrecoverable: true);

        Assert.Equal(BackupEncryptionErrors.ContainerExists, second.Error);
        Assert.Equal(first, Sha(ContainerPath(backupName)));
    }

    [Fact]
    public async Task AFailedWriteLeavesNoContainerBehind()
    {
        var backupName = await CreatePlaintextBackupAsync();
        await Service().EnableAsync(acknowledgeUnrecoverable: true);
        var service = Service(new TruncatingWriter());

        var result = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        Assert.Equal(BackupEncryptionErrors.WriteVerifyFailed, result.Error);
        Assert.False(File.Exists(ContainerPath(backupName)));
        Assert.Empty(Directory.GetFiles(_backupsPath, "*" + BackupEncryptionPolicy.StagingSuffix));
    }

    // ------------------------------------------------------------- container

    [Fact]
    public async Task TheContainerCarriesNoPassphraseNoUserAndNoMachineIdentity()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        var container = File.ReadAllBytes(ContainerPath(backupName));
        var sidecar = File.ReadAllText(ContainerPath(backupName) + BackupPolicy.ManifestExtension);

        foreach (var secret in new[] { Passphrase, "سلام", Environment.MachineName, Environment.UserName })
        {
            Assert.DoesNotContain(secret, Encoding.UTF8.GetString(container), StringComparison.Ordinal);
            Assert.DoesNotContain(secret, sidecar, StringComparison.Ordinal);
        }
        Assert.DoesNotContain(_root, sidecar, StringComparison.Ordinal);
        // The mode is named "passphrase"; the secret itself is a field nowhere.
        Assert.DoesNotContain("\"passphrase\":", sidecar, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"key\":", sidecar, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"salt\":", sidecar, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void TheHeaderRecordsTheProductionWorkFactorAndTheDeclaredCipher()
    {
        var container = EncryptedBackupContainer.Seal(
            Encoding.UTF8.GetBytes(DocumentJson()), Passphrase);

        Assert.Equal(BackupEncryptionPolicy.DefaultIterations, EncryptedBackupContainer.ReadIterations(container));
        Assert.Equal(BackupEncryptionPolicy.KdfPbkdf2Sha256, container[9]);
        Assert.Equal(BackupEncryptionPolicy.CipherAes256Gcm, container[10]);
        Assert.Equal(BackupEncryptionPolicy.FormatVersion, container[8]);

        var opened = EncryptedBackupContainer.Open(container, Passphrase);
        Assert.True(opened.Ok);
        Assert.Equal(Encoding.UTF8.GetBytes(DocumentJson()), opened.Plaintext);
    }

    [Fact]
    public void AWrongPassphraseIsReportedAndReturnsNoPlaintext()
    {
        var container = EncryptedBackupContainer.Seal(Encoding.UTF8.GetBytes(DocumentJson()), Passphrase);

        var opened = EncryptedBackupContainer.Open(container, OtherPassphrase);

        Assert.False(opened.Ok);
        Assert.Equal(BackupEncryptionErrors.WrongPassphraseOrCorrupt, opened.Error);
        Assert.Null(opened.Plaintext);
    }

    [Fact]
    public void ADamagedCiphertextIsReportedAsDamageOnceTheKeyCheckMatches()
    {
        var container = EncryptedBackupContainer.Seal(Encoding.UTF8.GetBytes(DocumentJson()), Passphrase);

        var opened = EncryptedBackupContainer.Open(Flip(container, container.Length - 1), Passphrase);

        Assert.False(opened.Ok);
        Assert.Equal(BackupEncryptionErrors.DamagedCiphertext, opened.Error);
        Assert.Null(opened.Plaintext);
    }

    [Fact]
    public void AStructuralProblemIsReportedBeforeAnyKeyDerivation()
    {
        var container = EncryptedBackupContainer.Seal(Encoding.UTF8.GetBytes(DocumentJson()), Passphrase);

        Assert.Equal(BackupEncryptionErrors.Truncated,
            EncryptedBackupContainer.Open(container[..^1], Passphrase).Error);
        Assert.Equal(BackupEncryptionErrors.Truncated,
            EncryptedBackupContainer.Open(container[..16], Passphrase).Error);
        Assert.Equal(BackupEncryptionErrors.DamagedContainer,
            EncryptedBackupContainer.Open(Flip(container, 0), Passphrase).Error);
        Assert.Equal(BackupEncryptionErrors.UnsupportedVersion,
            EncryptedBackupContainer.Open(Flip(container, 8), Passphrase).Error);
        Assert.Equal(BackupEncryptionErrors.UnsupportedKdf,
            EncryptedBackupContainer.Open(Flip(container, 9), Passphrase).Error);
        Assert.Equal(BackupEncryptionErrors.UnsupportedCipher,
            EncryptedBackupContainer.Open(Flip(container, 10), Passphrase).Error);

        // A header edit of the work factor is refused, not silently honoured.
        var slow = container.ToArray();
        slow[12] = 0x7F;
        Assert.Equal(BackupEncryptionErrors.UnsupportedKdfParameters,
            EncryptedBackupContainer.Open(slow, Passphrase).Error);
    }

    [Fact]
    public void AChangedHeaderFailsAuthentication()
    {
        var container = EncryptedBackupContainer.Seal(Encoding.UTF8.GetBytes(DocumentJson()), Passphrase);
        var tampered = container.ToArray();
        tampered[20] ^= 0x01; // inside the salt, still a well-formed header

        var opened = EncryptedBackupContainer.Open(tampered, Passphrase);

        Assert.False(opened.Ok);
        Assert.Equal(BackupEncryptionErrors.WrongPassphraseOrCorrupt, opened.Error);
    }

    [Theory]
    [InlineData("", BackupEncryptionErrors.PassphraseMissing)]
    [InlineData("short", BackupEncryptionErrors.PassphraseTooShort)]
    [InlineData(" twelve chars ", BackupEncryptionErrors.PassphraseEdgeWhitespace)]
    [InlineData("aaaaaaaaaaaa", BackupEncryptionErrors.PassphraseRepeatedCharacter)]
    [InlineData("twelve\tchars!", BackupEncryptionErrors.PassphraseControlCharacter)]
    public void ThePassphraseRuleRejectsThePredictableMistakes(string passphrase, string expected)
    {
        Assert.Equal(expected, BackupEncryptionPolicy.PassphraseProblem(passphrase));
    }

    [Fact]
    public void ThePassphraseRuleAcceptsALongPhraseAndTheMaximumLength()
    {
        Assert.Null(BackupEncryptionPolicy.PassphraseProblem(Passphrase));
        var longest = string.Concat(Enumerable.Repeat("ab", BackupEncryptionPolicy.MaxPassphraseLength / 2));
        Assert.Equal(BackupEncryptionPolicy.MaxPassphraseLength, longest.Length);
        Assert.Null(BackupEncryptionPolicy.PassphraseProblem(longest));
        Assert.Equal(BackupEncryptionErrors.PassphraseTooLong,
            BackupEncryptionPolicy.PassphraseProblem(longest + "ab"));
    }

    // ------------------------------------------------------------------ open

    [Fact]
    public async Task AnOpenReturnsTheDocumentAndAWrongPassphraseTouchesNothing()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);
        var before = Sha(ContainerPath(backupName));

        var opened = await service.OpenAsync(created.Record!.Name, Passphrase);
        Assert.True(opened.Ok, opened.Error);
        Assert.Null(opened.Warning);
        Assert.Equal("سلام", opened.Data.GetProperty("notes").GetProperty("1404/09/26").GetString());

        var wrong = await service.OpenAsync(created.Record.Name, OtherPassphrase);
        Assert.False(wrong.Ok);
        Assert.Equal(BackupEncryptionErrors.WrongPassphraseOrCorrupt, wrong.Error);
        Assert.Null(wrong.Bytes);
        Assert.Equal(before, Sha(ContainerPath(backupName)));
    }

    [Fact]
    public async Task ALostPassphraseLosesOnlyTheContainerAndThePlaintextBackupRestores()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        // The user forgot the passphrase: the container is unreadable, and the
        // documented recovery path is the plaintext backup the feature never
        // deletes.
        var lost = await service.OpenAsync(created.Record!.Name, "a passphrase I forgot");
        Assert.Equal(BackupEncryptionErrors.WrongPassphraseOrCorrupt, lost.Error);
        Assert.True(File.Exists(Path.Combine(_backupsPath, backupName)));

        var restored = await Backups().PrepareRestoreAsync(backupName);
        Assert.True(restored.Ok, restored.Error);
        Assert.Equal("سلام", restored.Data.GetProperty("notes").GetProperty("1404/09/26").GetString());
    }

    [Fact]
    public async Task AContainerCopiedToAnotherFolderStillOpensWithItsPassphrase()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        // Portability: a copy of the file, opened by another service instance
        // over another folder, needs nothing but the passphrase.
        var otherRoot = Path.Combine(_root, "other-machine");
        var otherBackups = Path.Combine(otherRoot, "Backups");
        Directory.CreateDirectory(otherBackups);
        File.Copy(ContainerPath(backupName), Path.Combine(otherBackups, created.Record!.Name));

        var elsewhere = new BackupEncryptionService(
            backupsFolder: otherBackups,
            settingsPath: Path.Combine(otherRoot, "backup-encryption.json"),
            backups: new BackupService(backupsFolder: otherBackups, dataPath: Path.Combine(otherRoot, "d.json")),
            clock: _clock.Read,
            iterations: BackupEncryptionPolicy.MinIterations);

        var opened = await elsewhere.OpenAsync(created.Record.Name, Passphrase);
        Assert.True(opened.Ok, opened.Error);
        Assert.Equal("سلام", opened.Data.GetProperty("notes").GetProperty("1404/09/26").GetString());
        // The sidecar did not travel with it, which is reported, not fatal.
        Assert.Equal(BackupEncryptionWarnings.SidecarMismatch, opened.Warning);
    }

    // ---------------------------------------------------------------- rotate

    [Fact]
    public async Task RotationReKeysTheContainerAndTheOldPassphraseStopsWorking()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        var rotated = await service.RotateAsync(created.Record!.Name, Passphrase, OtherPassphrase);

        Assert.True(rotated.Ok, rotated.Error);
        Assert.NotNull(rotated.Record!.RotatedAt);
        Assert.False((await service.OpenAsync(created.Record.Name, Passphrase)).Ok);
        var reopened = await service.OpenAsync(created.Record.Name, OtherPassphrase);
        Assert.True(reopened.Ok, reopened.Error);
        Assert.Equal("سلام", reopened.Data.GetProperty("notes").GetProperty("1404/09/26").GetString());
        Assert.Empty(Directory.GetFiles(_backupsPath, "*" + BackupEncryptionPolicy.RotatingSuffix));
    }

    [Fact]
    public async Task RotationWithAWrongOldPassphraseLeavesTheContainerByteForByte()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);
        var before = Sha(ContainerPath(backupName));

        var rotated = await service.RotateAsync(created.Record!.Name, "the wrong old phrase", OtherPassphrase);

        Assert.Equal(BackupEncryptionErrors.WrongPassphraseOrCorrupt, rotated.Error);
        Assert.Equal(before, Sha(ContainerPath(backupName)));
        Assert.True((await service.OpenAsync(created.Record.Name, Passphrase)).Ok);
    }

    [Fact]
    public async Task RotationWithAnInvalidNewPassphraseTouchesNothing()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);
        var before = Sha(ContainerPath(backupName));

        var rotated = await service.RotateAsync(created.Record!.Name, Passphrase, "short");

        Assert.Equal(BackupEncryptionErrors.PassphraseTooShort, rotated.Error);
        Assert.Equal(before, Sha(ContainerPath(backupName)));
        Assert.True((await service.OpenAsync(created.Record.Name, Passphrase)).Ok);
    }

    // ---------------------------------------------------------------- export

    [Fact]
    public async Task PlaintextExportRequiresItsOwnAcknowledgement()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);
        var target = Path.Combine(_exportRoot, "calendar.json");
        Directory.CreateDirectory(_exportRoot);

        var refused = await service.ExportPlaintextAsync(
            created.Record!.Name, Passphrase, target, acknowledgePlaintextExport: false);

        Assert.Equal(BackupEncryptionErrors.PlaintextExportNotAcknowledged, refused.Error);
        Assert.False(File.Exists(target));
    }

    [Fact]
    public async Task PlaintextExportRefusesTheManagedFoldersAndAnExistingFile()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        var insideBackups = await service.ExportPlaintextAsync(
            created.Record!.Name, Passphrase, Path.Combine(_backupsPath, "plain.json"), true);
        Assert.Equal(BackupEncryptionErrors.ExportTargetUnsafe, insideBackups.Error);

        var insideDataFolder = await service.ExportPlaintextAsync(
            created.Record!.Name, Passphrase, Path.Combine(_root, "plain.json"), true);
        Assert.Equal(BackupEncryptionErrors.ExportTargetUnsafe, insideDataFolder.Error);

        var relative = await service.ExportPlaintextAsync(created.Record.Name, Passphrase, "plain.json", true);
        Assert.Equal(BackupEncryptionErrors.ExportTargetInvalid, relative.Error);

        Directory.CreateDirectory(_exportRoot);
        var existing = Path.Combine(_exportRoot, "existing.json");
        File.WriteAllText(existing, "keep me");
        var overwrite = await service.ExportPlaintextAsync(created.Record.Name, Passphrase, existing, true);
        Assert.Equal(BackupEncryptionErrors.ExportTargetExists, overwrite.Error);
        Assert.Equal("keep me", File.ReadAllText(existing));
    }

    [Fact]
    public async Task PlaintextExportWritesTheExactDocumentAndAWrongPassphraseWritesNothing()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);
        var target = Path.Combine(_exportRoot, "calendar.json");
        Directory.CreateDirectory(_exportRoot);

        var wrong = await service.ExportPlaintextAsync(created.Record!.Name, OtherPassphrase, target, true);
        Assert.Equal(BackupEncryptionErrors.WrongPassphraseOrCorrupt, wrong.Error);
        Assert.False(File.Exists(target));

        var exported = await service.ExportPlaintextAsync(created.Record.Name, Passphrase, target, true);
        Assert.True(exported.Ok, exported.Error);
        Assert.Equal(
            Sha(Path.Combine(_backupsPath, backupName)),
            Sha(target));
        Assert.Equal("سلام", JsonDocument.Parse(File.ReadAllText(target))
            .RootElement.GetProperty("notes").GetProperty("1404/09/26").GetString());
    }

    // -------------------------------------------------------------- inventory

    [Fact]
    public async Task InventoryReportsVerifiedCorruptAndIncompleteEntries()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        var verified = Assert.Single(service.Inspect().Entries);
        Assert.Equal("verified", verified.State);
        Assert.Equal(backupName, verified.SourceName);

        File.WriteAllBytes(ContainerPath(backupName), Flip(File.ReadAllBytes(ContainerPath(backupName)), 40));
        Assert.Equal("corrupt", Assert.Single(service.Inspect().Entries).State);

        // A leftover staging file is reported, never mistaken for a container.
        File.WriteAllText(Path.Combine(_backupsPath, created.Record!.Name + BackupEncryptionPolicy.StagingSuffix), "x");
        var entries = service.Inspect().Entries;
        Assert.Contains(entries, entry => entry.State == "incomplete");
        Assert.Contains(entries, entry => entry.Name == created.Record.Name);
    }

    [Fact]
    public async Task DisablingKeepsTheContainersAndReEnablingKeepsWorking()
    {
        var backupName = await CreatePlaintextBackupAsync();
        var service = Service();
        await service.EnableAsync(acknowledgeUnrecoverable: true);
        var created = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);

        var disabled = await service.DisableAsync();
        Assert.False(disabled.Enabled);
        Assert.True(File.Exists(ContainerPath(backupName)));
        Assert.True((await service.OpenAsync(created.Record!.Name, Passphrase)).Ok);

        // Off is off: a new container is refused even though an old one opens.
        var refused = await service.CreateAsync(backupName, Passphrase, acknowledgeUnrecoverable: true);
        Assert.Equal(BackupEncryptionErrors.EncryptionDisabled, refused.Error);

        await service.EnableAsync(acknowledgeUnrecoverable: true);
        Assert.True(service.ReadSettings().IsEnabled);
    }
}
