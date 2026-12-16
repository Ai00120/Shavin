using System.Globalization;
using System.Security;
using System.Text;

namespace ShavinCalendar.Core;

/// <summary>Everything the durable wake-up task needs, with no Windows call in sight.</summary>
public sealed record ReminderTaskSpec(
    string ExecutablePath,
    string TaskName = ReminderTaskDefinition.DefaultTaskName,
    int IntervalMinutes = ReminderTaskDefinition.DefaultIntervalMinutes,
    string? UserSid = null,
    string Arguments = ReminderTaskDefinition.DefaultArguments);

public enum ReminderTaskRegistration
{
    Registered,
    Removed,
    Denied,
    Unsupported,
    Failed
}

/// <summary>
/// Builds the per-user Task Scheduler definition for the reminder wake-up tick
/// (ADR-013).  The XML is written here, not by an installer, so the registration
/// is per-user, needs no elevation, and stays fully local.
///
/// Why a task and not a Toast: a toast needs a registered AppUserModelID and a
/// packaged identity, and it cannot start a process.  The task can, it survives
/// logoff and sleep, and the notification itself stays with the app that owns
/// the reminder state.
/// </summary>
public static class ReminderTaskDefinition
{
    public const string DefaultTaskName = @"ShavinCalendar\ReminderTick";
    public const string DefaultArguments = "--remind-tick";
    public const int DefaultIntervalMinutes = 5;
    public const int MinIntervalMinutes = 1;
    public const int MaxIntervalMinutes = 60;
    public const int MaxExecutablePathLength = 260;
    public const int MaxArgumentsLength = 200;
    public const int MaxTaskNameLength = 120;

