using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class DockIdleDimmingTests
{
    private static DockIdleConditions DimReady() => new()
    {
        Enabled = true,
        InDockMode = true,
        PointerInside = false,
        OverlayOpen = false,
        WindowActive = false,
        HighContrast = false,
        Dragging = false,
        Dormant = false
    };

    [Fact]
    public void The_bounds_and_defaults_are_documented_and_stable()
    {
        Assert.Equal(3000, DockIdleDimming.MinDelayMs);
        Assert.Equal(120000, DockIdleDimming.MaxDelayMs);
        Assert.Equal(15000, DockIdleDimming.DefaultDelayMs);
        Assert.Equal(30, DockIdleDimming.MinOpacityPercent);
        Assert.Equal(95, DockIdleDimming.MaxOpacityPercent);
        Assert.Equal(55, DockIdleDimming.DefaultOpacityPercent);
        Assert.False(DockIdleDimming.DefaultEnabled, "idle dimming must ship disabled");
        Assert.Equal(0.35, DockIdleDimming.OpacityFloor);
        Assert.InRange(DockIdleDimming.SafetyPollMs, 500, 2000);
    }

    [Theory]
    [InlineData(-1, DockIdleDimming.MinDelayMs)]
    [InlineData(0, DockIdleDimming.MinDelayMs)]
    [InlineData(2999, DockIdleDimming.MinDelayMs)]
    [InlineData(3000, 3000)]
    [InlineData(15000, 15000)]
    [InlineData(120000, 120000)]
    [InlineData(120001, DockIdleDimming.MaxDelayMs)]
    [InlineData(int.MaxValue, DockIdleDimming.MaxDelayMs)]
    public void The_delay_is_clamped_to_its_bounds(int value, int expected)
    {
        Assert.Equal(expected, DockIdleDimming.ClampDelayMs(value));
    }

    [Theory]
    [InlineData(0, DockIdleDimming.MinOpacityPercent)]
    [InlineData(29, DockIdleDimming.MinOpacityPercent)]
    [InlineData(30, 30)]
    [InlineData(55, 55)]
    [InlineData(95, 95)]
    [InlineData(96, DockIdleDimming.MaxOpacityPercent)]
    [InlineData(1000, DockIdleDimming.MaxOpacityPercent)]
    public void The_target_opacity_is_clamped_to_its_bounds(int value, int expected)
    {
        Assert.Equal(expected, DockIdleDimming.ClampOpacityPercent(value));
    }

    [Fact]
    public void A_configured_transparency_is_reduced_relatively_but_never_below_the_floor()
    {
        Assert.Equal(0.55, DockIdleDimming.TargetOpacity(1.0, 55), 3);
        Assert.Equal(0.385, DockIdleDimming.TargetOpacity(0.7, 55), 3);
        // 60% window opacity x 30% idle would be 0.18; the readable floor wins.
        Assert.Equal(DockIdleDimming.OpacityFloor, DockIdleDimming.TargetOpacity(0.6, 30), 3);
        // The dim never makes the dock more opaque than the user configured,
        // even at the least aggressive target: 95% of 60% is 57%.
        Assert.Equal(0.57, DockIdleDimming.TargetOpacity(0.6, 95), 3);
    }

    [Fact]
    public void The_target_opacity_never_amounts_to_zero_or_a_non_finite_value()
    {
        Assert.True(DockIdleDimming.TargetOpacity(0, 30) >= DockIdleDimming.OpacityFloor);
        Assert.True(DockIdleDimming.TargetOpacity(double.NaN, 30) > 0);
        Assert.True(DockIdleDimming.TargetOpacity(double.PositiveInfinity, 30) > 0);
        Assert.True(DockIdleDimming.TargetOpacity(2.0, 30) <= 1);
    }

    [Fact]
    public void The_dock_may_dim_only_when_enabled_docked_idle_and_unobstructed()
    {
        Assert.True(DockIdleDimming.CanDim(DimReady()));

        Assert.False(DockIdleDimming.CanDim(DimReady() with { Enabled = false }), "the switch is off");
        Assert.False(DockIdleDimming.CanDim(DimReady() with { InDockMode = false }), "only the island dims");
        Assert.False(DockIdleDimming.CanDim(DimReady() with { PointerInside = true }), "the pointer is on the dock");
        Assert.False(DockIdleDimming.CanDim(DimReady() with { OverlayOpen = true }), "a dialog needs full readability");
        Assert.False(DockIdleDimming.CanDim(DimReady() with { WindowActive = true }), "the dock has focus");
        Assert.False(DockIdleDimming.CanDim(DimReady() with { HighContrast = true }), "high contrast stays opaque");
        Assert.False(DockIdleDimming.CanDim(DimReady() with { Dragging = true }), "a drag owns the pointer");
        Assert.False(DockIdleDimming.CanDim(DimReady() with { Dormant = true }), "a hidden window has nothing to dim");
    }

    [Fact]
    public void A_new_session_waits_then_dims_once()
    {
        var session = new DockIdleSession();
        Assert.Equal(DockIdlePhase.Idle, session.Phase);
        Assert.False(session.Dimmed);

        var token = session.Arm();
        Assert.Equal(DockIdlePhase.Waiting, session.Phase);
        Assert.False(session.Dimmed);

        Assert.True(session.Expire(token));
        Assert.Equal(DockIdlePhase.Dimmed, session.Phase);
        Assert.True(session.Dimmed);
        // A second tick of the same session is a no-op, not a second dim.
        Assert.False(session.Expire(token));
    }

    [Fact]
    public void A_stale_token_can_never_dim_the_dock()
    {
        var session = new DockIdleSession();
        var first = session.Arm();
        // A pointer arrival (or a mode change) cancels the delay and starts a
        // new session; the callback that was already queued for the old one must
        // be ignored.
        Assert.True(session.Reset());
        var second = session.Arm();
        Assert.NotEqual(first, second);

        Assert.False(session.Expire(first));
        Assert.Equal(DockIdlePhase.Waiting, session.Phase);
        Assert.True(session.Expire(second));
        Assert.True(session.Dimmed);
    }

    [Fact]
    public void Reset_reports_whether_the_opacity_has_to_be_restored()
    {
        var session = new DockIdleSession();
        // Nothing to restore from Idle: the host must not paint the window.
        Assert.False(session.Reset());
        session.Arm();
        Assert.True(session.Reset(), "a waiting session still invalidates its delay");
        Assert.Equal(DockIdlePhase.Idle, session.Phase);

        var token = session.Arm();
        Assert.True(session.Expire(token));
        Assert.True(session.Reset(), "a dimmed session restores the configured opacity");
        Assert.False(session.Dimmed);
        Assert.False(session.Reset());
    }

    [Fact]
    public void Arming_again_replaces_the_previous_session()
    {
        var session = new DockIdleSession();
        var first = session.Arm();
        var second = session.Arm();
        Assert.NotEqual(first, second);
        Assert.False(session.Expire(first));
        Assert.Equal(DockIdlePhase.Waiting, session.Phase);
    }

    [Fact]
    public void A_dimmed_session_is_not_rearmed_while_it_stays_dimmed()
    {
        var session = new DockIdleSession();
        var token = session.Arm();
        session.Expire(token);
        // The safety poll keeps passing the same token; nothing new may arm.
        Assert.False(session.Expire(token));
        Assert.True(session.Dimmed);
    }
}
