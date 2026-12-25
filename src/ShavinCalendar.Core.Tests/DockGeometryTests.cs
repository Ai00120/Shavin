using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// Multi-monitor and mixed-DPI placement (DCK-07). Work areas are device pixels;
/// a window box is DIPs of the monitor it lands on.
/// </summary>
public sealed class DockGeometryTests
{
    private const double DockSize = 88;

    // 1920x1080 at 100% with the taskbar at the bottom.
    private static readonly MonitorWorkArea Primary = new(0, 0, 1920, 1040, 1.0);

    // 1920x1080 at 150% to the right of the primary: 1280x720 DIPs.
    private static readonly MonitorWorkArea Secondary = new(1920, 0, 3840, 1080, 1.5);

    private static readonly MonitorWorkArea[] TwoMonitors = { Primary, Secondary };

    [Theory]
    [InlineData(1.0, 1.0)]
    [InlineData(1.25, 1.25)]
    [InlineData(1.5, 1.5)]
    [InlineData(2.0, 2.0)]
    [InlineData(0, 1.0)]
    [InlineData(-1.5, 1.0)]
    [InlineData(0.25, 1.0)]
    [InlineData(8, 1.0)]
    public void A_damaged_scale_falls_back_to_one(double input, double expected)
    {
        Assert.Equal(expected, DockGeometry.SafeScale(input));
    }

    [Fact]
    public void A_damaged_scale_is_rejected_even_when_it_is_not_finite()
    {
        Assert.Equal(1.0, DockGeometry.SafeScale(double.NaN));
        Assert.Equal(1.0, DockGeometry.SafeScale(double.PositiveInfinity));
        Assert.Equal(1.0, DockGeometry.SafeScale(double.NegativeInfinity));
    }

    [Fact]
    public void Device_pixels_and_dips_convert_with_the_monitor_scale()
    {
        Assert.Equal(150, DockGeometry.ToPhysical(100, 1.5), 6);
        Assert.Equal(100, DockGeometry.ToDip(150, 1.5), 6);
        Assert.Equal(100, DockGeometry.ToPhysical(100, 1.0), 6);
        Assert.Equal(100, DockGeometry.ToPhysical(100, double.NaN), 6);
    }

    [Fact]
    public void A_work_area_in_dip_space_divides_both_the_origin_and_the_size()
    {
        var dip = Secondary.InDip();
        Assert.Equal(1280, dip.Left, 6);
        Assert.Equal(0, dip.Top, 6);
        Assert.Equal(2560, dip.Right, 6);
        Assert.Equal(720, dip.Bottom, 6);
        Assert.Equal(1280, dip.Width, 6);
        Assert.Equal(720, dip.Height, 6);
        Assert.Equal(1.0, dip.Scale);
    }

    [Fact]
    public void The_monitor_that_contains_the_point_owns_it()
    {
        Assert.Equal(0, DockGeometry.FindMonitorIndex(TwoMonitors, 100, 100, 0, 0));
        Assert.Equal(1, DockGeometry.FindMonitorIndex(TwoMonitors, 2000, 100, 0, 0));
        Assert.Equal(1, DockGeometry.FindMonitorIndex(TwoMonitors, 3839, 1079, 0, 0));
    }

    [Fact]
    public void The_monitor_with_the_largest_overlap_wins_a_straddling_window()
    {
        Assert.Equal(0, DockGeometry.FindMonitorIndex(TwoMonitors, 1800, 100, 200, 88));
        Assert.Equal(1, DockGeometry.FindMonitorIndex(TwoMonitors, 1850, 100, 200, 88));
    }

    [Fact]
    public void A_position_on_a_display_that_is_gone_falls_back_to_the_nearest_one()
    {
        var single = new[] { Primary };
        Assert.Equal(0, DockGeometry.FindMonitorIndex(single, 5000, 2000, 88, 88));

        // Above the secondary monitor: the secondary is nearer than the primary.
        Assert.Equal(1, DockGeometry.FindMonitorIndex(TwoMonitors, 3000, -600, 88, 88));
        // Left of the primary: the primary is nearer.
        Assert.Equal(0, DockGeometry.FindMonitorIndex(TwoMonitors, -900, 100, 88, 88));
    }

    [Fact]
    public void An_empty_monitor_list_has_no_owner()
    {
        Assert.Equal(-1, DockGeometry.FindMonitorIndex(Array.Empty<MonitorWorkArea>(), 10, 10, 88, 88));
    }

    [Fact]
    public void A_position_inside_the_work_area_is_kept()
    {
        var (left, top) = DockGeometry.ClampIntoWorkArea(500, 400, DockSize, DockSize, Primary, 8);
        Assert.Equal(500, left);
        Assert.Equal(400, top);
    }

    [Fact]
    public void A_position_outside_the_work_area_is_pulled_inside_with_the_margin()
    {
        var (left, top) = DockGeometry.ClampIntoWorkArea(5000, -500, DockSize, DockSize, Primary, 8);
        Assert.Equal(1920 - DockSize - 8, left);
        Assert.Equal(8, top);
    }

