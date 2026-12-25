using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// Native hit testing for the borderless full window (WIN-WINDOW-01). The window
/// has no drawn non-client area, so the host has to answer WM_NCHITTEST itself:
/// the edge is a resize border, the caption strip is a caption and the three
/// window buttons are caption buttons (which is also what enables the Windows 11
/// Snap Layouts flyout). All of it is geometry, so it is tested here.
/// </summary>
public sealed class WindowFrameHitTestTests
{
    private const double Width = 1100;
    private const double Height = 780;

    // A 56 DIP header with three 36 DIP buttons at its inline end, reported by
    // the page in DIPs relative to the client box.
    private static readonly WindowChrome Chrome = new(
        new WindowChromeRect(0, 0, Width, 56),
        new WindowChromeRect(880, 10, 36, 36),
        new WindowChromeRect(940, 10, 36, 36),
        new WindowChromeRect(1000, 10, 36, 36));

    private static WindowHitArea Hit(double x, double y, bool resizable = true, WindowChrome? chrome = null) =>
        WindowFrameHitTest.HitTest(x, y, Width, Height, resizable, chrome ?? Chrome);

    [Fact]
    public void The_middle_of_the_window_is_the_client_area()
    {
        Assert.Equal(WindowHitArea.Client, Hit(550, 400));
        Assert.Equal(WindowHitArea.Client, Hit(550, 60));
    }

    [Theory]
    [InlineData(2, 400, WindowHitArea.ResizeLeft)]
    [InlineData(1098, 400, WindowHitArea.ResizeRight)]
    [InlineData(550, 2, WindowHitArea.ResizeTop)]
    [InlineData(550, 778, WindowHitArea.ResizeBottom)]
    [InlineData(2, 2, WindowHitArea.ResizeTopLeft)]
    [InlineData(1098, 2, WindowHitArea.ResizeTopRight)]
    [InlineData(2, 778, WindowHitArea.ResizeBottomLeft)]
    [InlineData(1098, 778, WindowHitArea.ResizeBottomRight)]
    public void Every_edge_and_corner_resizes_the_window(double x, double y, WindowHitArea expected)
    {
        Assert.Equal(expected, Hit(x, y));
    }

    [Fact]
    public void A_maximized_or_fixed_window_has_no_resize_border()
    {
        // A maximized window is not resized from its edges, and its caption
        // still moves (which is how dragging a maximized window restores it).
        Assert.Equal(WindowHitArea.Caption, Hit(2, 2, resizable: false));
        Assert.Equal(WindowHitArea.Client, Hit(1098, 778, resizable: false));
        Assert.Equal(WindowHitArea.Caption, Hit(550, 30, resizable: false));
        Assert.Equal(WindowHitArea.Client, Hit(550, 400, resizable: false));
    }

    [Fact]
    public void The_edge_wins_over_the_caption_it_overlaps()
    {
        // The header starts at the top edge, but the outer border is still a
        // resize border, exactly like a real Windows caption.
        Assert.Equal(WindowHitArea.ResizeTop, Hit(550, 3));
        Assert.Equal(WindowHitArea.Caption, Hit(550, 40));
    }

    [Theory]
    [InlineData(898, 28, WindowHitArea.Minimize)]
    [InlineData(958, 28, WindowHitArea.Maximize)]
    [InlineData(1018, 28, WindowHitArea.Close)]
    public void The_caption_buttons_keep_their_native_meaning(double x, double y, WindowHitArea expected)
    {
        Assert.Equal(expected, Hit(x, y));
        Assert.True(WindowFrameHitTest.IsCaptionButton(expected));
    }

    [Fact]
    public void A_button_wins_over_the_drag_strip_that_contains_it()
    {
        // (940, 10) is the top-left corner of the maximize button and also
        // inside the drag strip; the button is the narrower target.
        Assert.Equal(WindowHitArea.Maximize, Hit(941, 11));
        Assert.Equal(WindowHitArea.Caption, Hit(700, 11));
    }

