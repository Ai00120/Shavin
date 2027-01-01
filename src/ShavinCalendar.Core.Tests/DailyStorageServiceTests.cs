using System.Text;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// P2: user-selectable daily storage.  These tests exercise the real file
/// system under a temporary root, so the folder-organisation rules are proven
/// on disk rather than asserted from source text: one folder per date, a folder
/// only when something is saved, atomic verified writes, safe names, collision
/// protection and the one-shot legacy migration.
/// </summary>
public sealed class DailyStorageServiceTests : IDisposable
{
    private readonly string _sandbox = Path.Combine(Path.GetTempPath(), "shavin-daily-" + Guid.NewGuid().ToString("N"));
    private readonly string _settingsPath;
    private readonly string _customRoot;
    private readonly string _defaultRoot;

    public DailyStorageServiceTests()
    {
        Directory.CreateDirectory(_sandbox);
        _settingsPath = Path.Combine(_sandbox, "settings", DailyStoragePolicy.SettingsFileName);
        _customRoot = Path.Combine(_sandbox, "F-drive", "Shavin-Daily");
        _defaultRoot = Path.Combine(_sandbox, "Documents", DailyStoragePolicy.DefaultRootFolderName);
    }

    public void Dispose()
    {
        try { Directory.Delete(_sandbox, recursive: true); } catch { /* best effort */ }
    }

    private DailyStorageService NewService() =>
        new(_settingsPath, () => new DateTimeOffset(2027, 1, 1, 10, 0, 0, TimeSpan.Zero), () => _defaultRoot);

    private static string[] DayFolders(string root) =>
        Directory.Exists(root)
            ? Directory.GetDirectories(root).Select(path => Path.GetFileName(path) ?? string.Empty)
                .OrderBy(name => name, StringComparer.Ordinal).ToArray()
            : Array.Empty<string>();

    // ------------------------------------------------------------ 1 + 2 roots

    [Fact]
    public async Task Selecting_a_custom_root_accepts_an_existing_folder_and_reports_it()
    {
        Directory.CreateDirectory(_customRoot);
        var service = NewService();

        var validation = await service.SetRootAsync(_customRoot, createIfMissing: false);

        Assert.True(validation.Ok);
        Assert.Equal("ok", validation.Code);
        Assert.Equal(Path.GetFullPath(_customRoot), Path.GetFullPath(validation.Root!));
        var settings = service.ReadSettings();
        Assert.True(settings.IsCustom);
        Assert.Equal(Path.GetFullPath(_customRoot), Path.GetFullPath(settings.Root));
        Assert.Null(settings.Problem);
        Assert.Equal(Path.GetFullPath(_customRoot), Path.GetFullPath(service.Root));
    }

    [Fact]
    public async Task Selecting_a_root_that_does_not_exist_yet_creates_it_for_the_picker()
    {
        var service = NewService();
        Assert.False(Directory.Exists(_customRoot));

        var refused = await service.ValidateRootAsync(_customRoot, createIfMissing: false);
        Assert.False(refused.Ok);
        Assert.Equal("does-not-exist", refused.Code);
        Assert.False(Directory.Exists(_customRoot), "validation without create leaves nothing behind");

        var accepted = await service.SetRootAsync(_customRoot, createIfMissing: true);
        Assert.True(accepted.Ok);
        Assert.True(accepted.Created);
        Assert.True(Directory.Exists(_customRoot));
        // Only the root folder appears: no daily folder is created eagerly.
        Assert.Empty(DayFolders(_customRoot));
    }

    [Fact]
    public async Task A_Windows_drive_root_like_F_is_accepted_and_a_drive_relative_path_is_not()
    {
        var service = NewService();

        // The documented example is a custom root on a drive that is not C:.
        Assert.True(DailyStoragePolicy.IsAbsoluteRoot(@"F:\Shavin-Daily", out var driveReason));
        Assert.Equal("ok", driveReason);
        // F:Shavin-Daily is drive-relative and resolves against that drive's
        // current directory, so it is refused rather than silently guessed.
        Assert.False(DailyStoragePolicy.IsAbsoluteRoot(@"F:Shavin-Daily", out var relativeReason));
        Assert.Equal("drive-relative", relativeReason);

        // The drive path itself cannot be materialised on a non-Windows host,
        // so its validation result is asserted without creating anything: the
        // shape is accepted everywhere, and only the existence of the folder is
        // reported as missing on a host that has no F: drive.
        var validation = await service.ValidateRootAsync(@"F:\Shavin-Daily", createIfMissing: false);
        if (OperatingSystem.IsWindows())
        {
            Assert.True(validation.Ok || validation.Code is "drive-unavailable" or "create-failed" or "not-writable");
        }
        else
        {
            Assert.False(validation.Ok);
            Assert.Equal("does-not-exist", validation.Code);
            Assert.Equal(Path.GetFullPath(@"F:\Shavin-Daily"), Path.GetFullPath(validation.Root!));
            Assert.False(Directory.Exists(validation.Root!), "a refused root is never created");
        }
    }

