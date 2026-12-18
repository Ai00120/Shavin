using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// Genuine fullscreen and previous-state restore (FS-01, FS-02). Fullscreen is
/// the monitor bounds, maximized is the work area, and a restored window is
/// always clamped into a display that still exists.
/// </summary>
public sealed class WindowPresentationTests
{
    // 1920x1080 at 100% with a 40 px taskbar at the bottom.
    private static readonly MonitorWorkArea PrimaryBounds = new(0, 0, 1920, 1080, 1.0);
    private static readonly MonitorWorkArea PrimaryWork = new(0, 0, 1920, 1040, 1.0);

    // 1920x1080 at 150% to the right of the primary: 1280x720 DIPs.
    private static readonly MonitorWorkArea SecondaryBounds = new(1920, 0, 3840, 1080, 1.5);
    private static readonly MonitorWorkArea SecondaryWork = new(1920, 0, 3840, 1080, 1.5);

    private static readonly MonitorWorkArea[] WorkAreas = { PrimaryWork, SecondaryWork };

    [Fact]
    public void Fullscreen_covers_the_whole_monitor_including_the_taskbar()
    {
        var box = WindowPresentationPlanner.FullscreenBox(PrimaryBounds);
        Assert.Equal(0, box.LeftPx);
        Assert.Equal(0, box.TopPx);
        Assert.Equal(1920, box.WidthDip);
        Assert.Equal(1080, box.HeightDip);
        Assert.True(box.HeightDip > PrimaryWork.Height);
    }

    [Fact]
    public void Fullscreen_uses_the_monitor_scale_for_its_dip_size()
    {
        var box = WindowPresentationPlanner.FullscreenBox(SecondaryBounds);
        Assert.Equal(1920, box.LeftPx);
        Assert.Equal(0, box.TopPx);
        Assert.Equal(1280, box.WidthDip);
        Assert.Equal(720, box.HeightDip);
    }

    [Fact]
    public void Maximized_and_fullscreen_are_different_boxes_and_states()
    {
        var maximized = WindowPresentationPlanner.MaximizedBox(PrimaryWork);
        var fullscreen = WindowPresentationPlanner.FullscreenBox(PrimaryBounds);

        Assert.Equal(1040, maximized.HeightDip);
        Assert.Equal(1080, fullscreen.HeightDip);
        Assert.NotEqual(maximized.HeightDip, fullscreen.HeightDip);
        Assert.Equal(
            WindowPresentation.Maximized,
            WindowPresentationPlanner.Capture(WindowPresentation.Maximized, maximized).Presentation);
        Assert.Equal(
            WindowPresentation.Fullscreen,
            WindowPresentationPlanner.Capture(WindowPresentation.Fullscreen, fullscreen).Presentation);
    }

    [Fact]
    public void A_windowed_snapshot_inside_the_work_area_is_restored_exactly()
    {
        var snapshot = WindowPresentationPlanner.Capture(
            WindowPresentation.Normal, new WindowPlacement(300, 220, 1100, 700));
        var restored = WindowPresentationPlanner.Restore(snapshot, WorkAreas);

        Assert.Equal(WindowPresentation.Normal, restored.Presentation);
        Assert.Equal(300, restored.Placement.LeftPx, 6);
        Assert.Equal(220, restored.Placement.TopPx, 6);
        Assert.Equal(1100, restored.Placement.WidthDip, 6);
        Assert.Equal(700, restored.Placement.HeightDip, 6);
    }

    [Fact]
    public void A_window_flush_with_the_work_area_edge_is_not_nudged_inward()
    {
        var placement = new WindowPlacement(0, 0, PrimaryWork.Width, PrimaryWork.Height);
        var restored = WindowPresentationPlanner.Restore(
            WindowPresentationPlanner.Capture(WindowPresentation.Normal, placement), WorkAreas);

        Assert.Equal(placement, restored.Placement);
    }

    [Fact]
    public void A_maximized_snapshot_restores_to_maximized_without_a_placement_rewrite()
    {
        var placement = new WindowPlacement(300, 220, 1100, 700);
        var snapshot = WindowPresentationPlanner.Capture(WindowPresentation.Maximized, placement);
        var restored = WindowPresentationPlanner.Restore(snapshot, WorkAreas);

        Assert.Equal(WindowPresentation.Maximized, restored.Presentation);
        Assert.Equal(placement, restored.Placement);
    }

