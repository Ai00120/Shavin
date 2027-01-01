namespace ShavinCalendar.Core;

/// <summary>
/// A monitor work area in canonical device pixels plus the scale factor that
/// maps those pixels to the DIP space WPF uses on that monitor.
/// </summary>
public readonly record struct MonitorWorkArea(double Left, double Top, double Right, double Bottom, double Scale)
{
    public double Width => Right - Left;

    public double Height => Bottom - Top;

    /// <summary>The same rectangle expressed in this monitor's DIP space.</summary>
    public MonitorWorkArea InDip()
    {
        var scale = DockGeometry.SafeScale(Scale);
        return new MonitorWorkArea(Left / scale, Top / scale, Right / scale, Bottom / scale, 1);
    }
}

/// <summary>
/// A window box: the position is canonical device pixels and the size is DIPs.
/// The position is applied with SetWindowPos so it never passes through WPF's
/// per-monitor DIP conversion, while the size stays in DIPs to keep the popup
/// readable on every scale.
/// </summary>
public readonly record struct WindowPlacement(double LeftPx, double TopPx, double WidthDip, double HeightDip);

/// <summary>
/// Placement policy for the dock and the windows it opens on multi-monitor and
/// mixed-DPI desktops. Windows reports monitors in device pixels while WPF
/// positions windows in DIPs of the monitor the window is on, so the same DIP
/// coordinate points at a different physical spot on every display. Everything
/// here therefore starts from canonical device pixels and converts with the
/// destination monitor's scale only when a window is placed.
/// </summary>
public static class DockGeometry
{
    // 400% is the largest Windows scale factor. A scale outside this range is a
    // damaged value, not something to multiply coordinates with.
    public const double MinScale = 0.5;
    public const double MaxScale = 4.0;

    // Vertical gap between the dock and the popup it opens, and the inset used
    // when the popup has to shrink to fit a small work area.
    public const double PopupGap = 12;
    public const double PopupShrink = 24;
    // Total inset applied when the full window is sized against the work area.
    public const double FullInset = 40;

    public static double SafeScale(double scale) =>
        double.IsFinite(scale) && scale >= MinScale && scale <= MaxScale ? scale : 1.0;

    public static double ToPhysical(double dip, double scale) => dip * SafeScale(scale);

    public static double ToDip(double physical, double scale) => physical / SafeScale(scale);

    /// <summary>
    /// Index of the monitor that owns a rectangle given in device pixels: the
    /// one with the largest overlap, and when nothing overlaps (a display was
    /// unplugged or the point sits in a gap) the nearest one, so a window can
    /// never be stranded on a display that no longer exists. Returns -1 for an
    /// empty list.
    /// </summary>
    public static int FindMonitorIndex(
        IReadOnlyList<MonitorWorkArea> monitors, double left, double top, double width, double height)
    {
        if (monitors is null || monitors.Count == 0) return -1;

        var best = -1;
        var bestOverlap = 0.0;
        for (var index = 0; index < monitors.Count; index++)
        {
            var overlap = Overlap(left, top, left + width, top + height, monitors[index]);
            if (overlap > bestOverlap)
            {
                bestOverlap = overlap;
                best = index;
            }
        }
        if (best >= 0) return best;

        var bestDistance = double.MaxValue;
        for (var index = 0; index < monitors.Count; index++)
        {
            var area = monitors[index];
            var dx = Math.Max(0, Math.Max(area.Left - (left + width), left - area.Right));
            var dy = Math.Max(0, Math.Max(area.Top - (top + height), top - area.Bottom));
            var distance = dx * dx + dy * dy;
            if (distance < bestDistance)
            {
                bestDistance = distance;
                best = index;
            }
        }
        return best;
    }

    /// <summary>
    /// Index of the monitor that owns a placement whose size is expressed in
    /// DIPs of the monitor it lands on. The size is converted with each
    /// candidate monitor's scale before the overlap is measured, so a window
    /// straddling two displays with different DPI still reports the display
    /// that holds most of its physical box.
    /// </summary>
    public static int FindMonitorIndexForPlacement(
        IReadOnlyList<MonitorWorkArea> monitors, WindowPlacement placement)
    {
        if (monitors is null || monitors.Count == 0) return -1;

        var best = -1;
        var bestOverlap = 0.0;
        for (var index = 0; index < monitors.Count; index++)
        {
            var area = monitors[index];
            var scale = SafeScale(area.Scale);
            var width = Math.Max(1, placement.WidthDip) * scale;
            var height = Math.Max(1, placement.HeightDip) * scale;
            var overlap = Overlap(
                placement.LeftPx, placement.TopPx,
                placement.LeftPx + width, placement.TopPx + height,
                area);
            if (overlap > bestOverlap)
            {
                bestOverlap = overlap;
                best = index;
            }
        }
        if (best >= 0) return best;

        // A placement in a gap between displays (or on a display that was
        // unplugged) belongs to the nearest one by its top-left corner.
        return FindMonitorIndex(monitors, placement.LeftPx, placement.TopPx, 0, 0);
    }

