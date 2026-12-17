using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// The schedule is a pure state machine with an injected clock, so these tests
/// never wait and never depend on the wall clock: startup, due/not-due, the
/// 24-hour interval, duplicate initialization, overlap and failure reporting.
/// </summary>
public sealed class BackupSchedulerTests
{
    private static readonly DateTimeOffset Start = new(2026, 12, 17, 8, 0, 0, TimeSpan.Zero);

    private static BackupScheduler Scheduler() => new(() => Start);

    [Fact]
    public void Before_initialization_nothing_is_due()
    {
        var scheduler = Scheduler();

        var decision = scheduler.Evaluate(Start, hasData: true, latestVerified: false);

        Assert.Equal(BackupScheduleAction.NotDue, decision.Action);
        Assert.Equal("not-initialized", decision.Reason);
    }

    [Fact]
    public void A_first_startup_without_a_backup_is_due()
    {
        var scheduler = Scheduler();
        Assert.True(scheduler.Initialize(null));

        var decision = scheduler.Evaluate(Start, hasData: true, latestVerified: false);

        Assert.Equal(BackupScheduleAction.Due, decision.Action);
        Assert.Equal("never", decision.Reason);
    }

    [Fact]
    public void A_recent_verified_backup_satisfies_the_schedule()
    {
        var scheduler = Scheduler();
        Assert.True(scheduler.Initialize(Start - TimeSpan.FromHours(3)));

        var decision = scheduler.Evaluate(Start, hasData: true, latestVerified: true);

        Assert.Equal(BackupScheduleAction.NotDue, decision.Action);
        Assert.Equal("waiting", decision.Reason);
        Assert.Equal(Start + TimeSpan.FromHours(21), decision.NextDueAt);
    }

    [Fact]
    public void The_interval_is_exactly_twenty_four_hours()
    {
        var scheduler = Scheduler();
        Assert.True(scheduler.Initialize(Start - BackupPolicy.ScheduleInterval));

        Assert.Equal(BackupScheduleAction.Due, scheduler.Evaluate(Start, true, true).Action);
        Assert.Equal(BackupScheduleAction.NotDue,
            scheduler.Evaluate(Start - TimeSpan.FromMinutes(1), true, true).Action);
    }

    [Fact]
    public void A_corrupt_latest_backup_makes_a_new_backup_due_inside_the_interval()
    {
        var scheduler = Scheduler();
        Assert.True(scheduler.Initialize(Start - TimeSpan.FromHours(1)));

        var decision = scheduler.Evaluate(Start, hasData: true, latestVerified: false);

        Assert.Equal(BackupScheduleAction.Due, decision.Action);
        Assert.Equal("latest-unverified", decision.Reason);
    }

    [Fact]
    public void Without_a_document_no_backup_is_attempted()
    {
        var scheduler = Scheduler();
        scheduler.Initialize(null);

        var decision = scheduler.Evaluate(Start, hasData: false, latestVerified: false);

        Assert.Equal(BackupScheduleAction.NotDue, decision.Action);
        Assert.Equal("no-data", decision.Reason);
    }

    [Fact]
    public void A_second_initialization_is_a_no_op()
    {
        var scheduler = Scheduler();
        Assert.True(scheduler.Initialize(Start - TimeSpan.FromHours(2)));
        var state = scheduler.State;

        Assert.False(scheduler.Initialize(Start - TimeSpan.FromHours(20)));

        Assert.Equal(state, scheduler.State);
    }

    [Fact]
    public void Only_one_operation_can_run_at_a_time()
    {
        var scheduler = Scheduler();
        scheduler.Initialize(null);

        Assert.True(scheduler.TryBegin(Start));
        Assert.False(scheduler.TryBegin(Start));
        Assert.Equal(BackupScheduleAction.Busy, scheduler.Evaluate(Start, true, false).Action);

        scheduler.Complete(Start, ok: true, error: null);

        Assert.False(scheduler.Running);
        Assert.True(scheduler.TryBegin(Start + TimeSpan.FromHours(25)));
    }

    [Fact]
    public void A_backup_cannot_start_before_initialization()
    {
        var scheduler = Scheduler();

        Assert.False(scheduler.TryBegin(Start));
    }

    [Fact]
    public void A_failure_stays_visible_and_moves_the_next_attempt_to_the_retry_interval()
    {
        var scheduler = Scheduler();
        scheduler.Initialize(null);
        Assert.True(scheduler.TryBegin(Start));

        scheduler.Complete(Start, ok: false, error: "io-error");

        Assert.Equal("io-error", scheduler.State.LastError);
        Assert.Equal(Start, scheduler.State.LastAttemptAt);
        Assert.Equal(Start + BackupPolicy.RetryInterval, scheduler.State.NextDueAt);
        Assert.Equal(BackupScheduleAction.NotDue,
            scheduler.Evaluate(Start + TimeSpan.FromMinutes(5), true, false).Action);
        Assert.Equal(BackupScheduleAction.Due,
            scheduler.Evaluate(Start + BackupPolicy.RetryInterval, true, false).Action);
    }

    [Fact]
    public void A_success_clears_the_error_and_schedules_the_next_day()
    {
        var scheduler = Scheduler();
        scheduler.Initialize(null);
        scheduler.TryBegin(Start);
        scheduler.Complete(Start, ok: false, error: "io-error");

        var later = Start + TimeSpan.FromHours(1);
        scheduler.TryBegin(later);
        scheduler.Complete(later, ok: true, error: null);

        Assert.Null(scheduler.State.LastError);
        Assert.Equal(later, scheduler.State.LastSuccessAt);
        Assert.Equal(later + BackupPolicy.ScheduleInterval, scheduler.State.NextDueAt);
        Assert.Equal(BackupScheduleAction.NotDue, scheduler.Evaluate(later.AddHours(1), true, true).Action);
    }

    [Fact]
    public void A_failure_without_a_reason_is_still_reported()
    {
        var scheduler = Scheduler();
        scheduler.Initialize(null);
        scheduler.TryBegin(Start);

        scheduler.Complete(Start, ok: false, error: " ");

        Assert.Equal("unknown", scheduler.State.LastError);
    }
}
