using System.Globalization;

namespace ShavinCalendar.Core;

/// <summary>
/// Invariant text form of the persisted dock position. A stored value is only
/// trusted when both coordinates parse as finite numbers; NaN, infinity and
/// malformed text fall back to the default placement instead of moving the
/// window to an unusable coordinate.
/// </summary>
public static class DockPosition
{
    /// <summary>
    /// Canonical positions are device pixels: the only coordinate space that
    /// means the same thing on displays with different DPI scales. The tag lets
    /// a legacy DIP pair be told apart from a canonical value.
    /// </summary>
    public const string CanonicalTag = "px";

    public const int CanonicalVersion = 1;

    private const char Separator = '|';

    public static string Format(double value) => value.ToString("R", CultureInfo.InvariantCulture);

    /// <summary>Legacy text form: two DIP coordinates in invariant text.</summary>
    public static bool TryParse(string? left, string? top, out double leftValue, out double topValue) =>
        TryParsePair(left, top, out leftValue, out topValue);

    /// <summary>
    /// Canonical text form of a device-pixel position, e.g. <c>px1|1512|843</c>.
    /// Keeping the pair in one value makes the save atomic: a crash can never
    /// leave the left coordinate of one save next to the top of another.
    /// </summary>
    public static string FormatCanonical(double leftPx, double topPx) =>
        string.Concat(
            CanonicalTag,
            CanonicalVersion.ToString(CultureInfo.InvariantCulture),
            Separator.ToString(),
            Format(leftPx),
            Separator.ToString(),
            Format(topPx));

    public static bool TryParseCanonical(string? text, out double leftPx, out double topPx)
    {
        leftPx = 0;
        topPx = 0;
        if (string.IsNullOrEmpty(text)) return false;
        var parts = text.Split(Separator);
        if (parts.Length != 3) return false;
        var tag = string.Concat(CanonicalTag, CanonicalVersion.ToString(CultureInfo.InvariantCulture));
        if (!string.Equals(parts[0], tag, StringComparison.Ordinal)) return false;
        return TryParsePair(parts[1], parts[2], out leftPx, out topPx);
    }

    private static bool TryParsePair(string? left, string? top, out double leftValue, out double topValue)
    {
        leftValue = 0;
        topValue = 0;
        if (!double.TryParse(left, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsedLeft) ||
            !double.TryParse(top, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsedTop))
        {
            return false;
        }
        if (!double.IsFinite(parsedLeft) || !double.IsFinite(parsedTop)) return false;
        leftValue = parsedLeft;
        topValue = parsedTop;
        return true;
    }
}
