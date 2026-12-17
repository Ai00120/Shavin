using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// Pure retention rules: the window, the ten-newest floor, the newest valid
/// backup, active recoveries, and the "never act on an uncertain inventory"
/// rule.  Fabricated inventories keep the rules deterministic and fast.
/// </summary>
public sealed class BackupRetentionTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 17, 12, 0, 0, TimeSpan.Zero);

    private static BackupInventoryEntry Entry(
        int daysAgo,
        string state = BackupFileState.Verified,
        bool managed = true,
        int index = 0) =>
        new(
            $"ShavinCalendar.data.json.{Now.AddDays(-daysAgo):yyyyMMdd}-{index:000000}-000.scheduled.bak",
            null,
            Now.AddDays(-daysAgo).AddMinutes(index),
            "scheduled",
            1024,
            state,
            null,
            managed,
            null,
            0,
            0);

    [Fact]
    public void An_empty_inventory_has_nothing_to_do()
    {
        var plan = BackupRetentionPlanner.Plan(Array.Empty<BackupInventoryEntry>(), Now);

        Assert.True(plan.Safe);
        Assert.Equal("nothing-to-do", plan.Reason);
        Assert.Empty(plan.Delete);
    }

    [Fact]
    public void Fewer_than_ten_recent_backups_are_all_kept()
    {
        var entries = Enumerable.Range(0, 4).Select(index => Entry(index, index: index)).ToList();

        var plan = BackupRetentionPlanner.Plan(entries, Now);

        Assert.True(plan.Safe);
        Assert.Empty(plan.Delete);
        Assert.Equal(4, plan.Keep.Count);
    }

    [Fact]
    public void Everything_inside_the_window_is_kept_even_beyond_ten()
    {
        var entries = Enumerable.Range(0, 20).Select(index => Entry(index, index: index)).ToList();

        var plan = BackupRetentionPlanner.Plan(entries, Now);

        Assert.True(plan.Safe);
        Assert.Empty(plan.Delete);
    }

    [Fact]
    public void The_ten_newest_survive_when_older_backups_leave_the_window()
    {
        // 12 backups: two are 60 and 59 days old, the rest are recent.
        var entries = new List<BackupInventoryEntry>
        {
            Entry(60, index: 0), Entry(59, index: 1)
        };
        for (var index = 0; index < 10; index++) entries.Add(Entry(index + 1, index: index + 2));

        var plan = BackupRetentionPlanner.Plan(entries, Now);

        Assert.True(plan.Safe);
        Assert.Equal(2, plan.Delete.Count);
        Assert.Equal(entries[0].Name, plan.Delete[0]);
        Assert.Equal(entries[1].Name, plan.Delete[1]);
        Assert.Equal(10, plan.Keep.Count);
    }

    [Fact]
    public void A_single_old_backup_is_never_deleted()
    {
        var plan = BackupRetentionPlanner.Plan(new[] { Entry(400) }, Now);

        Assert.True(plan.Safe);
        Assert.Empty(plan.Delete);
    }

    [Fact]
    public void A_corrupt_entry_blocks_the_whole_pass()
    {
        var entries = new List<BackupInventoryEntry> { Entry(70, BackupFileState.Corrupt) };
        for (var index = 0; index < 12; index++) entries.Add(Entry(index + 40, index: index));

        var plan = BackupRetentionPlanner.Plan(entries, Now);

        Assert.False(plan.Safe);
        Assert.Equal("inventory-untrusted", plan.Reason);
        Assert.Empty(plan.Delete);
    }

    [Fact]
    public void An_incomplete_entry_blocks_the_whole_pass()
    {
        var entries = new List<BackupInventoryEntry> { Entry(1, BackupFileState.Incomplete) };
        for (var index = 0; index < 12; index++) entries.Add(Entry(index + 40, index: index));

        var plan = BackupRetentionPlanner.Plan(entries, Now);

        Assert.False(plan.Safe);
        Assert.Equal("inventory-untrusted", plan.Reason);
    }

    [Fact]
    public void An_unverified_newest_entry_blocks_the_pass()
    {
        var entries = new List<BackupInventoryEntry> { Entry(0, BackupFileState.Unverified) };
        for (var index = 0; index < 12; index++) entries.Add(Entry(index + 40, index: index));

        var plan = BackupRetentionPlanner.Plan(entries, Now);

        Assert.False(plan.Safe);
        Assert.Equal("newest-unverified", plan.Reason);
        Assert.Empty(plan.Delete);
    }

    [Fact]
    public void An_active_recovery_name_is_pinned()
    {
        var entries = new List<BackupInventoryEntry> { Entry(70, index: 0), Entry(69, index: 1) };
        for (var index = 0; index < 10; index++) entries.Add(Entry(index + 1, index: index + 2));

        var plan = BackupRetentionPlanner.Plan(entries, Now, new[] { entries[0].Name });

        Assert.True(plan.Safe);
        Assert.DoesNotContain(entries[0].Name, plan.Delete);
        Assert.Single(plan.Delete);
    }

    [Fact]
    public void An_unmanaged_legacy_backup_is_never_a_candidate()
    {
        var entries = new List<BackupInventoryEntry> { Entry(400, BackupFileState.Unverified, managed: false) };
        for (var index = 0; index < 12; index++) entries.Add(Entry(index + 40, index: index));

        var plan = BackupRetentionPlanner.Plan(entries, Now);

        Assert.True(plan.Safe);
        Assert.DoesNotContain(entries[0].Name, plan.Delete);
        Assert.Equal(2, plan.Delete.Count);
        Assert.All(plan.Delete, name => Assert.Contains("scheduled", name, StringComparison.Ordinal));
        Assert.DoesNotContain(entries[0].Name, plan.Delete);
    }

    [Fact]
    public void Deletion_order_is_oldest_first()
    {
        var entries = new List<BackupInventoryEntry>();
        for (var index = 0; index < 15; index++) entries.Add(Entry(100 - index, index: index));

        var plan = BackupRetentionPlanner.Plan(entries, Now);

        Assert.True(plan.Safe);
        Assert.Equal(5, plan.Delete.Count);
        Assert.Equal(plan.Delete.OrderBy(name => name, StringComparer.Ordinal), plan.Delete);
        Assert.Equal(10, plan.Keep.Count);
    }
}
