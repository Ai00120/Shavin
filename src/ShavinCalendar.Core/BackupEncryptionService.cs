using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ShavinCalendar.Core;

/// <summary>
/// The optional, default-off encrypted backup lifecycle (P8-05 / SEC-04,
/// ADR-015).  It is additive: <see cref="BackupService"/> keeps producing the
/// plaintext backups it always produced, and this service only *reads* a
/// verified backup to write a separate <c>.bak.enc</c> container beside it.
/// Nothing here deletes, rewrites or re-encrypts the live document.
///
/// Key lifecycle: the passphrase is the only key.  It is never stored, never
/// logged and never sent anywhere; every container derives its own key from a
/// fresh salt.  Losing the passphrase therefore loses only the containers, and
/// the plaintext backup set (which retention always keeps at least the newest
/// verified copy of) stays the documented recovery path.
/// </summary>
public sealed class BackupEncryptionService
{
    private static readonly JsonSerializerOptions SidecarJson = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Func<DateTimeOffset> _clock;
    private readonly IBackupFileWriter _writer;
    private readonly Func<int, byte[]> _random;
    private readonly BackupService _backups;
    // Test seam: production always uses the policy work factor.  Lowering it in
    // a test only makes the suite fast; the header still records the value, so
    // the format and the bounds stay covered at their real defaults.
    private readonly int _iterations;

    public BackupEncryptionService(
        string? backupsFolder = null,
        string? settingsPath = null,
        BackupService? backups = null,
        Func<DateTimeOffset>? clock = null,
        IBackupFileWriter? writer = null,
        Func<int, byte[]>? random = null,
        int iterations = BackupEncryptionPolicy.DefaultIterations)
    {
        BackupsFolder = backupsFolder ?? AppPaths.BackupsFolder;
        SettingsPath = settingsPath ?? AppPaths.BackupEncryptionSettingsPath;
        _backups = backups ?? new BackupService(backupsFolder: BackupsFolder);
        _clock = clock ?? (() => DateTimeOffset.Now);
        _writer = writer ?? new DefaultBackupFileWriter();
        _random = random ?? RandomNumberGenerator.GetBytes;
        _iterations = iterations;
    }

    public string BackupsFolder { get; }
    public string SettingsPath { get; }
    public bool IsBusy => _gate.CurrentCount == 0;

    /// <summary>The folder the document and its managed folders live in; a plaintext export may never land inside it.</summary>
    private string DataFolder => Path.GetDirectoryName(Path.TrimEndingDirectorySeparator(BackupsFolder)) ?? BackupsFolder;

    // --------------------------------------------------------------- settings