    [Fact]
    public void A_page_control_inside_the_caption_stays_a_client_area()
    {
        // The header also holds the search, quick-view and fullscreen buttons;
        // they must keep receiving clicks instead of starting a window move.
        var chrome = Chrome with
        {
            Content = new[] { new WindowChromeRect(700, 10, 36, 36) }
        };
        Assert.Equal(WindowHitArea.Client, Hit(710, 28, chrome: chrome));
        Assert.Equal(WindowHitArea.Caption, Hit(760, 28, chrome: chrome));
        // The window buttons keep their native meaning even when a client
        // island overlaps them.
        var overlapping = Chrome with
        {
            Content = new[] { new WindowChromeRect(940, 10, 36, 36) }
        };
        Assert.Equal(WindowHitArea.Maximize, Hit(958, 28, chrome: overlapping));
    }

    [Fact]
    public void A_damaged_client_island_is_ignored()
    {
        var chrome = Chrome with
        {
            Content = new[] { new WindowChromeRect(double.NaN, 10, 36, 36), new WindowChromeRect(700, 10, 0, 36) }
        };
        Assert.Equal(WindowHitArea.Caption, Hit(710, 28, chrome: chrome));
    }

    [Fact]
    public void A_gap_between_the_buttons_is_still_the_drag_strip()
    {
        Assert.Equal(WindowHitArea.Caption, Hit(935, 28));
    }

    [Fact]
    public void Without_a_reported_caption_the_window_keeps_a_plain_client_area()
    {
        Assert.Equal(WindowHitArea.Client, Hit(550, 30, chrome: WindowChrome.None));
        // The resize border does not depend on the page at all.
        Assert.Equal(WindowHitArea.ResizeLeft, Hit(2, 400, chrome: WindowChrome.None));
    }

    [Theory]
    [InlineData(0, 200, 400, 56)]        // too tall to be a caption
    [InlineData(0, 120, 400, 56)]        // starts too far down the surface
    [InlineData(0, 0, 0, 56)]            // no width
    [InlineData(0, 0, 400, 0)]           // no height
    [InlineData(double.NaN, 0, 400, 56)]
    public void An_implausible_drag_strip_is_not_trusted(double left, double top, double width, double height)
    {
        var chrome = Chrome with { Drag = new WindowChromeRect(left, top, width, height) };
        Assert.Equal(WindowHitArea.Client, Hit(550, 30, chrome: chrome));
    }

    [Fact]
    public void A_damaged_button_rectangle_is_skipped_instead_of_swallowing_the_strip()
    {
        var chrome = Chrome with { Maximize = new WindowChromeRect(double.NaN, 0, 36, 36) };
        Assert.Equal(WindowHitArea.Caption, Hit(958, 28, chrome: chrome));
    }

    [Fact]
    public void A_point_outside_the_window_box_is_never_a_caption_button()
    {
        Assert.Equal(WindowHitArea.Client, Hit(-5, 28));
        Assert.Equal(WindowHitArea.Client, Hit(1500, 28));
        Assert.Equal(WindowHitArea.Client, Hit(550, 900));
    }

    [Fact]
    public void A_window_smaller_than_three_borders_keeps_a_usable_middle()
    {
        // A 12x12 window would otherwise be all border.
        var chrome = WindowChrome.None;
        Assert.Equal(WindowHitArea.Client,
            WindowFrameHitTest.HitTest(6, 6, 12, 12, resizable: true, chrome));
        Assert.Equal(WindowHitArea.ResizeTopLeft,
            WindowFrameHitTest.HitTest(1, 1, 12, 12, resizable: true, chrome));
    }

    [Fact]
    public void A_zero_sized_or_non_finite_box_is_a_client_area()
    {
        Assert.Equal(WindowHitArea.Client, WindowFrameHitTest.HitTest(1, 1, 0, 100, true, Chrome));
        Assert.Equal(WindowHitArea.Client, WindowFrameHitTest.HitTest(1, 1, double.NaN, 100, true, Chrome));
    }
}