    [Fact]
    public void The_default_root_is_a_user_documents_folder_and_is_not_created_by_reading_it()
    {
        var service = NewService();
        var settings = service.ReadSettings();

        Assert.False(settings.IsCustom);
        Assert.Null(settings.Problem);
        Assert.Equal(Path.GetFullPath(_defaultRoot), Path.GetFullPath(settings.Root));
        Assert.False(Directory.Exists(_defaultRoot), "reading the default location creates nothing");

        var defaultRoot = DailyStoragePolicy.DefaultRoot;
        Assert.Contains(DailyStoragePolicy.DefaultRootFolderName, defaultRoot);
        // The default must never sit inside the application folder.
        Assert.False(DailyStoragePolicy.IsInsideInstallDirectory(defaultRoot));
    }

    [Fact]
    public void A_root_inside_the_installation_folder_is_refused()
    {
        var insideInstall = Path.Combine(AppContext.BaseDirectory, "user-notes");
        var validation = NewService().ValidateRoot(insideInstall, createIfMissing: true);

        Assert.False(validation.Ok);
        Assert.Equal("install-dir", validation.Code);
        Assert.False(Directory.Exists(insideInstall), "the refused folder is never created");
    }

    [Theory]
    [InlineData("", "empty")]
    [InlineData("   ", "empty")]
    [InlineData("Shavin-Daily", "not-absolute")]
    [InlineData("./relative", "not-absolute")]
    [InlineData("/tmp/../etc", "traversal")]
    [InlineData(@"C:\Users\me\..\..\Windows", "traversal")]
    [InlineData(@"F:relative", "drive-relative")]
    [InlineData(@"C:\Users\me\bad<name>", "invalid-character")]
    [InlineData(@"C:\Users\me \notes", "invalid-character")]
    [InlineData(@"C:\Users\CON\notes", "reserved-name")]
    public void Invalid_roots_are_refused_with_one_stable_code(string path, string expected)
    {
        Assert.False(DailyStoragePolicy.IsAbsoluteRoot(path, out var reason));
        Assert.Equal(expected, reason);
    }

    [Fact]
    public void An_over_long_root_is_refused()
    {
        var path = "/" + new string('a', DailyStoragePolicy.MaxRootLength);
        Assert.False(DailyStoragePolicy.IsAbsoluteRoot(path, out var reason));
        Assert.Equal("too-long", reason);
    }

    [Fact]
    public async Task A_read_only_day_folder_fails_the_write_and_leaves_the_previous_note_intact()
    {
        if (OperatingSystem.IsWindows()) return;
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var first = await service.SaveNoteAsync("2027-01-01", "متن اول");
        Assert.True(first.Ok);
        var dayFolder = Path.Combine(_customRoot, "2027-01-01");
        // The root stays writable while the day folder refuses writes, so this
        // exercises the note commit itself rather than the folder creation.
        File.SetUnixFileMode(dayFolder, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        try
        {
            var second = await service.SaveNoteAsync("2027-01-01", "متن دوم که نباید نوشته شود");
            Assert.False(second.Ok);
            Assert.NotNull(second.Error);
            Assert.False(second.CreatedFolder);
            var after = await service.ReadNoteAsync("2027-01-01");
            Assert.NotNull(after);
            Assert.Equal("متن اول", after!.Text);
        }
        finally
        {
            File.SetUnixFileMode(dayFolder, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    [Fact]
    public async Task A_damaged_settings_file_falls_back_to_the_default_and_reports_it()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_settingsPath)!);
        await File.WriteAllTextAsync(_settingsPath, "{ not json", new UTF8Encoding(false));
        var service = NewService();

        var settings = service.ReadSettings();

        Assert.False(settings.IsCustom);
        Assert.Equal("settings-unreadable", settings.Problem);
        Assert.Equal(Path.GetFullPath(_defaultRoot), Path.GetFullPath(settings.Root));
        Assert.Equal("problem", service.Status().State);
    }

    [Fact]
    public async Task Changing_the_location_later_keeps_the_new_root_and_reset_returns_to_the_default()
    {
        var first = Path.Combine(_sandbox, "drive-d", "Shavin-Daily");
        var second = Path.Combine(_sandbox, "drive-f", "Shavin-Daily");
        var service = NewService();

        Assert.True((await service.SetRootAsync(first, createIfMissing: true)).Ok);
        Assert.Equal(Path.GetFullPath(first), Path.GetFullPath(service.Root));

        Assert.True((await service.SetRootAsync(second, createIfMissing: true)).Ok);
        Assert.Equal(Path.GetFullPath(second), Path.GetFullPath(service.Root));

        // A refused selection never replaces the stored one.
        var refused = await service.SetRootAsync(Path.Combine(second, "..", "escape"), createIfMissing: true);
        Assert.False(refused.Ok);
        Assert.Equal(Path.GetFullPath(second), Path.GetFullPath(service.Root));

        var reset = await service.ResetRootAsync();
        Assert.False(reset.IsCustom);
        Assert.Equal(Path.GetFullPath(_defaultRoot), Path.GetFullPath(service.Root));
    }

    // ------------------------------------------------- 3-7 conditional folders

    [Fact]
    public async Task Opening_viewing_and_typing_without_saving_creates_no_folder()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var before = DayFolders(_customRoot).Length;

        // Reading a day, listing days, reading today's note and asking for the
        // status are all read-only.
        var note = await service.ReadNoteAsync("2027-01-01");
        Assert.NotNull(note);
        Assert.Equal(string.Empty, note!.Text);
        Assert.Empty(service.ListDays());
        Assert.NotNull(service.ListDay("2027-01-01"));
        Assert.Equal("ok", service.Status().State);
        Assert.False(Directory.Exists(Path.Combine(_customRoot, "2027-01-01")));
        Assert.Equal(before, DayFolders(_customRoot).Length);

        // Blank text is not content: it deletes nothing and creates nothing.
        var blank = await service.SaveNoteAsync("2027-01-01", "   ");
        Assert.True(blank.Ok);
        Assert.False(Directory.Exists(Path.Combine(_customRoot, "2027-01-01")));
        Assert.Empty(DayFolders(_customRoot));
    }

