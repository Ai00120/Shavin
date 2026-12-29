using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using ShavinCalendar.Core;

namespace ShavinCalendar;

/// <summary>
/// Removes the Startup-folder shortcut older preview builds created. The
/// checked installer registers the HKCU Run entry only, so a leftover shortcut
/// would start a second process at every sign-in and race the first one.
///
/// The target is resolved through the Windows shell and checked by the pure
/// <see cref="StartupShortcutPolicy"/>; when it cannot be resolved the file is
/// left in place, because an unverified shortcut is never deleted.
/// </summary>
internal static class LegacyStartupShortcut
{
    public static void RemoveIfOwned()
    {
        string path;
        try
        {
            var startup = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
            if (string.IsNullOrWhiteSpace(startup)) return;
            path = Path.Combine(startup, StartupShortcutPolicy.ShortcutFileName);
            if (!File.Exists(path)) return;
        }
        catch (Exception error)
        {
            AppLog.Exception("LegacyStartupShortcutLookup", error);
            return;
        }

        var target = ResolveTarget(path);
        if (!StartupShortcutPolicy.IsOwnedShortcut(path, target, Environment.ProcessPath))
        {
            AppLog.Info("Legacy startup shortcut kept. Reason=not-owned");
            return;
        }

        try
        {
            File.Delete(path);
            AppLog.Info("Legacy startup shortcut removed.");
        }
        catch (Exception error)
        {
            AppLog.Exception("LegacyStartupShortcutDelete", error);
        }
    }

    private static string? ResolveTarget(string shortcutPath)
    {
        // WScript.Shell is the documented way to read a .lnk target without a
        // COM interop assembly. A missing component only means "not verified".
        var shellType = Type.GetTypeFromProgID("WScript.Shell");
        if (shellType is null) return null;

        object? shell = null;
        object? shortcut = null;
        try
        {
            shell = Activator.CreateInstance(shellType);
            if (shell is null) return null;
            shortcut = shellType.InvokeMember(
                "CreateShortcut",
                BindingFlags.InvokeMethod,
                binder: null,
                target: shell,
                args: new object[] { shortcutPath });
            return shortcut?.GetType().InvokeMember(
                "TargetPath",
                BindingFlags.GetProperty,
                binder: null,
                target: shortcut,
                args: null) as string;
        }
        catch (Exception error)
        {
            AppLog.Exception("LegacyStartupShortcutResolve", error);
            return null;
        }
        finally
        {
            ReleaseCom(shortcut);
            ReleaseCom(shell);
        }
    }

    private static void ReleaseCom(object? value)
    {
        if (value is null || !Marshal.IsComObject(value)) return;
        try { Marshal.ReleaseComObject(value); } catch { }
    }
}
