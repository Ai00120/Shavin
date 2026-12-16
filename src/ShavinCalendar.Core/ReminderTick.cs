namespace ShavinCalendar.Core;

/// <summary>
/// What one scheduled tick should do.  The tick never notifies and never
/// rewrites the document: it only decides whether the application has to be
/// running to deliver a reminder the UI already scheduled.
/// </summary>
public sealed record ReminderTickDecision(bool Wake, IReadOnlyList<string> DueKeys, string Reason, DateTimeOffset? NextFireAt)
{
    public static ReminderTickDecision NoPlan { get; } = new(false, Array.Empty<string>(), "no-plan", null);
}

/// <summary>
/// Pure wake-up decision for the durable Windows task (P5-04 / REM-03).
///
/// The plan carries absolute instants the UI computed in the reference zone, so
/// this comparison needs no time-zone conversion and no reminder policy: a
/// reminder is worth waking for when its delivery instant has arrived and it is
/// not older than the documented grace window.
/// </summary>
public static class ReminderTick
{
    public const int MaxReportedKeys = 8;
    public static readonly TimeSpan DefaultGrace = TimeSpan.FromHours(24);

    public static ReminderTickDecision Decide(
        ReminderPlanSnapshot? plan,
        DateTimeOffset now,
        TimeSpan? grace = null,
        TimeSpan? wakeAhead = null)
    {
        if (plan is null) return ReminderTickDecision.NoPlan;
        if (!plan.Enabled) return new ReminderTickDecision(false, Array.Empty<string>(), "disabled", null);

        var window = grace ?? DefaultGrace;
        if (window < TimeSpan.Zero) window = TimeSpan.Zero;
        var ahead = wakeAhead ?? TimeSpan.Zero;
        if (ahead < TimeSpan.Zero) ahead = TimeSpan.Zero;

        var due = new List<string>();
        DateTimeOffset? next = null;
        foreach (var item in plan.Items)
        {
            if (item.FireAt <= now + ahead)
            {
                if (now - item.FireAt <= window && due.Count < MaxReportedKeys) due.Add(item.Key);
                continue;
            }
            if (next is null || item.FireAt < next.Value) next = item.FireAt;
        }

        return due.Count > 0
            ? new ReminderTickDecision(true, due, "due", next)
            : new ReminderTickDecision(false, Array.Empty<string>(), "nothing-due", next);
    }
}
