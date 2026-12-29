namespace ShavinCalendar.Core;

/// <summary>
/// Why an activation from a second launch was refused. <see cref="None"/> means
/// the activation may run.
/// </summary>
public enum ActivationBlockReason
{
    None = 0,
    WindowNotLoaded,
    ShutdownInProgress,
    ExitCommitted,
    DispatcherShutdownStarted
}

/// <summary>
/// Lifecycle gate for an activation that arrives from a second launch.
///
/// WPF delivers the activation on the dispatcher, after the main window may
/// already be closing, so the state is checked before any <c>SetMode</c>,
/// <c>Show</c> or <c>Activate</c> call. Kept in Core so owner/non-owner and
/// close-versus-activate ordering are testable on a non-Windows build host.
/// </summary>
public static class ActivationGuard
{
    public static ActivationBlockReason Evaluate(
        bool isLoaded,
        bool shutdownInProgress,
        bool exitCommitted,
        bool dispatcherShutdownStarted)
    {
        if (exitCommitted) return ActivationBlockReason.ExitCommitted;
        if (dispatcherShutdownStarted) return ActivationBlockReason.DispatcherShutdownStarted;
        if (shutdownInProgress) return ActivationBlockReason.ShutdownInProgress;
        if (!isLoaded) return ActivationBlockReason.WindowNotLoaded;
        return ActivationBlockReason.None;
    }

    /// <summary>Stable log code; never a localized user-facing message.</summary>
    public static string Describe(ActivationBlockReason reason) => reason switch
    {
        ActivationBlockReason.ExitCommitted => "exit-committed",
        ActivationBlockReason.DispatcherShutdownStarted => "dispatcher-shutdown",
        ActivationBlockReason.ShutdownInProgress => "shutdown-in-progress",
        ActivationBlockReason.WindowNotLoaded => "window-not-loaded",
        _ => "allowed"
    };
}

/// <summary>
/// The main window's exit lifecycle as one state machine.
///
/// A close request that only returns the surface to the dock cancels itself and
/// changes nothing here; the shutdown flow begins when an exit path starts
/// flushing and is committed only when the process is about to exit. An
/// activation from a second launch is refused in both of those later states,
/// and a shutdown the user cancelled at the save prompt allows activation again.
/// </summary>
public sealed class ShutdownLifecycle
{
    public bool ShutdownInProgress { get; private set; }

    public bool ExitCommitted { get; private set; }

    /// <summary>Returns false when an exit path already owns the shutdown.</summary>
    public bool BeginShutdown()
    {
        if (ExitCommitted || ShutdownInProgress) return false;
        ShutdownInProgress = true;
        return true;
    }

    /// <summary>The save prompt was declined, so the application keeps running.</summary>
    public void CancelShutdown()
    {
        if (!ExitCommitted) ShutdownInProgress = false;
    }

    /// <summary>The one-way transition before <c>Application.Shutdown</c>.</summary>
    public void CommitExit()
    {
        ShutdownInProgress = false;
        ExitCommitted = true;
    }

    public ActivationBlockReason CanActivate(bool isLoaded, bool dispatcherShutdownStarted) =>
        ActivationGuard.Evaluate(isLoaded, ShutdownInProgress, ExitCommitted, dispatcherShutdownStarted);
}
