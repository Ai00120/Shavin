using System.Text.Json;
using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class ValidationAndLoggingTests
{
    [Fact]
    public void Bridge_accepts_a_valid_ready_message()
    {
        var message = BridgeMessageValidator.Validate("""{"protocol":1,"action":"ready"}""");
        Assert.Equal("ready", message.Action);
    }

    [Fact]
    public void Bridge_accepts_startup_state_action()
    {
        var message = BridgeMessageValidator.Validate("""{"protocol":1,"action":"startupState"}""");
        Assert.Equal("startupState", message.Action);
    }

    [Fact]
    public void Bridge_accepts_the_quick_capture_hotkey_actions()
    {
        foreach (var action in new[] { "quickCapture", "hotkey", "hotkeyState" })
        {
            var message = BridgeMessageValidator.Validate(
                "{\"protocol\":1,\"action\":\"" + action + "\",\"enabled\":true,\"gesture\":\"Ctrl+Alt+S\"}");
            Assert.Equal(action, message.Action);
        }
    }

    [Fact]
    public void Bridge_accepts_a_ready_message_with_a_handshake_id()
    {
        var message = BridgeMessageValidator.Validate(
            """{"protocol":1,"action":"ready","handshakeId":"hs_1_k3x9","bridgeVersion":1}""");
        Assert.Equal("ready", message.Action);
        Assert.Equal("hs_1_k3x9", BridgeMessageValidator.ReadHandshakeId(message.Root));
    }

    [Fact]
    public void Bridge_accepts_the_shutdown_ack_posted_by_the_ui()
    {
        var message = BridgeMessageValidator.Validate("""{"protocol":1,"action":"shutdownComplete","ok":true}""");
        Assert.Equal("shutdownComplete", message.Action);
    }

    [Theory]
    [InlineData("""{"protocol":1,"action":"ready"}""", null)]
    [InlineData("""{"protocol":1,"action":"ready","handshakeId":"hs_1_ok-9"}""", "hs_1_ok-9")]
    [InlineData("""{"protocol":1,"action":"ready","handshakeId":42}""", null)]
    [InlineData("""{"protocol":1,"action":"ready","handshakeId":""}""", null)]
    [InlineData("""{"protocol":1,"action":"ready","handshakeId":"hs');alert(1);//"}""", null)]
    public void Bridge_reads_only_safe_handshake_ids(string json, string? expected)
    {
        var message = BridgeMessageValidator.Validate(json);
        Assert.Equal(expected, BridgeMessageValidator.ReadHandshakeId(message.Root));
    }

    [Fact]
    public void Bridge_rejects_an_over_long_handshake_id()
    {
        var id = new string('a', BridgeMessageValidator.MaxHandshakeIdLength + 1);
        var message = BridgeMessageValidator.Validate(
            $$"""{"protocol":1,"action":"ready","handshakeId":"{{id}}"}""");
        Assert.Null(BridgeMessageValidator.ReadHandshakeId(message.Root));
    }

    [Theory]
    [InlineData("""{"protocol":2,"action":"ready"}""")]
    [InlineData("""{"protocol":1,"action":"rm -rf"}""")]
    [InlineData("""{"protocol":1,"action":"unknownAction"}""")]
    [InlineData("""{"protocol":1}""")]
    [InlineData("[]")]
    [InlineData("")]
    public void Bridge_rejects_invalid_messages(string json)
    {
        Assert.ThrowsAny<Exception>(() => BridgeMessageValidator.Validate(json));
    }

    [Fact]
    public void Bridge_accepts_a_message_carrying_the_maximum_document()
    {
        var payload = new string('x', (int)AppPaths.MaxDataBytes);
        var json = "{\"protocol\":1,\"action\":\"save\",\"data\":\"" + payload + "\"}";
        var message = BridgeMessageValidator.Validate(json);
        Assert.Equal("save", message.Action);
    }

    [Fact]
    public void Bridge_rejects_messages_above_its_hard_limit()
    {
        var json = """{"protocol":1,"action":"save","data":""" + new string('x', BridgeMessageValidator.MaxMessageBytes) + "}";
        Assert.Throws<InvalidDataException>(() => BridgeMessageValidator.Validate(json));
    }

    [Fact]
    public void Bridge_normalizes_the_save_reason_to_a_bounded_code()
    {
        // P8-04 / SEC-02: only `migration` is a real code; anything else is a
        // normal change.  The raw value never reaches the log.
        static string Reason(string json) =>
            BridgeMessageValidator.ReadSaveReason(BridgeMessageValidator.Validate(json).Root);

        Assert.Equal("migration", Reason("""{"protocol":1,"action":"save","reason":"migration"}"""));
        Assert.Equal("migration", Reason("""{"protocol":1,"action":"save","reason":"MIGRATION"}"""));
        Assert.Equal("change", Reason("""{"protocol":1,"action":"save","reason":"change"}"""));
        Assert.Equal("change", Reason("""{"protocol":1,"action":"save"}"""));
        Assert.Equal("change", Reason("""{"protocol":1,"action":"save","reason":42}"""));
        // A crafted value must not survive as itself, so it cannot be written
        // into the diagnostic log or a support bundle.
        Assert.Equal("change", Reason("""{"protocol":1,"action":"save","reason":"title: secret meeting"}"""));
        Assert.Equal("change", Reason("""{"protocol":1,"action":"save","reason":"migration\nINFO fake line"}"""));
    }

    [Fact]
    public void Log_sanitizer_removes_profile_paths_and_newlines()
    {
        var text = "C:\\Users\\alice\\AppData\\Local\\ShavinCalendar\\x.log\nsecond line";
        var sanitized = LogSanitizer.Sanitize(text);
        Assert.DoesNotContain("alice", sanitized);
        Assert.DoesNotContain("\n", sanitized);
        Assert.Contains("<user>", sanitized);
        Assert.Contains("second line", sanitized);
    }

    [Fact]
    public void Log_writer_rotates_and_writes_operational_metadata_only()
    {
        var dir = Path.Combine(Path.GetTempPath(), "shavin-log-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var path = Path.Combine(dir, "test.log");
            var writer = new LogWriter(path);
            writer.Info("startup version=4.0.0");
            writer.Exception("Save", new InvalidOperationException("C:\\Users\\bob\\secret"));
            var content = File.ReadAllText(path);
            Assert.Contains("startup version=4.0.0", content);
            Assert.DoesNotContain("bob", content);
        }
        finally
        {
            try { Directory.Delete(dir, true); } catch { }
        }
    }

    [Fact]
    public void Shape_validator_accepts_v2_and_v3_but_rejects_arrays_at_root()
    {
        var v2 = DataShapeValidator.Parse("""{"version":2,"prefs":{},"notes":{},"events":{}}""");
        Assert.Equal(System.Text.Json.JsonValueKind.Object, v2.ValueKind);
        var v3 = DataShapeValidator.Parse("""{"schemaVersion":3,"preferences":{},"notes":{},"events":[],"tasks":[]}""");
        Assert.Equal(System.Text.Json.JsonValueKind.Object, v3.ValueKind);
        Assert.Throws<InvalidDataException>(() => DataShapeValidator.Parse("[]"));
        Assert.Throws<InvalidDataException>(() => DataShapeValidator.Parse("""{"notes":{},"events":"nope"}"""));
    }

    [Fact]
    public void Shape_validator_passes_through_unreadable_preferences_so_events_stay_loadable()
    {
        foreach (var preferences in new[] { "null", "[]", "\"oops\"", "7", "false" })
        {
            var json = $$"""{"schemaVersion":3,"preferences":{{preferences}},"notes":{},"events":[{"id":"e1"}],"tasks":[]}""";
            var parsed = DataShapeValidator.Parse(json);
            Assert.Equal(1, parsed.GetProperty("events").GetArrayLength());
        }
    }

    [Fact]
    public void Shape_validator_accepts_the_additive_task_lifecycle_fields()
    {
        // A v3 task written before the lifecycle existed still loads: status,
        // estimate, next action and links are optional additions, so only the
        // container type is structural here.
        var legacy = DataShapeValidator.Parse(
            """{"schemaVersion":3,"notes":{},"events":[],"tasks":[{"id":"task_1","title":"خرید کتاب","done":true}]}""");
        Assert.Equal("خرید کتاب", legacy.GetProperty("tasks")[0].GetProperty("title").GetString());

        var extended = DataShapeValidator.Parse("""
            {"schemaVersion":3,"notes":{},"events":[],"tasks":[{
              "id":"task_1","title":"خرید کتاب","status":"in_progress","done":false,"completedAt":null,
              "priority":"high","dueDate":"2026-12-16","dueTime":"18:00","estimateMinutes":45,
              "nextAction":"سفارش از کتاب‌فروشی",
              "links":[{"kind":"event","id":"evt_1"},{"kind":"note","id":"1405/09/25"}]}]}
            """);
        var task = extended.GetProperty("tasks")[0];
        Assert.Equal("in_progress", task.GetProperty("status").GetString());
        Assert.Equal(45, task.GetProperty("estimateMinutes").GetInt32());
        Assert.Equal("سفارش از کتاب‌فروشی", task.GetProperty("nextAction").GetString());
        Assert.Equal(2, task.GetProperty("links").GetArrayLength());
        Assert.Equal("event", task.GetProperty("links")[0].GetProperty("kind").GetString());

        foreach (var tasks in new[] { "\"nope\"", "{}", "7", "false" })
        {
            var json = $$"""{"schemaVersion":3,"notes":{},"events":[],"tasks":{{tasks}}}""";
            Assert.Throws<InvalidDataException>(() => DataShapeValidator.Parse(json));
        }
    }

    [Fact]
    public void Shape_validator_treats_the_inbox_as_an_optional_additive_array()
    {
        // A v3 document written before the inbox existed still loads.
        var withoutInbox = DataShapeValidator.Parse("""{"schemaVersion":3,"notes":{},"events":[],"tasks":[]}""");
        Assert.False(withoutInbox.TryGetProperty("inbox", out _));

        var withInbox = DataShapeValidator.Parse("""
            {"schemaVersion":3,"notes":{},"events":[],"tasks":[],
             "inbox":[{"id":"inbox_1","rawText":"ایده خام","state":"draft"}]}
            """);
        Assert.Equal(1, withInbox.GetProperty("inbox").GetArrayLength());
        Assert.Equal("ایده خام", withInbox.GetProperty("inbox")[0].GetProperty("rawText").GetString());

        // Only the container type is structural.  Individual damaged items are
        // quarantined by the UI, but a non-array inbox is a malformed document.
        foreach (var inbox in new[] { "\"nope\"", "{}", "7", "false" })
        {
            var json = $$"""{"schemaVersion":3,"notes":{},"events":[],"tasks":[],"inbox":{{inbox}}}""";
            Assert.Throws<InvalidDataException>(() => DataShapeValidator.Parse(json));
        }
    }

    [Fact]
    public void Shape_validator_treats_focus_as_an_optional_additive_object()
    {
        // A v3 document written before focus sessions existed still loads.
        var withoutFocus = DataShapeValidator.Parse("""{"schemaVersion":3,"notes":{},"events":[],"tasks":[]}""");
        Assert.False(withoutFocus.TryGetProperty("focus", out _));

        var withFocus = DataShapeValidator.Parse("""
            {"schemaVersion":3,"notes":{},"events":[],"tasks":[],
             "focus":{"targetMinutes":120,"sessions":[],"active":null,"truncatedSessions":0}}
            """);
        Assert.Equal(120, withFocus.GetProperty("focus").GetProperty("targetMinutes").GetInt32());
        Assert.Equal(JsonValueKind.Null, withFocus.GetProperty("focus").GetProperty("active").ValueKind);

        // Only the container type is structural.  A damaged session is
        // quarantined by the UI, but a non-object focus section is malformed.
        foreach (var focus in new[] { "\"nope\"", "[]", "7", "false" })
        {
            var json = $$"""{"schemaVersion":3,"notes":{},"events":[],"tasks":[],"focus":{{focus}}}""";
            Assert.Throws<InvalidDataException>(() => DataShapeValidator.Parse(json));
        }
    }

    [Fact]
    public void Shape_validator_treats_trade_plans_as_an_optional_additive_array()
    {
        // A v3 document written before pre-trade plans existed still loads.
        var withoutTrades = DataShapeValidator.Parse("""{"schemaVersion":3,"notes":{},"events":[],"tasks":[]}""");
        Assert.False(withoutTrades.TryGetProperty("trades", out _));

        var withTrades = DataShapeValidator.Parse("""
            {"schemaVersion":3,"notes":{},"events":[],"tasks":[],
             "trades":[{"id":"trade_1","state":"draft","date":"2026-12-16","setup":"ستاپ","plannedRisk":{"mode":"percent","value":1}}]}
            """);
        Assert.Equal(1, withTrades.GetProperty("trades").GetArrayLength());
        Assert.Equal("ستاپ", withTrades.GetProperty("trades")[0].GetProperty("setup").GetString());

        // Only the container type is structural.  A damaged plan is quarantined
        // by the UI, but a non-array trades section is a malformed document.
        foreach (var trades in new[] { "\"nope\"", "{}", "7", "false" })
        {
            var json = $$"""{"schemaVersion":3,"notes":{},"events":[],"tasks":[],"trades":{{trades}}}""";
            Assert.Throws<InvalidDataException>(() => DataShapeValidator.Parse(json));
        }
    }
}
