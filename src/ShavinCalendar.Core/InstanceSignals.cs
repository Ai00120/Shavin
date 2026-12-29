namespace ShavinCalendar.Core;

/// <summary>
/// Which named single-instance events one process may set while it exits.
///
/// The activation, quit and reminder-tick events are shared by every Shavin
/// process of the same Windows user, so the process that owns the instance
/// mutex is the only one whose listener threads wait on them. A secondary
/// process that merely finished its own <c>Shutdown</c> used to set the quit
/// event in <c>OnExit</c> and take the primary process down with it.
/// </summary>
public readonly record struct InstanceSignalPlan(
    bool SetActivate,
    bool SetQuit,
    bool SetReminderTick,
    bool ReleaseMutex)
{
    public static InstanceSignalPlan None { get; } = new(false, false, false, false);

    public bool SetsAnySignal => SetActivate || SetQuit || SetReminderTick;

    /// <summary>
    /// A process may wake a listener only when it owns the instance mutex,
    /// because that is what makes its threads the ones behind the shared
    /// events. The mutex is released by its owner alone, and each event is set
    /// only when that listener was started, so a failed startup never signals a
    /// listener that does not exist.
    /// </summary>
    public static InstanceSignalPlan ForExit(
        bool ownsInstanceMutex,
        bool activationListenerStarted,
        bool quitListenerStarted,
        bool reminderTickListenerStarted)
    {
        if (!ownsInstanceMutex) return None;
        return new InstanceSignalPlan(
            activationListenerStarted,
            quitListenerStarted,
            reminderTickListenerStarted,
            ReleaseMutex: true);
    }
}
