using System;
using ShavinCalendar.Core;

namespace ShavinCalendar;

/// <summary>Host logger; user content is never passed here.</summary>
internal static class AppLog
{
    private static LogWriter? _writer;

    public static string RootPath => AppPaths.RootPath;
    public static string LogPath => _writer?.Path ?? AppPaths.LogPath;

    public static void Initialize()
    {
        try
        {
            AppPaths.EnsureRoot();
            _writer = new LogWriter();
            Info($"Application boot. Version={typeof(App).Assembly.GetName().Version}; OS={Environment.OSVersion}; Process={Environment.ProcessId}");
        }
        catch
        {
            // Logging must never prevent startup.
        }
    }

    public static void Info(string message) => _writer?.Info(message);
    public static void Warning(string message) => _writer?.Warn(message);
    public static void Error(string area, string message) => _writer?.Error(area, message);
    public static void Exception(string area, Exception exception) => _writer?.Exception(area, exception);
}
