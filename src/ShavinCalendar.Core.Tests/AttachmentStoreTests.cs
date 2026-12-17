using System.Security.Cryptography;
using System.Text;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// The attachment store is the only component that touches user files, so these
/// tests pin the four acceptance criteria of P4-06: the original is untouched,
/// a crafted name or id cannot escape the store, nothing is deleted on behalf of
/// a reference, and a missing or changed copy is reported instead of guessed.
/// </summary>
public sealed class AttachmentStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-attach-" + Guid.NewGuid().ToString("N"));
    private readonly string _sourceDir;
    private readonly string _storeDir;
    private readonly AttachmentStore _store;

    public AttachmentStoreTests()
    {
        Directory.CreateDirectory(_root);
        _sourceDir = Path.Combine(_root, "user-files");
        _storeDir = Path.Combine(_root, "attachments");
        Directory.CreateDirectory(_sourceDir);
        _store = new AttachmentStore(_storeDir);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_storeDir))
                File.SetUnixFileMode(_storeDir, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
        catch { }
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    private string WriteSource(string name, string content)
    {
        var path = Path.Combine(_sourceDir, name);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content, new UTF8Encoding(false));
        return path;
    }

    private static string Sha256Of(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }

    private string[] StoreFiles() =>
        Directory.Exists(_storeDir) ? Directory.GetFiles(_storeDir) : Array.Empty<string>();

    [Fact]
    public async Task Import_copies_the_file_and_leaves_the_original_untouched()
    {
        const string content = "قرارداد فارسی با فاصله";
        var source = WriteSource("contract.txt", content);
        var beforeHash = Sha256Of(source);
        var beforeTime = File.GetLastWriteTimeUtc(source);
        var beforeBytes = new FileInfo(source).Length;

        var result = await _store.ImportAsync(source);

        Assert.True(result.Ok, result.Error);
        var file = result.File!;
        Assert.Equal(beforeBytes, file.SizeBytes);
        Assert.Equal(beforeHash, file.Sha256);
        Assert.Equal("contract.txt", file.Name);
        Assert.Equal(".txt", file.Extension);
        Assert.Equal("text/plain", file.Mime);

        var storedPath = _store.ResolveStoredPath(file.Id, file.Extension);
        Assert.NotNull(storedPath);
        Assert.True(File.Exists(storedPath));
        Assert.Equal(content, await File.ReadAllTextAsync(storedPath!));
        Assert.Equal(beforeHash, Sha256Of(storedPath!));

        // AC-1: the user's file is opened read-only; nothing rewrites it.
        Assert.True(File.Exists(source));
        Assert.Equal(beforeBytes, new FileInfo(source).Length);
        Assert.Equal(beforeHash, Sha256Of(source));
        Assert.Equal(beforeTime, File.GetLastWriteTimeUtc(source));
    }

    [Fact]
    public async Task Stored_name_is_generated_and_never_derived_from_the_source_path()
    {
        // A name that looks like a traversal on both separators; the store must
        // keep only the last segment as metadata and use its own id on disk.
        var source = WriteSource("..\\..\\evil name.txt", "x");

        var result = await _store.ImportAsync(source);

        Assert.True(result.Ok, result.Error);
        var file = result.File!;
        Assert.Matches("^att_[0-9a-f]{32}$", file.Id);
        Assert.Equal("evil name.txt", file.Name);
        var stored = StoreFiles();
        Assert.Single(stored);
        Assert.Equal(file.Id + ".txt", Path.GetFileName(stored[0]));
        Assert.Equal(Path.GetFullPath(_storeDir), Path.GetDirectoryName(Path.GetFullPath(stored[0])));
    }

    [Theory]
    [InlineData("..\\..\\windows\\evil.txt")]
    [InlineData("../../../etc/passwd")]
    [InlineData("/etc/passwd")]
    [InlineData("C:\\Windows\\win.ini")]
    [InlineData("att_../../../evil")]
    [InlineData("att_00000000000000000000000000000000/../../evil")]
    [InlineData("att_0000000000000000000000000000000")]
    [InlineData("")]
    [InlineData(null)]
    public void Crafted_ids_never_resolve_to_a_path(string? id)
    {
        // AC-2: the resolved path must stay inside the store or be refused.
        Assert.Null(AttachmentPolicy.ResolveStoredPath(_storeDir, id, ".txt"));
    }

    [Fact]
    public void A_valid_id_resolves_inside_the_store_and_the_extension_is_sanitized()
    {
        const string id = "att_0123456789abcdef0123456789abcdef";
        var path = AttachmentPolicy.ResolveStoredPath(_storeDir, id, "..\\..\\evil");
        Assert.NotNull(path);
        Assert.Equal(Path.Combine(Path.GetFullPath(_storeDir), id), path);

        var withPdf = AttachmentPolicy.ResolveStoredPath(_storeDir, id, ".PDF");
        Assert.Equal(Path.Combine(Path.GetFullPath(_storeDir), id + ".pdf"), withPdf);
    }

    [Theory]
    [InlineData("payload.exe")]
    [InlineData("script.BAT")]
    [InlineData("shortcut.lnk")]
    [InlineData("setup.msi")]
    [InlineData("run.ps1")]
    [InlineData("note.js")]
    public async Task Executable_and_script_types_are_refused(string name)
    {
        var source = WriteSource(name, "MZ");

        var result = await _store.ImportAsync(source);

        Assert.False(result.Ok);
        Assert.Equal(AttachmentStore.UnsafeType, result.Error);
        Assert.Empty(StoreFiles());
        Assert.True(File.Exists(source));
    }

    [Theory]
    [InlineData("page.html")]
    [InlineData("page.HTM")]
    [InlineData("drawing.svg")]
    [InlineData("mail.mhtml")]
    [InlineData("macro.docm")]
    [InlineData("sheet.xlsm")]
    [InlineData("bundle.msix")]
    [InlineData("image.iso")]
    [InlineData("disk.vhdx")]
    public async Task Active_content_a_browser_or_shell_would_execute_is_refused(string name)
    {
        // P8-04 / R-13: an attachment that the shell would run (HTML, SVG,
        // MHTML, Office macros, installer/container formats) never enters the
        // store, so "open" cannot execute it later.
        var source = WriteSource(name, "active");

        var result = await _store.ImportAsync(source);

        Assert.False(result.Ok);
        Assert.Equal(AttachmentStore.UnsafeType, result.Error);
        Assert.Empty(StoreFiles());
    }

    [Theory]
    [InlineData(".pdf", false)]
    [InlineData(".png", false)]
    [InlineData(".txt", false)]
    [InlineData(".docx", false)]
    [InlineData(".svg", true)]
    [InlineData(".html", true)]
    [InlineData(".docm", true)]
    [InlineData("report.PDF", false)]
    public void The_blocked_extension_policy_is_applied_to_an_extension_or_a_name(string value, bool blocked)
    {
        Assert.Equal(blocked, AttachmentPolicy.IsBlockedExtension(value));
    }

    [Fact]
    public async Task An_oversized_file_is_refused_before_anything_is_copied()
    {
        var source = Path.Combine(_sourceDir, "big.bin");
        await using (var stream = File.Create(source)) stream.SetLength(AttachmentPolicy.MaxAttachmentBytes + 1);

        var result = await _store.ImportAsync(source);

        Assert.False(result.Ok);
        Assert.Equal(AttachmentStore.TooLarge, result.Error);
        Assert.Empty(StoreFiles());
    }

    [Fact]
    public async Task An_empty_file_is_refused()
    {
        var source = WriteSource("empty.txt", "");

        var result = await _store.ImportAsync(source);

        Assert.False(result.Ok);
        Assert.Equal(AttachmentStore.EmptyFile, result.Error);
    }

    [Fact]
    public async Task A_missing_source_and_a_directory_are_refused()
    {
        var missing = await _store.ImportAsync(Path.Combine(_sourceDir, "nope.txt"));
        Assert.Equal(AttachmentStore.MissingSource, missing.Error);

        var directory = await _store.ImportAsync(_sourceDir);
        Assert.Equal(AttachmentStore.SourceNotAFile, directory.Error);

        var empty = await _store.ImportAsync("   ");
        Assert.Equal(AttachmentStore.MissingSource, empty.Error);
        Assert.Empty(StoreFiles());
    }

    [Fact]
    public async Task A_failed_commit_leaves_no_temporary_or_partial_file()
    {
        const string id = "att_0123456789abcdef0123456789abcdef";
        var store = new AttachmentStore(_storeDir, () => id);
        var source = WriteSource("photo.png", "png-bytes");
        // A directory at the target path makes the atomic move fail, which is
        // the same code path a locked or replaced target would take.
        Directory.CreateDirectory(Path.Combine(_storeDir, id + ".png"));

        var result = await store.ImportAsync(source);

        Assert.False(result.Ok);
        Assert.Equal(AttachmentStore.CopyFailed, result.Error);
        Assert.Empty(Directory.GetFiles(_storeDir, "*.tmp", SearchOption.AllDirectories));
        Assert.Single(Directory.GetDirectories(_storeDir));
        Assert.Equal("png-bytes", await File.ReadAllTextAsync(source));
    }

    [Fact]
    public async Task An_unwritable_store_reports_a_copy_failure_and_keeps_the_source()
    {
        if (OperatingSystem.IsWindows()) return; // ACLs are not modelled by chmod here.
        var source = WriteSource("photo.png", "png-bytes");
        Directory.CreateDirectory(_storeDir);
        File.SetUnixFileMode(_storeDir, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        try
        {
            var result = await _store.ImportAsync(source);

            Assert.False(result.Ok);
            Assert.Equal(AttachmentStore.CopyFailed, result.Error);
            Assert.Empty(StoreFiles());
            Assert.True(File.Exists(source));
        }
        finally
        {
            File.SetUnixFileMode(_storeDir, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    [Fact]
    public async Task Every_import_gets_its_own_id_and_copy()
    {
        var source = WriteSource("chart.png", "png");

        var first = await _store.ImportAsync(source);
        var second = await _store.ImportAsync(source);

        Assert.True(first.Ok && second.Ok);
        Assert.NotEqual(first.File!.Id, second.File!.Id);
        Assert.Equal(2, StoreFiles().Length);
    }

    [Fact]
    public async Task Status_is_ok_missing_and_changed()
    {
        var source = WriteSource("chart.png", "0123456789");
        var imported = await _store.ImportAsync(source);
        var file = imported.File!;
        var storedPath = _store.ResolveStoredPath(file.Id, file.Extension)!;

        var ok = await _store.InspectAsync(file.Id, file.Extension, file.SizeBytes, file.Sha256);
        Assert.Equal(AttachmentFileState.Ok, ok.State);

        // AC-4: a deleted copy is reported, not treated as "no attachment".
        File.Delete(storedPath);
        var missing = await _store.InspectAsync(file.Id, file.Extension, file.SizeBytes, file.Sha256);
        Assert.Equal(AttachmentFileState.Missing, missing.State);

        // Same length, different bytes: only the hash can tell, and the UI must
        // not present a changed file as intact.
        await File.WriteAllTextAsync(storedPath, "9876543210");
        var changed = await _store.InspectAsync(file.Id, file.Extension, file.SizeBytes, file.Sha256);
        Assert.Equal(AttachmentFileState.Changed, changed.State);
        Assert.NotEqual(file.Sha256, changed.Sha256);

        var wrongSize = await _store.InspectAsync(file.Id, file.Extension, file.SizeBytes + 5, null);
        Assert.Equal(AttachmentFileState.Changed, wrongSize.State);
    }

    [Fact]
    public async Task Status_for_an_unknown_or_invalid_id_is_missing()
    {
        Assert.Equal(AttachmentFileState.Missing, (await _store.InspectAsync("att_deadbeef", ".txt")).State);
        Assert.Equal(AttachmentFileState.Missing, (await _store.InspectAsync("../../secret", ".txt")).State);
        Assert.Equal(AttachmentFileState.Missing, (await _store.InspectAsync(null, null)).State);
    }

    [Fact]
    public void The_store_has_no_delete_path_that_a_reference_could_trigger()
    {
        // AC-3 is a design property: removal of an attachment is a document edit,
        // so the store deliberately exposes no delete operation at all.
        var publicMethods = typeof(AttachmentStore).GetMethods()
            .Where(method => method.DeclaringType == typeof(AttachmentStore))
            .Select(method => method.Name)
            .ToArray();
        Assert.DoesNotContain(publicMethods, name => name.Contains("Delete", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(publicMethods, name => name.Contains("Move", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(publicMethods, name => name.Contains("Remove", StringComparison.OrdinalIgnoreCase));
    }

    [Theory]
    [InlineData("a.tar.gz", ".gz")]
    [InlineData("a.PDF", ".pdf")]
    [InlineData("noextension", "")]
    [InlineData("a.e xe", "")]
    [InlineData("a.verylongextension", "")]
    [InlineData("a.", "")]
    public void Extension_policy_keeps_a_short_alphanumeric_suffix(string name, string expected)
    {
        Assert.Equal(expected, AttachmentPolicy.SanitizeExtension(name));
    }

    [Fact]
    public void Display_names_drop_separators_control_characters_and_excess_length()
    {
        Assert.Equal("report.pdf", AttachmentPolicy.NormalizeDisplayName("C:\\Users\\me\\report.pdf"));
        Assert.Equal("report.pdf", AttachmentPolicy.NormalizeDisplayName("/home/me/report.pdf"));
        Assert.Equal("a\tb.txt".Replace("\t", ""), AttachmentPolicy.NormalizeDisplayName("a\tb.txt"));
        Assert.Equal(new string('x', AttachmentPolicy.MaxDisplayNameLength),
            AttachmentPolicy.NormalizeDisplayName(new string('x', 500) + ".txt"));
        Assert.Equal(string.Empty, AttachmentPolicy.NormalizeDisplayName("   "));
    }

    [Theory]
    [InlineData("chart.png", "image/png")]
    [InlineData("scan.JPG", "image/jpeg")]
    [InlineData("doc.pdf", "application/pdf")]
    [InlineData("unknown.xyz", "application/octet-stream")]
    public void Mime_is_guessed_for_metadata_only(string name, string expected)
    {
        Assert.Equal(expected, AttachmentPolicy.GuessMime(name));
    }
}
