using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// The durable reminder scheduler primitives (P5-04 / REM-03): the plan sidecar
/// the UI writes, the wake-up decision the scheduled tick takes, the Task
/// Scheduler definition, and the notification capability answer.  Nothing here
/// touches Windows: the platform-specific parts stay in the host.
/// </summary>
public sealed class ReminderSchedulerTests
{
    private static string PlanJson(string items, string enabled = "true", int version = 1) =>
        $$"""
        {"version":{{version}},"generatedAt":"2026-12-16T09:00:00.000Z","enabled":{{enabled}},"items":[{{items}}]}
        """;

    private const string OneItem =
        """{"key":"evt_1|2026-12-16|10:00|15","fireAt":"2026-12-16T09:45:00.000Z","kind":"event","recordId":"evt_1","date":"2026-12-16","time":"10:00","title":"Design review"}""";

    private static string TempPlanPath() =>
        Path.Combine(Path.GetTempPath(), "shavin-plan-" + Guid.NewGuid().ToString("N"), "reminders.plan.json");

    // ---------- parser ----------

    [Fact]
    public void A_valid_plan_keeps_its_items_and_enabled_flag()
    {
        var plan = ReminderPlanParser.Parse(PlanJson(OneItem));
        Assert.NotNull(plan);
        Assert.True(plan!.Enabled);
        var item = Assert.Single(plan.Items);
        Assert.Equal("evt_1|2026-12-16|10:00|15", item.Key);
        Assert.Equal(new DateTimeOffset(2026, 12, 16, 9, 45, 0, TimeSpan.Zero), item.FireAt);
        Assert.Equal("event", item.Kind);
        Assert.Equal("evt_1", item.RecordId);
        Assert.Equal("Design review", item.Title);
    }

    [Theory]
    [InlineData("{\"version\":2,\"generatedAt\":\"2026-12-16T09:00:00.000Z\",\"enabled\":true,\"items\":[]}")]
    [InlineData("{\"version\":1,\"enabled\":true,\"items\":[]}")]
    [InlineData("{\"version\":1,\"generatedAt\":\"2026-12-16T09:00:00\",\"enabled\":true,\"items\":[]}")]
    [InlineData("{\"version\":1,\"generatedAt\":\"not-a-date\",\"enabled\":true,\"items\":[]}")]
    [InlineData("not json")]
    [InlineData("")]
    [InlineData("[]")]
    public void An_unreadable_envelope_is_no_plan(string json)
    {
        Assert.Null(ReminderPlanParser.Parse(json));
    }

    [Fact]
    public void A_damaged_item_is_dropped_instead_of_breaking_the_plan()
    {
        var plan = ReminderPlanParser.Parse(PlanJson($$"""
            {"fireAt":"2026-12-16T09:45:00.000Z"},
            {{OneItem}},
            {"key":"evt_2|2026-12-16|11:00|0","fireAt":"2026-12-16T11:00:00"},
            {"key":"evt_3|2026-12-16|12:00|0","fireAt":"2026-12-16T12:00:00.000Z","kind":"unknown"}
            """));
        Assert.NotNull(plan);
        Assert.Equal(2, plan!.Items.Count);
        Assert.Equal("evt_1|2026-12-16|10:00|15", plan.Items[0].Key);
        // An unknown kind is not a delivery target, so it falls back to an event.
        Assert.Equal("event", plan.Items[1].Kind);
    }

    [Fact]
    public void An_over_long_key_is_rejected_rather_than_truncated()
    {
        var longKey = new string('k', ReminderPlanParser.MaxKeyLength + 1);
        var plan = ReminderPlanParser.Parse(PlanJson($$"""{"key":"{{longKey}}","fireAt":"2026-12-16T09:45:00.000Z"}"""));
        Assert.NotNull(plan);
        Assert.Empty(plan!.Items);
    }

    [Fact]
    public void The_plan_is_capped_at_the_documented_item_count()
    {
        var items = string.Join(",", Enumerable.Range(0, ReminderPlanParser.MaxItems + 10).Select(index =>
            $$"""{"key":"evt_{{index}}|2026-12-16|10:00|0","fireAt":"2026-12-16T10:00:00.000Z"}"""));
        var plan = ReminderPlanParser.Parse(PlanJson(items));
        Assert.NotNull(plan);
        Assert.Equal(ReminderPlanParser.MaxItems, plan!.Items.Count);
    }

    // ---------- store ----------