    [Fact]
    public void A_work_area_smaller_than_the_window_still_produces_a_finite_position()
    {
        var tiny = new MonitorWorkArea(0, 0, 40, 40, 1.0);
        var (left, top) = DockGeometry.ClampIntoWorkArea(100, 100, DockSize, DockSize, tiny, 8);
        Assert.Equal(8, left);
        Assert.Equal(8, top);
    }

    [Fact]
    public void The_margin_is_measured_in_device_pixels()
    {
        // 8 DIP of margin is 12 device pixels on a 150% monitor.
        var (left, top) = DockGeometry.ClampIntoWorkArea(0, 0, 132, 132, Secondary, 8 * 1.5);
        Assert.Equal(1932, left);
        Assert.Equal(12, top);
    }

    [Fact]
    public void The_dock_position_stays_in_device_pixels_on_a_scaled_monitor()
    {
        var placement = DockGeometry.PlaceDock(2400, 300, DockSize, Secondary, 8);
        Assert.Equal(2400, placement.LeftPx, 6);
        Assert.Equal(300, placement.TopPx, 6);
        Assert.Equal(DockSize, placement.WidthDip);
        Assert.Equal(DockSize, placement.HeightDip);
    }

    [Theory]
    [InlineData(1.0)]
    [InlineData(1.25)]
    [InlineData(1.5)]
    [InlineData(2.0)]
    public void A_device_pixel_survives_the_dip_round_trip_on_every_scale(double scale)
    {
        // The DIP value changes with the scale, the device pixel does not: this
        // is what stops the dock from jumping between mixed-DPI displays.
        foreach (var pixel in new[] { 0.0, 88, 1512.5, 3839 })
        {
            var dip = DockGeometry.ToDip(pixel, scale);
            Assert.Equal(pixel, DockGeometry.ToPhysical(dip, scale), 6);
        }
    }

    [Fact]
    public void A_dock_near_the_right_edge_of_a_scaled_monitor_keeps_the_dip_margin()
    {
        var placement = DockGeometry.PlaceDock(3839, 1079, DockSize, Secondary, 8);
        // 8 DIP margin and an 88 DIP dock are 12 and 132 device pixels here.
        Assert.Equal(3840 - 132 - 12, placement.LeftPx, 6);
        Assert.Equal(1080 - 132 - 12, placement.TopPx, 6);
    }

    [Fact]
    public void A_stored_position_from_a_disconnected_display_is_clamped_into_the_remaining_one()
    {
        var placement = DockGeometry.PlaceDock(5000, 2000, DockSize, Primary, 8);
        Assert.Equal(1920 - DockSize - 8, placement.LeftPx);
        Assert.Equal(1040 - DockSize - 8, placement.TopPx);
    }

    [Fact]
    public void A_taskbar_at_the_top_shrinks_the_area_the_dock_is_clamped_into()
    {
        var topTaskbar = new MonitorWorkArea(0, 40, 1920, 1080, 1.0);
        var placement = DockGeometry.PlaceDock(10, 10, DockSize, topTaskbar, 8);
        Assert.Equal(10, placement.LeftPx);
        Assert.Equal(48, placement.TopPx);
    }

    [Fact]
    public void The_popup_sits_above_the_dock_when_there_is_room()
    {
        var placement = DockGeometry.PlacePopup(1824, 944, DockSize, 400, 650, Primary);
        Assert.Equal(1824 + DockSize - 400, placement.LeftPx);
        Assert.Equal(944 - 650 - DockGeometry.PopupGap, placement.TopPx);
        Assert.Equal(400, placement.WidthDip);
        Assert.Equal(650, placement.HeightDip);
    }

    [Fact]
    public void The_popup_flips_below_the_dock_when_the_top_is_too_close()
    {
        var placement = DockGeometry.PlacePopup(8, 8, DockSize, 400, 650, Primary);
        Assert.Equal(8 + DockSize + DockGeometry.PopupGap, placement.TopPx);
        Assert.True(placement.TopPx + placement.HeightDip <= Primary.Bottom - DockSnap.EdgeMargin);
    }

    [Fact]
    public void The_popup_stays_inside_the_work_area_of_the_dock_monitor_on_a_scaled_display()
    {
        var placement = DockGeometry.PlacePopup(2400, 300, DockSize, 400, 650, Secondary);
        // 400x650 DIP are 600x975 device pixels and the 8 DIP margin is 12.
        Assert.Equal(1932, placement.LeftPx, 6);
        Assert.Equal(93, placement.TopPx, 6);
        Assert.InRange(placement.LeftPx, Secondary.Left + 12, Secondary.Right - 600 - 12);
        Assert.InRange(placement.TopPx, Secondary.Top + 12, Secondary.Bottom - 975 - 12);
    }

