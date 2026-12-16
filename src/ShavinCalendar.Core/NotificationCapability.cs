namespace ShavinCalendar.Core;

/// <summary>
/// Whether Windows will actually show a notification.  The probe is a registry
/// read and lives in the host; this type only interprets it, so the documented
/// answer ("notifications are off, here is why") is testable off Windows.
///
/// A probe that cannot read anything reports <see cref="ReasonUnknown"/> and
/// stays available: claiming "disabled" without evidence would be a guess.
/// </summary>
public sealed record NotificationCapability(bool Available, string Reason)
{
    public const string ReasonEnabled = "enabled";
    public const string ReasonSystemDisabled = "system-disabled";
    public const string ReasonUnknown = "unknown";

    public static NotificationCapability From(bool? toastsEnabled, bool? globalToastsEnabled)
    {
        if (toastsEnabled == false || globalToastsEnabled == false)
            return new NotificationCapability(false, ReasonSystemDisabled);
        if (toastsEnabled == true && globalToastsEnabled == true)
            return new NotificationCapability(true, ReasonEnabled);
        return new NotificationCapability(true, ReasonUnknown);
    }
}
