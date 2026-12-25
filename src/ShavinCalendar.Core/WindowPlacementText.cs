using System.Globalization;

namespace ShavinCalendar.Core;

/// <summary>
/// Invariant text form of a full-window placement: device-pixel position plus a
/// DIP size, and the presentation the window was left in. One atomic registry
/// value keeps a crash from pairing the position of one save with the size (or
/// the maximized flag) of another, and a malformed or non-finite value is
/// rejected so a damaged entry falls back to the computed placement.
/// </summary>
public static class WindowPlacementText
{
    /// <summary>The current form: placement plus presentation.</summary>
    public const string Tag = "wp2";

    /// <summary>The windowed-only form written by earlier builds.</summary>
    public const string LegacyTag = "wp1";

    private const char Separator = '|';

    private const string NormalToken = "normal";
    private const string MaximizedToken = "maximized";

    public static string Format(WindowPlacement placement) =>
        Format(placement, WindowPresentation.Normal);

    /// <summary>
    /// Genuine fullscreen is never written: a crash or a shutdown inside
    /// fullscreen must reopen the window in the presentation the user chose,
    /// not over the whole monitor with the taskbar hidden.
    /// </summary>
    public static string Format(WindowPlacement placement, WindowPresentation presentation) => string.Concat(
        Tag,
        Separator.ToString(),
        DockPosition.Format(placement.LeftPx),
        Separator.ToString(),
        DockPosition.Format(placement.TopPx),
        Separator.ToString(),
        DockPosition.Format(placement.WidthDip),
        Separator.ToString(),
        DockPosition.Format(placement.HeightDip),
        Separator.ToString(),
        presentation == WindowPresentation.Maximized ? MaximizedToken : NormalToken);

    public static bool TryParse(string? text, out WindowPlacement placement) =>
        TryParse(text, out placement, out _);

    /// <summary>
    /// Accepts the current form and the windowed-only legacy form, which is read
    /// as a normal (never maximized) window so a build that never stored a
    /// presentation cannot open a maximized surface the user never chose.
    /// </summary>
    public static bool TryParse(
        string? text, out WindowPlacement placement, out WindowPresentation presentation)
    {
        placement = default;
        presentation = WindowPresentation.Normal;
        if (string.IsNullOrEmpty(text)) return false;
        var parts = text.Split(Separator);
        var legacy = string.Equals(parts[0], LegacyTag, StringComparison.Ordinal);
        if (!legacy && !string.Equals(parts[0], Tag, StringComparison.Ordinal)) return false;
        if (parts.Length != (legacy ? 5 : 6)) return false;
        if (!TryParseFinite(parts[1], out var left) ||
            !TryParseFinite(parts[2], out var top) ||
            !TryParseFinite(parts[3], out var width) ||
            !TryParseFinite(parts[4], out var height))
        {
            return false;
        }
        if (width <= 0 || height <= 0) return false;
        if (!legacy)
        {
            if (string.Equals(parts[5], MaximizedToken, StringComparison.Ordinal))
            {
                presentation = WindowPresentation.Maximized;
            }
            else if (!string.Equals(parts[5], NormalToken, StringComparison.Ordinal))
            {
                return false;
            }
        }
        placement = new WindowPlacement(left, top, width, height);
        return true;
    }

    private static bool TryParseFinite(string text, out double value) =>
        double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value) &&
        double.IsFinite(value);
}
