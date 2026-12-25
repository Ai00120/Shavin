using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// Persisted popup position (UX-DOCK-02). The stored value is canonical device
/// pixels; the resolver either restores it inside the monitor that owns it or
/// falls back to the dock-relative default.
/// </summary>
public sealed class PopupPositionTests
{
    private const double DockSize = 88;
    private const double PopupWidth = 400;
    private const double PopupHeight = 650;

    // 1920x1080 at 100% with the taskbar at the bottom.
    private static readonly MonitorWorkArea Primary = new(0, 0, 1920, 1040, 1.0);

    // 1920x1080 at 150% to the right of the primary: 1280x720 DIPs.
    private static readonly MonitorWorkArea Secondary = new(1920, 0, 3840, 1080, 1.5);

    private static readonly MonitorWorkArea[] TwoMonitors = { Primary, Secondary };

    private static WindowPlacement Resolve(
        bool hasPosition, double leftPx, double topPx,
        IReadOnlyList<MonitorWorkArea> monitors, MonitorWorkArea dockArea) =>
        DockGeometry.ResolvePopup(
            hasPosition, leftPx, topPx, 1824, 944, DockSize,
            PopupWidth, PopupHeight, monitors, dockArea);

    [Fact]
    public void Without_a_saved_position_the_default_placement_is_unchanged()
    {
        var expected = DockGeometry.PlacePopup(1824, 944, DockSize, PopupWidth, PopupHeight, Primary);
        var actual = Resolve(false, double.NaN, double.NaN, TwoMonitors, Primary);
        Assert.Equal(expected, actual);
    }

    [Fact]
    public void A_saved_position_inside_the_work_area_is_restored_exactly()
    {
        var placement = Resolve(true, 100, 200, TwoMonitors, Primary);
        Assert.Equal(100, placement.LeftPx, 6);
        Assert.Equal(200, placement.TopPx, 6);
        Assert.Equal(PopupWidth, placement.WidthDip);
        Assert.Equal(PopupHeight, placement.HeightDip);
    }

    [Fact]
    public void A_saved_position_on_a_scaled_monitor_keeps_its_device_pixels()
    {
        var placement = Resolve(true, 2400, 50, TwoMonitors, Primary);
        Assert.Equal(2400, placement.LeftPx, 6);
        Assert.Equal(50, placement.TopPx, 6);
        Assert.Equal(PopupWidth, placement.WidthDip);
        Assert.Equal(PopupHeight, placement.HeightDip);
    }

    [Fact]
    public void An_off_screen_saved_position_is_clamped_into_the_work_area()
    {
        var placement = Resolve(true, 5000, -500, new[] { Primary }, Primary);
        Assert.Equal(1920 - PopupWidth - DockSnap.EdgeMargin, placement.LeftPx, 6);
        Assert.Equal(DockSnap.EdgeMargin, placement.TopPx, 6);
    }

    [Fact]
    public void A_saved_position_on_a_removed_monitor_falls_back_to_the_nearest_one()
    {
        // The secondary display is gone; the box is clamped into the primary
        // with the same margin as the dock.
        var placement = Resolve(true, 2400, 900, new[] { Primary }, Primary);
        Assert.Equal(1920 - PopupWidth - DockSnap.EdgeMargin, placement.LeftPx, 6);
        Assert.Equal(1040 - PopupHeight - DockSnap.EdgeMargin, placement.TopPx, 6);
    }

    [Fact]
    public void A_shrunk_work_area_re_clamps_the_saved_position()
    {
        // The taskbar moved and the work area is now 700 px tall.
        var shrunk = new MonitorWorkArea(0, 0, 1920, 700, 1.0);
        var placement = Resolve(true, 1500, 900, new[] { shrunk }, shrunk);
        Assert.Equal(1500, placement.LeftPx, 6);
        Assert.Equal(700 - PopupHeight - DockSnap.EdgeMargin, placement.TopPx, 6);
    }

    [Theory]
    [InlineData(double.NaN, 200)]
    [InlineData(200, double.NaN)]
    [InlineData(double.PositiveInfinity, 200)]
    [InlineData(200, double.NegativeInfinity)]
    public void A_non_finite_saved_position_uses_the_default_placement(double leftPx, double topPx)
    {
        var expected = DockGeometry.PlacePopup(1824, 944, DockSize, PopupWidth, PopupHeight, Primary);
        var actual = Resolve(true, leftPx, topPx, TwoMonitors, Primary);
        Assert.Equal(expected, actual);
    }

    [Fact]
    public void An_empty_monitor_list_uses_the_default_placement()
    {
        var expected = DockGeometry.PlacePopup(1824, 944, DockSize, PopupWidth, PopupHeight, Primary);
        var actual = Resolve(true, 100, 200, Array.Empty<MonitorWorkArea>(), Primary);
        Assert.Equal(expected, actual);
    }

    [Fact]
    public void The_edge_island_default_placement_uses_its_width_and_height()
    {
        var expected = DockGeometry.PlacePopup(1700, 944, 124, 70, PopupWidth, PopupHeight, Primary);
        var actual = DockGeometry.ResolvePopup(
            false, double.NaN, double.NaN, 1700, 944, 124, 70,
            PopupWidth, PopupHeight, TwoMonitors, Primary);
        Assert.Equal(expected, actual);
        Assert.Equal(1700 + 124 - PopupWidth, actual.LeftPx);
        Assert.Equal(944 - PopupHeight - DockGeometry.PopupGap, actual.TopPx);
    }

    [Fact]
    public void A_work_area_smaller_than_the_popup_shrinks_it_instead_of_overflowing()
    {
        var small = new MonitorWorkArea(0, 0, 300, 300, 1.0);
        var placement = Resolve(true, 100, 100, new[] { small }, small);
        Assert.Equal(276, placement.WidthDip);
        Assert.Equal(276, placement.HeightDip);
        Assert.Equal(16, placement.LeftPx, 6);
        Assert.Equal(16, placement.TopPx, 6);
    }
}
