using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// SHV-15: the reported instability is made of a refused native drag and a
/// rapid Normal/Maximized sequence. Both are decided by pure code here, so the
/// ordering can be asserted on a build host that has no WPF window.
/// </summary>
public sealed class WindowInteractionTests
{
    private static WindowDragFacts Draggable(bool maximized = false) => new(
        Fullscreen: false,
        AlreadyDragging: false,
        CursorAvailable: true,
        ButtonDown: true,
        WindowAvailable: true,
        Maximized: maximized);

    [Fact]
    public void A_gesture_that_is_already_over_is_refused_with_the_documented_code()
    {
        var plan = WindowDragPolicy.Plan(Draggable() with { ButtonDown = false });

        Assert.False(plan.Accepted);
        Assert.Equal(WindowDragRefusal.ButtonReleased, plan.Refusal);
        Assert.Equal(0, WindowDragPolicy.Code(plan.Refusal));
        Assert.Equal("0000", WindowDragPolicy.Code(plan.Refusal).ToString("0000"));
        Assert.Equal("button-released", WindowDragPolicy.Label(plan.Refusal));
    }

    [Fact]
    public void A_refused_drag_on_a_maximized_window_never_restores_it()
    {
        // The regression case: the refusal used to be decided after the window
        // had been restored, so a gesture released on arrival produced
        // Normal -> Maximized for a window that never moved and persisted the
        // restored box as the user's windowed placement.
        var plan = WindowDragPolicy.Plan(Draggable(maximized: true) with { ButtonDown = false });

        Assert.False(plan.Accepted);
        Assert.False(plan.RestoreFromMaximized);
    }

    [Fact]
    public void Every_refusal_reason_keeps_the_presentation_untouched()
    {
        var refusals = new[]
        {
            Draggable(maximized: true) with { Fullscreen = true },
            Draggable(maximized: true) with { AlreadyDragging = true },
            Draggable(maximized: true) with { CursorAvailable = false },
            Draggable(maximized: true) with { ButtonDown = false },
            Draggable(maximized: true) with { WindowAvailable = false }
        };

        foreach (var facts in refusals)
        {
            var plan = WindowDragPolicy.Plan(facts);
            Assert.False(plan.Accepted);
            Assert.False(plan.RestoreFromMaximized, $"{plan.Refusal} must not restore the window");
        }
    }

    [Fact]
    public void An_accepted_drag_on_a_maximized_window_restores_before_the_move()
    {
        var plan = WindowDragPolicy.Plan(Draggable(maximized: true));

        Assert.True(plan.Accepted);
        Assert.Equal(WindowDragRefusal.None, plan.Refusal);
        Assert.True(plan.RestoreFromMaximized);
    }

    [Fact]
    public void An_accepted_drag_on_a_normal_window_does_not_touch_the_presentation()
    {
        var plan = WindowDragPolicy.Plan(Draggable());

        Assert.True(plan.Accepted);
        Assert.False(plan.RestoreFromMaximized);
    }

    [Theory]
    // Fullscreen wins over every other reason, so a fullscreen drag never
    // reaches a pointer check or a restore.
    [InlineData(true, true, false, false, false, WindowDragRefusal.Fullscreen)]
    [InlineData(false, true, false, false, false, WindowDragRefusal.AlreadyDragging)]
    [InlineData(false, false, false, false, false, WindowDragRefusal.CursorUnavailable)]
    [InlineData(false, false, true, false, false, WindowDragRefusal.ButtonReleased)]
    [InlineData(false, false, true, true, false, WindowDragRefusal.WindowUnavailable)]
    [InlineData(false, false, true, true, true, WindowDragRefusal.None)]
    public void The_refusal_order_is_fixed(
        bool fullscreen, bool alreadyDragging, bool cursor, bool button, bool window, WindowDragRefusal expected)
    {
        var facts = new WindowDragFacts(fullscreen, alreadyDragging, cursor, button, window, Maximized: true);

        Assert.Equal(expected, WindowDragPolicy.Plan(facts).Refusal);
    }

