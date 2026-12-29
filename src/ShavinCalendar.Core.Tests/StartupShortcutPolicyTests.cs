using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class StartupShortcutPolicyTests
{
    private const string Shortcut = @"C:\Users\me\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\Shavin Calendar.lnk";
    private const string InstalledExe = @"C:\Users\me\AppData\Local\Programs\ShavinCalendar\ShavinCalendar.exe";

    [Fact]
    public void A_shortcut_to_the_running_executable_is_owned()
    {
        Assert.True(StartupShortcutPolicy.IsOwnedShortcut(Shortcut, InstalledExe, InstalledExe));
    }

    [Fact]
    public void A_shortcut_to_the_installer_default_folder_is_legacy_shavin()
    {
        // The checked installer installs into %LOCALAPPDATA%\Programs\ShavinCalendar.
        const string legacy = @"C:\Users\me\AppData\Local\Programs\ShavinCalendar\ShavinCalendar.exe";
        Assert.True(StartupShortcutPolicy.IsOwnedShortcut(Shortcut, legacy, currentExecutablePath: null));
    }

    [Fact]
    public void A_forward_slash_variant_of_the_legacy_target_is_owned()
    {
        const string legacy = "C:/Users/me/AppData/Local/Programs/ShavinCalendar/ShavinCalendar.exe";
        Assert.True(StartupShortcutPolicy.IsOwnedShortcut(Shortcut, legacy, currentExecutablePath: null));
    }

    [Fact]
    public void The_comparison_is_case_insensitive()
    {
        Assert.True(StartupShortcutPolicy.IsOwnedShortcut(
            Shortcut.ToLowerInvariant(),
            InstalledExe.ToUpperInvariant(),
            InstalledExe.ToLowerInvariant()));
    }

    [Fact]
    public void A_shortcut_with_another_name_in_the_startup_folder_is_never_owned()
    {
        const string other = @"C:\Users\me\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\Shavin Calendar - Copy.lnk";
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(other, InstalledExe, InstalledExe));
    }

    [Fact]
    public void A_shortcut_to_another_program_is_never_owned()
    {
        const string other = @"C:\Users\me\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\OneDrive.lnk";
        const string target = @"C:\Users\me\AppData\Local\Microsoft\OneDrive\OneDrive.exe";
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(other, target, InstalledExe));
    }

    [Fact]
    public void A_shavin_named_executable_in_an_unrecognised_folder_is_kept()
    {
        // A portable copy elsewhere is a user choice; only the running
        // executable or the installer's own folder is treated as this install.
        const string portable = @"D:\Tools\Calendar\ShavinCalendar.exe";
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(Shortcut, portable, InstalledExe));
    }

    [Fact]
    public void An_unresolved_target_is_kept()
    {
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(Shortcut, null, InstalledExe));
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(Shortcut, string.Empty, InstalledExe));
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(Shortcut, "   ", InstalledExe));
    }

    [Fact]
    public void A_relative_target_is_kept()
    {
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(Shortcut, @"ShavinCalendar\ShavinCalendar.exe", InstalledExe));
    }

    [Fact]
    public void A_missing_shortcut_path_is_kept()
    {
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(null, InstalledExe, InstalledExe));
        Assert.False(StartupShortcutPolicy.IsOwnedShortcut(string.Empty, InstalledExe, InstalledExe));
    }
}