    /// <summary>
    /// Reads the switch.  A missing file means "off"; an unreadable, damaged or
    /// newer file also means "off" with a reported problem, so a broken
    /// preference can never enable encryption or block startup.
    /// </summary>
    public BackupEncryptionSettings ReadSettings()
    {
        try
        {
            if (!File.Exists(SettingsPath)) return BackupEncryptionSettings.Disabled;
            using var document = JsonDocument.Parse(File.ReadAllText(SettingsPath));
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return BackupEncryptionSettings.Disabled with { Problem = "invalid-settings" };
            if (root.TryGetProperty("version", out var version) &&
                (version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out var number) ||
                 number != BackupEncryptionPolicy.SettingsVersion))
                return BackupEncryptionSettings.Disabled with { Problem = "unsupported-version" };
            if (root.TryGetProperty("mode", out var mode) &&
                (mode.ValueKind != JsonValueKind.String || mode.GetString() != BackupEncryptionPolicy.ModePassphrase))
                return BackupEncryptionSettings.Disabled with { Problem = "unsupported-mode" };

            var enabled = root.TryGetProperty("enabled", out var flag) && flag.ValueKind == JsonValueKind.True;
            return new BackupEncryptionSettings(
                enabled,
                BackupEncryptionPolicy.ModePassphrase,
                ReadTimestamp(root, "acknowledgedAt"),
                ReadTimestamp(root, "updatedAt"),
                null);
        }
        catch (JsonException) { return BackupEncryptionSettings.Disabled with { Problem = "invalid-settings" }; }
        catch (IOException) { return BackupEncryptionSettings.Disabled with { Problem = "unreadable" }; }
        catch (UnauthorizedAccessException) { return BackupEncryptionSettings.Disabled with { Problem = "unreadable" }; }
    }

    private static DateTimeOffset? ReadTimestamp(JsonElement root, string property) =>
        root.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String &&
        DateTimeOffset.TryParse(
            value.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsed)
            ? parsed
            : null;

    /// <summary>
    /// Enabling is a two-step decision: the caller asks for the plan, shows the
    /// warnings, and only an explicit acknowledgement writes the switch.  The
    /// warnings are returned even when the request is refused so a UI can show
    /// them before the user commits.
    /// </summary>
    public EncryptionEnablePlan PlanEnable(bool acknowledgeUnrecoverable)
    {
        var settings = ReadSettings();
        if (settings.IsEnabled) return new EncryptionEnablePlan(true, BackupEncryptionPolicy.EnableWarnings, null);
        if (!acknowledgeUnrecoverable)
            return EncryptionEnablePlan.Refused(
                BackupEncryptionErrors.AcknowledgementRequired, BackupEncryptionPolicy.EnableWarnings);
        return new EncryptionEnablePlan(true, BackupEncryptionPolicy.EnableWarnings, null);
    }

    /// <summary>
    /// Writes the switch on.  It never deletes a plaintext backup, never creates
    /// a container and never touches the document: it only records the user's
    /// acknowledged choice.
    /// </summary>
    public async Task<BackupEncryptionSettings> EnableAsync(
        bool acknowledgeUnrecoverable, CancellationToken cancellationToken = default)
    {
        if (!PlanEnable(acknowledgeUnrecoverable).Allowed) return ReadSettings();
        var now = _clock();
        var settings = new BackupEncryptionSettings(
            true, BackupEncryptionPolicy.ModePassphrase, now, now, null);
        await WriteSettingsAsync(settings, cancellationToken);
        return settings;
    }

    /// <summary>
    /// Writes the switch off.  Existing containers are kept: turning the feature
    /// off must never destroy a recovery artifact the user may still need.
    /// </summary>
    public async Task<BackupEncryptionSettings> DisableAsync(CancellationToken cancellationToken = default)
    {
        var current = ReadSettings();
        var settings = new BackupEncryptionSettings(
            false, BackupEncryptionPolicy.ModePassphrase, current.AcknowledgedAt, _clock(), null);
        await WriteSettingsAsync(settings, cancellationToken);
        return settings;
    }

    private async Task WriteSettingsAsync(BackupEncryptionSettings settings, CancellationToken cancellationToken)
    {
        var payload = new
        {
            version = BackupEncryptionPolicy.SettingsVersion,
            enabled = settings.Enabled,
            mode = BackupEncryptionPolicy.ModePassphrase,
            acknowledgedAt = settings.AcknowledgedAt,
            updatedAt = settings.UpdatedAt
        };
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload, SidecarJson));
        var directory = Path.GetDirectoryName(SettingsPath);
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
        var temporary = SettingsPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await _writer.WriteAsync(temporary, bytes, cancellationToken);
            File.Move(temporary, SettingsPath, overwrite: true);
        }
        finally
        {
            TryDeleteFile(temporary);
        }
    }

    // ----------------------------------------------------------------- create

    /// <summary>
    /// Seals one verified plaintext backup into a new container.  The source is
    /// only read; a container that cannot be reopened with the passphrase that
    /// just sealed it is never committed, so a broken or mistyped write cannot
    /// become the only copy of anything.
    /// </summary>
    public async Task<EncryptedBackupCreateResult> CreateAsync(
        string backupName,
        string passphrase,
        bool acknowledgeUnrecoverable,
        CancellationToken cancellationToken = default)
    {
        if (!ReadSettings().IsEnabled) return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.EncryptionDisabled);
        if (!acknowledgeUnrecoverable)
            return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.AcknowledgementRequired);
        if (!BackupPolicy.IsSafeBackupName(backupName))
            return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.InvalidBackupName);
        var problem = BackupEncryptionPolicy.PassphraseProblem(passphrase);
        if (problem is not null) return EncryptedBackupCreateResult.Failure(problem);

        if (!await _gate.WaitAsync(0, cancellationToken))
            return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.Busy);
        try
        {
            var containerName = BackupEncryptionPolicy.ContainerName(backupName);
            var finalPath = Path.Combine(BackupsFolder, containerName);
            if (!BackupService.IsInside(BackupsFolder, finalPath))
                return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.InvalidContainerName);
            if (File.Exists(finalPath)) return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.ContainerExists);

            var sourcePath = Path.Combine(BackupsFolder, backupName);
            if (!File.Exists(sourcePath)) return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.SourceNotFound);

            var verification = await _backups.VerifyAsync(backupName, cancellationToken);
            if (!verification.Ok)
                return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.SourceNotVerified);

            byte[] source;
            try
            {
                if (new FileInfo(sourcePath).Length > BackupEncryptionPolicy.MaxPlaintextBytes)
                    return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.TooLarge);
                source = await File.ReadAllBytesAsync(sourcePath, cancellationToken);
                DataShapeValidator.Parse(Encoding.UTF8.GetString(source));
            }
            catch (OperationCanceledException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.Cancelled); }
            catch (UnauthorizedAccessException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.AccessDenied); }
            catch (IOException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.IoError); }
            catch (JsonException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.InvalidDocument); }
            catch (InvalidDataException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.InvalidDocument); }

            var createdAt = _clock();
            var stagedPath = finalPath + BackupEncryptionPolicy.StagingSuffix;
            var committed = false;
            try
            {
                Directory.CreateDirectory(BackupsFolder);
                TryDeleteFile(stagedPath);
                var container = EncryptedBackupContainer.Seal(source, passphrase, _iterations, _random);
                await _writer.WriteAsync(stagedPath, container, cancellationToken);

                // Independent verification: the bytes are read back from the file
                // and reopened with the same passphrase before anything is
                // committed, so a truncating writer or a wrong passphrase cannot
                // leave a container that is the only copy of a backup.
                var staged = await File.ReadAllBytesAsync(stagedPath, cancellationToken);
                var reopened = EncryptedBackupContainer.Open(staged, passphrase);
                if (!reopened.Ok || reopened.Plaintext is null || !reopened.Plaintext.AsSpan().SequenceEqual(source))
                    throw new EncryptionIntegrityException(BackupEncryptionErrors.WriteVerifyFailed);

                var record = new EncryptedBackupRecord
                {
                    Name = containerName,
                    SourceName = backupName,
                    SourceSha256 = BackupService.Sha256Hex(source),
                    CreatedAt = createdAt,
                    SizeBytes = staged.LongLength,
                    Sha256 = BackupService.Sha256Hex(staged),
                    Verified = true,
                    Iterations = EncryptedBackupContainer.ReadIterations(staged) ?? BackupEncryptionPolicy.DefaultIterations
                };
                await WriteSidecarAsync(finalPath, record, cancellationToken);

                File.Move(stagedPath, finalPath);
                committed = true;
                return new EncryptedBackupCreateResult(true, record, finalPath, null);
            }
            catch (OperationCanceledException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.Cancelled); }
            catch (EncryptionIntegrityException error) { return EncryptedBackupCreateResult.Failure(error.Code); }
            catch (UnauthorizedAccessException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.AccessDenied); }
            catch (IOException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.IoError); }
            finally
            {
                if (!committed)
                {
                    TryDeleteFile(stagedPath);
                    // A sidecar written before the commit point describes a
                    // container that does not exist; it must not survive.
                    TryDeleteFile(finalPath + BackupPolicy.ManifestExtension);
                }
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    // ------------------------------------------------------------------- open

    /// <summary>
    /// Opens a container and validates that its payload is still a calendar
    /// document.  Nothing is written, no partial plaintext is ever returned, and
    /// a stale metadata sidecar is a warning instead of a refusal: the container
    /// authenticates itself with GCM.
    /// </summary>
    public async Task<EncryptedBackupOpenResult> OpenAsync(
        string containerName, string passphrase, CancellationToken cancellationToken = default)
    {
        if (!BackupEncryptionPolicy.IsSafeContainerName(containerName))
            return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.InvalidContainerName);

        byte[] container;
        try
        {
            var path = Path.Combine(BackupsFolder, containerName);
            if (!BackupService.IsInside(BackupsFolder, path))
                return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.InvalidContainerName);
            if (!File.Exists(path)) return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.ContainerNotFound);
            if (new FileInfo(path).Length > BackupEncryptionPolicy.MaxContainerBytes)
                return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.TooLarge);
            container = await File.ReadAllBytesAsync(path, cancellationToken);
        }
        catch (OperationCanceledException) { return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.Cancelled); }
        catch (UnauthorizedAccessException) { return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.AccessDenied); }
        catch (IOException) { return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.IoError); }

        var opened = EncryptedBackupContainer.Open(container, passphrase);
        if (!opened.Ok || opened.Plaintext is null) return EncryptedBackupOpenResult.Failure(opened.Error!);

        var record = ReadSidecar(containerName);
        var warning = record is null
            ? BackupEncryptionWarnings.SidecarMismatch
            : string.Equals(record.Sha256, BackupService.Sha256Hex(container), StringComparison.OrdinalIgnoreCase)
                ? null
                : BackupEncryptionWarnings.SidecarMismatch;

        try
        {
            var data = DataShapeValidator.Parse(Encoding.UTF8.GetString(opened.Plaintext));
            return new EncryptedBackupOpenResult(true, null, opened.Plaintext, data, record, warning);
        }
        catch (JsonException) { return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.InvalidDocument); }
        catch (InvalidDataException) { return EncryptedBackupOpenResult.Failure(BackupEncryptionErrors.InvalidDocument); }
    }

    // ----------------------------------------------------------------- rotate

    /// <summary>
    /// Re-keys one container: decrypt with the old passphrase, seal with the new
    /// one, verify the staged result, then replace the file.  A wrong old
    /// passphrase, an invalid new passphrase or a failed verification leaves the
    /// original file and sidecar byte-for-byte unchanged.
    /// </summary>
    public async Task<EncryptedBackupCreateResult> RotateAsync(
        string containerName,
        string oldPassphrase,
        string newPassphrase,
        CancellationToken cancellationToken = default)
    {
        if (!BackupEncryptionPolicy.IsSafeContainerName(containerName))
            return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.InvalidContainerName);
        var problem = BackupEncryptionPolicy.PassphraseProblem(newPassphrase);
        if (problem is not null) return EncryptedBackupCreateResult.Failure(problem);

        if (!await _gate.WaitAsync(0, cancellationToken))
            return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.Busy);
        try
        {
            var opened = await OpenAsync(containerName, oldPassphrase, cancellationToken);
            if (!opened.Ok || opened.Bytes is null) return EncryptedBackupCreateResult.Failure(opened.Error!);

            var finalPath = Path.Combine(BackupsFolder, containerName);
            var stagedPath = finalPath + BackupEncryptionPolicy.RotatingSuffix;
            var committed = false;
            try
            {
                var sealedBytes = EncryptedBackupContainer.Seal(opened.Bytes, newPassphrase, _iterations, _random);
                await _writer.WriteAsync(stagedPath, sealedBytes, cancellationToken);
                var staged = await File.ReadAllBytesAsync(stagedPath, cancellationToken);
                var reopened = EncryptedBackupContainer.Open(staged, newPassphrase);
                if (!reopened.Ok || reopened.Plaintext is null || !reopened.Plaintext.AsSpan().SequenceEqual(opened.Bytes))
                    throw new EncryptionIntegrityException(BackupEncryptionErrors.WriteVerifyFailed);

                var previous = opened.Record;
                var record = new EncryptedBackupRecord
                {
                    Name = containerName,
                    SourceName = previous?.SourceName ?? SourceNameOf(containerName),
                    SourceSha256 = previous?.SourceSha256 ?? string.Empty,
                    CreatedAt = previous?.CreatedAt ?? _clock(),
                    RotatedAt = _clock(),
                    SizeBytes = staged.LongLength,
                    Sha256 = BackupService.Sha256Hex(staged),
                    Verified = true,
                    Iterations = EncryptedBackupContainer.ReadIterations(staged) ?? BackupEncryptionPolicy.DefaultIterations
                };

                File.Move(stagedPath, finalPath, overwrite: true);
                committed = true;
                await WriteSidecarAsync(finalPath, record, cancellationToken);
                return new EncryptedBackupCreateResult(true, record, finalPath, null);
            }
            catch (OperationCanceledException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.Cancelled); }
            catch (EncryptionIntegrityException error) { return EncryptedBackupCreateResult.Failure(error.Code); }
            catch (UnauthorizedAccessException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.AccessDenied); }
            catch (IOException) { return EncryptedBackupCreateResult.Failure(BackupEncryptionErrors.IoError); }
            finally
            {
                if (!committed) TryDeleteFile(stagedPath);
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    private static string SourceNameOf(string containerName) =>
        containerName.EndsWith(BackupEncryptionPolicy.ContainerExtension, StringComparison.Ordinal)
            ? containerName[..^BackupEncryptionPolicy.ContainerExtension.Length]
            : containerName;

    // --------------------------------------------------------------- export

    /// <summary>
    /// Writes the decrypted document to a path the user chose.  This is the only
    /// path that produces plaintext, so it requires its own acknowledgement, a
    /// destination outside the managed data folder, a destination that does not
    /// exist yet, and a payload that still validates as a document.
    /// </summary>
    public async Task<PlaintextExportResult> ExportPlaintextAsync(
        string containerName,
        string passphrase,
        string targetPath,
        bool acknowledgePlaintextExport,
        CancellationToken cancellationToken = default)
    {
        if (!acknowledgePlaintextExport)
            return PlaintextExportResult.Failure(BackupEncryptionErrors.PlaintextExportNotAcknowledged);
        if (string.IsNullOrWhiteSpace(targetPath) || !Path.IsPathFullyQualified(targetPath))
            return PlaintextExportResult.Failure(BackupEncryptionErrors.ExportTargetInvalid);
        string target;
        try
        {
            target = Path.GetFullPath(targetPath);
        }
        catch (Exception error) when (error is ArgumentException or NotSupportedException or PathTooLongException)
        {
            return PlaintextExportResult.Failure(BackupEncryptionErrors.ExportTargetInvalid);
        }
        if (BackupService.IsInside(DataFolder, target) || BackupService.IsInside(BackupsFolder, target))
            return PlaintextExportResult.Failure(BackupEncryptionErrors.ExportTargetUnsafe);
        if (File.Exists(target) || Directory.Exists(target))
            return PlaintextExportResult.Failure(BackupEncryptionErrors.ExportTargetExists);

        if (!await _gate.WaitAsync(0, cancellationToken))
            return PlaintextExportResult.Failure(BackupEncryptionErrors.Busy);
        try
        {
            var opened = await OpenAsync(containerName, passphrase, cancellationToken);
            if (!opened.Ok || opened.Bytes is null) return PlaintextExportResult.Failure(opened.Error!);

            try
            {
                await _writer.WriteAsync(target, opened.Bytes, cancellationToken);
                var written = await File.ReadAllBytesAsync(target, cancellationToken);
                if (written.LongLength != opened.Bytes.LongLength ||
                    !string.Equals(BackupService.Sha256Hex(written), BackupService.Sha256Hex(opened.Bytes),
                        StringComparison.OrdinalIgnoreCase))
                {
                    TryDeleteFile(target);
                    return PlaintextExportResult.Failure(BackupEncryptionErrors.WriteVerifyFailed);
                }
                return new PlaintextExportResult(true, null, target, written.LongLength);
            }
            catch (OperationCanceledException) { TryDeleteFile(target); return PlaintextExportResult.Failure(BackupEncryptionErrors.Cancelled); }
            catch (UnauthorizedAccessException) { return PlaintextExportResult.Failure(BackupEncryptionErrors.AccessDenied); }
            catch (IOException) { return PlaintextExportResult.Failure(BackupEncryptionErrors.IoError); }
            finally
            {
                CryptographicOperations.ZeroMemory(opened.Bytes);
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    // ------------------------------------------------------- container export

    /// <summary>
    /// Copies one managed container to a path the user chose.  Every byte is
    /// ciphertext: nothing is decrypted, no key is derived, and the managed
    /// container stays beside the plaintext backups.  The destination must be
    /// absolute, outside the managed data and backup folders, and must not exist
    /// yet, so an export never overwrites a file the user already has.  The
    /// written copy is read back and compared with SHA-256 before it is
    /// reported, and a partial file is removed on any failure.
    /// </summary>
    public async Task<ContainerExportResult> ExportContainerAsync(
        string containerName, string targetPath, CancellationToken cancellationToken = default)
    {
        if (!BackupEncryptionPolicy.IsSafeContainerName(containerName))
            return ContainerExportResult.Failure(BackupEncryptionErrors.InvalidContainerName);
        if (string.IsNullOrWhiteSpace(targetPath) || !Path.IsPathFullyQualified(targetPath))
            return ContainerExportResult.Failure(BackupEncryptionErrors.ExportTargetInvalid);
        string target;
        try
        {
            target = Path.GetFullPath(targetPath);
        }
        catch (Exception error) when (error is ArgumentException or NotSupportedException or PathTooLongException)
        {
            return ContainerExportResult.Failure(BackupEncryptionErrors.ExportTargetInvalid);
        }
        if (BackupService.IsInside(DataFolder, target) || BackupService.IsInside(BackupsFolder, target))
            return ContainerExportResult.Failure(BackupEncryptionErrors.ExportTargetUnsafe);
        if (File.Exists(target) || Directory.Exists(target))
            return ContainerExportResult.Failure(BackupEncryptionErrors.ExportTargetExists);

        if (!await _gate.WaitAsync(0, cancellationToken))
            return ContainerExportResult.Failure(BackupEncryptionErrors.Busy);
        try
        {
            var sourcePath = Path.Combine(BackupsFolder, containerName);
            if (!BackupService.IsInside(BackupsFolder, sourcePath))
                return ContainerExportResult.Failure(BackupEncryptionErrors.InvalidContainerName);
            if (!File.Exists(sourcePath))
                return ContainerExportResult.Failure(BackupEncryptionErrors.ContainerNotFound);

            byte[] container;
            try
            {
                if (new FileInfo(sourcePath).Length > BackupEncryptionPolicy.MaxContainerBytes)
                    return ContainerExportResult.Failure(BackupEncryptionErrors.TooLarge);
                container = await File.ReadAllBytesAsync(sourcePath, cancellationToken);
            }
            catch (OperationCanceledException) { return ContainerExportResult.Failure(BackupEncryptionErrors.Cancelled); }
            catch (UnauthorizedAccessException) { return ContainerExportResult.Failure(BackupEncryptionErrors.AccessDenied); }
            catch (IOException) { return ContainerExportResult.Failure(BackupEncryptionErrors.IoError); }

            // A copy of a file that is not a container would be a trap: the user
            // would keep it as a backup that can never be opened.
            if (EncryptedBackupContainer.ReadIterations(container) is null)
                return ContainerExportResult.Failure(BackupEncryptionErrors.DamagedContainer);

            try
            {
                await _writer.WriteAsync(target, container, cancellationToken);
                var written = await File.ReadAllBytesAsync(target, cancellationToken);
                if (written.LongLength != container.LongLength ||
                    !string.Equals(
                        BackupService.Sha256Hex(written), BackupService.Sha256Hex(container),
                        StringComparison.OrdinalIgnoreCase))
                {
                    TryDeleteFile(target);
                    return ContainerExportResult.Failure(BackupEncryptionErrors.WriteVerifyFailed);
                }
                return new ContainerExportResult(true, null, target, written.LongLength);
            }
            catch (OperationCanceledException) { TryDeleteFile(target); return ContainerExportResult.Failure(BackupEncryptionErrors.Cancelled); }
            catch (UnauthorizedAccessException) { TryDeleteFile(target); return ContainerExportResult.Failure(BackupEncryptionErrors.AccessDenied); }
            catch (IOException) { TryDeleteFile(target); return ContainerExportResult.Failure(BackupEncryptionErrors.IoError); }
        }
        finally
        {
            _gate.Release();
        }
    }

    // ------------------------------------------------------ container restore

    /// <summary>
    /// Authenticates and validates a container file the user chose, then runs the
    /// existing restore procedure: the decrypted document must parse, a newer
    /// schema is refused, and a pre-restore safety backup is created and verified
    /// before any data is returned.  Nothing is written over the live document
    /// here and no decrypted byte is written to disk.  The container holds only
    /// the document, so no attachment copy is restored.
    /// </summary>
    public async Task<EncryptedBackupRestoreResult> PrepareRestoreAsync(
        string containerPath, string passphrase, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(containerPath) || !Path.IsPathFullyQualified(containerPath))
            return EncryptedBackupRestoreResult.Failure(BackupEncryptionErrors.ContainerPathInvalid);
        string path;
        try
        {
            path = Path.GetFullPath(containerPath);
        }
        catch (Exception error) when (error is ArgumentException or NotSupportedException or PathTooLongException)
        {
            return EncryptedBackupRestoreResult.Failure(BackupEncryptionErrors.ContainerPathInvalid);
        }

        byte[] container;
        try
        {
            if (!File.Exists(path)) return EncryptedBackupRestoreResult.Failure(BackupEncryptionErrors.ContainerNotFound);
            if (new FileInfo(path).Length > BackupEncryptionPolicy.MaxContainerBytes)
                return EncryptedBackupRestoreResult.Failure(BackupEncryptionErrors.TooLarge);
            container = await File.ReadAllBytesAsync(path, cancellationToken);
        }
        catch (OperationCanceledException) { return EncryptedBackupRestoreResult.Failure(BackupEncryptionErrors.Cancelled); }
        catch (UnauthorizedAccessException) { return EncryptedBackupRestoreResult.Failure(BackupEncryptionErrors.AccessDenied); }
        catch (IOException) { return EncryptedBackupRestoreResult.Failure(BackupEncryptionErrors.IoError); }

        if (!await _gate.WaitAsync(0, cancellationToken))
            return EncryptedBackupRestoreResult.Failure(BackupEncryptionErrors.Busy);
        try
        {
            var opened = EncryptedBackupContainer.Open(container, passphrase);
            if (!opened.Ok || opened.Plaintext is null)
                return EncryptedBackupRestoreResult.Failure(opened.Error!);
            var plaintext = opened.Plaintext;
            try
            {
                var restore = await _backups.PrepareRestoreFromBytesAsync(plaintext, cancellationToken);
                return restore.Ok
                    ? new EncryptedBackupRestoreResult(true, null, restore.Data, restore.SafetyBackup)
                    : EncryptedBackupRestoreResult.Failure(restore.Error!);
            }
            finally
            {
                CryptographicOperations.ZeroMemory(plaintext);
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    // -------------------------------------------------------------- inventory

    /// <summary>
    /// Lists the containers beside the backups.  A missing sidecar is
    /// <c>unverified</c>, a changed container is <c>corrupt</c>, and a leftover
    /// staging file is <c>incomplete</c>; none of them is ever deleted here.
    /// </summary>
    public EncryptedBackupInventory Inspect()
    {
        var entries = new List<EncryptedBackupInventoryEntry>();
        try
        {
            if (!Directory.Exists(BackupsFolder)) return EncryptedBackupInventory.Empty;
            foreach (var path in Directory.EnumerateFiles(BackupsFolder))
            {
                var name = Path.GetFileName(path);
                if (name.EndsWith(BackupEncryptionPolicy.StagingSuffix, StringComparison.Ordinal) ||
                    name.EndsWith(BackupEncryptionPolicy.RotatingSuffix, StringComparison.Ordinal))
                {
                    entries.Add(new EncryptedBackupInventoryEntry(
                        name, SourceNameOf(name), SafeModified(path), SafeLength(path),
                        "incomplete", "interrupted-write"));
                    continue;
                }
                if (!BackupEncryptionPolicy.IsSafeContainerName(name)) continue;
                entries.Add(InspectContainer(path, name));
            }
        }
        catch (UnauthorizedAccessException) { return new EncryptedBackupInventory(entries, "inventory-unreadable"); }
        catch (IOException) { return new EncryptedBackupInventory(entries, "inventory-unreadable"); }

        return new EncryptedBackupInventory(
            entries.OrderByDescending(entry => entry.CreatedAt).ThenBy(entry => entry.Name, StringComparer.Ordinal).ToList(),
            null);
    }

    private EncryptedBackupInventoryEntry InspectContainer(string path, string name)
    {
        var record = ReadSidecar(name);
        var size = SafeLength(path);
        var created = record?.CreatedAt ?? SafeModified(path);
        if (record is null)
            return new EncryptedBackupInventoryEntry(name, SourceNameOf(name), created, size, "unverified", "missing-sidecar");
        try
        {
            var bytes = File.ReadAllBytes(path);
            if (EncryptedBackupContainer.ReadIterations(bytes) is null)
                return new EncryptedBackupInventoryEntry(name, record.SourceName, created, bytes.LongLength, "corrupt", "damaged-container");
            if (!string.Equals(BackupService.Sha256Hex(bytes), record.Sha256, StringComparison.OrdinalIgnoreCase))
                return new EncryptedBackupInventoryEntry(name, record.SourceName, created, bytes.LongLength, "corrupt", "hash-mismatch");
            return new EncryptedBackupInventoryEntry(name, record.SourceName, created, bytes.LongLength, "verified", null);
        }
        catch (UnauthorizedAccessException)
        {
            return new EncryptedBackupInventoryEntry(name, record.SourceName, created, size, "corrupt", "access-denied");
        }
        catch (IOException)
        {
            return new EncryptedBackupInventoryEntry(name, record.SourceName, created, size, "corrupt", "unreadable");
        }
    }

    // ---------------------------------------------------------------- sidecar

    private async Task WriteSidecarAsync(string containerPath, EncryptedBackupRecord record, CancellationToken cancellationToken)
    {
        var sidecarPath = containerPath + BackupPolicy.ManifestExtension;
        var temporary = sidecarPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await _writer.WriteAsync(temporary, Encoding.UTF8.GetBytes(JsonSerializer.Serialize(record, SidecarJson)), cancellationToken);
            File.Move(temporary, sidecarPath, overwrite: true);
        }
        finally
        {
            TryDeleteFile(temporary);
        }
    }

    private EncryptedBackupRecord? ReadSidecar(string containerName)
    {
        try
        {
            var path = Path.Combine(BackupsFolder, containerName + BackupPolicy.ManifestExtension);
            if (!File.Exists(path)) return null;
            var record = JsonSerializer.Deserialize<EncryptedBackupRecord>(File.ReadAllText(path), SidecarJson);
            return record is null || record.Name != containerName ? null : record;
        }
        catch (JsonException) { return null; }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    private static DateTimeOffset SafeModified(string path)
    {
        try { return File.GetLastWriteTimeUtc(path); }
        catch (IOException) { return default; }
        catch (UnauthorizedAccessException) { return default; }
    }

    private static long SafeLength(string path)
    {
        try { return new FileInfo(path).Length; }
        catch (IOException) { return 0; }
        catch (UnauthorizedAccessException) { return 0; }
    }

    private sealed class EncryptionIntegrityException(string code) : Exception(code)
    {
        public string Code { get; } = code;
    }

    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch (IOException) { /* reported by the next inventory */ }
        catch (UnauthorizedAccessException) { /* reported by the next inventory */ }
    }
}
