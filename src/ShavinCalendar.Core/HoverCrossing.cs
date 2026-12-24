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

        // The popup is a user-draggable box: it may sit beside the dock, above
        // or below it, with or without a shared horizontal span, and possibly
        // on another monitor. The safe corridor is the convex hull of the two
        // boxes without the boxes themselves, i.e. exactly the points on a
        // straight line from the dock box to the popup box, so a pointer aiming
        // at any part of a moved popup stays inside while the corners of the
        // enclosing rectangle remain a real leave.
        return InCorridor(
            cursorX, cursorY,
            dockLeft, dockTop, dockRight, dockBottom,
            popupLeft, popupTop, popupRight, popupBottom,
            tolerance)
            ? PointerRegion.Crossing
            : PointerRegion.Outside;
    }

    /// <summary>
    /// True when the point is inside the travel corridor: a trapezoid whose
    /// edges bridge the two facing sides of the boxes. Two axis-aligned boxes
    /// that do not overlap are separated on at least one axis, and the hull of
    /// the pair is that trapezoid on the separated axis.
    /// </summary>
    private static bool InCorridor(
        double x, double y,
        double dockLeft, double dockTop, double dockRight, double dockBottom,
        double popupLeft, double popupTop, double popupRight, double popupBottom,
        double tolerance)
    {
        if (dockRight <= popupLeft || popupRight <= dockLeft)
        {
            var dockIsLeft = dockRight <= popupLeft;
            var near = dockIsLeft ? dockRight : popupRight;
            var far = dockIsLeft ? popupLeft : dockLeft;
            var fromTop = dockIsLeft ? dockTop : popupTop;
            var toTop = dockIsLeft ? popupTop : dockTop;
            var fromBottom = dockIsLeft ? dockBottom : popupBottom;
            var toBottom = dockIsLeft ? popupBottom : dockBottom;
            var t = Along(near, far, x);
            return Inside(
                x, y, near, Lerp(fromTop, toTop, t), far, Lerp(fromBottom, toBottom, t), tolerance);
        }

        if (dockBottom <= popupTop || popupBottom <= dockTop)
        {
            var dockIsAbove = dockBottom <= popupTop;
            var near = dockIsAbove ? dockBottom : popupBottom;
            var far = dockIsAbove ? popupTop : dockTop;
            var fromLeft = dockIsAbove ? dockLeft : popupLeft;
            var toLeft = dockIsAbove ? popupLeft : dockLeft;
            var fromRight = dockIsAbove ? dockRight : popupRight;
            var toRight = dockIsAbove ? popupRight : dockRight;
            var t = Along(near, far, y);
            return Inside(
                x, y, Lerp(fromLeft, toLeft, t), near, Lerp(fromRight, toRight, t), far, tolerance);
        }

        // Touching or overlapping boxes have no desktop gap to cross, and their
        // union must not become one large safe region.
        return false;
    }

    /// <summary>
    /// Position of the pointer along the gap between the two facing edges,
    /// clamped so a sample beside the gap reads the nearest edge instead of a
    /// point extrapolated outside it.
    /// </summary>
    private static double Along(double nearEdge, double farEdge, double cursor)
    {
        var span = farEdge - nearEdge;
        return span > 0 ? Math.Clamp((cursor - nearEdge) / span, 0, 1) : 0;
    }

    private static double Lerp(double from, double to, double t) => from + ((to - from) * t);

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
