namespace ShavinCalendar.Core;

[Flags]
public enum DockSnapEdges
{
    None = 0,
    Left = 1,
    Top = 2,
    Right = 4,
    Bottom = 8
}

public readonly record struct DockSnapResult(double Left, double Top, DockSnapEdges Edges)
{
    public bool Snapped => Edges != DockSnapEdges.None;
}

/// <summary>
/// Pure dock position policy shared by the WPF host: keep the dock inside the
/// current work area and pull it to an edge when it was released within the
/// configured distance. Kept out of MainWindow so the geometry can be tested
/// on a non-Windows build host.
/// </summary>
public static class DockSnap
{
    public const int MinDistance = 0;
    public const int MaxDistance = 64;
    public const int DefaultDistance = 24;
    // Gap kept between the dock window and the work-area edge.
    public const double EdgeMargin = 8;

    public static int ClampDistance(int value) => Math.Clamp(value, MinDistance, MaxDistance);

    public static DockSnapResult Snap(
        double left,
        double top,
        double width,
        double height,
        double workLeft,
        double workTop,
        double workRight,
        double workBottom,
        int snapDistance)
    {
        var minLeft = workLeft + EdgeMargin;
        var minTop = workTop + EdgeMargin;
        var maxLeft = workRight - width - EdgeMargin;
        var maxTop = workBottom - height - EdgeMargin;

        var clampedLeft = Clamp(left, minLeft, maxLeft);
        var clampedTop = Clamp(top, minTop, maxTop);
        var distance = ClampDistance(snapDistance);
        if (distance == 0) return new DockSnapResult(clampedLeft, clampedTop, DockSnapEdges.None);

        var edges = DockSnapEdges.None;
        if (Math.Abs(clampedLeft - minLeft) <= distance)
        {
            clampedLeft = minLeft;
            edges |= DockSnapEdges.Left;
        }
        else if (Math.Abs(clampedLeft - maxLeft) <= distance)
        {
            clampedLeft = maxLeft;
            edges |= DockSnapEdges.Right;
        }

        if (Math.Abs(clampedTop - minTop) <= distance)
        {
            clampedTop = minTop;
            edges |= DockSnapEdges.Top;
        }
        else if (Math.Abs(clampedTop - maxTop) <= distance)
        {
            clampedTop = maxTop;
            edges |= DockSnapEdges.Bottom;
        }

        return new DockSnapResult(clampedLeft, clampedTop, edges);
    }

    private static double Clamp(double value, double min, double max) =>
        max < min ? min : Math.Min(Math.Max(value, min), max);
}
