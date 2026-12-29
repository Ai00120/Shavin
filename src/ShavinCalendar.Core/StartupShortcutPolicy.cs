namespace ShavinCalendar.Core;

/// <summary>
/// Decides whether a shortcut in the user's Startup folder is a Shavin
/// Calendar shortcut this installation may remove.
///
/// The checked installer registers the HKCU Run entry only, so a leftover
/// <c>Startup\Shavin Calendar.lnk</c> from an older preview build would launch
/// the application a second time at every sign-in. Cleanup is deliberately
/// conservative: the file name, the resolved target name and either the current
/// executable or the installer's own <c>ShavinCalendar</c> folder must all
/// match, so an unrelated user shortcut is never touched.
/// </summary>
public static class StartupShortcutPolicy
{
    public const string ShortcutFileName = "Shavin Calendar.lnk";
    public const string ExecutableFileName = "ShavinCalendar.exe";
    public const string InstallFolderName = "ShavinCalendar";

    public static bool IsOwnedShortcut(
        string? shortcutPath,
        string? resolvedTarget,
        string? currentExecutablePath)
    {
        if (string.IsNullOrWhiteSpace(shortcutPath) || string.IsNullOrWhiteSpace(resolvedTarget)) return false;
        if (!string.Equals(FileNameOf(shortcutPath), ShortcutFileName, StringComparison.OrdinalIgnoreCase)) return false;
        if (!string.Equals(FileNameOf(resolvedTarget), ExecutableFileName, StringComparison.OrdinalIgnoreCase)) return false;
        if (!IsRootedWindowsPath(resolvedTarget)) return false;

        var target = Normalize(resolvedTarget);
        if (!string.IsNullOrWhiteSpace(currentExecutablePath) && IsRootedWindowsPath(currentExecutablePath) &&
            string.Equals(target, Normalize(currentExecutablePath), StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        var directory = DirectoryNameOf(target);
        return string.Equals(FileNameOf(directory), InstallFolderName, StringComparison.OrdinalIgnoreCase);
    }

    // Windows path rules are used explicitly: this policy takes the same
    // decision on the Linux build host and on the Windows machine.
    private static string FileNameOf(string? path)
    {
        if (string.IsNullOrEmpty(path)) return string.Empty;
        var index = path.LastIndexOfAny(new[] { '\\', '/' });
        return index >= 0 ? path[(index + 1)..] : path;
    }

    private static string DirectoryNameOf(string path)
    {
        var index = path.LastIndexOfAny(new[] { '\\', '/' });
        return index > 0 ? path[..index] : string.Empty;
    }

    private static string Normalize(string path)
    {
        var trimmed = path.Trim().Replace('/', '\\');
        var end = trimmed.Length;
        while (end > 3 && trimmed[end - 1] == '\\') end--;
        return trimmed[..end];
    }

    private static bool IsRootedWindowsPath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return false;
        var value = path.Trim();
        return value.StartsWith(@"\\", StringComparison.Ordinal) ||
               (value.Length >= 3 && char.IsLetter(value[0]) && value[1] == ':' &&
                (value[2] == '\\' || value[2] == '/'));
    }
}
