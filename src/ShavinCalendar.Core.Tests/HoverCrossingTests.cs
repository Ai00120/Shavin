using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class HoverCrossingTests
{
    // The medium dock at (1000, 800) and the medium popup that DockGeometry
    // places above it: right-aligned and 12 DIP higher.
    private const double DockLeft = 1000;
    private const double DockTop = 800;
    private const double DockRight = 1088;
    private const double DockBottom = 888;
    private const double PopupLeft = 688;
    private const double PopupTop = 138;
    private const double PopupRight = 1088;
    private const double PopupBottom = 788;

    private static PointerRegion Classify(double x, double y, double margin = HoverCrossing.DefaultMarginPx) =>
        HoverCrossing.Classify(
            x, y,
            DockLeft, DockTop, DockRight, DockBottom,
            PopupLeft, PopupTop, PopupRight, PopupBottom,
            margin);

    [Fact]
    public void The_orb_centre_is_inside_the_dock()
    {
        Assert.Equal(PointerRegion.Dock, Classify(1044, 844));
    }

    [Fact]
    public void A_point_inside_the_popup_is_inside_the_popup()
    {
        Assert.Equal(PointerRegion.Popup, Classify(900, 400));
    }

    [Fact]
    public void The_gap_between_the_two_boxes_is_the_crossing_region()
    {
        // The popup bottom is 788 and the dock top is 800; the pointer path is
        // the 12 DIP gap over the dock's x span.
        Assert.Equal(PointerRegion.Crossing, Classify(1044, 794));
        Assert.Equal(PointerRegion.Crossing, Classify(1000, 794));
        Assert.Equal(PointerRegion.Crossing, Classify(1088, 794));
    }

    [Fact]
    public void A_point_in_the_gap_outside_the_shared_span_is_outside()
    {
        // The popup reaches far left of the dock, but a vertical corridor there
        // is not the path from the orb to the popup.
        Assert.Equal(PointerRegion.Outside, Classify(700, 794));
    }

    [Fact]
    public void A_point_far_from_both_boxes_is_outside()
    {
        Assert.Equal(PointerRegion.Outside, Classify(0, 0));
        Assert.Equal(PointerRegion.Outside, Classify(1044, 1000));
    }

    [Fact]
    public void A_boundary_pixel_still_belongs_to_the_box()
    {
        Assert.Equal(PointerRegion.Dock, Classify(DockLeft - 1, DockTop - 1));
        Assert.Equal(PointerRegion.Popup, Classify(PopupRight + 1, PopupTop - 1));
        Assert.Equal(PointerRegion.Outside, Classify(900, 950));
    }

    [Fact]
    public void A_popup_below_the_dock_uses_the_corridor_below_it()
    {
        var region = HoverCrossing.Classify(
            1044, 894,
            1000, 800, 1088, 888,
            688, 900, 1088, 1550);
        Assert.Equal(PointerRegion.Crossing, region);
        Assert.Equal(PointerRegion.Popup, HoverCrossing.Classify(
            1044, 1200,
            1000, 800, 1088, 888,
            688, 900, 1088, 1550));
    }

    [Fact]
    public void Boxes_without_a_shared_horizontal_span_have_no_corridor()
    {
        var region = HoverCrossing.Classify(
            1600, 794,
            1000, 800, 1088, 888,
            1700, 138, 2100, 788);
        Assert.Equal(PointerRegion.Outside, region);
    }

    [Fact]
    public void Overlapping_boxes_are_each_their_own_region_and_never_a_corridor()
    {
        // A tiny work area can clamp the popup over the dock box; there is no
        // gap to cross then, and the union must not become a large safe zone.
        Assert.Equal(PointerRegion.Dock, HoverCrossing.Classify(
            1044, 844,
            1000, 800, 1088, 888,
            900, 700, 1300, 900));
        Assert.Equal(PointerRegion.Popup, HoverCrossing.Classify(
            1200, 850,
            1000, 800, 1088, 888,
            900, 700, 1300, 900));
        Assert.Equal(PointerRegion.Outside, HoverCrossing.Classify(
            1600, 850,
            1000, 800, 1088, 888,
            900, 700, 1300, 900));
    }

    [Theory]
    [InlineData(double.NaN, 844)]
    [InlineData(1044, double.PositiveInfinity)]
    public void Non_finite_cursor_positions_are_outside(double x, double y)
    {
        Assert.Equal(PointerRegion.Outside, Classify(x, y));
    }

    [Fact]
    public void A_non_finite_box_is_outside_instead_of_throwing()
    {
        var region = HoverCrossing.Classify(
            1044, 794,
            double.NaN, DockTop, DockRight, DockBottom,
            PopupLeft, PopupTop, PopupRight, PopupBottom);
        Assert.Equal(PointerRegion.Outside, region);
    }

    [Theory]
    [InlineData(PointerRegion.Dock, "dock")]
    [InlineData(PointerRegion.Crossing, "crossing")]
    [InlineData(PointerRegion.Popup, "popup")]
    [InlineData(PointerRegion.Outside, "outside")]
    public void The_region_names_match_the_ui_machine(PointerRegion region, string expected)
    {
        Assert.Equal(expected, HoverCrossing.RegionName(region));
    }

    [Fact]
    public void The_real_popup_placement_keeps_the_orb_path_connected()
    {
        var area = new MonitorWorkArea(0, 0, 1920, 1040, 1.0);
        var dock = DockGeometry.PlaceDock(1000, 800, 88, area, 8);
        var popup = DockGeometry.PlacePopup(1000, 800, 88, 400, 650, area);

        var orbX = dock.LeftPx + 44;
        var orbY = dock.TopPx + 44;
        // 6 px below the popup is inside the 12 DIP gap but outside both boxes
        // even after the 2 px tolerance.
        var gapY = popup.TopPx + popup.HeightDip + 6;

        Assert.Equal(PointerRegion.Dock, HoverCrossing.Classify(
            orbX, orbY,
            dock.LeftPx, dock.TopPx, dock.LeftPx + 88, dock.TopPx + 88,
            popup.LeftPx, popup.TopPx, popup.LeftPx + 400, popup.TopPx + 650));
        Assert.Equal(PointerRegion.Crossing, HoverCrossing.Classify(
            orbX, gapY,
            dock.LeftPx, dock.TopPx, dock.LeftPx + 88, dock.TopPx + 88,
            popup.LeftPx, popup.TopPx, popup.LeftPx + 400, popup.TopPx + 650));
        Assert.Equal(PointerRegion.Popup, HoverCrossing.Classify(
            orbX, popup.TopPx + popup.HeightDip,
            dock.LeftPx, dock.TopPx, dock.LeftPx + 88, dock.TopPx + 88,
            popup.LeftPx, popup.TopPx, popup.LeftPx + 400, popup.TopPx + 650));
    }
}
