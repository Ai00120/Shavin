using System.Globalization;

namespace ShavinCalendar.Core;

/// <summary>
/// Invariant text form of a full-window placement: device-pixel position plus a
/// DIP size. One atomic registry value keeps a crash from pairing the position
/// of one save with the size of another, and a malformed or non-finite value is
/// rejected so a damaged entry falls back to the computed placement.
/// </summary>
public static class WindowPlacementText
{
    public const string Tag = "wp1";

    private const char Separator = '|';

    public static string Format(WindowPlacement placement) => string.Concat(
        Tag,
        Separator.ToString(),
        DockPosition.Format(placement.LeftPx),
        Separator.ToString(),
        DockPosition.Format(placement.TopPx),
        Separator.ToString(),
        DockPosition.Format(placement.WidthDip),
        Separator.ToString(),
        DockPosition.Format(placement.HeightDip));

    public static bool TryParse(string? text, out WindowPlacement placement)
    {
        placement = default;
        if (string.IsNullOrEmpty(text)) return false;
        var parts = text.Split(Separator);
        if (parts.Length != 5 || !string.Equals(parts[0], Tag, StringComparison.Ordinal)) return false;
        if (!TryParseFinite(parts[1], out var left) ||
            !TryParseFinite(parts[2], out var top) ||
            !TryParseFinite(parts[3], out var width) ||
            !TryParseFinite(parts[4], out var height))
        {
            return false;
        }
        if (width <= 0 || height <= 0) return false;
        placement = new WindowPlacement(left, top, width, height);
        return true;
    }

    private static bool TryParseFinite(string text, out double value) =>
        double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value) &&
        double.IsFinite(value);
}