    /// <summary>
    /// A fixed past boundary: the repetition below it runs indefinitely, so the
    /// task starts at logon and then every interval for the life of the
    /// registration.  A future boundary would silently skip the first run.
    /// </summary>
    private static readonly DateTime StartBoundary = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Unspecified);

    public static string BuildXml(ReminderTaskSpec spec)
    {
        Validate(spec);
        var interval = $"PT{spec.IntervalMinutes}M";
        var sid = string.IsNullOrWhiteSpace(spec.UserSid) ? null : spec.UserSid.Trim();
        var principal = sid is null
            ? "<Principal id=\"Author\"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>"
            : $"<Principal id=\"Author\"><UserId>{Escape(sid)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>";
        var logonTrigger = sid is null
            ? "<LogonTrigger><Enabled>true</Enabled><Delay>PT30S</Delay></LogonTrigger>"
            : $"<LogonTrigger><Enabled>true</Enabled><UserId>{Escape(sid)}</UserId><Delay>PT30S</Delay></LogonTrigger>";

        var xml = new StringBuilder();
        xml.Append("<?xml version=\"1.0\" encoding=\"UTF-16\"?>\n");
        xml.Append("<Task version=\"1.4\" xmlns=\"http://schemas.microsoft.com/windows/2004/02/mit/task\">\n");
        xml.Append("  <RegistrationInfo>\n");
        xml.Append("    <Author>Shavin Calendar</Author>\n");
        xml.Append("    <Description>Shavin Calendar reminder wake-up tick. Local only: it wakes the app when a reminder is due and never shows a notification by itself.</Description>\n");
        xml.Append($"    <URI>\\{Escape(spec.TaskName.Trim())}</URI>\n");
        xml.Append("  </RegistrationInfo>\n");
        xml.Append("  <Triggers>\n");
        xml.Append($"    {logonTrigger}\n");
        xml.Append("    <TimeTrigger>\n");
        xml.Append($"      <StartBoundary>{StartBoundary.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture)}</StartBoundary>\n");
        xml.Append("      <Enabled>true</Enabled>\n");
        xml.Append("      <Repetition>\n");
        xml.Append($"        <Interval>{interval}</Interval>\n");
        xml.Append("        <StopAtDurationEnd>false</StopAtDurationEnd>\n");
        xml.Append("      </Repetition>\n");
        xml.Append("    </TimeTrigger>\n");
        xml.Append("  </Triggers>\n");
        xml.Append("  <Principals>\n");
        xml.Append($"    {principal}\n");
        xml.Append("  </Principals>\n");
        xml.Append("  <Settings>\n");
        xml.Append("    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>\n");
        // A laptop on battery still gets reminders, and a run missed while the
        // machine slept, shut down or logged off runs as soon as possible.
        xml.Append("    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>\n");
        xml.Append("    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>\n");
        xml.Append("    <AllowHardTerminate>true</AllowHardTerminate>\n");
        xml.Append("    <StartWhenAvailable>true</StartWhenAvailable>\n");
        xml.Append("    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>\n");
        xml.Append("    <AllowStartOnDemand>true</AllowStartOnDemand>\n");
        xml.Append("    <Enabled>true</Enabled>\n");
        xml.Append("    <Hidden>false</Hidden>\n");
        xml.Append("    <RunOnlyIfIdle>false</RunOnlyIfIdle>\n");
        // A reminder must never wake the machine from sleep on its own.
        xml.Append("    <WakeToRun>false</WakeToRun>\n");
        xml.Append("    <ExecutionTimeLimit>PT5M</ExecutionTimeLimit>\n");
        xml.Append("    <Priority>7</Priority>\n");
        xml.Append("  </Settings>\n");
        xml.Append("  <Actions Context=\"Author\">\n");
        xml.Append("    <Exec>\n");
        xml.Append($"      <Command>{Escape(spec.ExecutablePath)}</Command>\n");
        xml.Append($"      <Arguments>{Escape(spec.Arguments)}</Arguments>\n");
        xml.Append("    </Exec>\n");
        xml.Append("  </Actions>\n");
        xml.Append("</Task>\n");
        return xml.ToString();
    }

    public static string BuildCreateArguments(ReminderTaskSpec spec, string xmlPath)
    {
        Validate(spec);
        if (string.IsNullOrWhiteSpace(xmlPath)) throw new ArgumentException("Task definition path is required.", nameof(xmlPath));
        return $"/Create /TN \"{spec.TaskName.Trim()}\" /XML \"{xmlPath}\" /F";
    }

    public static string BuildDeleteArguments(string taskName = DefaultTaskName)
    {
        if (string.IsNullOrWhiteSpace(taskName) || taskName.Length > MaxTaskNameLength || !IsSafeTaskName(taskName))
            throw new ArgumentException("Task name is invalid.", nameof(taskName));
        return $"/Delete /TN \"{taskName.Trim()}\" /F";
    }

    /// <summary>
    /// Maps a <c>schtasks.exe</c> result to a state the UI can explain.  A denial
    /// is not an error to hide: the app keeps running with the in-process
    /// scheduler and says so.
    /// </summary>
    public static ReminderTaskRegistration Interpret(int exitCode, string? error, bool removed = false)
    {
        if (exitCode == 0) return removed ? ReminderTaskRegistration.Removed : ReminderTaskRegistration.Registered;
        var text = error ?? string.Empty;
        if (exitCode == 5 ||
            text.Contains("Access is denied", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("0x80070005", StringComparison.OrdinalIgnoreCase))
            return ReminderTaskRegistration.Denied;
        if (text.Contains("cannot find", StringComparison.OrdinalIgnoreCase) ||
            text.Contains("not recognized", StringComparison.OrdinalIgnoreCase))
            return ReminderTaskRegistration.Unsupported;
        return ReminderTaskRegistration.Failed;
    }

    private static void Validate(ReminderTaskSpec spec)
    {
        if (spec is null) throw new ArgumentNullException(nameof(spec));
        var path = spec.ExecutablePath;
        if (string.IsNullOrWhiteSpace(path) || path.Length > MaxExecutablePathLength || !IsAbsolutePath(path))
            throw new ArgumentException("The executable path must be an absolute path.", nameof(spec));
        if (path.IndexOfAny(new[] { '"', '<', '>', '|', '\r', '\n', '\0' }) >= 0)
            throw new ArgumentException("The executable path contains an unsupported character.", nameof(spec));
        if (spec.Arguments.Length > MaxArgumentsLength ||
            spec.Arguments.IndexOfAny(new[] { '<', '>', '\r', '\n', '\0' }) >= 0)
            throw new ArgumentException("Task arguments are invalid.", nameof(spec));
        if (string.IsNullOrWhiteSpace(spec.TaskName) || spec.TaskName.Length > MaxTaskNameLength || !IsSafeTaskName(spec.TaskName))
            throw new ArgumentException("Task name is invalid.", nameof(spec));
        if (spec.IntervalMinutes < MinIntervalMinutes || spec.IntervalMinutes > MaxIntervalMinutes)
            throw new ArgumentOutOfRangeException(nameof(spec), $"The interval must be {MinIntervalMinutes}-{MaxIntervalMinutes} minutes.");
        if (spec.UserSid is not null && !IsSafeSid(spec.UserSid))
            throw new ArgumentException("The user SID is invalid.", nameof(spec));
    }

    /// <summary>
    /// A Windows path is absolute whether or not the build host is Windows: the
    /// definition is built and tested off Windows and executed on it.
    /// </summary>
    private static bool IsAbsolutePath(string path)
    {
        if (System.IO.Path.IsPathRooted(path)) return true;
        if (path.StartsWith(@"\\", StringComparison.Ordinal)) return true;
        return path.Length >= 3 && char.IsAsciiLetter(path[0]) && path[1] == ':' && (path[2] == '\\' || path[2] == '/');
    }

    private static bool IsSafeTaskName(string value)
    {
        var trimmed = value.Trim();
        if (trimmed.Length == 0) return false;
        foreach (var ch in trimmed)
        {
            if (!char.IsAsciiLetterOrDigit(ch) && ch != '\\' && ch != '_' && ch != '-' && ch != '.') return false;
        }
        return true;
    }

    private static bool IsSafeSid(string value)
    {
        var trimmed = value.Trim();
        if (trimmed.Length < 3 || trimmed.Length > 200 || !trimmed.StartsWith("S-", StringComparison.OrdinalIgnoreCase)) return false;
        foreach (var ch in trimmed)
        {
            if (!char.IsAsciiDigit(ch) && ch != 'S' && ch != 's' && ch != '-') return false;
        }
        return true;
    }

    private static string Escape(string value) => SecurityElement.Escape(value) ?? string.Empty;
}
