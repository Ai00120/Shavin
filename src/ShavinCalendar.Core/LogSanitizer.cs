using System.Text.RegularExpressions;

namespace ShavinCalendar.Core;

/// <summary>
/// Keeps operational diagnostics useful without writing user content or full
/// profile paths into logs.  Event/note text is never passed to the logger in
/// the first place; this is a second line of defence.
/// </summary>
public static partial class LogSanitizer
{
    [GeneratedRegex(@"([A-Za-z]:\\Users\\)[^\\\s]+", RegexOptions.IgnoreCase)]
    private static partial Regex WindowsProfileRegex();

    [GeneratedRegex(@"/home/[^/\s]+", RegexOptions.IgnoreCase)]
    private static partial Regex UnixProfileRegex();

    public static string Sanitize(string? message, int maxLength = 800)
    {
        if (string.IsNullOrEmpty(message)) return string.Empty;
        var singleLine = message.Replace("\r", " ").Replace("\n", " ");
        singleLine = WindowsProfileRegex().Replace(singleLine, "$1<user>");
        singleLine = UnixProfileRegex().Replace(singleLine, "/home/<user>");
        return singleLine.Length <= maxLength ? singleLine : singleLine[..maxLength] + "…";
    }
}
