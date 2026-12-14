using System;
using System.IO;
using System.Text;
using ShavinCalendar.Core;

namespace ShavinCalendar;

/// <summary>
/// Produces a support bundle that contains operational metadata only.  Calendar
/// content, notes, event titles and backup contents are deliberately excluded.
/// </summary>
internal static class DiagnosticsService
{
    public static string Export()
    {
        AppPaths.EnsureRoot();
        var path = Path.Combine(AppPaths.RootPath, $"ShavinCalendar.diagnostics.{DateTimeOffset.Now:yyyyMMdd-HHmmss}.log");
        var builder = new StringBuilder();
        builder.AppendLine("Shavin Calendar diagnostics");
        builder.AppendLine($"Generated: {DateTimeOffset.Now:O}");
        builder.AppendLine($"Version: {typeof(App).Assembly.GetName().Version}");
        builder.AppendLine($"OS: {Environment.OSVersion}");
        builder.AppendLine($"Runtime: {Environment.Version}");
        builder.AppendLine($"64-bit process: {Environment.Is64BitProcess}");
        builder.AppendLine($"Culture: {System.Globalization.CultureInfo.CurrentUICulture.Name}");
        builder.AppendLine($"Data directory: {LogSanitizer.Sanitize(AppPaths.RootPath)}");
        builder.AppendLine("Calendar content: NOT INCLUDED");
        builder.AppendLine();
        builder.AppendLine("--- Application log (sanitized) ---");
        AppendIfExists(builder, AppPaths.LogPath);
        AppendIfExists(builder, AppPaths.LogPath + ".1");
        builder.AppendLine();
        builder.AppendLine("--- Installer log (sanitized, if present) ---");
        var installLog = Path.Combine(AppPaths.RootPath, "install.log");
        AppendIfExists(builder, installLog);
        File.WriteAllText(path, builder.ToString(), new UTF8Encoding(false));
        return path;
    }

    private static void AppendIfExists(StringBuilder builder, string path)
    {
        try
        {
            if (File.Exists(path))
                builder.AppendLine(LogSanitizer.Sanitize(File.ReadAllText(path), 20000));
        }
        catch (Exception error)
        {
            builder.AppendLine($"(log unavailable: {error.GetType().Name})");
        }
    }
}