    /// <summary>
    /// Keeps a device-pixel rectangle inside a monitor's work area. The margin
    /// is also in device pixels so it stays a constant DIP gap on every scale.
    /// </summary>
    public static (double Left, double Top) ClampIntoWorkArea(
        double left, double top, double width, double height, MonitorWorkArea area, double margin)
    {
        var safeMargin = double.IsFinite(margin) && margin > 0 ? margin : 0;
        return (
            Clamp(left, area.Left + safeMargin, area.Right - width - safeMargin),
            Clamp(top, area.Top + safeMargin, area.Bottom - height - safeMargin));
    }

    /// <summary>
    /// The dock window box. The canonical position is clamped first, so a stored
    /// point from a display that is gone lands inside the monitor that now owns
    /// it; the result is still in device pixels. The dock is an edge island, so
    /// its width and height differ; this square overload is kept for callers
    /// that model the dock as a square fixture.
    /// </summary>
    public static WindowPlacement PlaceDock(
        double leftPx, double topPx, double sizeDip, MonitorWorkArea area, double marginDip) =>
        PlaceDock(leftPx, topPx, sizeDip, sizeDip, area, marginDip);

    /// <summary>
    /// The edge-island dock box: a circle of widthDip x heightDip DIPs (square at every scale), clamped
    /// inside the monitor work area by a margin that is also measured in device
    /// pixels so it stays a constant DIP gap on every scale.
    /// </summary>
    public static WindowPlacement PlaceDock(
        double leftPx, double topPx, double widthDip, double heightDip,
        MonitorWorkArea area, double marginDip)
    {
        var scale = SafeScale(area.Scale);
        var widthPx = Math.Max(1, widthDip) * scale;
        var heightPx = Math.Max(1, heightDip) * scale;
        var (left, top) = ClampIntoWorkArea(leftPx, topPx, widthPx, heightPx, area, marginDip * scale);
        return new WindowPlacement(left, top, widthDip, heightDip);
    }

    /// <summary>
    /// The popup box next to the dock: above it when there is room, otherwise
    /// below it, always inside the work area of the dock monitor. The geometry is
    /// computed in that monitor's DIP space, so gaps and margins stay constant in
    /// DIPs, and only the final position is converted to device pixels.
    /// </summary>
    public static WindowPlacement PlacePopup(
        double dockLeftPx, double dockTopPx, double dockSizeDip,
        double widthDip, double heightDip, MonitorWorkArea area) =>
        PlacePopup(dockLeftPx, dockTopPx, dockSizeDip, dockSizeDip, widthDip, heightDip, area);

    /// <summary>
    /// The popup box next to the edge-island dock. The island is wider than it
    /// is tall, so the popup flips above/below its height and stays aligned with
    /// its inward edge; the result opens toward the interior of the monitor.
    /// </summary>
    public static WindowPlacement PlacePopup(
        double dockLeftPx, double dockTopPx, double dockWidthDip, double dockHeightDip,
        double widthDip, double heightDip, MonitorWorkArea area)
    {
        var scale = SafeScale(area.Scale);
        var work = area.InDip();
        var margin = DockSnap.EdgeMargin;
        var width = Math.Max(1, Math.Min(widthDip, work.Width - PopupShrink));
        var height = Math.Max(1, Math.Min(heightDip, work.Height - PopupShrink));
        var dockLeft = ToDip(dockLeftPx, scale);
        var dockTop = ToDip(dockTopPx, scale);
        var left = Clamp(dockLeft + dockWidthDip - width, work.Left + margin, work.Right - width - margin);
        var above = dockTop - height - PopupGap;
        var below = dockTop + dockHeightDip + PopupGap;
        var top = Clamp(
            above >= work.Top + margin ? above : below,
            work.Top + margin,
            work.Bottom - height - margin);
        return new WindowPlacement(ToPhysical(left, scale), ToPhysical(top, scale), width, height);
    }

