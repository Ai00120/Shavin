namespace ShavinCalendar.Core;

/// <summary>
/// What the pointer is over in a borderless desktop window. The host maps each
/// value to the matching Win32 hit-test code, so the window keeps native
/// behaviour (move, edge resize, caption buttons, Snap Layouts) without a drawn
/// non-client frame.
/// </summary>
public enum WindowHitArea
{
    Client,
    Caption,
    ResizeLeft,
    ResizeRight,
    ResizeTop,
    ResizeBottom,
    ResizeTopLeft,
    ResizeTopRight,
    ResizeBottomLeft,
    ResizeBottomRight,
    Minimize,
    Maximize,
    Close
}

/// <summary>A rectangle in DIPs relative to the window's client box.</summary>
public readonly record struct WindowChromeRect(double Left, double Top, double Width, double Height)
{
    public bool IsValid =>
        double.IsFinite(Left) && double.IsFinite(Top) &&
        double.IsFinite(Width) && double.IsFinite(Height) &&
        Width > 0 && Height > 0;

    public double Right => Left + Width;

    public double Bottom => Top + Height;

    public bool Contains(double x, double y) => x >= Left && x < Right && y >= Top && y < Bottom;
}

/// <summary>
/// The caption geometry the page reports for the full window: the drag strip
/// and the three window buttons, all in DIPs relative to the client box. The
/// page owns the layout, so the host only accepts a strip that starts near the
/// top and is short enough to be a caption; anything else is treated as "no
/// chrome" and the window keeps a plain client area.
/// </summary>
public readonly record struct WindowChrome(
    WindowChromeRect Drag,
    WindowChromeRect Minimize,
    WindowChromeRect Maximize,
    WindowChromeRect Close,
    IReadOnlyList<WindowChromeRect>? Content = null)
{
    public static WindowChrome None => default;

    public bool IsUsable =>
        Drag.IsValid &&
        Drag.Top >= 0 &&
        Drag.Top <= WindowFrameHitTest.MaxCaptionTopDip &&
        Drag.Height <= WindowFrameHitTest.MaxCaptionHeightDip;
}

/// <summary>
/// Hit testing for the full desktop window, kept pure so the geometry can be
/// tested on a non-Windows build host. The window is borderless and transparent
/// for the dock and the popup, so it has no drawn non-client area at all; a
/// real Windows window instead reports the edge as a resize border and the
/// caption as a caption. That is what makes edge and corner resizing, a
/// native move with Aero Snap, double-click maximize and the Windows 11 Snap
/// Layouts flyout work without giving up the shared composition surface.
/// </summary>
public static class WindowFrameHitTest
{
    /// <summary>Thickness of the resize border, in DIPs.</summary>
    public const double ResizeBorderDip = 8;

    /// <summary>Tallest box that may still be treated as a caption strip.</summary>
    public const double MaxCaptionHeightDip = 160;

    /// <summary>
    /// How far below the top edge the caption strip may start. The page paints
    /// the header inside its own surface padding, so the strip is not flush with
    /// the client edge; the bound keeps a report that starts in the middle of
    /// the surface from being trusted.
    /// </summary>
    public const double MaxCaptionTopDip = 96;

    /// <summary>
    /// Classifies a pointer position given in DIPs relative to the client box.
    /// The outer border wins over the caption, because a real window resizes
    /// from its very edge even where the caption starts; the caption buttons win
    /// over the drag strip, because they sit inside it.
    /// </summary>
    public static WindowHitArea HitTest(
        double xDip,
        double yDip,
        double widthDip,
        double heightDip,
        bool resizable,
        WindowChrome chrome)
    {
        if (!double.IsFinite(xDip) || !double.IsFinite(yDip) ||
            !double.IsFinite(widthDip) || !double.IsFinite(heightDip) ||
            widthDip <= 0 || heightDip <= 0)
        {
            return WindowHitArea.Client;
        }
        if (xDip < 0 || yDip < 0 || xDip >= widthDip || yDip >= heightDip)
        {
            return WindowHitArea.Client;
        }

        // A window smaller than three borders keeps a usable middle instead of
        // becoming one solid resize edge.
        var border = Math.Min(ResizeBorderDip, Math.Min(widthDip, heightDip) / 3);
        if (resizable && border > 0)
        {
            var left = xDip < border;
            var right = xDip >= widthDip - border;
            var top = yDip < border;
            var bottom = yDip >= heightDip - border;
            if (top && left) return WindowHitArea.ResizeTopLeft;
            if (top && right) return WindowHitArea.ResizeTopRight;
            if (bottom && left) return WindowHitArea.ResizeBottomLeft;
            if (bottom && right) return WindowHitArea.ResizeBottomRight;
            if (left) return WindowHitArea.ResizeLeft;
            if (right) return WindowHitArea.ResizeRight;
            if (top) return WindowHitArea.ResizeTop;
            if (bottom) return WindowHitArea.ResizeBottom;
        }

        if (chrome.IsUsable)
        {
            if (chrome.Close.IsValid && chrome.Close.Contains(xDip, yDip)) return WindowHitArea.Close;
            if (chrome.Maximize.IsValid && chrome.Maximize.Contains(xDip, yDip)) return WindowHitArea.Maximize;
            if (chrome.Minimize.IsValid && chrome.Minimize.Contains(xDip, yDip)) return WindowHitArea.Minimize;
            // The header also holds page controls (search, quick view,
            // fullscreen). They are inside the caption strip but must stay
            // clickable, so they are reported as client islands.
            if (IsContent(chrome.Content, xDip, yDip)) return WindowHitArea.Client;
            if (chrome.Drag.Contains(xDip, yDip)) return WindowHitArea.Caption;
        }

        return WindowHitArea.Client;
    }

    private static bool IsContent(IReadOnlyList<WindowChromeRect>? content, double xDip, double yDip)
    {
        if (content is null) return false;
        for (var index = 0; index < content.Count; index++)
        {
            var rect = content[index];
            if (rect.IsValid && rect.Contains(xDip, yDip)) return true;
        }
        return false;
    }

    /// <summary>True when the area is one of the three caption buttons.</summary>
    public static bool IsCaptionButton(WindowHitArea area) =>
        area is WindowHitArea.Minimize or WindowHitArea.Maximize or WindowHitArea.Close;
}