    [Fact]
    public void A_work_area_narrower_than_the_popup_shrinks_it_instead_of_overflowing()
    {
        var small = new MonitorWorkArea(0, 0, 300, 300, 1.0);
        var placement = DockGeometry.PlacePopup(0, 0, DockSize, 400, 650, small);
        Assert.Equal(276, placement.WidthDip);
        Assert.Equal(276, placement.HeightDip);
        Assert.InRange(placement.LeftPx, 8, 300 - 276 - 8);
        Assert.InRange(placement.TopPx, 8, 300 - 276 - 8);
    }

    [Fact]
    public void A_dock_position_never_escapes_the_work_area()
    {
        foreach (var area in TwoMonitors)
        {
            foreach (var leftPx in new[] { -5000.0, -1, 0, 100, 1500, 5000 })
            {
                foreach (var topPx in new[] { -5000.0, -1, 0, 100, 900, 5000 })
                {
                    var placement = DockGeometry.PlaceDock(leftPx, topPx, DockSize, area, DockSnap.EdgeMargin);
                    var scale = area.Scale;
                    var marginPx = DockSnap.EdgeMargin * scale;
                    var sizePx = DockSize * scale;
                    Assert.InRange(placement.LeftPx, area.Left + marginPx, area.Right - sizePx - marginPx);
                    Assert.InRange(placement.TopPx, area.Top + marginPx, area.Bottom - sizePx - marginPx);
                    Assert.True(double.IsFinite(placement.LeftPx) && double.IsFinite(placement.TopPx));
                }
            }
        }
    }

    [Fact]
    public void A_capsule_dock_is_clamped_with_its_own_width_and_height()
    {
        // The edge island is wider than it is tall, so the clamp has to use the
        // real box instead of a square: the old square clamp would leave the
        // island hanging off the right/bottom work-area edge.
        var placement = DockGeometry.PlaceDock(5000, 5000, 124, 70, Primary, 8);
        Assert.Equal(1920 - 124 - 8, placement.LeftPx);
        Assert.Equal(1040 - 70 - 8, placement.TopPx);
        Assert.Equal(124, placement.WidthDip);
        Assert.Equal(70, placement.HeightDip);
    }

    [Theory]
    [InlineData(1.0)]
    [InlineData(1.25)]
    [InlineData(1.5)]
    [InlineData(2.0)]
    public void A_capsule_dock_stays_inside_the_work_area_at_every_scale(double scale)
    {
        var area = new MonitorWorkArea(0, 0, 1920 * scale, 1040 * scale, scale);
        var marginPx = DockSnap.EdgeMargin * scale;
        foreach (var (left, top) in new[] { (-10.0, -10.0), (99999.0, 99999.0), (0.0, 5000.0) })
        {
            var placement = DockGeometry.PlaceDock(left, top, 124, 70, area, DockSnap.EdgeMargin);
            Assert.InRange(placement.LeftPx, marginPx, area.Right - 124 * scale - marginPx);
            Assert.InRange(placement.TopPx, marginPx, area.Bottom - 70 * scale - marginPx);
            Assert.Equal(124, placement.WidthDip);
            Assert.Equal(70, placement.HeightDip);
        }
    }

    [Fact]
    public void The_popup_sits_above_a_capsule_dock_using_its_height()
    {
        var placement = DockGeometry.PlacePopup(1700, 900, 124, 70, 400, 650, Primary);
        Assert.Equal(1700 + 124 - 400, placement.LeftPx);
        Assert.Equal(900 - 650 - DockGeometry.PopupGap, placement.TopPx);
    }

    [Fact]
    public void The_popup_flips_below_a_capsule_dock_at_the_top_edge()
    {
        var placement = DockGeometry.PlacePopup(100, 8, 124, 70, 400, 650, Primary);
        Assert.Equal(8, placement.LeftPx);
        Assert.Equal(8 + 70 + DockGeometry.PopupGap, placement.TopPx);
    }

    [Fact]
    public void The_full_window_is_centred_on_the_dock_monitor()
    {
        var placement = DockGeometry.PlaceFull(1100, 780, 900, 600, Primary);
        Assert.Equal(1100, placement.WidthDip);
        Assert.Equal(780, placement.HeightDip);
        Assert.Equal((1920 - 1100) / 2.0, placement.LeftPx);
        Assert.Equal((1040 - 780) / 2.0, placement.TopPx);
    }

    [Fact]
    public void The_full_window_keeps_its_previous_minimum_size_rule_on_a_small_monitor()
    {
        var small = new MonitorWorkArea(0, 0, 800, 600, 1.0);
        var placement = DockGeometry.PlaceFull(1100, 780, 900, 600, small);
        Assert.Equal(900, placement.WidthDip);
        Assert.Equal(600, placement.HeightDip);
    }

    [Fact]
    public void The_full_window_is_centred_in_device_pixels_on_a_scaled_monitor()
    {
        var placement = DockGeometry.PlaceFull(1100, 780, 900, 600, Secondary);
        // 1100x680 DIP (clamped to the 720 DIP work area) are 1650x1020 pixels.
        Assert.Equal(Secondary.Left + (Secondary.Width - 1650) / 2, placement.LeftPx, 6);
        Assert.Equal(Secondary.Top + (Secondary.Height - 1020) / 2, placement.TopPx, 6);
    }
}