    [Fact]
    public async Task Saving_an_empty_day_and_changing_dates_creates_no_folders()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);

        foreach (var iso in new[] { "2027-01-01", "2027-01-02", "2026-12-31", "2025-03-20" })
        {
            await service.ReadNoteAsync(iso);
            service.ListDay(iso);
        }
        service.ListDays();
        service.RecoverTempFiles();

        Assert.Empty(DayFolders(_customRoot));
    }

    [Fact]
    public async Task Saving_a_note_creates_exactly_one_daily_folder_and_the_note_file()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);

        var result = await service.SaveNoteAsync("2027-01-01", "یادداشت امروز");

        Assert.True(result.Ok);
        Assert.True(result.CreatedFolder);
        Assert.Equal("2027-01-01", result.Iso);
        var folders = DayFolders(_customRoot);
        Assert.Equal(new[] { "2027-01-01" }, folders);
        var notePath = Path.Combine(_customRoot, "2027-01-01", DailyStoragePolicy.NoteFileName);
        Assert.True(File.Exists(notePath));
        Assert.Equal("یادداشت امروز", await File.ReadAllTextAsync(notePath, new UTF8Encoding(false)));
        // The metadata is the only other file, and it is a recovery aid.
        var files = Directory.GetFiles(Path.Combine(_customRoot, "2027-01-01")).Select(Path.GetFileName).OrderBy(name => name).ToArray();
        Assert.Equal(new[] { DailyStoragePolicy.NoteFileName, DailyStoragePolicy.MetaFileName }, files);
        // No staging file survives a successful save.
        Assert.Empty(Directory.GetFiles(_customRoot, "*" + DailyStoragePolicy.TempSuffix, SearchOption.AllDirectories));
    }

    [Fact]
    public async Task Multiple_saves_on_one_day_reuse_the_same_folder_and_different_days_use_different_folders()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);

        var first = await service.SaveNoteAsync("2027-01-01", "یک");
        var second = await service.SaveNoteAsync("2027-01-01", "دو");
        var third = await service.SaveNoteAsync("2027-01-02", "سه");

        Assert.True(first.Ok && second.Ok && third.Ok);
        Assert.True(first.CreatedFolder);
        Assert.False(second.CreatedFolder, "the second save reuses the day folder");
        Assert.True(third.CreatedFolder, "a different day gets its own folder");
        Assert.Equal(new[] { "2027-01-01", "2027-01-02" }, DayFolders(_customRoot));
        Assert.Equal("دو", (await service.ReadNoteAsync("2027-01-01"))!.Text);
        Assert.Equal("سه", (await service.ReadNoteAsync("2027-01-02"))!.Text);
    }

    [Fact]
    public async Task Persian_text_survives_a_restart_with_a_fresh_service_instance()
    {
        var text = "یادداشت فارسی ۱۴۰۵/۱۰/۱۱ — سلام دنیا 👋";
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-01", text)).Ok);

        // A new instance is the restart: it reads the same settings and files.
        var restarted = NewService();
        var record = await restarted.ReadNoteAsync("2027-01-01");

        Assert.NotNull(record);
        Assert.Equal(text, record!.Text);
        // UTF-8 without BOM, so the bytes match the text exactly.
        var bytes = await File.ReadAllBytesAsync(Path.Combine(_customRoot, "2027-01-01", DailyStoragePolicy.NoteFileName));
        Assert.Equal(Encoding.UTF8.GetBytes(text), bytes);
        Assert.NotEqual(0xEF, bytes[0]);
    }

    [Fact]
    public async Task Deleting_the_last_saved_item_follows_the_documented_empty_folder_policy()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-01", "موقت")).Ok);
        var dayFolder = Path.Combine(_customRoot, "2027-01-01");
        Assert.True(Directory.Exists(dayFolder));

        var deleted = await service.SaveNoteAsync("2027-01-01", "");

        Assert.True(deleted.Ok);
        Assert.True(deleted.Deleted);
        // DailyNote.txt and its metadata go, and the empty folder itself goes
        // with them (EmptyFolderPolicy = delete-when-empty).
        Assert.False(Directory.Exists(dayFolder));
        Assert.Empty(DayFolders(_customRoot));
        Assert.Equal("delete-when-empty", DailyStoragePolicy.EmptyFolderPolicy);
    }

    [Fact]
    public async Task Deleting_the_note_keeps_a_day_folder_that_still_holds_an_attachment()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var source = Path.Combine(_sandbox, "source.pdf");
        await File.WriteAllBytesAsync(source, new byte[] { 1, 2, 3, 4 });
        Assert.True((await service.SaveNoteAsync("2027-01-01", "یادداشت")).Ok);
        Assert.True((await service.ImportAttachmentAsync("2027-01-01", source)).Ok);

        var deleted = await service.SaveNoteAsync("2027-01-01", "");

        Assert.True(deleted.Ok);
        var dayFolder = Path.Combine(_customRoot, "2027-01-01");
        Assert.True(Directory.Exists(dayFolder), "a folder that still holds an attachment is kept");
        Assert.False(File.Exists(Path.Combine(dayFolder, DailyStoragePolicy.NoteFileName)));
        Assert.True(File.Exists(Path.Combine(dayFolder, "source.pdf")));
        var summary = service.ListDay("2027-01-01")!;
        Assert.False(summary.HasNote);
        Assert.Equal(new[] { "source.pdf" }, summary.Attachments);
    }

    // ------------------------------------------------------------ 8 attachments

    [Fact]
    public async Task An_attachment_is_stored_in_the_correct_daily_folder_and_verified()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var sourceDir = Path.Combine(_sandbox, "user-files");
        Directory.CreateDirectory(sourceDir);
        var source = Path.Combine(sourceDir, "گزارش.pdf");
        var bytes = Encoding.UTF8.GetBytes("محتوای پیوست");
        await File.WriteAllBytesAsync(source, bytes);
        var before = await File.ReadAllBytesAsync(source);

        var result = await service.ImportAttachmentAsync("2027-01-01", source);

        Assert.True(result.Ok);
        Assert.Equal("2027-01-01", result.Iso);
        var stored = Path.Combine(_customRoot, "2027-01-01", "گزارش.pdf");
        Assert.True(File.Exists(stored), "the attachment lands in that day's folder");
        Assert.Equal(bytes, await File.ReadAllBytesAsync(stored));
        Assert.Equal(64, result.Sha256!.Length);
        // The user's original file is untouched: read-only copy, never a move.
        Assert.Equal(before, await File.ReadAllBytesAsync(source));
        Assert.True(File.Exists(source));
        // The day metadata records the attachment.
        var meta = await File.ReadAllTextAsync(Path.Combine(_customRoot, "2027-01-01", DailyStoragePolicy.MetaFileName), new UTF8Encoding(false));
        Assert.Contains("گزارش.pdf", meta);
        Assert.Contains(result.Sha256!, meta);
        // No staging file survives.
        Assert.Empty(Directory.GetFiles(_customRoot, "*" + DailyStoragePolicy.TempSuffix, SearchOption.AllDirectories));
    }

    [Fact]
    public async Task A_duplicate_attachment_name_is_never_overwritten()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var first = Path.Combine(_sandbox, "first", "report.txt");
        var second = Path.Combine(_sandbox, "second", "report.txt");
        Directory.CreateDirectory(Path.GetDirectoryName(first)!);
        Directory.CreateDirectory(Path.GetDirectoryName(second)!);
        await File.WriteAllTextAsync(first, "نسخه یک", new UTF8Encoding(false));
        await File.WriteAllTextAsync(second, "نسخه دو", new UTF8Encoding(false));

        var firstResult = await service.ImportAttachmentAsync("2027-01-01", first);
        var secondResult = await service.ImportAttachmentAsync("2027-01-01", second);

        Assert.True(firstResult.Ok && secondResult.Ok);
        Assert.Equal("report.txt", firstResult.FileName);
        Assert.Equal("report (2).txt", secondResult.FileName);
        var dayFolder = Path.Combine(_customRoot, "2027-01-01");
        Assert.Equal("نسخه یک", await File.ReadAllTextAsync(Path.Combine(dayFolder, "report.txt"), new UTF8Encoding(false)));
        Assert.Equal("نسخه دو", await File.ReadAllTextAsync(Path.Combine(dayFolder, "report (2).txt"), new UTF8Encoding(false)));
        Assert.Equal(new[] { "report (2).txt", "report.txt" }, service.ListDay("2027-01-01")!.Attachments.OrderBy(name => name, StringComparer.Ordinal).ToArray());
    }

    [Fact]
    public async Task An_attachment_cannot_take_the_note_or_metadata_name()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var source = Path.Combine(_sandbox, "DailyNote.txt");
        await File.WriteAllTextAsync(source, "پیوست هم‌نام", new UTF8Encoding(false));
        Assert.True((await service.SaveNoteAsync("2027-01-01", "یادداشت اصلی")).Ok);

        var result = await service.ImportAttachmentAsync("2027-01-01", source);

        Assert.True(result.Ok);
        Assert.NotEqual("DailyNote.txt", result.FileName);
        Assert.Equal("یادداشت اصلی", (await service.ReadNoteAsync("2027-01-01"))!.Text);
    }

    [Fact]
    public async Task Attachments_the_store_refuses_report_a_code_and_store_nothing()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var blocked = Path.Combine(_sandbox, "setup.exe");
        await File.WriteAllBytesAsync(blocked, new byte[] { 0x4d, 0x5a });
        var empty = Path.Combine(_sandbox, "empty.txt");
        await File.WriteAllBytesAsync(empty, Array.Empty<byte>());

        var blockedResult = await service.ImportAttachmentAsync("2027-01-01", blocked);
        var emptyResult = await service.ImportAttachmentAsync("2027-01-01", empty);
        var missingResult = await service.ImportAttachmentAsync("2027-01-01", Path.Combine(_sandbox, "nope.txt"));

        Assert.False(blockedResult.Ok);
        Assert.Equal("unsafe-type", blockedResult.Error);
        Assert.False(emptyResult.Ok);
        Assert.Equal("empty-file", emptyResult.Error);
        Assert.False(missingResult.Ok);
        Assert.Equal("missing-source", missingResult.Error);
        // Nothing was stored, so no day folder was created for a refused file.
        Assert.Empty(DayFolders(_customRoot));
    }

    // ---------------------------------------------------- 9 unsafe names/paths

    [Theory]
    [InlineData("../../evil.txt", "evil.txt")]
    [InlineData("..\\..\\evil.txt", "evil.txt")]
    [InlineData("C:\\Windows\\System32\\evil.txt", "evil.txt")]
    [InlineData("sub/dir/file.txt", "file.txt")]
    [InlineData("bad<name>|.txt", "bad_name__.txt")]
    [InlineData("trailing. ", "trailing")]
    [InlineData("CON.txt", "_CON.txt")]
    [InlineData("نقشه راه.txt", "نقشه راه.txt")]
    public void A_crafted_file_name_is_reduced_to_one_safe_segment(string input, string expected)
    {
        var safe = DailyStoragePolicy.SanitizeFileName(input);
        Assert.Equal(expected, safe);
        Assert.DoesNotContain('/', safe);
        Assert.DoesNotContain('\\', safe);
        Assert.DoesNotContain("..", safe);
    }

    [Fact]
    public void A_crafted_name_cannot_escape_the_day_folder()
    {
        var root = Path.Combine(_sandbox, "escape-root");
        var inside = DailyStoragePolicy.ResolveAttachmentPath(root, "2027-01-01", "report.txt");
        Assert.NotNull(inside);
        Assert.StartsWith(Path.GetFullPath(Path.Combine(root, "2027-01-01")), Path.GetFullPath(inside!));

        // A traversal-only name resolves to the folder itself, which is refused.
        Assert.Null(DailyStoragePolicy.ResolveAttachmentPath(root, "2027-01-01", ".."));
        Assert.Null(DailyStoragePolicy.ResolveAttachmentPath(root, "2027-01-01", "."));
        // A day that is not a real date has no folder at all.
        Assert.Null(DailyStoragePolicy.DayFolder(root, "2027-02-30"));
        Assert.Null(DailyStoragePolicy.DayFolder(root, "1405/10/11"));
        Assert.Null(DailyStoragePolicy.DayFolder(root, "../2027-01-01"));
    }

    [Fact]
    public void An_over_long_file_name_is_capped_and_keeps_its_extension()
    {
        var name = new string('ن', DailyStoragePolicy.MaxFileNameLength + 40) + ".pdf";
        var safe = DailyStoragePolicy.SanitizeFileName(name);
        Assert.True(safe.Length <= DailyStoragePolicy.MaxFileNameLength, $"length was {safe.Length}");
        Assert.EndsWith(".pdf", safe);
    }

    // ------------------------------------------------ 10 disconnected/invalid

    [Fact]
    public async Task An_unavailable_root_reports_a_code_and_keeps_nothing_unsaved_away()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-01", "ذخیره‌شده")).Ok);
        // The drive disappears: the root folder is gone while the selection stays.
        Directory.Delete(_customRoot, recursive: true);

        var save = await service.SaveNoteAsync("2027-01-02", "از دست نرود");

        Assert.False(save.Ok);
        Assert.Equal("root-missing", save.Error);
        Assert.False(Directory.Exists(_customRoot), "an unavailable root is not silently recreated");
        Assert.False(Directory.Exists(Path.Combine(_customRoot, "2027-01-02")));

        var status = service.Status();
        Assert.Equal("root-missing", status.State);
        Assert.True(status.VolumeAvailable);
        Assert.False(status.RootExists);
        // Reading the day still answers instead of throwing.
        var record = await service.ReadNoteAsync("2027-01-02");
        Assert.NotNull(record);
        Assert.Equal(string.Empty, record!.Text);
    }

    [Fact]
    public async Task A_read_only_root_reports_not_writable_without_leaving_a_probe_behind()
    {
        if (OperatingSystem.IsWindows()) return;
        var service = NewService();
        var locked = Path.Combine(_sandbox, "locked");
        Directory.CreateDirectory(locked);
        File.SetUnixFileMode(locked, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        try
        {
            var validation = await service.ValidateRootAsync(locked, createIfMissing: false);
            Assert.False(validation.Ok);
            Assert.Equal("not-writable", validation.Code);
            Assert.Empty(Directory.GetFiles(locked));
        }
        finally
        {
            File.SetUnixFileMode(locked, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    [Fact]
    public async Task An_invalid_date_is_refused_by_every_write_path()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);

        var note = await service.SaveNoteAsync("2027-02-30", "x");
        var attachment = await service.ImportAttachmentAsync("1405/10/11", Path.Combine(_sandbox, "any.txt"));

        Assert.False(note.Ok);
        Assert.Equal("invalid-date", note.Error);
        Assert.False(attachment.Ok);
        Assert.Equal("invalid-date", attachment.Error);
        Assert.Empty(DayFolders(_customRoot));
    }

    // ------------------------------------------------------ 11 legacy migration

    [Fact]
    public async Task Existing_document_notes_survive_the_migration_into_their_day_folders()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        // The document key is Jalali (ADR-014); 1405/10/11 is 2027-01-01 and
        // 1405/10/12 is 2027-01-02.
        var notes = new Dictionary<string, string>
        {
            ["1405/10/11"] = "یادداشت قدیمی یک",
            ["1405/10/12"] = "legacy note two"
        };

        var result = await service.MigrateLegacyNotesAsync(notes);

        Assert.Equal(new[] { "1405/10/11", "1405/10/12" }, result.Migrated.OrderBy(key => key, StringComparer.Ordinal).ToArray());
        Assert.Empty(result.Failed);
        Assert.Empty(result.AlreadyPresent);
        Assert.Empty(result.PreservedAsConflict);
        Assert.Equal(new[] { "2027-01-01", "2027-01-02" }, DayFolders(_customRoot));
        Assert.Equal("یادداشت قدیمی یک", (await service.ReadNoteAsync("2027-01-01"))!.Text);
        Assert.Equal("legacy note two", (await service.ReadNoteAsync("2027-01-02"))!.Text);
        // The migration verifies each write: the metadata carries the note hash.
        var meta = await File.ReadAllTextAsync(Path.Combine(_customRoot, "2027-01-01", DailyStoragePolicy.MetaFileName), new UTF8Encoding(false));
        Assert.Contains("DailyNote.txt", meta);
    }

    [Fact]
    public async Task A_second_migration_run_imports_nothing_twice()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var notes = new Dictionary<string, string> { ["1405/10/11"] = "یک بار" };
        var first = await service.MigrateLegacyNotesAsync(notes);
        Assert.Single(first.Migrated);
        var mtime = File.GetLastWriteTimeUtc(Path.Combine(_customRoot, "2027-01-01", DailyStoragePolicy.NoteFileName));

        var second = await service.MigrateLegacyNotesAsync(notes);

        Assert.Empty(second.Migrated);
        Assert.Equal(new[] { "1405/10/11" }, second.AlreadyPresent.ToArray());
        Assert.Equal(mtime, File.GetLastWriteTimeUtc(Path.Combine(_customRoot, "2027-01-01", DailyStoragePolicy.NoteFileName)));
    }

    [Fact]
    public async Task A_different_note_in_the_day_folder_is_never_overwritten_by_a_migration()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-01", "یادداشت تازه‌تر")).Ok);

        var result = await service.MigrateLegacyNotesAsync(new Dictionary<string, string> { ["1405/10/11"] = "یادداشت قدیمی" });

        Assert.Empty(result.Migrated);
        Assert.Equal(new[] { "1405/10/11" }, result.PreservedAsConflict.ToArray());
        var dayFolder = Path.Combine(_customRoot, "2027-01-01");
        // The user's current note is untouched and the legacy text is kept beside it.
        Assert.Equal("یادداشت تازه‌تر", await File.ReadAllTextAsync(Path.Combine(dayFolder, DailyStoragePolicy.NoteFileName), new UTF8Encoding(false)));
        var preserved = Path.Combine(dayFolder, DailyStoragePolicy.LegacyImportName(1));
        Assert.True(File.Exists(preserved));
        Assert.Equal("یادداشت قدیمی", await File.ReadAllTextAsync(preserved, new UTF8Encoding(false)));
    }

    [Fact]
    public async Task A_key_that_is_not_a_Jalali_date_is_reported_and_keeps_the_text_in_the_document()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);

        var result = await service.MigrateLegacyNotesAsync(new Dictionary<string, string>
        {
            ["not-a-date"] = "متن",
            ["1405/13/40"] = "ماه نامعتبر",
            ["1405/10/11"] = "معتبر"
        });

        Assert.Equal(new[] { "1405/10/11" }, result.Migrated.ToArray());
        var issues = result.Failed.ToDictionary(issue => issue.Key, issue => issue.Reason);
        Assert.Equal("unmappable-key", issues["not-a-date"]);
        Assert.Equal("unmappable-key", issues["1405/13/40"]);
        Assert.Equal(new[] { "2027-01-01" }, DayFolders(_customRoot));
    }

    [Fact]
    public async Task A_migration_against_an_unavailable_root_reports_every_key_as_failed()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Directory.Delete(_customRoot, recursive: true);

        var result = await service.MigrateLegacyNotesAsync(new Dictionary<string, string> { ["1405/10/11"] = "متن" });

        Assert.Empty(result.Migrated);
        Assert.Single(result.Failed);
        Assert.Equal("root-missing", result.Failed[0].Reason);
        Assert.False(Directory.Exists(_customRoot));
    }

    [Fact]
    public void The_Jalali_conversion_used_by_the_migration_agrees_with_the_documented_dates()
    {
        // Cross-checked against Tests/fixtures/jalali-golden.json: 1405/10/11 is
        // 2027-01-01 and the Nowruz boundaries keep their Gregorian dates.
        Assert.True(DailyStoragePolicy.TryIsoFromJalaliKey("1405/10/11", out var iso));
        Assert.Equal("2027-01-01", iso);
        Assert.True(DailyStoragePolicy.TryIsoFromJalaliKey("1395/01/01", out var nowruz1395));
        Assert.Equal("2016-03-20", nowruz1395);
        Assert.True(DailyStoragePolicy.TryIsoFromJalaliKey("1399/01/01", out var nowruz1399));
        Assert.Equal("2020-03-20", nowruz1399);
        Assert.Equal("1405/10/11", DailyStoragePolicy.JalaliKeyForIso("2027-01-01"));
        Assert.False(DailyStoragePolicy.TryIsoFromJalaliKey("1405/00/10", out _));
        Assert.False(DailyStoragePolicy.TryIsoFromJalaliKey("۱۴۰۵/۱۰/۱۱", out _));
    }

    // -------------------------------------------------- 12 interrupted writes

    [Fact]
    public async Task An_interrupted_save_leaves_the_previous_note_intact_and_its_staging_file_is_recovered()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-01", "نسخه سالم")).Ok);
        var dayFolder = Path.Combine(_customRoot, "2027-01-01");
        var notePath = Path.Combine(dayFolder, DailyStoragePolicy.NoteFileName);
        // Simulate a crash in the middle of the next write: a half-written
        // staging file exists and the commit (the move) never happened.
        await File.WriteAllTextAsync(notePath + DailyStoragePolicy.TempSuffix, "نسخه نیمه‌کاره", new UTF8Encoding(false));

        Assert.Equal("نسخه سالم", (await service.ReadNoteAsync("2027-01-01"))!.Text);
        Assert.Equal(1, service.RecoverTempFiles());
        Assert.False(File.Exists(notePath + DailyStoragePolicy.TempSuffix));
        Assert.Equal("نسخه سالم", await File.ReadAllTextAsync(notePath, new UTF8Encoding(false)));
        // The recovered folder still lists exactly the committed note.
        var summary = service.ListDay("2027-01-01")!;
        Assert.True(summary.HasNote);
        Assert.Empty(summary.Attachments);
    }

    [Fact]
    public async Task A_failed_write_does_not_report_success_and_leaves_no_empty_day_folder()
    {
        if (OperatingSystem.IsWindows()) return;
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var dayFolder = Path.Combine(_customRoot, "2027-01-01");
        // A directory in the note's place makes the commit move fail.
        Directory.CreateDirectory(Path.Combine(dayFolder, DailyStoragePolicy.NoteFileName));
        File.SetUnixFileMode(_customRoot, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        try
        {
            // The root itself is not writable, so the day folder cannot be created.
            var result = await service.SaveNoteAsync("2027-01-02", "نباید ذخیره شود");
            Assert.False(result.Ok);
            Assert.False(Directory.Exists(Path.Combine(_customRoot, "2027-01-02")));
        }
        finally
        {
            File.SetUnixFileMode(_customRoot, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    [Fact]
    public async Task A_note_over_the_documented_cap_is_refused_before_anything_is_written()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        var huge = new string('a', (int)DailyStoragePolicy.MaxNoteBytes + 1);

        var result = await service.SaveNoteAsync("2027-01-01", huge);

        Assert.False(result.Ok);
        Assert.Equal("too-large", result.Error);
        Assert.Empty(DayFolders(_customRoot));
    }

    // ----------------------------------------------------------- store views

    [Fact]
    public async Task Listing_days_reports_only_days_that_hold_saved_content()
    {
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-03", "سه")).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-01", "یک")).Ok);
        // A stray folder that is not an ISO date is ignored, never deleted.
        Directory.CreateDirectory(Path.Combine(_customRoot, "not-a-day"));
        Directory.CreateDirectory(Path.Combine(_customRoot, "2027-01-02"));

        var days = service.ListDays();

        Assert.Equal(new[] { "2027-01-01", "2027-01-03" }, days.Select(day => day.Iso).ToArray());
        Assert.All(days, day => Assert.True(day.HasNote));
        Assert.True(Directory.Exists(Path.Combine(_customRoot, "not-a-day")));
    }

    [Fact]
    public async Task Listing_days_carries_the_note_text_the_page_indexes()
    {
        // The day folder is the one home of the text, but search, the review and
        // the activity view read the page's in-memory note index: the listing is
        // what refills it at startup, so the text must travel with it, unchanged
        // Persian included, and a day holding only an attachment carries none.
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-01", "یادداشت نمایه")).Ok);

        var days = service.ListDays();

        var day = Assert.Single(days);
        Assert.Equal("یادداشت نمایه", day.Text);
        Assert.True(day.HasNote);
        Assert.True(day.NoteBytes > 0);
    }

    [Fact]
    public async Task An_unreadable_note_is_reported_as_holding_no_note_never_as_empty()
    {
        // A note that cannot be read must never look like a note the user
        // cleared: `hasNote` false and no text, never `hasNote` true with "".
        var service = NewService();
        Assert.True((await service.SetRootAsync(_customRoot, createIfMissing: true)).Ok);
        Assert.True((await service.SaveNoteAsync("2027-01-02", "متن")).Ok);
        var notePath = Path.Combine(_customRoot, "2027-01-02", "DailyNote.txt");

        using (var stream = new FileStream(notePath, FileMode.Open, FileAccess.Write))
        {
            stream.Write(new byte[] { 0xFF, 0xFE });
            stream.SetLength(DailyStoragePolicy.MaxNoteBytes + 1);
        }

        var day = service.ListDay("2027-01-02");
        Assert.NotNull(day);
        Assert.False(day!.HasNote);
        Assert.Null(day.Text);
        Assert.Equal(0, day.NoteBytes);
        Assert.True(File.Exists(notePath), "the over-sized file is left in place, never deleted");
        // And a day whose note is unreadable and which holds nothing else is not
        // reported as an empty day either: the listing skips it rather than
        // claiming the user cleared it.
        Assert.Empty(service.ListDays());
    }

    [Fact]
    public void A_containment_check_is_not_fooled_by_a_sibling_prefix()
    {
        var folder = Path.Combine(_sandbox, "root", "2027-01-01");
        Assert.True(DailyStoragePolicy.Contains(folder, Path.Combine(folder, "a.txt")));
        Assert.True(DailyStoragePolicy.Contains(folder, folder));
        Assert.False(DailyStoragePolicy.Contains(folder, Path.Combine(_sandbox, "root", "2027-01-011", "a.txt")));
        Assert.False(DailyStoragePolicy.Contains(folder, Path.Combine(_sandbox, "root", "a.txt")));
    }
}
