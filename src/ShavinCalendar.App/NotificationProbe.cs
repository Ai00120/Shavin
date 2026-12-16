using Microsoft.Win32;
using ShavinCalendar.Core;

namespace ShavinCalendar;

/// <summary>
/// Reads the two per-user Windows switches that decide whether a tray balloon or
/// a toast is actually shown (P5-04 / AC-4).  Both keys are documented and
/// stable; Focus Assist has no equivalent documented value and stays a
/// documented limitation (docs/REMINDER_SCHEDULER_FA.md).
/// </summary>
internal static class NotificationProbe
{
    private const string ToastKey = @"Software\Microsoft\Windows\CurrentVersion\PushNotifications";
    private const string GlobalToastsKey = @"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings";

    public static NotificationCapability Read() =>
        NotificationCapability.From(
            ReadFlag(ToastKey, "ToastEnabled"),
            ReadFlag(GlobalToastsKey, "NOC_GLOBAL_SETTING_TOASTS_ENABLED"));

    private static bool? ReadFlag(string path, string name)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(path, writable: false);
            return key?.GetValue(name) switch
            {
                int value => value != 0,
                long value => value != 0,
                _ => null
            };
        }
        catch
        {
            // A probe that cannot read anything reports "unknown" instead of
            // claiming the notifications are off.
            return null;
        }
    }
}
