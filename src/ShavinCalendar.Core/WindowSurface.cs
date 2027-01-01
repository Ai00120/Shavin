namespace ShavinCalendar.Core;

/// <summary>
/// The native window shape for one surface. A square surface (full, maximized
/// or fullscreen) owns the window rectangle; the dock edge island and the popup
/// card are rounded so their transparent corners are also outside the hit
/// region.
/// </summary>
public readonly record struct WindowRegionPlan(bool Square, int WidthPx, int HeightPx, int RadiusPx)
{
    public static WindowRegionPlan SquareSurface { get; } = new(true, 0, 0, 0);

    /// <summary>
    /// Identity of the painted shape. Re-applying the same shape is a no-op;
    /// a different one means the composition surface belongs to a new box and
    /// has to be rebuilt (a stale blur or shadow is cached per box).
    /// </summary>
    public string Signature => Square ? "square" : $"{WidthPx}x{HeightPx}:{RadiusPx}";
}

/// <summary>
/// Pure geometry for the three window surfaces. Kept in Core so the dock and
/// popup corner radii and the DPI scaling can be tested on a non-Windows build
/// host; the WPF shell only applies the result with <c>SetWindowRgn</c>.
/// </summary>
public static class WindowSurface
{
    /// <summary>
    /// Popup region radius in DIPs; mirrors the 24 px CSS card radius.
    /// </summary>
    public const int PopupCornerRadiusDip = 44;

    /// <summary>
    /// Plans the native region for the current surface. The actual layout box
    /// wins over the assigned width/height because the layout pass is what the
    /// painted surface matches; a not-yet-measured window falls back to the
    /// assigned box so the first region is still correct.
    /// </summary>
    public static WindowRegionPlan Plan(
        string? mode,
        bool fullscreen,
        bool maximized,
        double actualWidth,
        double actualHeight,
        double width,
        double height,
        double dpiScaleX,
        double dpiScaleY)
    {
        if (fullscreen || maximized || string.Equals(mode, "full", StringComparison.Ordinal))
            return WindowRegionPlan.SquareSurface;

        var logicalWidth = actualWidth > 0 ? actualWidth : width;
        var logicalHeight = actualHeight > 0 ? actualHeight : height;
        var scaleX = DockGeometry.SafeScale(dpiScaleX);
        var scaleY = DockGeometry.SafeScale(dpiScaleY);
        var widthPx = (int)Math.Max(1, Math.Round(logicalWidth * scaleX));
        var heightPx = (int)Math.Max(1, Math.Round(logicalHeight * scaleY));
        // The dock is a circle in a square native window, so its corner
        // diameter is the whole window height (== width): a full circle
        // region, never a fixed fraction of the box.  The popup keeps the
        // shared card radius.
        var radius = string.Equals(mode, "dock", StringComparison.Ordinal)
            ? heightPx
            : (int)Math.Max(1, Math.Round(PopupCornerRadiusDip * scaleX));
        return new WindowRegionPlan(false, widthPx, heightPx, radius);
    }
}
