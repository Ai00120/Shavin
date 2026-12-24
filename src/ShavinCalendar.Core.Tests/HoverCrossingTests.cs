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
    public void A_popup_moved_left_of_the_dock_is_reached_along_the_shortest_path()
    {
        // UX-DOCK-04: a dragged popup can sit far left of the dock with no
        // shared horizontal and no shared vertical span. The old vertical
        // corridor returned "outside" for every point of that travel, so the
        // hover popup closed while the pointer was still on its way.
        var dock = (Left: 1000d, Top: 800d, Right: 1088d, Bottom: 888d);
        var popup = (Left: 200d, Top: 100d, Right: 600d, Bottom: 750d);

        PointerRegion Region(double x, double y) => HoverCrossing.Classify(
            x, y,
            dock.Left, dock.Top, dock.Right, dock.Bottom,
            popup.Left, popup.Top, popup.Right, popup.Bottom);

        Assert.Equal(PointerRegion.Dock, Region(1044, 844));
        Assert.Equal(PointerRegion.Popup, Region(400, 400));
        // The shortest path leaves the orb centre and meets the popup corner.
        Assert.Equal("crossing", HoverCrossing.RegionName(Region(950, 830)));
        Assert.Equal("crossing", HoverCrossing.RegionName(Region(800, 800)));
        Assert.Equal("crossing", HoverCrossing.RegionName(Region(700, 770)));
        // Points outside the corridor are still a real leave.
        Assert.Equal(PointerRegion.Outside, Region(700, 200));
        Assert.Equal(PointerRegion.Outside, Region(620, 790));
        Assert.Equal(PointerRegion.Outside, Region(300, 880));
    }

    [Fact]
    public void A_popup_moved_right_of_the_dock_uses_a_horizontal_corridor()
    {
        // The boxes overlap vertically here, so the old "no vertical gap" rule
        // returned "outside" for the whole travel as well.
        var dock = (Left: 1000d, Top: 800d, Right: 1088d, Bottom: 888d);
        var popup = (Left: 1500d, Top: 300d, Right: 1900d, Bottom: 880d);

        PointerRegion Region(double x, double y) => HoverCrossing.Classify(
            x, y,
            dock.Left, dock.Top, dock.Right, dock.Bottom,
            popup.Left, popup.Top, popup.Right, popup.Bottom);

        Assert.Equal(PointerRegion.Crossing, Region(1300, 846));
        Assert.Equal(PointerRegion.Popup, Region(1700, 600));
        // Above and below the band is not the travel path.
        Assert.Equal(PointerRegion.Outside, Region(1300, 500));
        Assert.Equal(PointerRegion.Outside, Region(1300, 1000));
    }

    [Fact]
    public void A_popup_below_and_left_of_the_dock_uses_the_corner_corridor()
    {
        var dock = (Left: 1000d, Top: 800d, Right: 1088d, Bottom: 888d);
        var popup = (Left: 300d, Top: 1200d, Right: 700d, Bottom: 1700d);

        PointerRegion Region(double x, double y) => HoverCrossing.Classify(
            x, y,
            dock.Left, dock.Top, dock.Right, dock.Bottom,
            popup.Left, popup.Top, popup.Right, popup.Bottom);

        Assert.Equal(PointerRegion.Crossing, Region(950, 950));
        Assert.Equal(PointerRegion.Crossing, Region(760, 1250));
        Assert.Equal(PointerRegion.Popup, Region(500, 1400));
        Assert.Equal(PointerRegion.Outside, Region(500, 900));
    }

    [Fact]
    public void The_corridor_never_becomes_the_whole_rectangle_between_the_boxes()
    {
        // The band follows the shortest path, so the far corners of the area
        // between a moved popup and the dock stay a real leave.
        var dock = (Left: 1000d, Top: 800d, Right: 1088d, Bottom: 888d);
        var popup = (Left: 200d, Top: 100d, Right: 600d, Bottom: 750d);

        PointerRegion Region(double x, double y) => HoverCrossing.Classify(
            x, y,
            dock.Left, dock.Top, dock.Right, dock.Bottom,
            popup.Left, popup.Top, popup.Right, popup.Bottom);

        Assert.Equal(PointerRegion.Outside, Region(620, 790));
        Assert.Equal(PointerRegion.Outside, Region(900, 120));
        Assert.Equal(PointerRegion.Outside, Region(220, 880));
    }

    [Fact]
    public void The_corridor_stays_narrow_when_the_popup_is_far_away()
    {
        // 120 px beside the direct path: outside, so a wide sweep across the
        // desktop neither keeps the popup open nor closes it early on the path.
        var dock = (Left: 1000d, Top: 800d, Right: 1088d, Bottom: 888d);
        var popup = (Left: -1200d, Top: 760d, Right: -800d, Bottom: 800d);

        Assert.Equal(PointerRegion.Crossing, HoverCrossing.Classify(
            0, 820,
            dock.Left, dock.Top, dock.Right, dock.Bottom,
            popup.Left, popup.Top, popup.Right, popup.Bottom));
        Assert.Equal(PointerRegion.Outside, HoverCrossing.Classify(
            0, 700,
            dock.Left, dock.Top, dock.Right, dock.Bottom,
            popup.Left, popup.Top, popup.Right, popup.Bottom));
    }

    [Fact]
    public void A_pointer_walking_to_a_stored_popup_position_never_reports_outside()
    {
        // Production geometry: the popup position a drag persisted is restored
        // by ResolvePopup, and the pointer path from the orb to that box must
        // stay inside the corridor the whole way.
        var area = new MonitorWorkArea(0, 0, 1920, 1040, 1.0);
        var monitors = new[] { area };
        var dock = DockGeometry.PlaceDock(1000, 800, 88, area, 8);
        var popup = DockGeometry.ResolvePopup(
            hasStoredPosition: true, storedLeftPx: 200, storedTopPx: 100,
            dockLeftPx: dock.LeftPx, dockTopPx: dock.TopPx, dockSizeDip: 88,
            widthDip: 400, heightDip: 650, monitors, area);

        var dockBox = (Left: dock.LeftPx, Top: dock.TopPx, Right: dock.LeftPx + 88, Bottom: dock.TopPx + 88);
        var popupBox = (Left: popup.LeftPx, Top: popup.TopPx, Right: popup.LeftPx + 400, Bottom: popup.TopPx + 650);
        // The regression precondition: the two boxes share neither span.
        Assert.True(popupBox.Right < dockBox.Left, "the popup must sit left of the dock");
        Assert.True(popupBox.Bottom < dockBox.Top, "the popup must sit above the dock");

        AssertWalkStaysInsideCorridor(dockBox, popupBox);
    }

    [Fact]
    public void A_popup_restored_on_the_monitor_left_of_the_dock_is_still_reachable()
    {
        // A display left of the primary one reports negative device pixels, so
        // the corridor must take the coordinates it is given instead of
        // assuming a primary-monitor origin.
        var secondary = new MonitorWorkArea(-1920, 0, 0, 1040, 1.0);
        var primary = new MonitorWorkArea(0, 0, 1920, 1040, 1.0);
        var monitors = new[] { secondary, primary };
        var dock = DockGeometry.PlaceDock(1000, 800, 88, primary, 8);
        var popup = DockGeometry.ResolvePopup(
            hasStoredPosition: true, storedLeftPx: -1500, storedTopPx: 120,
            dockLeftPx: dock.LeftPx, dockTopPx: dock.TopPx, dockSizeDip: 88,
            widthDip: 400, heightDip: 650, monitors, primary);

        var dockBox = (Left: dock.LeftPx, Top: dock.TopPx, Right: dock.LeftPx + 88, Bottom: dock.TopPx + 88);
        var popupBox = (Left: popup.LeftPx, Top: popup.TopPx, Right: popup.LeftPx + 400, Bottom: popup.TopPx + 650);
        Assert.True(popupBox.Right <= 0, "the popup must be restored on the left monitor");
        Assert.True(popupBox.Bottom < dockBox.Top, "and above the dock");

        AssertWalkStaysInsideCorridor(dockBox, popupBox);
        Assert.Equal(PointerRegion.Outside, HoverCrossing.Classify(
            -2000, 900,
            dockBox.Left, dockBox.Top, dockBox.Right, dockBox.Bottom,
            popupBox.Left, popupBox.Top, popupBox.Right, popupBox.Bottom));
    }

    [Fact]
    public void A_popup_clamped_by_a_small_work_area_is_still_reachable()
    {
        // A small work area clamps the popup to the desktop edge and shortens
        // it; the corridor is built from the box the host really reports.
        var area = new MonitorWorkArea(0, 0, 800, 600, 1.0);
        var dock = DockGeometry.PlaceDock(700, 500, 88, area, 8);
        var popup = DockGeometry.ResolvePopup(
            hasStoredPosition: true, storedLeftPx: 0, storedTopPx: 0,
            dockLeftPx: dock.LeftPx, dockTopPx: dock.TopPx, dockSizeDip: 88,
            widthDip: 400, heightDip: 650, monitors: new[] { area }, dockArea: area);

        var dockBox = (Left: dock.LeftPx, Top: dock.TopPx, Right: dock.LeftPx + 88, Bottom: dock.TopPx + 88);
        var popupBox = (Left: popup.LeftPx, Top: popup.TopPx, Right: popup.LeftPx + popup.WidthDip, Bottom: popup.TopPx + popup.HeightDip);
        Assert.True(popupBox.Right < dockBox.Left, "the clamped popup sits left of the dock");
        Assert.True(popupBox.Bottom > dockBox.Top, "and overlaps the dock's vertical band");

        AssertWalkStaysInsideCorridor(dockBox, popupBox);
        Assert.Equal(PointerRegion.Outside, HoverCrossing.Classify(
            600, 100,
            dockBox.Left, dockBox.Top, dockBox.Right, dockBox.Bottom,
            popupBox.Left, popupBox.Top, popupBox.Right, popupBox.Bottom));
    }

    /// <summary>
    /// Walks a straight line from the dock centre to the popup centre, the path
    /// a user's hand actually describes, and asserts it is never a leave.
    /// </summary>
    private static void AssertWalkStaysInsideCorridor(
        (double Left, double Top, double Right, double Bottom) dockBox,
        (double Left, double Top, double Right, double Bottom) popupBox,
        int steps = 40)
    {
        var startX = (dockBox.Left + dockBox.Right) / 2;
        var startY = (dockBox.Top + dockBox.Bottom) / 2;
        var endX = (popupBox.Left + popupBox.Right) / 2;
        var endY = (popupBox.Top + popupBox.Bottom) / 2;

        var sawCrossing = false;
        for (var step = 0; step <= steps; step++)
        {
            var t = step / (double)steps;
            var region = HoverCrossing.Classify(
                startX + ((endX - startX) * t), startY + ((endY - startY) * t),
                dockBox.Left, dockBox.Top, dockBox.Right, dockBox.Bottom,
                popupBox.Left, popupBox.Top, popupBox.Right, popupBox.Bottom);
            Assert.NotEqual(PointerRegion.Outside, region);
            sawCrossing |= region == PointerRegion.Crossing;
        }
        Assert.True(sawCrossing, "the travel must pass through the corridor");
    }

    [Fact]
    public void Walking_away_from_a_moved_popup_still_reports_outside()
    {
        var area = new MonitorWorkArea(0, 0, 1920, 1040, 1.0);
        var monitors = new[] { area };
        var dock = DockGeometry.PlaceDock(1000, 800, 88, area, 8);
        var popup = DockGeometry.ResolvePopup(
            hasStoredPosition: true, storedLeftPx: 200, storedTopPx: 100,
            dockLeftPx: dock.LeftPx, dockTopPx: dock.TopPx, dockSizeDip: 88,
            widthDip: 400, heightDip: 650, monitors, area);

        // Straight away from both boxes (down and to the right) is a leave on
        // the first sample, so the UI's own close delay starts.
        Assert.Equal(PointerRegion.Outside, HoverCrossing.Classify(
            dock.LeftPx + 220, dock.TopPx + 220,
            dock.LeftPx, dock.TopPx, dock.LeftPx + 88, dock.TopPx + 88,
            popup.LeftPx, popup.TopPx, popup.LeftPx + 400, popup.TopPx + 650));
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
    public void Boxes_without_a_shared_horizontal_span_keep_a_corridor()
    {
        // UX-DOCK-04 regression: the corridor used to require a shared
        // horizontal span, so a popup restored this far right of the dock
        // reported "outside" for the whole travel and closed on the way.
        Assert.Equal(PointerRegion.Crossing, HoverCrossing.Classify(
            1600, 794,
            1000, 800, 1088, 888,
            1700, 138, 2100, 788));
        Assert.Equal(PointerRegion.Crossing, HoverCrossing.Classify(
            1400, 500,
            1000, 800, 1088, 888,
            1700, 138, 2100, 788));
        // The far corner of the area between the boxes is not on that path.
        Assert.Equal(PointerRegion.Outside, HoverCrossing.Classify(
            1600, 200,
            1000, 800, 1088, 888,
            1700, 138, 2100, 788));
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
