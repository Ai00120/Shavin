using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class DockDragFollowTests
{
    [Fact]
    public void The_window_follows_the_cursor_delta_exactly()
    {
        var (left, top) = DockDragFollow.Follow(800, 600, 820, 620, 1040, 900);
        Assert.Equal(1020, left);
        Assert.Equal(880, top);
    }

    [Fact]
    public void A_negative_delta_moves_the_window_left_and_up()
    {
        var (left, top) = DockDragFollow.Follow(800, 600, 820, 620, 300, 200);
        Assert.Equal(280, left);
        Assert.Equal(180, top);
    }

    [Fact]
    public void A_cursor_that_does_not_move_keeps_the_start_box()
    {
        var (left, top) = DockDragFollow.Follow(800, 600, 820, 620, 820, 620);
        Assert.Equal(800, left);
        Assert.Equal(600, top);
        Assert.False(DockDragFollow.Moved(800, 600, left, top, 0.5));
    }

    [Fact]
    public void A_monitor_scale_does_not_change_the_device_pixel_delta()
    {
        // Both values are device pixels, so 150 % and 100 % displays follow the
        // same one-pixel pointer move; no DIP conversion is involved.
        var at100 = DockDragFollow.Follow(100, 100, 0, 0, 40, 30);
        var at150 = DockDragFollow.Follow(1500, 900, 0, 0, 40, 30);
        Assert.Equal(140, at100.Left);
        Assert.Equal(130, at100.Top);
        Assert.Equal(1540, at150.Left);
        Assert.Equal(930, at150.Top);
    }

    [Theory]
    [InlineData(double.NaN, 600, 820, 620, 900, 900)]
    [InlineData(800, double.PositiveInfinity, 820, 620, 900, 900)]
    [InlineData(800, 600, double.NaN, 620, 900, 900)]
    [InlineData(800, 600, 820, 620, double.NegativeInfinity, 900)]
    public void Non_finite_input_keeps_the_start_box(
        double startLeft, double startTop, double startCursorX, double startCursorY,
        double cursorX, double cursorY)
    {
        var (left, top) = DockDragFollow.Follow(
            startLeft, startTop, startCursorX, startCursorY, cursorX, cursorY);
        Assert.Equal(startLeft, left);
        Assert.Equal(startTop, top);
    }

    [Theory]
    [InlineData(800, 600, 800.6, 600, 0.5, true)]
    [InlineData(800, 600, 800.2, 600, 0.5, false)]
    [InlineData(800, 600, 800, 600.5, 0.5, true)]
    [InlineData(800, 600, 800, 600.1, 0.5, false)]
    public void A_press_that_never_travels_is_not_a_move(
        double startLeft, double startTop, double left, double top, double minimum, bool expected)
    {
        Assert.Equal(expected, DockDragFollow.Moved(startLeft, startTop, left, top, minimum));
    }

    [Fact]
    public void Non_finite_positions_are_never_a_move()
    {
        Assert.False(DockDragFollow.Moved(0, 0, double.NaN, 10));
        Assert.False(DockDragFollow.Moved(double.NaN, 0, 10, 10));
    }

    [Fact]
    public void A_zero_threshold_still_requires_an_actual_difference()
    {
        Assert.False(DockDragFollow.Moved(100, 100, 100, 100, 0));
        Assert.True(DockDragFollow.Moved(100, 100, 101, 100, 0));
    }
}
