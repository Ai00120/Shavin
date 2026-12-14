using System;
using System.IO;
using System.Text;

namespace ShavinCalendar;

internal static class AppLog
{
    private static readonly object Sync = new();
    private static string? _logPath;
    private const long MaxLogBytes = 2 * 1024 * 1024;

    public static string RootPath =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ShavinCalendar");

    public static void Initialize()
    {
        try
        {
            Directory.CreateDirectory(RootPath);
            _logPath = Path.Combine(RootPath, "ShavinCalendar.log");
            RotateIfNeeded();
            Info($"Application boot. Version={typeof(App).Assembly.GetName().Version}; OS={Environment.OSVersion}; Process={Environment.ProcessId}; BaseDirectory={AppContext.BaseDirectory}");
        }
        catch { /* Logging must never prevent startup. */ }
    }

    public static void Info(string message) => Write("INFO", message);
    public static void Warning(string message) => Write("WARN", message);
    public static void Error(string area, string message) => Write("ERROR", $"{area}: {message}");

    public static void Exception(string area, Exception exception)
    {
        // Do not log event/note values or imported calendar content.
        Write("ERROR", $"{area}: {exception.GetType().FullName}: {exception.Message}{Environment.NewLine}{exception.StackTrace}");
    }

    private static void Write(string level, string message)
    {
        try
        {
            lock (Sync)
            {
                _logPath ??= Path.Combine(RootPath, "ShavinCalendar.log");
                Directory.CreateDirectory(RootPath);
                RotateIfNeeded();
                var line = $"[{DateTimeOffset.Now:O}] [{level}] {message}{Environment.NewLine}";
                File.AppendAllText(_logPath, line, new UTF8Encoding(false));
            }
        }
        catch { /* A logging failure must not crash the calendar. */ }
    }

    private static void RotateIfNeeded()
    {
        if (_logPath is null || !File.Exists(_logPath)) return;
        var info = new FileInfo(_logPath);
        if (info.Length < MaxLogBytes) return;
        var previous = _logPath + ".1";
        try { if (File.Exists(previous)) File.Delete(previous); } catch { }
        try { File.Move(_logPath, previous); } catch { }
    }
}
