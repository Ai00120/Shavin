using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// P4: a title-bar drag that restores a maximized Full window must keep the
/// pointer where it was on the header, so the window does not jump.
/// </summary>
public sealed class WindowRestoreAnchorTests
{
    // One 1920x1080 monitor at 100% with the taskbar taking the bottom 40 px.
    private static readonly MonitorWorkArea Area = new(0, 0, 1920, 1040, 1.0);

    [Fact]
    public void The_pointer_keeps_its_horizontal_fraction_of_the_window()
    {
        // Maximized box is the whole work area; the pointer is at the centre.
        var (left, _) = WindowRestoreAnchor.Anchor(
            cursorXPx: 960, cursorYPx: 20,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 1920,
            restoreWidthPx: 1100, restoreHeightPx: 780, area: Area);

        // Half of the restored width sits to the left of the pointer.
        Assert.Equal(960 - 550, left, 6);
    }

    [Fact]
    public void The_pointer_keeps_the_same_fraction_on_a_narrow_restore_box()
    {
        var (left, _) = WindowRestoreAnchor.Anchor(
            cursorXPx: 1440, cursorYPx: 20,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 1920,
            restoreWidthPx: 960, restoreHeightPx: 600, area: Area);

        // 1440 / 1920 = 0.75 of the width is left of the pointer in both boxes.
        Assert.Equal(1440 - 0.75 * 960, left, 6);
    }

    [Fact]
    public void The_header_distance_is_kept_and_capped_to_the_restored_height()
    {
        var (_, top) = WindowRestoreAnchor.Anchor(
            cursorXPx: 500, cursorYPx: 30,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 1920,
            restoreWidthPx: 1100, restoreHeightPx: 780, area: Area);
        // The header sat 30 px below the maximized top edge, so the restored
        // window is placed with the same 30 px above the pointer: top = 0.
        Assert.Equal(0, top, 6);

        // A pointer far below the header is capped so the header stays under it.
        var (_, cappedTop) = WindowRestoreAnchor.Anchor(
            cursorXPx: 500, cursorYPx: 900,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 1920,
            restoreWidthPx: 1100, restoreHeightPx: 780, area: Area);
        Assert.Equal(900 - 779, cappedTop, 6);
    }

    [Fact]
    public void The_pointer_stays_on_the_same_point_of_the_header()
    {
        var cursorX = 1300.0;
        var cursorY = 25.0;
        var (left, top) = WindowRestoreAnchor.Anchor(
            cursorX, cursorY,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 1920,
            restoreWidthPx: 1100, restoreHeightPx: 780, area: Area);

        // The cursor keeps its horizontal fraction (1300 / 1920) of the restored
        // width, and the same 25 px distance below the header top.
        Assert.Equal(1300.0 / 1920.0 * 1100.0, cursorX - left, 6);
        Assert.Equal(25.0, cursorY - top, 6);
    }

    [Fact]
    public void A_restored_box_is_kept_inside_the_work_area_near_the_right_edge()
    {
        var (left, top) = WindowRestoreAnchor.Anchor(
            cursorXPx: 1915, cursorYPx: 10,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 1920,
            restoreWidthPx: 1100, restoreHeightPx: 780, area: Area);

        Assert.True(left >= Area.Left);
        Assert.True(left + 1100 <= Area.Right);
        Assert.True(top >= Area.Top);
    }

    [Fact]
    public void A_maximized_box_on_a_scaled_monitor_uses_device_pixels_throughout()
    {
        // 150%: the restore box is 1100x780 DIP = 1650x1170 px, the work area is
        // in px. The pointer fraction is the same as at 100%.
        var scaled = new MonitorWorkArea(0, 0, 2880, 1560, 1.5);
        var (left, _) = WindowRestoreAnchor.Anchor(
            cursorXPx: 1440, cursorYPx: 30,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 2880,
            restoreWidthPx: 1650, restoreHeightPx: 1170, area: scaled);

        Assert.Equal(1440 - 0.5 * 1650, left, 6);
    }

    [Fact]
    public void A_restored_box_larger_than_the_work_area_is_pinned_to_its_origin()
    {
        var tiny = new MonitorWorkArea(0, 0, 800, 600, 1.0);
        var (left, top) = WindowRestoreAnchor.Anchor(
            cursorXPx: 400, cursorYPx: 10,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 800,
            restoreWidthPx: 1100, restoreHeightPx: 780, area: tiny);

        Assert.Equal(0, left, 6);
        Assert.Equal(0, top, 6);
    }

    [Theory]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    public void A_non_finite_pointer_returns_the_work_area_origin(double bad)
    {
        var (left, top) = WindowRestoreAnchor.Anchor(
            bad, 10,
            maximizedLeftPx: 0, maximizedTopPx: 0, maximizedWidthPx: 1920,
            restoreWidthPx: 1100, restoreHeightPx: 780, area: Area);

        Assert.Equal(Area.Left, left);
        Assert.Equal(Area.Top, top);
    }
}