    /// <summary>
    /// The popup box at a user-chosen position, or the default dock-relative
    /// placement when no usable position is stored. A saved box is assigned to
    /// the monitor that owns it (largest overlap, else nearest) and clamped into
    /// that work area, so a taskbar move, a resolution change or a removed
    /// display can never leave the popup off-screen. The stored value stays
    /// untouched here; only a real drag persists a new one.
    /// </summary>
    public static WindowPlacement ResolvePopup(
        bool hasStoredPosition, double storedLeftPx, double storedTopPx,
        double dockLeftPx, double dockTopPx, double dockSizeDip,
        double widthDip, double heightDip,
        IReadOnlyList<MonitorWorkArea> monitors, MonitorWorkArea dockArea) =>
        ResolvePopup(
            hasStoredPosition, storedLeftPx, storedTopPx,
            dockLeftPx, dockTopPx, dockSizeDip, dockSizeDip,
            widthDip, heightDip, monitors, dockArea);

    /// <summary>
    /// The popup box at a user-chosen position, with the edge-island dock box
    /// used for the default placement when no usable position is stored.
    /// </summary>
    public static WindowPlacement ResolvePopup(
        bool hasStoredPosition, double storedLeftPx, double storedTopPx,
        double dockLeftPx, double dockTopPx, double dockWidthDip, double dockHeightDip,
        double widthDip, double heightDip,
        IReadOnlyList<MonitorWorkArea> monitors, MonitorWorkArea dockArea)
    {
        if (!hasStoredPosition || !double.IsFinite(storedLeftPx) || !double.IsFinite(storedTopPx) ||
            monitors is null || monitors.Count == 0)
        {
            return PlacePopup(dockLeftPx, dockTopPx, dockWidthDip, dockHeightDip, widthDip, heightDip, dockArea);
        }

        var index = FindMonitorIndexForPlacement(
            monitors, new WindowPlacement(storedLeftPx, storedTopPx, widthDip, heightDip));
        var area = monitors[Math.Max(0, index)];
        return PlacePopupAt(storedLeftPx, storedTopPx, widthDip, heightDip, area);
    }

    /// <summary>
    /// The popup box at a canonical position on one monitor. The size shrinks
    /// exactly like <see cref="PlacePopup"/> when the work area is smaller than
    /// the popup, and the final position keeps the documented DIP margin.
    /// </summary>
    public static WindowPlacement PlacePopupAt(
        double leftPx, double topPx, double widthDip, double heightDip, MonitorWorkArea area)
    {
        var scale = SafeScale(area.Scale);
        var work = area.InDip();
        var margin = DockSnap.EdgeMargin;
        var width = Math.Max(1, Math.Min(widthDip, work.Width - PopupShrink));
        var height = Math.Max(1, Math.Min(heightDip, work.Height - PopupShrink));
        var left = Clamp(ToDip(leftPx, scale), work.Left + margin, work.Right - width - margin);
        var top = Clamp(ToDip(topPx, scale), work.Top + margin, work.Bottom - height - margin);
        return new WindowPlacement(ToPhysical(left, scale), ToPhysical(top, scale), width, height);
    }

    /// <summary>The full window box, centred on the dock monitor.</summary>
    public static WindowPlacement PlaceFull(
        double preferredWidthDip, double preferredHeightDip,
        double minWidthDip, double minHeightDip, MonitorWorkArea area)
    {
        var scale = SafeScale(area.Scale);
        var work = area.InDip();
        var width = Math.Min(preferredWidthDip, Math.Max(minWidthDip, work.Width - FullInset));
        var height = Math.Min(preferredHeightDip, Math.Max(minHeightDip, work.Height - FullInset));
        return new WindowPlacement(
            ToPhysical(work.Left + (work.Width - width) / 2, scale),
            ToPhysical(work.Top + (work.Height - height) / 2, scale),
            width,
            height);
    }

    private static double Overlap(double left, double top, double right, double bottom, MonitorWorkArea area)
    {
        var width = Math.Min(right, area.Right) - Math.Max(left, area.Left);
        var height = Math.Min(bottom, area.Bottom) - Math.Max(top, area.Top);
        return width <= 0 || height <= 0 ? 0 : width * height;
    }

    private static double Clamp(double value, double min, double max) =>
        max < min ? min : Math.Min(Math.Max(value, min), max);
}