    [Fact]
    public void A_window_from_a_disconnected_display_is_restored_inside_the_remaining_one()
    {
        var snapshot = WindowPresentationPlanner.Capture(
            WindowPresentation.Normal, new WindowPlacement(5000, 2000, 1100, 700));
        var restored = WindowPresentationPlanner.Restore(snapshot, new[] { PrimaryWork });

        Assert.Equal(WindowPresentation.Normal, restored.Presentation);
        Assert.InRange(restored.Placement.LeftPx, PrimaryWork.Left + 8, PrimaryWork.Right - 1100 - 8);
        Assert.InRange(restored.Placement.TopPx, PrimaryWork.Top + 8, PrimaryWork.Bottom - 700 - 8);
    }

    [Fact]
    public void A_saved_window_larger_than_the_new_work_area_is_shrunk_instead_of_overflowing()
    {
        var tiny = new MonitorWorkArea(0, 0, 800, 600, 1.0);
        var snapshot = WindowPresentationPlanner.Capture(
            WindowPresentation.Normal, new WindowPlacement(0, 0, 1100, 780));
        var restored = WindowPresentationPlanner.Restore(snapshot, new[] { tiny });

        Assert.Equal(800 - (2 * WindowPresentationPlanner.RestoreMarginDip), restored.Placement.WidthDip, 6);
        Assert.Equal(600 - (2 * WindowPresentationPlanner.RestoreMarginDip), restored.Placement.HeightDip, 6);
        Assert.InRange(restored.Placement.LeftPx, 8, 800 - restored.Placement.WidthDip - 8);
        Assert.InRange(restored.Placement.TopPx, 8, 600 - restored.Placement.HeightDip - 8);
    }

    [Fact]
    public void A_window_on_a_scaled_monitor_keeps_its_device_pixel_position()
    {
        var snapshot = WindowPresentationPlanner.Capture(
            WindowPresentation.Normal, new WindowPlacement(2000, 50, 1100, 650));
        var restored = WindowPresentationPlanner.Restore(snapshot, WorkAreas);

        Assert.Equal(2000, restored.Placement.LeftPx, 6);
        Assert.Equal(50, restored.Placement.TopPx, 6);
        Assert.Equal(1100, restored.Placement.WidthDip, 6);
    }

    [Fact]
    public void An_empty_monitor_list_returns_the_snapshot_unchanged_as_normal()
    {
        var placement = new WindowPlacement(10, 20, 300, 200);
        var restored = WindowPresentationPlanner.Restore(
            WindowPresentationPlanner.Capture(WindowPresentation.Fullscreen, placement),
            Array.Empty<MonitorWorkArea>());

        Assert.Equal(WindowPresentation.Normal, restored.Presentation);
        Assert.Equal(placement, restored.Placement);
    }

    [Fact]
    public void The_placement_that_owns_a_straddling_window_is_the_largest_overlap()
    {
        var left = new WindowPlacement(1800, 100, 400, 300);
        Assert.Equal(1, DockGeometry.FindMonitorIndexForPlacement(WorkAreas, left));

        var right = new WindowPlacement(1500, 100, 400, 300);
        Assert.Equal(0, DockGeometry.FindMonitorIndexForPlacement(WorkAreas, right));
    }

    [Fact]
    public void A_placement_round_trips_through_its_registry_text()
    {
        var placement = new WindowPlacement(1512.5, 843, 1100, 780);
        var text = WindowPlacementText.Format(placement);
        Assert.True(WindowPlacementText.TryParse(text, out var restored));
        Assert.Equal(placement, restored);
        Assert.StartsWith("wp1|", text);
    }

    [Theory]
    [InlineData("")]
    [InlineData("px1|1|2")]
    [InlineData("wp1|1|2|3")]
    [InlineData("wp1|1|2|3|4|5")]
    [InlineData("wp1|nan|2|3|4")]
    [InlineData("wp1|1|2|0|4")]
    [InlineData("wp1|1|2|3|-4")]
    [InlineData("wp1|one|2|3|4")]
    public void A_damaged_placement_text_is_rejected(string text)
    {
        Assert.False(WindowPlacementText.TryParse(text, out _));
    }
}
