namespace ShavinCalendar.Core;

/// <summary>
/// Pure follow math for the dock/window move loop. The cursor and the window
/// are both in canonical device pixels, so a one-pixel pointer move is a
/// one-pixel window move on every monitor scale. Kept out of MainWindow so the
/// drag can be tested on a non-Windows build host.
/// </summary>
public static class DockDragFollow
{
    /// <summary>
    /// The window position that keeps the grabbed point under the cursor.
    /// Non-finite input keeps the start position instead of moving to NaN.
    /// </summary>
    public static (double Left, double Top) Follow(
        double startLeftPx,
        double startTopPx,
        double startCursorX,
        double startCursorY,
        double cursorX,
        double cursorY)
    {
        if (!double.IsFinite(startLeftPx) || !double.IsFinite(startTopPx) ||
            !double.IsFinite(startCursorX) || !double.IsFinite(startCursorY) ||
            !double.IsFinite(cursorX) || !double.IsFinite(cursorY))
        {
            return (startLeftPx, startTopPx);
        }

        return (startLeftPx + (cursorX - startCursorX), startTopPx + (cursorY - startCursorY));
    }

    /// <summary>
    /// Whether the followed position is far enough from the start to count as
    /// a real move. A press that never travels must not snap or persist.
    /// </summary>
    public static bool Moved(
        double startLeftPx,
        double startTopPx,
        double leftPx,
        double topPx,
        double minimumPx = 1)
    {
        if (!double.IsFinite(startLeftPx) || !double.IsFinite(startTopPx) ||
            !double.IsFinite(leftPx) || !double.IsFinite(topPx))
        {
            return false;
        }

        // A zero or damaged threshold still requires an actual difference; a
        // press that never travelled is not a move.
        var threshold = double.IsFinite(minimumPx) && minimumPx > 0 ? minimumPx : double.Epsilon;
        return Math.Abs(leftPx - startLeftPx) >= threshold || Math.Abs(topPx - startTopPx) >= threshold;
    }
}
