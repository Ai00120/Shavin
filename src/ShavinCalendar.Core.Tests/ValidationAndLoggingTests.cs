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
}