    [Fact]
    public void The_same_facts_always_produce_the_same_plan()
    {
        var facts = Draggable(maximized: true);

        var first = WindowDragPolicy.Plan(facts);
        var second = WindowDragPolicy.Plan(facts);

        Assert.Equal(first, second);
    }

    [Fact]
    public void Every_refusal_code_is_a_named_four_digit_value()
    {
        // None is the accepted case and is never logged; the five refusals each
        // have their own code, and the released-button code stays 0000.
        var codes = Enum.GetValues<WindowDragRefusal>()
            .Where(refusal => refusal != WindowDragRefusal.None)
            .Select(WindowDragPolicy.Code)
            .ToArray();

        Assert.Equal(5, codes.Length);
        Assert.Equal(codes.Length, codes.Distinct().Count());
        Assert.All(codes, code => Assert.InRange(code, 0, 9999));
        Assert.Equal("0001", WindowDragPolicy.Code(WindowDragRefusal.Fullscreen).ToString("0000"));
        Assert.Equal(0, WindowDragPolicy.Code(WindowDragRefusal.None));
    }

    [Fact]
    public void The_refusal_line_is_bounded_and_carries_no_user_content()
    {
        var state = new WindowStateSnapshot("dock", WindowPresentation.Normal, false, 12.4, 34.6, 140, 64);

        var line = WindowDiagnostics.DragRefused(WindowDragRefusal.ButtonReleased, state);

        Assert.Contains("Native window drag was refused. Code=0000", line);
        Assert.Contains("Reason=button-released", line);
        Assert.Contains("Mode=dock", line);
        Assert.Contains("Presentation=normal", line);
        Assert.Contains("Box=12,35,140x64", line);
        Assert.True(line.Length <= WindowDiagnostics.MaxLineLength);
        Assert.DoesNotContain("\n", line);
    }

    [Fact]
    public void A_damaged_box_is_named_instead_of_written_as_nan()
    {
        var state = new WindowStateSnapshot("full", WindowPresentation.Maximized, false, double.NaN, double.PositiveInfinity, 1100, 780);

        var line = WindowDiagnostics.DragRefused(WindowDragRefusal.WindowUnavailable, state);

        Assert.Contains("Box=nan,nan,1100x780", line);
        Assert.DoesNotContain("NaN", line);
        Assert.DoesNotContain("∞", line);
    }

    [Fact]
    public void A_transition_line_names_both_sides_and_the_source()
    {
        var previous = new WindowStateSnapshot("full", WindowPresentation.Normal, false, 100, 100, 1100, 780);
        var next = new WindowStateSnapshot("full", WindowPresentation.Maximized, false, 0, 0, 1920, 1040);

        var line = WindowDiagnostics.StateChanged("native", 1, previous, next);

        Assert.Contains("Window state changed. Source=native", line);
        Assert.Contains("From=normal", line);
        Assert.Contains("To=maximized", line);
        Assert.Contains("Minimized=False", line);
        Assert.Contains("Repeats=1", line);
        Assert.True(line.Length <= WindowDiagnostics.MaxLineLength);
    }

    [Fact]
    public void Transition_lines_stay_bounded_for_extreme_geometry()
    {
        var previous = WindowStateSnapshot.Unknown;
        var next = new WindowStateSnapshot(
            new string('m', 400), WindowPresentation.Fullscreen, true, 1e308, -1e308, 1e308, 1e308);

        Assert.True(WindowDiagnostics.StateChanged("native", 99, previous, next).Length <= WindowDiagnostics.MaxLineLength);
        Assert.True(WindowDiagnostics.StateRepeating("native", 99, 2000, next).Length <= WindowDiagnostics.MaxLineLength);
    }

    [Fact]
    public void A_refusal_burst_line_names_the_count_and_the_window()
    {
        var state = new WindowStateSnapshot("dock", WindowPresentation.Normal, false, 10, 20, 140, 64);

        var line = WindowDiagnostics.DragRefusedBurst(5, WindowEventCounter.DefaultWindowMs, state);

        Assert.Contains("Native window drag refusals are repeating.", line);
        Assert.Contains("Refusals=5", line);
        Assert.Contains("WindowMs=10000", line);
        Assert.Contains("Mode=dock", line);
        Assert.DoesNotContain("Window state is repeating", line, StringComparison.Ordinal);
        Assert.True(line.Length <= WindowDiagnostics.MaxLineLength);
    }

