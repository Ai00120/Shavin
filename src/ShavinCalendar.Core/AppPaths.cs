namespace ShavinCalendar.Core;

/// <summary>Central, machine-independent path policy for user data and logs.</summary>
public static class AppPaths
{
    public const string ProductFolderName = "ShavinCalendar";
    public const string DataFileName = "ShavinCalendar.data.json";
    public const string LogFileName = "ShavinCalendar.log";
    public const long MaxDataBytes = 5 * 1024 * 1024;

    public static string RootPath =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), ProductFolderName);

    public static string DataPath => Path.Combine(RootPath, DataFileName);
    public static string BackupPath => DataPath + ".bak";
    public static string LogPath => Path.Combine(RootPath, LogFileName);
    public static string WebView2Folder => Path.Combine(RootPath, "WebView2");

    public static void EnsureRoot() => Directory.CreateDirectory(RootPath);

    public static string BackupName(DateTimeOffset timestamp) =>
        $"{DataFileName}.{timestamp:yyyyMMdd-HHmmss}.bak";

    public static string QuarantineName(DateTimeOffset timestamp) =>
        $"{DataFileName}.corrupt-{timestamp:yyyyMMdd-HHmmss-fff}";
}
