using System.Security.Cryptography;

namespace ShavinCalendar.Core;

/// <summary>Metadata of one stored file.  This is what the document keeps (ADR-009).</summary>
public sealed record AttachmentFile(
    string Id,
    string Name,
    string Extension,
    string Mime,
    long SizeBytes,
    string Sha256);

public sealed record AttachmentImportResult(bool Ok, AttachmentFile? File, string? Error);

public enum AttachmentFileState
{
    Ok,
    Missing,
    Changed
}

public sealed record AttachmentFileStatus(string Id, AttachmentFileState State, long? SizeBytes, string? Sha256);

/// <summary>
/// Local, managed attachment store.  A picked file is <em>copied</em> into
/// <c>%LOCALAPPDATA%\ShavinCalendar\attachments</c> under a host-generated name
/// and is verified by SHA-256; the user's original file is opened read-only and
/// is never moved, renamed or rewritten.  Nothing here deletes a stored file on
/// behalf of a record edit: removing an attachment only drops the reference in
/// the document (AC-3), and no remote resource is ever fetched.
/// </summary>
public sealed class AttachmentStore
{
    public const string MissingSource = "missing-source";
    public const string SourceNotAFile = "source-not-a-file";
    public const string EmptyFile = "empty-file";
    public const string TooLarge = "too-large";
    public const string UnsafeType = "unsafe-type";
    public const string CopyFailed = "copy-failed";

    private readonly Func<string> _idFactory;

    /// <param name="root">
    /// Store root; defaults to <see cref="AppPaths.AttachmentsFolder"/>.  Tests
    /// pass a temporary directory.
    /// </param>
    /// <param name="idFactory">
    /// Store id source.  Tests inject a fixed id so a commit failure can be
    /// reproduced deterministically; production always uses a fresh UUID.
    /// </param>
    public AttachmentStore(string? root = null, Func<string>? idFactory = null)
    {
        Root = root ?? AppPaths.AttachmentsFolder;
        _idFactory = idFactory ?? (() => "att_" + Guid.NewGuid().ToString("N"));
    }

    public string Root { get; }

    public void EnsureRoot() => Directory.CreateDirectory(Root);

    /// <summary>
    /// Copies <paramref name="sourcePath"/> into the store.  The copy is staged
    /// in a temporary file next to the target and only moved into place after
    /// the whole file has been written, flushed and measured, so a failed copy
    /// leaves no partial attachment behind.
    /// </summary>
    public async Task<AttachmentImportResult> ImportAsync(string? sourcePath, CancellationToken cancellationToken = default)
    {
        string? temporaryPath = null;
        try
        {
            if (string.IsNullOrWhiteSpace(sourcePath)) return new AttachmentImportResult(false, null, MissingSource);
            if (Directory.Exists(sourcePath)) return new AttachmentImportResult(false, null, SourceNotAFile);
            if (!File.Exists(sourcePath)) return new AttachmentImportResult(false, null, MissingSource);

            var info = new FileInfo(sourcePath);
            if (info.Length == 0) return new AttachmentImportResult(false, null, EmptyFile);
            if (info.Length > AttachmentPolicy.MaxAttachmentBytes)
                return new AttachmentImportResult(false, null, TooLarge);
            if (AttachmentPolicy.IsBlockedExtension(info.Name))
                return new AttachmentImportResult(false, null, UnsafeType);

            EnsureRoot();
            var id = _idFactory();
            var extension = AttachmentPolicy.SanitizeExtension(info.Name);
            var targetPath = AttachmentPolicy.ResolveStoredPath(Root, id, extension);
            if (targetPath is null) return new AttachmentImportResult(false, null, CopyFailed);

            temporaryPath = targetPath + ".tmp";
            var sha256 = await CopyVerifiedAsync(sourcePath, temporaryPath, info.Length, cancellationToken);

            // File.Move without overwrite is the commit point: it fails instead
            // of replacing an existing attachment.
            File.Move(temporaryPath, targetPath);
            temporaryPath = null;

            return new AttachmentImportResult(true, new AttachmentFile(
                id,
                AttachmentPolicy.NormalizeDisplayName(info.Name),
                extension,
                AttachmentPolicy.GuessMime(info.Name),
                info.Length,
                sha256), null);
        }
        catch (OperationCanceledException)
        {
            return new AttachmentImportResult(false, null, "cancelled");
        }
        catch (InvalidDataException error)
        {
            // The file grew past the cap while it was being copied, or the copy
            // did not match the measured size: refuse it instead of storing a
            // truncated attachment.
            return new AttachmentImportResult(false, null, error.Message == TooLarge ? TooLarge : CopyFailed);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or NotSupportedException or ArgumentException)
        {
            // A full disk, a locked source or a denied target all land here: the
            // caller gets a code, the temporary file is removed and the original
            // file has only ever been opened for reading.
            return new AttachmentImportResult(false, null, CopyFailed);
        }
        finally
        {
            if (temporaryPath is not null)
            {
                try { if (File.Exists(temporaryPath)) File.Delete(temporaryPath); } catch { /* best effort */ }
            }
        }
    }

