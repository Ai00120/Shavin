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
    public static string Format(double value) => value.ToString("R", CultureInfo.InvariantCulture);

    public static bool TryParse(string? left, string? top, out double leftValue, out double topValue)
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
