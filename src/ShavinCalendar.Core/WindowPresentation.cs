namespace ShavinCalendar.Core;

/// <summary>
/// The three desktop presentations of the full window. Fullscreen is not a
/// fourth surface: it is the full surface drawn over the whole monitor,
/// including the taskbar area a maximized window leaves alone.
/// </summary>
public enum WindowPresentation
{
    Normal,
    Maximized,
    Fullscreen
}

/// <summary>
/// The state captured before entering fullscreen. The placement is the box to
/// return to when the presentation was normal; a maximized presentation only
/// needs the flag because Windows owns the maximized box.
/// </summary>
public readonly record struct WindowPresentationSnapshot(
    WindowPresentation Presentation, WindowPlacement Placement);

/// <summary>
/// Pure policy for the genuine desktop fullscreen state and for restoring the
/// previous window state afterwards. Kept in Core so the monitor bounds,
/// taskbar-aware fullscreen box and off-screen restore clamp can be tested on a
/// non-Windows build host.
/// </summary>
public static class WindowPresentationPlanner
{
    /// <summary>Gap kept between a restored window and the work-area edge.</summary>
    public const double RestoreMarginDip = 8;

    /// <summary>
    /// Genuine fullscreen covers the monitor's full bounds. A maximized window
    /// covers the work area instead, so the two boxes differ by the taskbar and
    /// any other appbar; this is what makes fullscreen distinguishable from
    /// maximized rather than a larger window.
    /// </summary>
    public static WindowPlacement FullscreenBox(MonitorWorkArea monitorBounds)
    {
        var scale = DockGeometry.SafeScale(monitorBounds.Scale);
        return new WindowPlacement(
            monitorBounds.Left,
            monitorBounds.Top,
            Math.Max(1, monitorBounds.Width / scale),
            Math.Max(1, monitorBounds.Height / scale));
    }

    /// <summary>The box Windows uses for a maximized window: the work area.</summary>
    public static WindowPlacement MaximizedBox(MonitorWorkArea workArea)
    {
        var scale = DockGeometry.SafeScale(workArea.Scale);
        return new WindowPlacement(
            workArea.Left,
            workArea.Top,
            Math.Max(1, workArea.Width / scale),
            Math.Max(1, workArea.Height / scale));
    }

    public static WindowPresentationSnapshot Capture(
        WindowPresentation presentation, WindowPlacement placement) => new(presentation, placement);

    /// <summary>
    /// The presentation of a full window that has never been placed by the
    /// user: maximized inside the monitor's work area, with the documented
    /// windowed box as the restore-down size. A first opening that fills the
    /// usable desktop is what a desktop application is expected to do, and the
    /// restore box means the maximize control still has somewhere to go.
    /// </summary>
    public static WindowPresentationSnapshot FirstOpen(
        MonitorWorkArea workArea,
        double widthDip,
        double heightDip,
        double minWidthDip,
        double minHeightDip)
    {
        var placement = DockGeometry.PlaceFull(widthDip, heightDip, minWidthDip, minHeightDip, workArea);
        return new WindowPresentationSnapshot(WindowPresentation.Maximized, placement);
    }

    /// <summary>
    /// Restores a windowed snapshot into the monitor that now owns it. A box
    /// that still fits the work area is returned exactly; one that does not is
    /// shrunk and clamped inside the work area with a visible margin, so a
    /// window saved on a display that was unplugged can never be restored
    /// off-screen. A maximized snapshot stays maximized (its placement is the
    /// restore-down box, so it is clamped like any other); fullscreen is never a
    /// restore target.
    /// </summary>
    public static WindowPresentationSnapshot Restore(
        WindowPresentationSnapshot snapshot,
        IReadOnlyList<MonitorWorkArea> monitors,
        double marginDip = RestoreMarginDip)
    {
        var presentation = snapshot.Presentation == WindowPresentation.Maximized
            ? WindowPresentation.Maximized
            : WindowPresentation.Normal;
        if (monitors is null || monitors.Count == 0)
        {
            return snapshot with { Presentation = WindowPresentation.Normal };
        }

        var index = DockGeometry.FindMonitorIndexForPlacement(monitors, snapshot.Placement);
        if (index < 0) index = 0;
        var area = monitors[index];
        var scale = DockGeometry.SafeScale(area.Scale);
        var originalWidthDip = Math.Max(1, snapshot.Placement.WidthDip);
        var originalHeightDip = Math.Max(1, snapshot.Placement.HeightDip);
        var originalWidthPx = originalWidthDip * scale;
        var originalHeightPx = originalHeightDip * scale;

        // A window that is still fully inside the work area restores exactly:
        // the margin is a rescue for a box that no longer fits, not a rewrite
        // of the geometry the user chose.
        if (snapshot.Placement.LeftPx >= area.Left &&
            snapshot.Placement.TopPx >= area.Top &&
            snapshot.Placement.LeftPx + originalWidthPx <= area.Right &&
            snapshot.Placement.TopPx + originalHeightPx <= area.Bottom)
        {
            return new WindowPresentationSnapshot(
                presentation,
                snapshot.Placement with { WidthDip = originalWidthDip, HeightDip = originalHeightDip });
        }

        var margin = double.IsFinite(marginDip) && marginDip > 0 ? marginDip : 0;
        var marginPx = margin * scale;

        var widthDip = Math.Min(
            originalWidthDip,
            Math.Max(1, (area.Width - (2 * marginPx)) / scale));
        var heightDip = Math.Min(
            originalHeightDip,
            Math.Max(1, (area.Height - (2 * marginPx)) / scale));

        var (leftPx, topPx) = DockGeometry.ClampIntoWorkArea(
            snapshot.Placement.LeftPx,
            snapshot.Placement.TopPx,
            widthDip * scale,
            heightDip * scale,
            area,
            marginPx);

        return new WindowPresentationSnapshot(
            presentation,
            new WindowPlacement(leftPx, topPx, widthDip, heightDip));
    }
}
