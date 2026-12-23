namespace ShavinCalendar.Core;

/// <summary>
/// The pointer region relative to the dock and popup boxes. The two boxes are
/// two presentations of one native window, so the pointer that travels from the
/// dock to the popup crosses the desktop and delivers no page event at all.
/// </summary>
public enum PointerRegion
{
    Outside,
    Dock,
    Crossing,
    Popup
}

/// <summary>
/// Pure geometry for the dock -> popup pointer crossing. Kept out of MainWindow
/// so the classification is testable on a non-Windows build host. Every
/// coordinate is a device pixel in the same screen space as GetCursorPos and
/// GetWindowRect, so no DIP conversion happens here.
/// </summary>
public static class HoverCrossing
{
    /// <summary>
    /// A small tolerance so a pointer resting on the last pixel of a box still
    /// counts as inside it instead of falling through to "outside".
    /// </summary>
    public const double DefaultMarginPx = 2;

    public static PointerRegion Classify(
        double cursorX,
        double cursorY,
        double dockLeft,
        double dockTop,
        double dockRight,
        double dockBottom,
        double popupLeft,
        double popupTop,
        double popupRight,
        double popupBottom,
        double margin = DefaultMarginPx)
    {
        if (!double.IsFinite(cursorX) || !double.IsFinite(cursorY) ||
            !double.IsFinite(dockLeft) || !double.IsFinite(dockTop) ||
            !double.IsFinite(dockRight) || !double.IsFinite(dockBottom) ||
            !double.IsFinite(popupLeft) || !double.IsFinite(popupTop) ||
            !double.IsFinite(popupRight) || !double.IsFinite(popupBottom))
        {
            return PointerRegion.Outside;
        }

        var tolerance = double.IsFinite(margin) && margin > 0 ? margin : 0;

        if (Inside(cursorX, cursorY, dockLeft, dockTop, dockRight, dockBottom, tolerance))
        {
            return PointerRegion.Dock;
        }

        if (Inside(cursorX, cursorY, popupLeft, popupTop, popupRight, popupBottom, tolerance))
        {
            return PointerRegion.Popup;
        }

        // DockGeometry places the popup beside the dock (12 DIP above it, or
        // below when there is no room above), so the safe corridor is the band
        // between the two boxes over their shared horizontal span.
        var gapAbove = popupBottom <= dockTop;
        var gapBelow = dockBottom <= popupTop;
        if (!gapAbove && !gapBelow) return PointerRegion.Outside;

        var corridorLeft = Math.Max(dockLeft, popupLeft);
        var corridorRight = Math.Min(dockRight, popupRight);
        if (corridorRight < corridorLeft)
        {
            // The boxes do not share a horizontal span; a vertical corridor
            // would claim points the pointer never travels over.
            return PointerRegion.Outside;
        }

        var corridorTop = gapAbove ? popupBottom : dockBottom;
        var corridorBottom = gapAbove ? dockTop : popupTop;
        return Inside(cursorX, cursorY, corridorLeft, corridorTop, corridorRight, corridorBottom, tolerance)
            ? PointerRegion.Crossing
            : PointerRegion.Outside;
    }

    /// <summary>The bridge name the UI machine accepts.</summary>
    public static string RegionName(PointerRegion region) => region switch
    {
        PointerRegion.Dock => "dock",
        PointerRegion.Crossing => "crossing",
        PointerRegion.Popup => "popup",
        _ => "outside"
    };

    private static bool Inside(
        double x, double y, double left, double top, double right, double bottom, double tolerance) =>
        x >= left - tolerance && x <= right + tolerance &&
        y >= top - tolerance && y <= bottom + tolerance;
}
