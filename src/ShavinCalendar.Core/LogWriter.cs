using System.Text;

namespace ShavinCalendar.Core;

/// <summary>Small rotating log writer used by the native host.</summary>
public sealed class LogWriter
{
    private readonly object _sync = new();
    private readonly string _path;
    private const long MaxBytes = 2 * 1024 * 1024;

    public LogWriter(string? path = null)
    {
        _path = path ?? AppPaths.LogPath;
        AppPaths.EnsureRoot();
    }

    public string Path => _path;

    public void Info(string message) => Write("INFO", message);
    public void Warn(string message) => Write("WARN", message);
    public void Error(string area, string message) => Write("ERROR", $"{area}: {message}");

    public void Exception(string area, Exception exception) =>
        Write("ERROR", $"{area}: {exception.GetType().FullName}: {LogSanitizer.Sanitize(exception.Message)}");

    private void Write(string level, string message)
    {
        try
        {
            lock (_sync)
            {
                Directory.CreateDirectory(System.IO.Path.GetDirectoryName(_path)!);
                Rotate();
                var line = $"[{DateTimeOffset.Now:O}] [{level}] {LogSanitizer.Sanitize(message)}{Environment.NewLine}";
                File.AppendAllText(_path, line, new UTF8Encoding(false));
            }
        }
        catch
        {
            // Logging must never take the application down.
        }
    }

    private void Rotate()
    {
        if (!File.Exists(_path)) return;
        var info = new FileInfo(_path);
        if (info.Length < MaxBytes) return;
        var previous = _path + ".1";
        try { if (File.Exists(previous)) File.Delete(previous); } catch { }
        try { File.Move(_path, previous); } catch { }
    }
}
