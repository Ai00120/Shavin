namespace ShavinCalendar.Core;

/// <summary>
/// The visibility state of the dock island (SHV-11).  Dimming is a separate
/// state from the stored window transparency: the user's
/// <c>windowOpacity</c> is never rewritten, the dim is only applied while the
/// native window is the dock and nothing is asking for its attention.
/// </summary>
public enum DockIdlePhase
{
    /// <summary>Full configured opacity, no delay running.</summary>
    Idle,

    /// <summary>The idle delay is running; the dock is still at full opacity.</summary>
    Waiting,

    /// <summary>The dock is painted at the idle target opacity.</summary>
    Dimmed
}

/// <summary>
/// Everything the host knows at the moment it asks whether the dock may dim.
/// One record keeps the policy a pure function, so a test can feed every
/// combination without a window, a timer or a desktop.
/// </summary>
public readonly record struct DockIdleConditions
{
    /// <summary>The persisted preference switch.</summary>
    public bool Enabled { get; init; }

    /// <summary>Only the dock surface is ever dimmed.</summary>
    public bool InDockMode { get; init; }

    /// <summary>The real cursor is over the dock rectangle.</summary>
    public bool PointerInside { get; init; }

    /// <summary>A modal, a dialog or a native file dialog is open.</summary>
    public bool OverlayOpen { get; init; }

    /// <summary>The dock window holds the foreground keyboard focus.</summary>
    public bool WindowActive { get; init; }

    /// <summary>The theme or Windows forced colours owns an opaque surface.</summary>
    public bool HighContrast { get; init; }

    /// <summary>A native move/resize owns the pointer.</summary>
    public bool Dragging { get; init; }

    /// <summary>Minimized, hidden, closing or not loaded yet.</summary>
    public bool Dormant { get; init; }
}

/// <summary>
/// Pure policy for the dock idle dimming preference (SHV-11).  The bounds and
/// the safe floor are declared here and mirrored in
/// <c>Web/js/core/appearance.js</c>, because the settings surface validates the
/// same numbers before it stores them.
/// </summary>
public static class DockIdleDimming
{
    /// <summary>Shortest idle delay the user can choose.</summary>
    public const int MinDelayMs = 3000;

    /// <summary>Longest idle delay the user can choose.</summary>
    public const int MaxDelayMs = 120000;

    /// <summary>The shipped delay: long enough to not flicker while reading.</summary>
    public const int DefaultDelayMs = 15000;

    /// <summary>Least aggressive dim target.</summary>
    public const int MinOpacityPercent = 30;

    /// <summary>Most aggressive dim target; a lower value is unreadable.</summary>
    public const int MaxOpacityPercent = 95;

    /// <summary>The shipped dim target.</summary>
    public const int DefaultOpacityPercent = 55;

    /// <summary>
    /// The feature ships disabled: enabling it changes how the always-visible
    /// dock behaves, so the user opts in.
    /// </summary>
    public const bool DefaultEnabled = false;

    /// <summary>
    /// A dimmed dock must stay readable and hittable.  The floor is never zero,
    /// and it also stops the relative dim from multiplying a already low
    /// <c>windowOpacity</c> into an invisible capsule.
    /// </summary>
    public const double OpacityFloor = 0.35;

    /// <summary>
    /// The single bounded safety sample interval while the dock is dimmed.  A
    /// lost page boundary event (a reload, a monitor move under a stationary
    /// pointer) must not leave the dock dimmed, but the host must not poll at a
    /// high frequency either.
    /// </summary>
    public const int SafetyPollMs = 1000;

    public static int ClampDelayMs(int value) => Math.Clamp(value, MinDelayMs, MaxDelayMs);

    public static int ClampOpacityPercent(int value) => Math.Clamp(value, MinOpacityPercent, MaxOpacityPercent);

    /// <summary>
    /// Dimming is allowed only while the dock is the visible surface, the user
    /// is looking elsewhere, and no state that needs full readability is open.
    /// Reduced motion is not part of this decision: it removes the fade, not
    /// the dimmed resting state.
    /// </summary>
    public static bool CanDim(in DockIdleConditions conditions) =>
        conditions.Enabled &&
        conditions.InDockMode &&
        !conditions.PointerInside &&
        !conditions.OverlayOpen &&
        !conditions.WindowActive &&
        !conditions.HighContrast &&
        !conditions.Dragging &&
        !conditions.Dormant;

    /// <summary>
    /// The opacity a dimmed dock paints.  The target is a relative reduction of
    /// the configured window opacity (never a replacement for it), clamped to
    /// <see cref="OpacityFloor"/> and never above the configured value.
    /// </summary>
    public static double TargetOpacity(double baseOpacity, int idleOpacityPercent)
    {
        var baseValue = double.IsFinite(baseOpacity) ? Math.Clamp(baseOpacity, OpacityFloor, 1.0) : 1.0;
        var factor = ClampOpacityPercent(idleOpacityPercent) / 100.0;
        return Math.Clamp(baseValue * factor, OpacityFloor, baseValue);
    }
}

/// <summary>
/// The one idle session of the dock: <c>Idle -> Waiting -> Dimmed</c> and back.
/// The token invalidates a delay that was armed for an older session, so a
/// dispatcher callback that survives a mode change, a monitor change or a
/// resume can never dim a surface the user is looking at.
/// </summary>
public sealed class DockIdleSession
{
    public DockIdlePhase Phase { get; private set; } = DockIdlePhase.Idle;

    /// <summary>The current session number; changes on every arm and reset.</summary>
    public int Token { get; private set; }

    public bool Dimmed => Phase == DockIdlePhase.Dimmed;

    public bool Waiting => Phase == DockIdlePhase.Waiting;

    /// <summary>
    /// Starts a new idle delay and returns the token the delayed callback must
    /// present.  Arming again replaces the previous session instead of stacking
    /// a second timer.
    /// </summary>
    public int Arm()
    {
        Token += 1;
        Phase = DockIdlePhase.Waiting;
        return Token;
    }

    /// <summary>
    /// The delay elapsed.  A stale token (an already replaced or cancelled
    /// session) is ignored, so no late callback can dim the dock.
    /// </summary>
    public bool Expire(int token)
    {
        if (token != Token || Phase != DockIdlePhase.Waiting) return false;
        Phase = DockIdlePhase.Dimmed;
        return true;
    }

    /// <summary>
    /// Returns to full opacity and invalidates the pending delay.  Reports
    /// whether the caller has to restore the opacity, so a caller that resets on
    /// every pointer move does no redundant work.
    /// </summary>
    public bool Reset()
    {
        Token += 1;
        if (Phase == DockIdlePhase.Idle) return false;
        Phase = DockIdlePhase.Idle;
        return true;
    }
}
