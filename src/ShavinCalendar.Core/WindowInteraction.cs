namespace ShavinCalendar.Core;

/// <summary>
/// Why a native window drag request could not start. The numeric code is what
/// the diagnostic log carries; <see cref="ButtonReleased"/> keeps the
/// documented <c>0000</c> code so an existing log contract stays readable.
/// </summary>
public enum WindowDragRefusal
{
    None = 0,
    ButtonReleased = 1,
    Fullscreen = 2,
    AlreadyDragging = 3,
    CursorUnavailable = 4,
    WindowUnavailable = 5
}

/// <summary>The facts a drag request is decided from, read before anything moves.</summary>
public readonly record struct WindowDragFacts(
    bool Fullscreen,
    bool AlreadyDragging,
    bool CursorAvailable,
    bool ButtonDown,
    bool WindowAvailable,
    bool Maximized);

/// <summary>
/// The decision for one drag request. Only an accepted request may change the
/// window presentation; a refusal is a no-op on the window.
/// </summary>
public readonly record struct WindowDragPlan(WindowDragRefusal Refusal, bool RestoreFromMaximized)
{
    public bool Accepted => Refusal == WindowDragRefusal.None;
}

/// <summary>
/// Pure policy for starting a native window drag. A title-bar drag on a
/// maximized window restores it first, but restoring is a real state change, so
/// every reason to refuse the gesture is decided before that happens. Kept in
/// Core so the ordering can be tested on a non-Windows build host.
/// </summary>
public static class WindowDragPolicy
{
    /// <summary>
    /// Refusals are decided in a fixed order, so the same facts always produce
    /// the same code: a fullscreen drag never reaches the pointer checks, and a
    /// gesture that is already over is reported as <c>0000</c>.
    /// </summary>
    public static WindowDragPlan Plan(in WindowDragFacts facts)
    {
        if (facts.Fullscreen) return new WindowDragPlan(WindowDragRefusal.Fullscreen, false);
        if (facts.AlreadyDragging) return new WindowDragPlan(WindowDragRefusal.AlreadyDragging, false);
        if (!facts.CursorAvailable) return new WindowDragPlan(WindowDragRefusal.CursorUnavailable, false);
        if (!facts.ButtonDown) return new WindowDragPlan(WindowDragRefusal.ButtonReleased, false);
        if (!facts.WindowAvailable) return new WindowDragPlan(WindowDragRefusal.WindowUnavailable, false);
        return new WindowDragPlan(WindowDragRefusal.None, facts.Maximized);
    }

    /// <summary>The Win32-style code written to the log.</summary>
    public static int Code(WindowDragRefusal refusal) => refusal switch
    {
        WindowDragRefusal.Fullscreen => 1,
        WindowDragRefusal.AlreadyDragging => 2,
        WindowDragRefusal.CursorUnavailable => 3,
        WindowDragRefusal.WindowUnavailable => 4,
        // A gesture that was already over when the request arrived is the one
        // documented refusal, and it has always been logged as 0000.
        _ => 0
    };

    /// <summary>A stable, log-safe name; never a localized or user-facing label.</summary>
    public static string Label(WindowDragRefusal refusal) => refusal switch
    {
        WindowDragRefusal.Fullscreen => "fullscreen",
        WindowDragRefusal.AlreadyDragging => "already-dragging",
        WindowDragRefusal.CursorUnavailable => "cursor-unavailable",
        WindowDragRefusal.WindowUnavailable => "window-unavailable",
        WindowDragRefusal.ButtonReleased => "button-released",
        _ => "none"
    };
}

/// <summary>
/// The three window facts a diagnostic line needs. Geometry is device pixels
/// of the window box plus the DIP size, exactly what placement code already
/// works with; no user content is ever part of it.
/// </summary>
public readonly record struct WindowStateSnapshot(
    string Mode,
    WindowPresentation Presentation,
    bool Minimized,
    double LeftPx,
    double TopPx,
    double WidthDip,
    double HeightDip)
{
    public static WindowStateSnapshot Unknown { get; } = new("unknown", WindowPresentation.Normal, false, 0, 0, 0, 0);

    /// <summary>The presentation name the page already receives, never a new vocabulary.</summary>
    public static string Name(WindowPresentation presentation) => presentation switch
    {
        WindowPresentation.Maximized => "maximized",
        WindowPresentation.Fullscreen => "fullscreen",
        _ => "normal"
    };
}

/// <summary>
/// Bounded, content-free diagnostics for the native window. A refused drag and
/// a state transition are the two events the reported instability is made of,
/// so both are logged with state names, result codes and numeric geometry only.
/// </summary>
public static class WindowDiagnostics
{
    /// <summary>Longest line this module produces; the logger truncates too.</summary>
    public const int MaxLineLength = 240;

    /// <summary>
    /// The documented refusal line plus the reason, the surface and the box the
    /// window was in when the gesture was refused.
    /// </summary>
    public static string DragRefused(WindowDragRefusal refusal, in WindowStateSnapshot state) =>
        Sanitize(
            $"Native window drag was refused. Code={WindowDragPolicy.Code(refusal):0000}; " +
            $"Reason={WindowDragPolicy.Label(refusal)}; {Describe(state)}");

    public static string DragCancelled(in WindowStateSnapshot state) =>
        Sanitize($"Native window drag was cancelled. {Describe(state)}");

