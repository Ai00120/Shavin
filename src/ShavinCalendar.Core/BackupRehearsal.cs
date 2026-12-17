using System.Text;
using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// Automated restore rehearsal (P8-03 / AC-6).  It runs the real backup and
/// restore path against two temporary roots: the fixture is the only source, the
/// restore lands in an isolated destination, and the fixture is hashed before
/// and after to prove the source was never touched.
///
/// This is a fixture rehearsal.  It never opens the live document, so it is not
/// evidence about a real user-data restore.
/// </summary>
public static class BackupRehearsal
{
    public static async Task<BackupRehearsalResult> RunAsync(
        byte[] fixtureDocument,
        IReadOnlyDictionary<string, byte[]>? fixtureAttachments = null,
        Func<DateTimeOffset>? clock = null,
        CancellationToken cancellationToken = default)
    {
        var steps = new List<string>();
        var root = Path.Combine(Path.GetTempPath(), "shavin-rehearsal-" + Guid.NewGuid().ToString("N"));
        var sourceRoot = Path.Combine(root, "source");
        var destinationRoot = Path.Combine(root, "destination");
        try
        {
            if (fixtureDocument.Length == 0)
                return BackupRehearsalResult.Failure("empty-fixture", steps);

            var fixtureHash = BackupService.Sha256Hex(fixtureDocument);
            var sourceDataPath = Path.Combine(sourceRoot, AppPaths.DataFileName);
            var sourceAttachmentsRoot = Path.Combine(sourceRoot, "attachments");
            Directory.CreateDirectory(sourceRoot);
            Directory.CreateDirectory(sourceAttachmentsRoot);
            await File.WriteAllBytesAsync(sourceDataPath, fixtureDocument, cancellationToken);
            steps.Add("fixture-written");

            if (fixtureAttachments is not null)
            {
                foreach (var (id, content) in fixtureAttachments)
                {
                    var extension = Path.GetExtension(id);
                    var storedId = Path.GetFileNameWithoutExtension(id);
                    var path = AttachmentPolicy.ResolveStoredPath(sourceAttachmentsRoot, storedId, extension);
                    if (path is null) return BackupRehearsalResult.Failure("unsafe-fixture-attachment", steps);
                    await File.WriteAllBytesAsync(path, content, cancellationToken);
                }
                steps.Add("fixture-attachments-written");
            }

            var source = new BackupService(
                Path.Combine(sourceRoot, "backups"),
                sourceDataPath,
                new AttachmentStore(sourceAttachmentsRoot),
                clock);

            var created = await source.CreateAsync(BackupPolicy.Rehearsal, cancellationToken);
            if (!created.Ok || created.Record is null || created.Path is null)
                return BackupRehearsalResult.Failure(created.Error ?? "backup-failed", steps);
            steps.Add("backup-created");

            if (!string.Equals(created.Record.Sha256, fixtureHash, StringComparison.OrdinalIgnoreCase))
                return BackupRehearsalResult.Failure("backup-hash-differs", steps);
            var verification = await source.VerifyAsync(created.Record, cancellationToken);
            if (!verification.Ok)
                return BackupRehearsalResult.Failure(verification.Error ?? "backup-unverified", steps);
            steps.Add("backup-verified");

            var restore = await source.PrepareRestoreAsync(created.Record.Name, cancellationToken);
            if (!restore.Ok) return BackupRehearsalResult.Failure(restore.Error ?? "restore-refused", steps);
            steps.Add("restore-prepared");
            if (restore.SafetyBackup is null)
                return BackupRehearsalResult.Failure("missing-safety-backup", steps);
            var safety = await source.VerifyAsync(restore.SafetyBackup, cancellationToken);
            if (!safety.Ok) return BackupRehearsalResult.Failure("safety-backup-unverified", steps);
            steps.Add("safety-backup-verified");

            // Restore into the isolated destination: the bytes are copied from
            // the verified backup file, exactly as a real restore would.
            var destinationDataPath = Path.Combine(destinationRoot, AppPaths.DataFileName);
            Directory.CreateDirectory(destinationRoot);
            var restoredBytes = await File.ReadAllBytesAsync(created.Path, cancellationToken);
            await File.WriteAllBytesAsync(destinationDataPath, restoredBytes, cancellationToken);
            var restoredHash = BackupService.Sha256Hex(await File.ReadAllBytesAsync(destinationDataPath, cancellationToken));
            if (!string.Equals(restoredHash, fixtureHash, StringComparison.OrdinalIgnoreCase))
                return BackupRehearsalResult.Failure("restored-hash-mismatch", steps);
            if (!JsonElement.DeepEquals(restore.Data, DataShapeValidator.Parse(Encoding.UTF8.GetString(restoredBytes))))
                return BackupRehearsalResult.Failure("restored-content-mismatch", steps);
            steps.Add("restored-content-matches");

            if (created.Record.Attachments.Count > 0)
            {
                var destinationAttachmentsRoot = Path.Combine(destinationRoot, "attachments");
                Directory.CreateDirectory(destinationAttachmentsRoot);
                var results = await source.RestoreAttachmentsAsync(
                    created.Record, new AttachmentStore(destinationAttachmentsRoot), cancellationToken);
                if (results.Any(result => result.State != "restored" && result.State != "present"))
                    return BackupRehearsalResult.Failure("attachment-restore-failed", steps);
                foreach (var attachment in created.Record.Attachments)
                {
                    if (attachment.State != BackupAttachmentState.Ok) continue;
                    var path = AttachmentPolicy.ResolveStoredPath(
                        destinationAttachmentsRoot, attachment.StoredId, attachment.Extension);
                    if (path is null || !File.Exists(path))
                        return BackupRehearsalResult.Failure("attachment-missing-after-restore", steps);
                    var hash = BackupService.Sha256Hex(await File.ReadAllBytesAsync(path, cancellationToken));
                    if (!string.Equals(hash, attachment.Sha256, StringComparison.OrdinalIgnoreCase))
                        return BackupRehearsalResult.Failure("attachment-hash-mismatch", steps);
                }
                steps.Add("attachments-restored");
            }

            var sourceAfter = BackupService.Sha256Hex(await File.ReadAllBytesAsync(sourceDataPath, cancellationToken));
            if (!string.Equals(sourceAfter, fixtureHash, StringComparison.OrdinalIgnoreCase))
                return BackupRehearsalResult.Failure("source-modified", steps);
            steps.Add("source-unchanged");

            if (created.Record.Status != BackupStatus.Complete ||
                !created.Record.Verified ||
                created.Record.FormatVersion != BackupPolicy.FormatVersion ||
                !string.Equals(created.Record.Name, Path.GetFileName(created.Path), StringComparison.Ordinal) ||
                created.Record.SizeBytes != restoredBytes.LongLength)
                return BackupRehearsalResult.Failure("metadata-inconsistent", steps);
            steps.Add("metadata-consistent");

            return new BackupRehearsalResult(true, null, steps);
        }
        catch (OperationCanceledException)
        {
            return BackupRehearsalResult.Failure("cancelled", steps);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException or InvalidDataException)
        {
            return BackupRehearsalResult.Failure("rehearsal-error", steps);
        }
        finally
        {
            try { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); } catch { /* best effort */ }
        }
    }
}
