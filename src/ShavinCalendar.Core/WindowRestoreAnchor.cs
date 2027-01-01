namespace ShavinCalendar.Core;

/// <summary>
/// Where a maximized Full window goes when a title-bar drag restores it. The
/// pointer keeps the same horizontal fraction of the window it had on the
/// maximized box, and the same distance below the top edge (capped to the
/// restored height), so the window does not jump away from the header. The
/// result is kept inside the monitor work area. Pure, so the geometry can be
/// tested on a non-Windows build host.
/// </summary>
public static class WindowRestoreAnchor
{
    /// <summary>
    /// All positions and sizes are device pixels. The restored size is the
    /// restore-down box already converted to the maximized monitor's pixels.
    /// A non-finite input returns the work-area origin instead of a NaN box.
    /// </summary>
    public static (double Left, double Top) Anchor(
        double cursorXPx,
        double cursorYPx,
        double maximizedLeftPx,
        double maximizedTopPx,
        double maximizedWidthPx,
        double restoreWidthPx,
        double restoreHeightPx,
        MonitorWorkArea area)
    {
        if (!IsFinite(cursorXPx, cursorYPx, maximizedLeftPx, maximizedTopPx, maximizedWidthPx,
                restoreWidthPx, restoreHeightPx, area.Left, area.Top, area.Right, area.Bottom))
        {
            return (area.Left, area.Top);
        }

        var width = Math.Max(1, restoreWidthPx);
        var height = Math.Max(1, restoreHeightPx);
        var fraction = Math.Clamp((cursorXPx - maximizedLeftPx) / Math.Max(1, maximizedWidthPx), 0, 1);
        var headerOffset = Math.Clamp(cursorYPx - maximizedTopPx, 0, height - 1);

        var left = cursorXPx - fraction * width;
        var top = cursorYPx - headerOffset;
        return DockGeometry.ClampIntoWorkArea(left, top, width, height, area, 0);
    }

    private static bool IsFinite(params double[] values)
    {
        foreach (var value in values)
        {
            if (!double.IsFinite(value)) return false;
        }
        return true;
    }
}