    public static string DragCompleted(bool moved, in WindowStateSnapshot state) =>
        Sanitize($"Native window drag completed. Moved={moved}; {Describe(state)}");

    /// <summary>
    /// One line per real transition. <paramref name="source"/> separates a
    /// transition the host asked for from one Windows performed (a caption
    /// drag, Win+Up/Down, Alt+Space, a Snap gesture, the taskbar).
    /// </summary>
    public static string StateChanged(
        string source,
        int repeats,
        in WindowStateSnapshot previous,
        in WindowStateSnapshot next) =>
        Sanitize(
            $"Window state changed. Source={source}; " +
            $"From={WindowStateSnapshot.Name(previous.Presentation)}; " +
            $"To={WindowStateSnapshot.Name(next.Presentation)}; " +
            $"Minimized={next.Minimized}; Repeats={repeats}; {Describe(next)}");

    /// <summary>
    /// The warning for a burst of refused drags. Reported once per episode by
    /// the caller, so a gesture that keeps being refused cannot flood the log.
    /// </summary>
    public static string DragRefusedBurst(int refusals, int windowMs, in WindowStateSnapshot state) =>
        Sanitize(
            $"Native window drag refusals are repeating. Refusals={refusals}; " +
            $"WindowMs={windowMs}; {Describe(state)}");

    /// <summary>
    /// The warning for a transition sequence that keeps alternating. Reported
    /// once per episode by the caller, so a flapping window never floods the log.
    /// </summary>
    public static string StateRepeating(string source, int transitions, int windowMs, in WindowStateSnapshot next) =>
        Sanitize(
            $"Window state is repeating. Source={source}; Transitions={transitions}; " +
            $"WindowMs={windowMs}; {Describe(next)}");

    private static string Describe(in WindowStateSnapshot state) =>
        $"Mode={state.Mode}; Presentation={WindowStateSnapshot.Name(state.Presentation)}; " +
        $"Box={FormatNumber(state.LeftPx)},{FormatNumber(state.TopPx)}," +
        $"{FormatNumber(state.WidthDip)}x{FormatNumber(state.HeightDip)}";

    // Numeric geometry only, and a non-finite value is named instead of being
    // written as NaN (the logger would otherwise keep an unreadable token).
    private static string FormatNumber(double value) =>
        double.IsFinite(value) ? Math.Round(value).ToString("0") : "nan";

    private static string Sanitize(string line) =>
        line.Length <= MaxLineLength ? line : line[..MaxLineLength];
}

/// <summary>
/// Counts transition directions inside a short window so a Normal/Maximized
/// oscillation can be named instead of inferred from a long log. Pure and
/// time-injected, so a test drives the whole episode without waiting.
/// </summary>
public sealed class WindowTransitionTracker
{
    /// <summary>Only transitions this close together can be one episode.</summary>
    public const int FlapWindowMs = 2000;

    /// <summary>Alternating transitions before a sequence is called a repeat.</summary>
    public const int FlapThreshold = 4;

    private const int MaxEntries = 32;
    private readonly List<(long AtMs, WindowPresentation From, WindowPresentation To)> _recent = new();

    /// <summary>
    /// Records one transition and returns how many alternating transitions
    /// ended at it. A single restore, a maximize after a pause, or two moves in
    /// the same direction return 1.
    /// </summary>
    public int Record(long nowMs, WindowPresentation from, WindowPresentation to)
    {
        _recent.Add((nowMs, from, to));
        var cutoff = nowMs - FlapWindowMs;
        _recent.RemoveAll(entry => entry.AtMs < cutoff);
        if (_recent.Count > MaxEntries) _recent.RemoveRange(0, _recent.Count - MaxEntries);

        // The latest transition always counts; a sequence keeps growing while
        // every earlier entry is the exact reverse of the one after it.
        var alternating = 1;
        var expectedFrom = _recent[^1].To;
        var expectedTo = _recent[^1].From;
        for (var index = _recent.Count - 2; index >= 0; index--)
        {
            var entry = _recent[index];
            if (entry.From != expectedFrom || entry.To != expectedTo) break;
            alternating++;
            (expectedFrom, expectedTo) = (entry.To, entry.From);
        }
        return alternating;
    }

    /// <summary>Whether a sequence is long enough to be reported as a repeat.</summary>
    public static bool IsRepeating(int transitions, int threshold = FlapThreshold) =>
        transitions >= Math.Max(2, threshold);

    public void Reset() => _recent.Clear();
}

/// <summary>
/// Counts one kind of event inside a short window, so a burst of refused drags
/// is reported once as a burst instead of as an unexplained run of lines.
/// </summary>
public sealed class WindowEventCounter
{
    public const int DefaultWindowMs = 10000;
    public const int DefaultThreshold = 5;

    private readonly Queue<long> _events = new();

    public int Record(long nowMs, int windowMs = DefaultWindowMs)
    {
        var span = windowMs > 0 ? windowMs : DefaultWindowMs;
        _events.Enqueue(nowMs);
        while (_events.Count > 0 && _events.Peek() < nowMs - span) _events.Dequeue();
        return _events.Count;
    }

    public static bool IsBurst(int count, int threshold = DefaultThreshold) =>
        count >= Math.Max(2, threshold);

    public void Reset() => _events.Clear();
}
