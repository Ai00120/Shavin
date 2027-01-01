using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// Native window shape and surface-switch cleanup. The dock residue is a
/// stale composition surface from the previous box, so the plan has to name
/// the exact new shape and the union of the old and new boxes. The dock is a
/// circle in a square native window, so its region radius is the full
/// diameter (the whole width and height).
/// </summary>
public sealed class WindowSurfaceTests
{
    [Theory]
    [InlineData(1.0, 88, 88)]
    [InlineData(1.25, 110, 110)]
    [InlineData(1.5, 132, 132)]
    [InlineData(2.0, 176, 176)]
    public void The_medium_circle_region_scales_with_the_monitor(
        double scale, int expectedWidth, int expectedHeight)
    {
        var plan = WindowSurface.Plan("dock", false, false, 88, 88, 88, 88, scale, scale);

        Assert.False(plan.Square);
        Assert.Equal(expectedWidth, plan.WidthPx);
        Assert.Equal(expectedHeight, plan.HeightPx);
        // A circle: the corner diameter is the whole window, never a fraction
        // of the box, so the dock stays fully round at every size and scale.
        Assert.Equal(expectedHeight, plan.RadiusPx);
        Assert.Equal(expectedWidth, plan.RadiusPx);
        Assert.NotEqual((int)Math.Round(expectedWidth * 0.33), plan.RadiusPx);
    }

    [Theory]
    [InlineData(76, 76)]
    [InlineData(100, 100)]
    public void Every_dock_scale_keeps_a_full_circle_radius(int width, int height)
    {
        var plan = WindowSurface.Plan("dock", false, false, width, height, width, height, 1, 1);

        Assert.Equal(width, plan.WidthPx);
        Assert.Equal(height, plan.HeightPx);
        Assert.Equal(height, plan.RadiusPx);
        // The native dock window is square, so the region is a true circle:
        // its diameter is the whole width and the whole height at once.
        Assert.Equal(plan.WidthPx, plan.HeightPx);
    }

    [Fact]
    public void The_popup_region_uses_its_own_box_and_radius()
    {
        var plan = WindowSurface.Plan("popup", false, false, 400, 650, 400, 650, 1, 1);

        Assert.False(plan.Square);
        Assert.Equal(400, plan.WidthPx);
        Assert.Equal(650, plan.HeightPx);
        Assert.Equal(WindowSurface.PopupCornerRadiusDip, plan.RadiusPx);
    }

    [Fact]
    public void The_layout_box_wins_over_the_assigned_box()
    {
        var measured = WindowSurface.Plan("popup", false, false, 360, 600, 400, 650, 1, 1);
        Assert.Equal(360, measured.WidthPx);
        Assert.Equal(600, measured.HeightPx);

        var fallback = WindowSurface.Plan("popup", false, false, 0, 0, 400, 650, 1, 1);
        Assert.Equal(400, fallback.WidthPx);
        Assert.Equal(650, fallback.HeightPx);
    }

    [Fact]
    public void An_invalid_scale_falls_back_to_one_instead_of_a_zero_region()
    {
        var plan = WindowSurface.Plan("dock", false, false, 88, 88, 88, 88, 0, double.NaN);

        Assert.Equal(88, plan.WidthPx);
        Assert.Equal(88, plan.HeightPx);
        Assert.True(plan.RadiusPx > 0);
    }

    [Theory]
    [InlineData("full", false, false)]
    [InlineData("full", true, false)]
    [InlineData("dock", false, true)]
    [InlineData("popup", true, false)]
    public void A_square_surface_clears_the_region(string mode, bool fullscreen, bool maximized)
    {
        var plan = WindowSurface.Plan(mode, fullscreen, maximized, 1100, 780, 1100, 780, 1.5, 1.5);
        Assert.True(plan.Square);
        Assert.Equal(WindowRegionPlan.SquareSurface, plan);
        Assert.Equal("square", plan.Signature);
    }

    [Fact]
    public void A_surface_switch_is_only_a_new_shape_when_the_box_or_mode_changes()
    {
        var dock = WindowSurface.Plan("dock", false, false, 88, 88, 88, 88, 1, 1);
        var dockAgain = WindowSurface.Plan("dock", false, false, 88, 88, 88, 88, 1, 1);
        var popup = WindowSurface.Plan("popup", false, false, 400, 650, 400, 650, 1, 1);
        var dockLarge = WindowSurface.Plan("dock", false, false, 100, 100, 100, 100, 1, 1);

        Assert.Equal(dock.Signature, dockAgain.Signature);
        Assert.NotEqual(dock.Signature, popup.Signature);
        Assert.NotEqual(dock.Signature, dockLarge.Signature);
        Assert.Equal("square", WindowRegionPlan.SquareSurface.Signature);
    }
}
