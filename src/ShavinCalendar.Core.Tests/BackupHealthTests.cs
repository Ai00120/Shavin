using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// The health snapshot the settings surface shows: the latest successful
/// backup, whether the newest backup was verified, the latest error and the
/// running state.
/// </summary>
public sealed class BackupHealthTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 17, 12, 0, 0, TimeSpan.Zero);

    private static BackupInventoryEntry Entry(
        TimeSpan age,
        string state = BackupFileState.Verified,
        bool managed = true,
        long size = 2048) =>
        new(
            $"ShavinCalendar.data.json.{Now - age:yyyyMMdd}-{age.TotalMinutes:000000}-000.scheduled.bak",
            null,
            Now - age,
            "scheduled",
            size,
            state,
            null,
            managed,
            null,
            0,
            0);

    private static BackupInventory Inventory(params BackupInventoryEntry[] entries) =>
        new(entries, entries.All(entry => entry.State is BackupFileState.Verified or BackupFileState.Unverified), null);

    [Fact]
    public void No_backup_reports_no_backup()
    {
        var health = BackupHealthReport.Build(BackupInventory.Empty, null, Now);

        Assert.Equal(BackupHealthReport.NoBackup, health.State);
        Assert.False(health.Verified);
        Assert.Null(health.LastSuccessAt);
        Assert.Equal(0, health.TotalCount);
    }

    [Fact]
    public void A_recent_verified_backup_is_healthy()
    {
        var health = BackupHealthReport.Build(
            Inventory(Entry(TimeSpan.FromHours(2))),
            new BackupSchedulerState(true, false, Now - TimeSpan.FromHours(2), Now - TimeSpan.FromHours(2), Now + TimeSpan.FromHours(22), null),
            Now);

        Assert.Equal(BackupHealthReport.Ok, health.State);
        Assert.True(health.Verified);
        Assert.Equal(Now - TimeSpan.FromHours(2), health.LastSuccessAt);
        Assert.Equal(1, health.VerifiedCount);
        Assert.Equal(2048, health.TotalBytes);
    }

    [Fact]
    public void A_backup_older_than_the_schedule_is_stale()
    {
        var health = BackupHealthReport.Build(
            Inventory(Entry(TimeSpan.FromHours(30))),
            new BackupSchedulerState(true, false, Now - TimeSpan.FromHours(30), Now - TimeSpan.FromHours(30), Now - TimeSpan.FromHours(6), null),
            Now);

        Assert.Equal(BackupHealthReport.Stale, health.State);
    }

    [Fact]
    public void A_corrupt_backup_is_a_failure()
    {
        var health = BackupHealthReport.Build(
            Inventory(Entry(TimeSpan.FromHours(1), BackupFileState.Corrupt)),
            null,
            Now);

        Assert.Equal(BackupHealthReport.Failed, health.State);
        Assert.False(health.Verified);
        Assert.Equal(1, health.CorruptCount);
    }

    [Fact]
    public void A_scheduler_error_is_a_failure_even_when_an_old_backup_is_valid()
    {
        var health = BackupHealthReport.Build(
            Inventory(Entry(TimeSpan.FromHours(1))),
            new BackupSchedulerState(true, false, Now - TimeSpan.FromHours(1), Now, Now + BackupPolicy.RetryInterval, "io-error"),
            Now);

        Assert.Equal(BackupHealthReport.Failed, health.State);
        Assert.Equal("io-error", health.LastError);
    }

    [Fact]
    public void A_running_backup_is_reported_as_running()
    {
        var health = BackupHealthReport.Build(
            Inventory(Entry(TimeSpan.FromHours(1))),
            new BackupSchedulerState(true, true, Now - TimeSpan.FromHours(1), Now, null, null),
            Now);

        Assert.Equal(BackupHealthReport.Running, health.State);
        Assert.True(health.Running);
    }

    [Fact]
    public void A_legacy_only_set_is_not_a_verified_backup()
    {
        var health = BackupHealthReport.Build(
            Inventory(Entry(TimeSpan.FromHours(1), BackupFileState.Unverified, managed: false)),
            null,
            Now);

        Assert.Equal(BackupHealthReport.NoBackup, health.State);
        Assert.False(health.Verified);
        Assert.Equal(1, health.TotalCount);
    }

    [Fact]
    public void A_newer_legacy_file_does_not_hide_a_verified_managed_backup()
    {
        var health = BackupHealthReport.Build(
            Inventory(
                Entry(TimeSpan.FromMinutes(5), BackupFileState.Unverified, managed: false),
                Entry(TimeSpan.FromHours(1))),
            null,
            Now);

        Assert.Equal(BackupHealthReport.Ok, health.State);
        Assert.True(health.Verified);
    }
}
