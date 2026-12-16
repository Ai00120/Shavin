using System.Diagnostics;
using System.IO;
using System.Security.Principal;
using System.Text;
using ShavinCalendar.Core;

namespace ShavinCalendar;

/// <summary>
/// Registers or removes the per-user durable wake-up task through
/// <c>schtasks.exe</c> (ADR-013).  The task definition is built in Core, so what
/// is registered is testable off Windows; only the process call is Windows-only.
///
/// A denied or unavailable registration is not fatal: the app keeps its
/// in-process scheduler and the settings surface reports the fallback.
/// </summary>
internal static class ReminderTaskService
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(15);

    public static ReminderTaskRegistration Apply(bool enabled, int intervalMinutes = ReminderTaskDefinition.DefaultIntervalMinutes)
    {
        if (!enabled)
            return Run(ReminderTaskDefinition.BuildDeleteArguments(), removed: true);

        var executable = Environment.ProcessPath;
        if (string.IsNullOrWhiteSpace(executable)) return ReminderTaskRegistration.Unsupported;

        string? definitionPath = null;
        try
        {
            var spec = new ReminderTaskSpec(executable, ReminderTaskDefinition.DefaultTaskName, intervalMinutes, CurrentSid());
            definitionPath = Path.Combine(Path.GetTempPath(), $"shavin-reminder-{Guid.NewGuid():N}.xml");
            // schtasks requires a Unicode definition file, not UTF-8.
            File.WriteAllText(definitionPath, ReminderTaskDefinition.BuildXml(spec), new UnicodeEncoding(false, true));
            return Run(ReminderTaskDefinition.BuildCreateArguments(spec, definitionPath));
        }
        catch (Exception error)
        {
            AppLog.Exception("RegisterReminderTask", error);
            return ReminderTaskRegistration.Failed;
        }
        finally
        {
            if (definitionPath is not null)
            {
                try { if (File.Exists(definitionPath)) File.Delete(definitionPath); } catch { /* best effort */ }
            }
        }
    }

    private static ReminderTaskRegistration Run(string arguments, bool removed = false)
    {
        try
        {
            var start = new ProcessStartInfo("schtasks.exe", arguments)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using var process = Process.Start(start);
            if (process is null) return ReminderTaskRegistration.Unsupported;

            var error = process.StandardError.ReadToEndAsync();
            var output = process.StandardOutput.ReadToEndAsync();
            if (!process.WaitForExit((int)Timeout.TotalMilliseconds))
            {
                try { process.Kill(entireProcessTree: true); } catch { /* best effort */ }
                return ReminderTaskRegistration.Failed;
            }

            var stderr = error.GetAwaiter().GetResult();
            _ = output.GetAwaiter().GetResult();
            var result = ReminderTaskDefinition.Interpret(process.ExitCode, stderr, removed);
            AppLog.Info($"Reminder wake-up task. Command={(removed ? "delete" : "create")}; Result={result}; Exit={process.ExitCode}");
            return result;
        }
        catch (Exception error)
        {
            AppLog.Exception("RunReminderTaskCommand", error);
            return ReminderTaskRegistration.Unsupported;
        }
    }

    private static string? CurrentSid()
    {
        try
        {
            return WindowsIdentity.GetCurrent().User?.Value;
        }
        catch
        {
            return null;
        }
    }
}