    [Fact]
    public async Task The_plan_round_trips_through_its_sidecar_file()
    {
        var path = TempPlanPath();
        try
        {
            var store = new ReminderPlanStore(path);
            var snapshot = new ReminderPlanSnapshot(true, DateTimeOffset.Parse("2026-12-16T09:00:00Z"), new[]
            {
                new ReminderPlanEntry("task|task_1|2026-12-16|10:00|5", DateTimeOffset.Parse("2026-12-16T09:55:00Z"),
                    "task", "task_1", "2026-12-16", "10:00", "Write report")
            });
            var saved = await store.SaveAsync(snapshot);
            Assert.True(saved.Ok, saved.Error);
            Assert.True(File.Exists(path));
            Assert.False(File.Exists(path + ".tmp"), "the temporary file must not survive a successful save");

            var (plan, error) = await store.LoadAsync();
            Assert.Null(error);
            Assert.NotNull(plan);
            Assert.True(plan!.Enabled);
            var item = Assert.Single(plan.Items);
            Assert.Equal("task|task_1|2026-12-16|10:00|5", item.Key);
            Assert.Equal("task", item.Kind);
            Assert.Equal(DateTimeOffset.Parse("2026-12-16T09:55:00Z"), item.FireAt);
        }
        finally
        {
            var directory = Path.GetDirectoryName(path);
            if (directory is not null && Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public async Task A_missing_plan_is_not_an_error()
    {
        var store = new ReminderPlanStore(TempPlanPath());
        var (plan, error) = await store.LoadAsync();
        Assert.Null(plan);
        Assert.Null(error);
    }

    [Fact]
    public async Task A_corrupt_plan_is_reported_and_never_thrown()
    {
        var path = TempPlanPath();
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            await File.WriteAllTextAsync(path, "{ this is not json");
            var store = new ReminderPlanStore(path);
            var (plan, error) = await store.LoadAsync();
            Assert.Null(plan);
            Assert.NotNull(error);
        }
        finally
        {
            var directory = Path.GetDirectoryName(path);
            if (directory is not null && Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public async Task An_oversized_plan_is_refused_in_both_directions()
    {
        var path = TempPlanPath();
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            await File.WriteAllTextAsync(path, new string('x', (int)ReminderPlanStore.MaxBytes + 1));
            var (plan, error) = await new ReminderPlanStore(path).LoadAsync();
            Assert.Null(plan);
            Assert.NotNull(error);

            var huge = new ReminderPlanSnapshot(true, DateTimeOffset.UtcNow, new[]
            {
                new ReminderPlanEntry(new string('k', ReminderPlanParser.MaxKeyLength), DateTimeOffset.UtcNow, "event", null, null, null, new string('t', ReminderPlanParser.MaxTitleLength))
            });
            Assert.True((await new ReminderPlanStore(path).SaveAsync(huge)).Ok);
        }
        finally
        {
            var directory = Path.GetDirectoryName(path);
            if (directory is not null && Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public async Task Saving_a_plan_over_an_unwritable_directory_fails_without_throwing()
    {
        var store = new ReminderPlanStore(Path.Combine(TempPlanPath(), "nested", "file.json"));
        // The parent of the parent is a file, so creating the directory fails.
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetDirectoryName(store.FilePath)!)!);
        await File.WriteAllTextAsync(Path.GetDirectoryName(store.FilePath)!, "not a directory");
        var result = await store.SaveAsync(new ReminderPlanSnapshot(true, DateTimeOffset.UtcNow, Array.Empty<ReminderPlanEntry>()));
        Assert.False(result.Ok);
        Assert.NotNull(result.Error);
    }

    // ---------- wake decision ----------

    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-12-16T10:00:00Z");

    private static ReminderPlanSnapshot Plan(DateTimeOffset fireAt, bool enabled = true) =>
        new(enabled, Now, new[] { new ReminderPlanEntry("evt_1|2026-12-16|10:15|15", fireAt, "event", "evt_1", "2026-12-16", "10:15", "Design review") });

    [Fact]
    public void Without_a_plan_the_tick_does_nothing()
    {
        var decision = ReminderTick.Decide(null, Now);
        Assert.False(decision.Wake);
        Assert.Equal("no-plan", decision.Reason);
        Assert.Empty(decision.DueKeys);
    }

    [Fact]
    public void A_disabled_plan_never_wakes_the_application()
    {
        var decision = ReminderTick.Decide(Plan(Now.AddMinutes(-1), enabled: false), Now);
        Assert.False(decision.Wake);
        Assert.Equal("disabled", decision.Reason);
    }

    [Fact]
    public void A_due_reminder_wakes_the_application_with_its_key()
    {
        var decision = ReminderTick.Decide(Plan(Now.AddMinutes(-1)), Now);
        Assert.True(decision.Wake);
        Assert.Equal("due", decision.Reason);
        Assert.Equal("evt_1|2026-12-16|10:15|15", Assert.Single(decision.DueKeys));
    }

    [Fact]
    public void A_future_reminder_does_not_wake_the_application_and_reports_the_next_one()
    {
        var fireAt = Now.AddMinutes(30);
        var decision = ReminderTick.Decide(Plan(fireAt), Now);
        Assert.False(decision.Wake);
        Assert.Equal("nothing-due", decision.Reason);
        Assert.Equal(fireAt, decision.NextFireAt);
    }

    [Fact]
    public void A_reminder_inside_the_wake_ahead_window_counts_as_due()
    {
        var plan = Plan(Now.AddSeconds(20));
        Assert.False(ReminderTick.Decide(plan, Now).Wake);
        Assert.True(ReminderTick.Decide(plan, Now, wakeAhead: TimeSpan.FromSeconds(30)).Wake);
    }

    [Fact]
    public void A_reminder_older_than_the_grace_window_is_not_delivered_late()
    {
        var plan = Plan(Now - ReminderTick.DefaultGrace - TimeSpan.FromMinutes(1));
        var decision = ReminderTick.Decide(plan, Now);
        Assert.False(decision.Wake);
        Assert.Equal("nothing-due", decision.Reason);
    }

    [Fact]
    public void Every_due_key_is_reported_but_the_list_is_bounded()
    {
        var items = Enumerable.Range(0, ReminderTick.MaxReportedKeys + 4)
            .Select(index => new ReminderPlanEntry($"evt_{index}|2026-12-16|10:00|0", Now.AddMinutes(-1), "event", $"evt_{index}", "2026-12-16", "10:00", null))
            .ToArray();
        var decision = ReminderTick.Decide(new ReminderPlanSnapshot(true, Now, items), Now);
        Assert.True(decision.Wake);
        Assert.Equal(ReminderTick.MaxReportedKeys, decision.DueKeys.Count);
    }

    // ---------- Task Scheduler definition ----------

    private static ReminderTaskSpec Spec(string path = @"C:\Apps\ShavinCalendar\ShavinCalendar.exe", int interval = 5) =>
        new(path, ReminderTaskDefinition.DefaultTaskName, interval, "S-1-5-21-1000");

    [Fact]
    public void The_task_definition_runs_the_tick_at_logon_and_on_an_interval()
    {
        var xml = ReminderTaskDefinition.BuildXml(Spec());
        Assert.Contains("<Command>C:\\Apps\\ShavinCalendar\\ShavinCalendar.exe</Command>", xml);
        Assert.Contains("<Arguments>--remind-tick</Arguments>", xml);
        Assert.Contains("<Interval>PT5M</Interval>", xml);
        Assert.Contains("<LogonTrigger>", xml);
        Assert.Contains("<UserId>S-1-5-21-1000</UserId>", xml);
        Assert.Contains("<StartWhenAvailable>true</StartWhenAvailable>", xml);
        Assert.Contains("<WakeToRun>false</WakeToRun>", xml);
        Assert.Contains("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>", xml);
        Assert.Contains("<RunLevel>LeastPrivilege</RunLevel>", xml);
        Assert.Contains("\\ShavinCalendar\\ReminderTick", xml);
        Assert.StartsWith("<?xml version=\"1.0\" encoding=\"UTF-16\"?>", xml);
    }

    [Fact]
    public void An_ampersand_in_the_install_path_is_escaped()
    {
        var xml = ReminderTaskDefinition.BuildXml(Spec(@"C:\Tools & Games\Shavin\ShavinCalendar.exe"));
        Assert.Contains("<Command>C:\\Tools &amp; Games\\Shavin\\ShavinCalendar.exe</Command>", xml);
        Assert.DoesNotContain("& Games", xml);
    }

    [Theory]
    [InlineData("ShavinCalendar.exe")]
    [InlineData("")]
    [InlineData("C:\\a\"b\\app.exe")]
    [InlineData("C:\\a<b\\app.exe")]
    public void An_unsafe_executable_path_is_refused(string path)
    {
        Assert.Throws<ArgumentException>(() => ReminderTaskDefinition.BuildXml(Spec(path)));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(61)]
    public void The_interval_stays_inside_the_documented_range(int interval)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => ReminderTaskDefinition.BuildXml(Spec(interval: interval)));
    }

    [Theory]
    [InlineData("ShavinCalendar/ReminderTick")]
    [InlineData("bad name")]
    [InlineData("")]
    public void An_unsafe_task_name_is_refused(string name)
    {
        var spec = new ReminderTaskSpec(@"C:\Apps\ShavinCalendar.exe", name, 5, null);
        Assert.Throws<ArgumentException>(() => ReminderTaskDefinition.BuildXml(spec));
    }

    [Fact]
    public void An_unsafe_sid_is_refused()
    {
        var spec = new ReminderTaskSpec(@"C:\Apps\ShavinCalendar.exe", ReminderTaskDefinition.DefaultTaskName, 5, "S-1-5-21 & calc");
        Assert.Throws<ArgumentException>(() => ReminderTaskDefinition.BuildXml(spec));
    }

    [Fact]
    public void The_create_and_delete_arguments_quote_the_task_and_definition()
    {
        Assert.Equal("/Create /TN \"ShavinCalendar\\ReminderTick\" /XML \"C:\\Temp\\tick.xml\" /F",
            ReminderTaskDefinition.BuildCreateArguments(Spec(), @"C:\Temp\tick.xml"));
        Assert.Equal("/Delete /TN \"ShavinCalendar\\ReminderTick\" /F", ReminderTaskDefinition.BuildDeleteArguments());
    }

    [Fact]
    public void A_schtasks_result_maps_to_a_state_the_ui_can_explain()
    {
        Assert.Equal(ReminderTaskRegistration.Registered, ReminderTaskDefinition.Interpret(0, null));
        Assert.Equal(ReminderTaskRegistration.Removed, ReminderTaskDefinition.Interpret(0, null, removed: true));
        Assert.Equal(ReminderTaskRegistration.Denied, ReminderTaskDefinition.Interpret(1, "ERROR: Access is denied."));
        Assert.Equal(ReminderTaskRegistration.Denied, ReminderTaskDefinition.Interpret(5, null));
        Assert.Equal(ReminderTaskRegistration.Unsupported, ReminderTaskDefinition.Interpret(1, "ERROR: The system cannot find the file specified."));
        Assert.Equal(ReminderTaskRegistration.Failed, ReminderTaskDefinition.Interpret(1, "ERROR: something else"));
    }

    // ---------- notification capability ----------

    [Fact]
    public void The_notification_capability_reports_a_disabled_system_and_never_guesses()
    {
        Assert.Equal(new NotificationCapability(true, NotificationCapability.ReasonEnabled),
            NotificationCapability.From(true, true));
        Assert.Equal(new NotificationCapability(false, NotificationCapability.ReasonSystemDisabled),
            NotificationCapability.From(false, null));
        Assert.Equal(new NotificationCapability(false, NotificationCapability.ReasonSystemDisabled),
            NotificationCapability.From(true, false));
        Assert.Equal(new NotificationCapability(true, NotificationCapability.ReasonUnknown),
            NotificationCapability.From(null, null));
    }

    [Fact]
    public async Task A_saved_plan_is_readable_json_the_ui_contract_accepts()
    {
        var path = TempPlanPath();
        try
        {
            var store = new ReminderPlanStore(path);
            var snapshot = new ReminderPlanSnapshot(true, DateTimeOffset.Parse("2026-12-16T09:00:00Z"), new[]
            {
                new ReminderPlanEntry("evt_1|2026-12-16|10:00|15", DateTimeOffset.Parse("2026-12-16T09:45:00Z"),
                    "event", "evt_1", "2026-12-16", "10:00", "Design review")
            });
            Assert.True((await store.SaveAsync(snapshot)).Ok);
            using var document = JsonDocument.Parse(File.ReadAllText(path));
            Assert.Equal(ReminderPlanParser.Version, document.RootElement.GetProperty("version").GetInt32());
            Assert.True(document.RootElement.GetProperty("enabled").GetBoolean());
            Assert.Equal(1, document.RootElement.GetProperty("items").GetArrayLength());
            Assert.Equal("2026-12-16T09:45:00.0000000+00:00",
                document.RootElement.GetProperty("items")[0].GetProperty("fireAt").GetString());
        }
        finally
        {
            var directory = Path.GetDirectoryName(path);
            if (directory is not null && Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }
}