    private static async Task<string> CopyVerifiedAsync(
        string sourcePath, string temporaryPath, long expectedBytes, CancellationToken cancellationToken)
    {
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        long total = 0;
        await using (var source = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true))
        await using (var target = new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, useAsync: true))
        {
            var buffer = new byte[81920];
            int read;
            while ((read = await source.ReadAsync(buffer, cancellationToken)) > 0)
            {
                await target.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
                hash.AppendData(buffer, 0, read);
                total += read;
                if (total > AttachmentPolicy.MaxAttachmentBytes) throw new InvalidDataException(TooLarge);
            }
            await target.FlushAsync(cancellationToken);
        }
        if (total != expectedBytes)
            throw new InvalidDataException("The copied attachment does not match the size of the source file.");
        return Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant();
    }

    /// <summary>
    /// Current state of a stored file.  <c>Missing</c> is a recoverable state:
    /// the document keeps the metadata and the UI offers a re-pick, so a lost
    /// store file never silently removes the reference (AC-4).
    /// </summary>
    public async Task<AttachmentFileStatus> InspectAsync(
        string? id, string? extension, long? expectedSize = null, string? expectedSha256 = null,
        CancellationToken cancellationToken = default)
    {
        var path = AttachmentPolicy.ResolveStoredPath(Root, id, extension);
        if (path is null || !File.Exists(path))
            return new AttachmentFileStatus(id ?? string.Empty, AttachmentFileState.Missing, null, null);

        var length = new FileInfo(path).Length;
        if (expectedSize is > 0 && expectedSize.Value != length)
            return new AttachmentFileStatus(id!, AttachmentFileState.Changed, length, null);

        if (!string.IsNullOrWhiteSpace(expectedSha256))
        {
            var actual = await ComputeSha256Async(path, cancellationToken);
            if (!string.Equals(actual, expectedSha256, StringComparison.OrdinalIgnoreCase))
                return new AttachmentFileStatus(id!, AttachmentFileState.Changed, length, actual);
        }

        return new AttachmentFileStatus(id!, AttachmentFileState.Ok, length, null);
    }

    /// <summary>Full path of a stored file, or <c>null</c> when the id is not a store id.</summary>
    public string? ResolveStoredPath(string? id, string? extension) =>
        AttachmentPolicy.ResolveStoredPath(Root, id, extension);

    private static async Task<string> ComputeSha256Async(string path, CancellationToken cancellationToken)
    {
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 81920, useAsync: true);
        var hash = await SHA256.HashDataAsync(stream, cancellationToken);
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    /// <summary>
    /// Removes the stored copies that are both a caller candidate and proven
    /// unreferenced (SHV-05).  Nothing is guessed: an id outside the fixed store
    /// alphabet is ignored, a candidate that still appears in the referenced set
    /// is kept and counted, a staging <c>*.tmp</c> file is never treated as a
    /// committed attachment, and a file the file system refuses to delete is
    /// reported in <see cref="AttachmentPurgeResult.Failed"/> instead of being
    /// silently dropped.  The store has no other delete path.
    /// </summary>
    public AttachmentPurgeResult PurgeUnreferenced(
        IEnumerable<string>? candidateIds,
        IReadOnlySet<string>? referencedIds)
    {
        var candidates = new HashSet<string>(StringComparer.Ordinal);
        if (candidateIds is not null)
        {
            foreach (var id in candidateIds)
            {
                if (AttachmentPolicy.IsValidStoreId(id)) candidates.Add(id);
            }
        }
        if (candidates.Count == 0 || !Directory.Exists(Root))
            return new AttachmentPurgeResult(0, 0, Array.Empty<string>());

        var referenced = referencedIds ?? new HashSet<string>(StringComparer.Ordinal);
        var deleted = 0;
        var retained = 0;
        var failed = new List<string>();
        foreach (var path in Directory.EnumerateFiles(Root))
        {
            var name = Path.GetFileName(path);
            if (name.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase)) continue;
            var dot = name.IndexOf('.');
            var id = dot < 0 ? name : name[..dot];
            if (!candidates.Contains(id)) continue;
            if (referenced.Contains(id))
            {
                retained += 1;
                continue;
            }
            try
            {
                File.Delete(path);
                deleted += 1;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                failed.Add(id);
            }
        }
        return new AttachmentPurgeResult(deleted, retained, failed);
    }
}

/// <summary>Outcome of one unreferenced-file purge.  Ids only, never content.</summary>
public sealed record AttachmentPurgeResult(int Deleted, int Retained, IReadOnlyList<string> Failed);