    [Fact]
    public void One_restore_is_not_a_repeating_sequence()
    {
        var tracker = new WindowTransitionTracker();

        var repeats = tracker.Record(1000, WindowPresentation.Maximized, WindowPresentation.Normal);

        Assert.Equal(1, repeats);
        Assert.False(WindowTransitionTracker.IsRepeating(repeats));
    }

    [Fact]
    public void An_alternating_sequence_inside_the_window_is_reported_once_it_is_long_enough()
    {
        var tracker = new WindowTransitionTracker();

        Assert.Equal(1, tracker.Record(0, WindowPresentation.Normal, WindowPresentation.Maximized));
        Assert.Equal(2, tracker.Record(100, WindowPresentation.Maximized, WindowPresentation.Normal));
        Assert.Equal(3, tracker.Record(200, WindowPresentation.Normal, WindowPresentation.Maximized));
        var repeats = tracker.Record(300, WindowPresentation.Maximized, WindowPresentation.Normal);

        Assert.Equal(4, repeats);
        Assert.True(WindowTransitionTracker.IsRepeating(repeats));
    }

    [Fact]
    public void Two_transitions_in_the_same_direction_are_not_an_oscillation()
    {
        var tracker = new WindowTransitionTracker();

        tracker.Record(0, WindowPresentation.Normal, WindowPresentation.Maximized);
        var repeats = tracker.Record(100, WindowPresentation.Fullscreen, WindowPresentation.Maximized);

        Assert.Equal(1, repeats);
        Assert.False(WindowTransitionTracker.IsRepeating(repeats));
    }

    [Fact]
    public void A_pause_longer_than_the_window_starts_a_new_sequence()
    {
        var tracker = new WindowTransitionTracker();

        tracker.Record(0, WindowPresentation.Normal, WindowPresentation.Maximized);
        tracker.Record(100, WindowPresentation.Maximized, WindowPresentation.Normal);
        tracker.Record(200, WindowPresentation.Normal, WindowPresentation.Maximized);
        // Minutes later the user restores the window: one transition, not four.
        var repeats = tracker.Record(WindowTransitionTracker.FlapWindowMs + 500, WindowPresentation.Maximized, WindowPresentation.Normal);

        Assert.Equal(1, repeats);
        Assert.False(WindowTransitionTracker.IsRepeating(repeats));
    }

    [Fact]
    public void The_tracker_is_bounded_and_resettable()
    {
        var tracker = new WindowTransitionTracker();
        for (var index = 0; index < 500; index++)
        {
            tracker.Record(index, WindowPresentation.Normal, WindowPresentation.Maximized);
        }

        Assert.True(tracker.Record(500, WindowPresentation.Maximized, WindowPresentation.Normal) <= WindowTransitionTracker.FlapThreshold + 1);

        tracker.Reset();
        Assert.Equal(1, tracker.Record(600, WindowPresentation.Normal, WindowPresentation.Maximized));
    }

    [Fact]
    public void A_burst_of_refusals_is_counted_inside_its_window_only()
    {
        var counter = new WindowEventCounter();
        var counts = new List<int>();
        for (var index = 0; index < 5; index++)
        {
            counts.Add(counter.Record(index * 100));
        }

        Assert.Equal(new[] { 1, 2, 3, 4, 5 }, counts);
        Assert.True(WindowEventCounter.IsBurst(counts[^1]));
        Assert.False(WindowEventCounter.IsBurst(counts[0]));

        // The window has passed, so the next refusal is a new burst of one.
        Assert.Equal(1, counter.Record(WindowEventCounter.DefaultWindowMs + 1000));
    }

    [Fact]
    public void A_burst_threshold_below_two_is_never_a_burst()
    {
        Assert.False(WindowEventCounter.IsBurst(1, threshold: 0));
        Assert.False(WindowTransitionTracker.IsRepeating(1, threshold: 0));
    }
}
