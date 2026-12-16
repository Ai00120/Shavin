using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class DockSnapTests
{
    private const double Width = 88;
    private const double Height = 88;

    [Fact]
    public void Snap_distance_is_bounded()
    {
        Assert.Equal(DockSnap.MinDistance, DockSnap.ClampDistance(-20));
        Assert.Equal(DockSnap.MaxDistance, DockSnap.ClampDistance(500));
        Assert.Equal(24, DockSnap.ClampDistance(24));
        Assert.Equal(0, DockSnap.MinDistance);
        Assert.Equal(64, DockSnap.MaxDistance);
        Assert.Equal(24, DockSnap.DefaultDistance);
    }

    [Fact]
    public void A_position_far_from_every_edge_is_kept_and_not_snapped()
    {
        var result = DockSnap.Snap(500, 400, Width, Height, 0, 0, 1920, 1080, 24);
        Assert.Equal(500, result.Left);
        Assert.Equal(400, result.Top);
        Assert.Equal(DockSnapEdges.None, result.Edges);
        Assert.False(result.Snapped);
    }

    [Fact]
    public void A_position_within_the_distance_is_pulled_to_the_left_and_top_edges()
    {
        var result = DockSnap.Snap(20, 18, Width, Height, 0, 0, 1920, 1080, 24);
        Assert.Equal(8, result.Left);
        Assert.Equal(8, result.Top);
        Assert.True(result.Edges.HasFlag(DockSnapEdges.Left));
        Assert.True(result.Edges.HasFlag(DockSnapEdges.Top));
        Assert.False(result.Edges.HasFlag(DockSnapEdges.Right));
        Assert.False(result.Edges.HasFlag(DockSnapEdges.Bottom));
    }

    [Fact]
    public void A_position_within_the_distance_is_pulled_to_the_right_and_bottom_edges()
    {
        var right = 1920 - Width - 8;
        var bottom = 1080 - Height - 8;
        var result = DockSnap.Snap(right - 10, bottom - 12, Width, Height, 0, 0, 1920, 1080, 24);
        Assert.Equal(right, result.Left);
        Assert.Equal(bottom, result.Top);
        Assert.True(result.Edges.HasFlag(DockSnapEdges.Right));
        Assert.True(result.Edges.HasFlag(DockSnapEdges.Bottom));
        Assert.False(result.Edges.HasFlag(DockSnapEdges.Left));
        Assert.False(result.Edges.HasFlag(DockSnapEdges.Top));
    }

    [Fact]
    public void The_distance_boundary_is_inclusive_and_measured_from_the_edge_margin()
    {
        var snapped = DockSnap.Snap(8 + 24, 8 + 24, Width, Height, 0, 0, 1920, 1080, 24);
        Assert.Equal(8, snapped.Left);
        Assert.Equal(8, snapped.Top);

        var kept = DockSnap.Snap(8 + 25, 8 + 25, Width, Height, 0, 0, 1920, 1080, 24);
        Assert.Equal(33, kept.Left);
        Assert.Equal(33, kept.Top);
        Assert.Equal(DockSnapEdges.None, kept.Edges);
    }

    [Fact]
    public void Zero_disables_snapping_but_still_clamps_into_the_work_area()
    {
        var nearEdge = DockSnap.Snap(2, 3, Width, Height, 0, 0, 1920, 1080, 0);
        Assert.Equal(8, nearEdge.Left);
        Assert.Equal(8, nearEdge.Top);
        Assert.Equal(DockSnapEdges.None, nearEdge.Edges);

        var outside = DockSnap.Snap(5000, -500, Width, Height, 0, 0, 1920, 1080, 0);
        Assert.Equal(1920 - Width - 8, outside.Left);
        Assert.Equal(8, outside.Top);
        Assert.False(outside.Snapped);
    }

    [Fact]
    public void A_position_on_another_monitor_uses_the_supplied_work_area()
    {
        var result = DockSnap.Snap(1930, 20, Width, Height, 1920, 0, 3840, 1080, 24);
        Assert.Equal(1928, result.Left);
        Assert.Equal(8, result.Top);
        Assert.True(result.Edges.HasFlag(DockSnapEdges.Left));
        Assert.True(result.Edges.HasFlag(DockSnapEdges.Top));
    }

    [Fact]
    public void A_work_area_smaller_than_the_dock_still_produces_a_finite_position()
    {
        var result = DockSnap.Snap(100, 100, Width, Height, 0, 0, 40, 40, 24);
        Assert.Equal(8, result.Left);
        Assert.Equal(8, result.Top);
        Assert.True(double.IsFinite(result.Left));
        Assert.True(double.IsFinite(result.Top));
    }

    [Fact]
    public void Persisted_coordinates_round_trip_with_the_invariant_culture()
    {
        Assert.True(DockPosition.TryParse(DockPosition.Format(1234.5), DockPosition.Format(-42.25), out var left, out var top));
        Assert.Equal(1234.5, left);
        Assert.Equal(-42.25, top);
        Assert.Equal("1234.5", DockPosition.Format(1234.5));
        Assert.DoesNotContain(",", DockPosition.Format(1234.5));
    }

    [Theory]
    [InlineData("NaN", "10")]
    [InlineData("10", "Infinity")]
    [InlineData("-Infinity", "10")]
    [InlineData("not-a-number", "10")]
    [InlineData(null, "10")]
    [InlineData("10", null)]
    public void Invalid_persisted_coordinates_are_rejected(string? left, string? top)
    {
        Assert.False(DockPosition.TryParse(left, top, out _, out _));
    }

    [Fact]
    public void Canonical_positions_round_trip_in_device_pixels()
    {
        var text = DockPosition.FormatCanonical(1512.5, 843.25);
        Assert.Equal("px1|1512.5|843.25", text);
        Assert.True(DockPosition.TryParseCanonical(text, out var left, out var top));
        Assert.Equal(1512.5, left);
        Assert.Equal(843.25, top);
    }

    [Fact]
    public void Canonical_positions_keep_negative_and_fractional_values()
    {
        var text = DockPosition.FormatCanonical(-1920.5, -0.25);
        Assert.True(DockPosition.TryParseCanonical(text, out var left, out var top));
        Assert.Equal(-1920.5, left);
        Assert.Equal(-0.25, top);
        Assert.DoesNotContain(",", text);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("px1|1")]
    [InlineData("px1|1|2|3")]
    [InlineData("px2|1|2")]
    [InlineData("1|2")]
    [InlineData("px1|NaN|2")]
    [InlineData("px1|1|Infinity")]
    [InlineData("px1|left|2")]
    [InlineData("px1||2")]
    [InlineData("|1|2")]
    public void A_damaged_canonical_position_is_rejected(string? text)
    {
        Assert.False(DockPosition.TryParseCanonical(text, out _, out _));
    }

    [Fact]
    public void A_legacy_dip_pair_is_still_readable_for_migration()
    {
        Assert.True(DockPosition.TryParse("1234.5", "-42.25", out var left, out var top));
        Assert.Equal(1234.5, left);
        Assert.Equal(-42.25, top);
    }
}
