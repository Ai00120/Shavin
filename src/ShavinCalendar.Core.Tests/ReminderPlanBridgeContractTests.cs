using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// SHV-02: the reminder plan travels under the root <c>data</c> property, the
/// same envelope as <c>save</c>.  These tests feed the exact messages the UI
/// test captures from bridge.js through the real validator and the real plan
/// request, then persist and reload the accepted plan, so a reverted
/// <c>{ plan }</c> envelope fails here as well as in the UI suite.
/// </summary>
public sealed class ReminderPlanBridgeContractTests
{
    private static string FixturePath(string name) =>
        Path.Combine(AppContext.BaseDirectory, "fixtures", "reminder-plan", name);

    private static BridgeMessage ReadFixture(string name) =>
        BridgeMessageValidator.Validate(File.ReadAllText(FixturePath(name)));

    private static ReminderPlanSnapshot AcceptedPlan(string name)
    {
        var result = ReminderPlanRequest.Read(ReadFixture(name));
        Assert.Null(result.Error);
        return Assert.IsType<ReminderPlanSnapshot>(result.Plan);
    }

    [Fact]
    public void The_enabled_plan_envelope_is_accepted_with_its_item()
    {
        var message = ReadFixture("bridge-plan-enabled.json");
        Assert.Equal("reminderPlan", message.Action);
        Assert.NotNull(message.Data);

        var plan = AcceptedPlan("bridge-plan-enabled.json");
        Assert.True(plan.Enabled);
        var item = Assert.Single(plan.Items);
        Assert.Equal("evt_1|2026-12-16|10:00|15", item.Key);
        Assert.Equal(new DateTimeOffset(2026, 12, 16, 9, 45, 0, TimeSpan.Zero), item.FireAt);
        Assert.Equal("event", item.Kind);
        Assert.Equal("evt_1", item.RecordId);
        Assert.Equal("2026-12-16", item.Date);
        Assert.Equal("10:00", item.Time);
        Assert.Equal("Design review", item.Title);
    }

    [Fact]
    public void The_disabled_empty_plan_envelope_is_accepted()
    {
        var plan = AcceptedPlan("bridge-plan-disabled.json");
        Assert.False(plan.Enabled);
        Assert.Empty(plan.Items);
    }

    [Fact]
    public void The_legacy_root_plan_envelope_is_rejected_with_a_safe_code()
    {
        var message = ReadFixture("bridge-plan-legacy-root.json");
        // The validator only extracts the root `data` property, so the old
        // envelope never reaches the parser.
        Assert.Null(message.Data);

        var result = ReminderPlanRequest.Read(message);
        Assert.Null(result.Plan);
        Assert.Equal(ReminderPlanRequest.InvalidPlanError, result.Error);
    }

    [Fact]
    public void A_malformed_plan_inside_the_envelope_is_rejected_with_a_safe_code()
    {
        var result = ReminderPlanRequest.Read(ReadFixture("bridge-plan-malformed.json"));
        Assert.Null(result.Plan);
        Assert.Equal(ReminderPlanRequest.InvalidPlanError, result.Error);
    }

    [Theory]
    [InlineData("""{"protocol":1,"action":"reminderPlan"}""")]
    [InlineData("""{"protocol":1,"action":"reminderPlan","data":"plan"}""")]
    [InlineData("""{"protocol":1,"action":"reminderPlan","data":[]}""")]
    [InlineData("""{"protocol":1,"action":"reminderPlan","data":{"version":1,"enabled":true,"items":[]}}""")]
    public void An_envelope_without_a_usable_plan_is_rejected(string json)
    {
        var result = ReminderPlanRequest.Read(BridgeMessageValidator.Validate(json));
        Assert.Null(result.Plan);
        Assert.Equal(ReminderPlanRequest.InvalidPlanError, result.Error);
    }

    [Fact]
    public void Only_the_reminder_plan_action_is_read()
    {
        var message = BridgeMessageValidator.Validate(
            """{"protocol":1,"action":"save","data":{"version":1,"generatedAt":"2026-12-16T09:50:00.000Z","enabled":true,"items":[]}}""");
        Assert.Null(ReminderPlanRequest.Read(message).Plan);
    }

    [Fact]
    public async Task The_accepted_plan_is_persisted_and_reloaded()
    {
        var directory = Path.Combine(Path.GetTempPath(), "shavin-plan-contract-" + Guid.NewGuid().ToString("N"));
        var path = Path.Combine(directory, "reminders.plan.json");
        try
        {
            var plan = AcceptedPlan("bridge-plan-enabled.json");
            var store = new ReminderPlanStore(path);
            var saved = await store.SaveAsync(plan);
            Assert.True(saved.Ok, saved.Error);
            Assert.True(File.Exists(path), "the sidecar is created beside the document");

            var (reloaded, error) = await store.LoadAsync();
            Assert.Null(error);
            var reloadedPlan = Assert.IsType<ReminderPlanSnapshot>(reloaded);
            Assert.True(reloadedPlan.Enabled);
            var item = Assert.Single(reloadedPlan.Items);
            Assert.Equal(plan.Items[0].Key, item.Key);
            Assert.Equal(plan.Items[0].FireAt, item.FireAt);
            Assert.Equal(plan.Items[0].Title, item.Title);
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public async Task The_reloaded_plan_wakes_the_tick_only_when_enabled_and_due()
    {
        var directory = Path.Combine(Path.GetTempPath(), "shavin-plan-contract-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new ReminderPlanStore(Path.Combine(directory, "reminders.plan.json"));
            var now = new DateTimeOffset(2026, 12, 16, 10, 0, 0, TimeSpan.Zero);

            Assert.True((await store.SaveAsync(AcceptedPlan("bridge-plan-enabled.json"))).Ok);
            var (enabled, _) = await store.LoadAsync();
            var due = ReminderTick.Decide(enabled, now);
            Assert.True(due.Wake);
            Assert.Equal("due", due.Reason);
            Assert.Equal("evt_1|2026-12-16|10:00|15", Assert.Single(due.DueKeys));

            Assert.True((await store.SaveAsync(AcceptedPlan("bridge-plan-disabled.json"))).Ok);
            var (disabled, _) = await store.LoadAsync();
            var noWake = ReminderTick.Decide(disabled, now);
            Assert.False(noWake.Wake);
            Assert.Equal("disabled", noWake.Reason);
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }
}
