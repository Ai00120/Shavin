using Microsoft.Web.WebView2.Core;
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Forms;
using System.Windows.Media;
using System.Windows.Threading;
using System.Runtime.InteropServices;
using Application = System.Windows.Application;
using MessageBox = System.Windows.MessageBox;
using Forms = System.Windows.Forms;

namespace ShavinCalendar;

public partial class MainWindow : Window
{
    [DllImport("gdi32.dll", SetLastError = true)]
    private static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int widthEllipse, int heightEllipse);
    [DllImport("gdi32.dll", SetLastError = true)]
    private static extern int CombineRgn(IntPtr dest, IntPtr src1, IntPtr src2, int mode);
    [DllImport("gdi32.dll", SetLastError = true)]
    private static extern bool DeleteObject(IntPtr hObject);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool redraw);

    private const int RGN_OR = 2;
    private const int MaxDataBytes = 5 * 1024 * 1024;
    private readonly string _root = AppLog.RootPath;
    private readonly string _dataPath;
    private readonly TaskCompletionSource<bool> _bootReady =
        new(TaskCreationOptions.RunContinuationsAsynchronously);

    private NotifyIcon? _tray;
    private bool _ready;
    private bool _closing;
    private bool _navigationCompleted;
    private bool _webAppReady;
    private bool _overlayOpen;
    private bool _primaryDataInvalid;
    private bool _loadedFromBackup;

    public MainWindow()
    {
        _dataPath = Path.Combine(_root, "ShavinCalendar.data.json");
        Directory.CreateDirectory(_root);

        InitializeComponent();

        Loaded += OnLoaded;
        Deactivated += OnDeactivated;
        SourceInitialized += (_, _) => PlaceDock();
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            AppLog.Info("WebView2 initialization started.");
            var userDataFolder = Path.Combine(_root, "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(null, userDataFolder);

            Browser.DefaultBackgroundColor = System.Drawing.Color.Transparent;
            await Browser.EnsureCoreWebView2Async(environment);

            var core = Browser.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreDefaultScriptDialogsEnabled = false;

            core.NavigationStarting += OnNavigationStarting;
            core.NavigationCompleted += OnNavigationCompleted;
            core.WebMessageReceived += OnWebMessage;
            core.NewWindowRequested += (_, args) => args.Handled = true;
            core.DownloadStarting += (_, args) => args.Cancel = true;
            core.PermissionRequested += (_, args) =>
            {
                args.State = CoreWebView2PermissionState.Deny;
                args.Handled = true;
            };

            var webDirectory = Path.Combine(AppContext.BaseDirectory, "Web");
            if (!Directory.Exists(webDirectory))
                throw new DirectoryNotFoundException($"Web UI directory was not found: {webDirectory}");

            core.SetVirtualHostNameToFolderMapping(
                "shavin.local", webDirectory, CoreWebView2HostResourceAccessKind.DenyCors);

            Browser.Source = new Uri("https://shavin.local/index.html");

            var completed = await Task.WhenAny(_bootReady.Task, Task.Delay(TimeSpan.FromSeconds(25)));
            if (completed != _bootReady.Task)
                throw new TimeoutException("WebView2 did not complete navigation and JavaScript Ready handshake within 25 seconds.");
            await _bootReady.Task;

            _ready = true;
            SetupTray();
            await SendData();
            Browser.Visibility = Visibility.Visible;
            LoadingPanel.Visibility = Visibility.Collapsed;
            SetMode("dock");
            AppLog.Info("Application reached Ready state. WebView2 navigation and JavaScript handshake succeeded.");
        }
        catch (Exception ex)
        {
            AppLog.Exception("WebView2Startup", ex);
            MessageBox.Show(
                "تقویم شاوین نتوانست رابط کاربری را آماده کند.\n\n" +
                "اطمینان حاصل کنید Microsoft Edge WebView2 Runtime نصب است. " +
                "برای بررسی جزئیات، فایل ShavinCalendar.log را باز کنید.\n\n" +
                ex.Message,
                "Shavin Calendar", MessageBoxButton.OK, MessageBoxImage.Error);
            Application.Current.Shutdown(-1);
        }
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (!IsTrustedLocalUri(e.Uri))
        {
            AppLog.Warning($"Blocked WebView2 navigation outside the local application origin. Scheme/host rejected.");
            e.Cancel = true;
        }
    }

    private void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (!e.IsSuccess)
        {
            _bootReady.TrySetException(new InvalidOperationException(
                $"WebView2 navigation failed: {e.WebErrorStatus}."));
            return;
        }

        _navigationCompleted = true;
        TryCompleteBootHandshake();
    }

    private void TryCompleteBootHandshake()
    {
        if (_navigationCompleted && _webAppReady)
            _bootReady.TrySetResult(true);
    }

    private static bool IsTrustedLocalUri(string? source)
    {
        return Uri.TryCreate(source, UriKind.Absolute, out var uri)
            && string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
            && string.Equals(uri.Host, "shavin.local", StringComparison.OrdinalIgnoreCase)
            && uri.Port == 443;
    }

    private async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            if (!IsTrustedLocalUri(e.Source))
            {
                AppLog.Warning("Rejected WebView2 message from an unexpected origin.");
                return;
            }

            var messageJson = e.WebMessageAsJson;
            if (string.IsNullOrEmpty(messageJson) || Encoding.UTF8.GetByteCount(messageJson) > MaxDataBytes)
            {
                AppLog.Warning("Rejected WebView2 message because it was empty or exceeded the size limit.");
                return;
            }

            using var document = JsonDocument.Parse(messageJson);
            var message = document.RootElement;
            if (message.ValueKind != JsonValueKind.Object)
                throw new InvalidDataException("Web message must be a JSON object.");

            if (!message.TryGetProperty("protocol", out var protocol) ||
                protocol.ValueKind != JsonValueKind.Number || protocol.GetInt32() != 1)
            {
                AppLog.Warning("Rejected WebView2 message with an unsupported bridge protocol.");
                return;
            }

            if (!message.TryGetProperty("action", out var actionElement) ||
                actionElement.ValueKind != JsonValueKind.String)
                throw new InvalidDataException("Web message action is missing.");

            var action = actionElement.GetString();
            if (string.IsNullOrWhiteSpace(action) || action.Length > 32)
                throw new InvalidDataException("Web message action is invalid.");
            switch (action)
            {
                case "ready":
                    _webAppReady = true;
                    TryCompleteBootHandshake();
                    break;

                case "save":
                    if (!_ready) return;
                    if (message.TryGetProperty("data", out var data)) await SaveData(data);
                    break;

                case "mode":
                    if (!_ready) return;
                    if (message.TryGetProperty("mode", out var modeElement) &&
                        modeElement.ValueKind == JsonValueKind.String)
                    {
                        var mode = modeElement.GetString();
                        if (mode is "dock" or "popup" or "full") SetMode(mode);
                        else AppLog.Warning("Rejected invalid window mode request.");
                    }
                    break;

                case "uiState":
                    if (message.TryGetProperty("overlayOpen", out var overlay) &&
                        (overlay.ValueKind == JsonValueKind.True || overlay.ValueKind == JsonValueKind.False))
                        _overlayOpen = overlay.GetBoolean();
                    break;

                case "drag":
                    if (_ready && Height > 100 && !ShowInTaskbar)
                    {
                        try { DragMove(); }
                        catch (InvalidOperationException) { }
                    }
                    break;

                case "close":
                    if (_ready) SetMode("dock");
                    break;

                case "exit":
                    ExitApp();
                    break;

                default:
                    AppLog.Warning($"Ignored unknown WebView2 bridge action: {action}");
                    break;
            }
        }
        catch (Exception ex)
        {
            AppLog.Exception("WebView2Message", ex);
        }
    }

    private void SetupTray()
    {
        if (_tray is not null) return;

        var iconPath = Path.Combine(AppContext.BaseDirectory, "Web", "app.ico");
        _tray = new NotifyIcon
        {
            Text = "Shavin Calendar",
            Icon = File.Exists(iconPath) ? new System.Drawing.Icon(iconPath) : System.Drawing.SystemIcons.Application,
            Visible = true
        };

        var menu = new ContextMenuStrip();
        menu.Items.Add("باز کردن تقویم", null, (_, _) => SetMode("full"));
        menu.Items.Add("نمایش پنل کوچک", null, (_, _) => SetMode("popup"));
        menu.Items.Add("خروج", null, (_, _) => ExitApp());
        _tray.ContextMenuStrip = menu;
        _tray.DoubleClick += (_, _) => SetMode("full");
    }

    private async Task SendData()
    {
        object data = new
        {
            version = 2,
            prefs = new { theme = "dark", fa_digits = true },
            notes = new Dictionary<string, string>(),
            events = new Dictionary<string, object[]>()
        };

        if (File.Exists(_dataPath))
        {
            try
            {
                var info = new FileInfo(_dataPath);
                if (info.Length > MaxDataBytes)
                    throw new InvalidDataException("Calendar data file exceeds the 5 MB safety limit.");

                var contents = await File.ReadAllTextAsync(_dataPath);
                using var document = JsonDocument.Parse(contents);
                ValidateDataShape(document.RootElement);
                data = document.RootElement.Clone();
            }
            catch (Exception primaryError)
            {
                AppLog.Exception("LoadPrimaryData", primaryError);
                _primaryDataInvalid = true;
                var backupPath = _dataPath + ".bak";
                if (File.Exists(backupPath))
                {
                    try
                    {
                        var info = new FileInfo(backupPath);
                        if (info.Length > MaxDataBytes)
                            throw new InvalidDataException("Calendar backup exceeds the 5 MB safety limit.");

                        var backupContents = await File.ReadAllTextAsync(backupPath);
                        using var backupDocument = JsonDocument.Parse(backupContents);
                        ValidateDataShape(backupDocument.RootElement);
                        data = backupDocument.RootElement.Clone();
                        _loadedFromBackup = true;
                        AppLog.Warning("Calendar data was recovered from the backup. The primary file was left untouched.");
                    }
                    catch (Exception backupError)
                    {
                        AppLog.Exception("LoadBackupData", backupError);
                    }
                }
            }
        }
        else
        {
            var backupPath = _dataPath + ".bak";
            if (File.Exists(backupPath))
            {
                try
                {
                    var backupInfo = new FileInfo(backupPath);
                    if (backupInfo.Length > MaxDataBytes)
                        throw new InvalidDataException("Calendar backup exceeds the 5 MB safety limit.");

                    var backupContents = await File.ReadAllTextAsync(backupPath);
                    using var backupDocument = JsonDocument.Parse(backupContents);
                    ValidateDataShape(backupDocument.RootElement);
                    data = backupDocument.RootElement.Clone();
                    _loadedFromBackup = true;
                    AppLog.Warning("Primary calendar data file is missing; the backup was loaded. The backup remains untouched.");
                }
                catch (Exception backupError)
                {
                    AppLog.Exception("LoadOrphanedBackup", backupError);
                }
            }
        }

        var serialized = JsonSerializer.Serialize(data);
        var safeStringLiteral = JsonSerializer.Serialize(serialized);
        await Browser.CoreWebView2.ExecuteScriptAsync(
            $"window.receiveData && window.receiveData({safeStringLiteral});");
    }

    private static void ValidateDataShape(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar data root must be a JSON object.");

        if (!data.TryGetProperty("notes", out var notes) || notes.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar data notes must be an object.");

        if (!data.TryGetProperty("events", out var events) || events.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar data events must be an object.");

        if (data.TryGetProperty("prefs", out var prefs) && prefs.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar preferences must be an object.");
    }

    private async Task SaveData(JsonElement data)
    {
        string? temporaryPath = null;
        try
        {
            ValidateDataShape(data);

            var json = JsonSerializer.Serialize(data, new JsonSerializerOptions { WriteIndented = true });
            if (Encoding.UTF8.GetByteCount(json) > MaxDataBytes)
                throw new InvalidDataException("Calendar data exceeds the 5 MB safety limit.");

            temporaryPath = _dataPath + ".tmp";
            await File.WriteAllTextAsync(temporaryPath, json, new UTF8Encoding(false));

            var backupPath = _dataPath + ".bak";
            if (File.Exists(_dataPath) && _loadedFromBackup && _primaryDataInvalid)
            {
                // Keep both recovery sources: preserve the valid .bak and quarantine
                // the unreadable primary before writing data restored from the backup.
                var quarantine = _dataPath + ".corrupt-" + DateTimeOffset.Now.ToString("yyyyMMdd-HHmmss-fff");
                File.Move(_dataPath, quarantine, overwrite: false);
                File.Move(temporaryPath, _dataPath);
                temporaryPath = null;
                _loadedFromBackup = false;
                _primaryDataInvalid = false;
                AppLog.Warning("An unreadable primary data file was quarantined; recovered data was saved and the valid backup was preserved.");
            }
            else if (File.Exists(_dataPath) && _loadedFromBackup)
            {
                // Preserve a known-good .bak if a recovery copy is being used.
                File.Move(temporaryPath, _dataPath, overwrite: true);
                temporaryPath = null;
                _loadedFromBackup = false;
                _primaryDataInvalid = false;
            }
            else if (File.Exists(_dataPath) && _primaryDataInvalid)
            {
                // Quarantine an unreadable primary instead of overwriting it.
                var quarantine = _dataPath + ".corrupt-" + DateTimeOffset.Now.ToString("yyyyMMdd-HHmmss-fff");
                File.Move(_dataPath, quarantine, overwrite: false);
                File.Move(temporaryPath, _dataPath);
                temporaryPath = null;
                _primaryDataInvalid = false;
                AppLog.Warning("An unreadable primary data file was quarantined before saving recovered/default data.");
            }
            else if (File.Exists(_dataPath))
            {
                try
                {
                    File.Replace(temporaryPath, _dataPath, backupPath, ignoreMetadataErrors: true);
                    temporaryPath = null;
                }
                catch (PlatformNotSupportedException)
                {
                    File.Copy(_dataPath, backupPath, overwrite: true);
                    File.Move(temporaryPath, _dataPath, overwrite: true);
                    temporaryPath = null;
                }
                catch (IOException)
                {
                    // Fallback is deliberately backup-first. If replacement still fails,
                    // the original file remains available and the UI receives save=false.
                    File.Copy(_dataPath, backupPath, overwrite: true);
                    File.Move(temporaryPath, _dataPath, overwrite: true);
                    temporaryPath = null;
                }
            }
            else
            {
                File.Move(temporaryPath, _dataPath);
                temporaryPath = null;
            }

            await Browser.CoreWebView2.ExecuteScriptAsync("window.saveConfirmed && window.saveConfirmed(true);");
        }
        catch (Exception ex)
        {
            AppLog.Exception("SaveCalendarData", ex);
            if (temporaryPath is not null)
            {
                try { if (File.Exists(temporaryPath)) File.Delete(temporaryPath); } catch { }
            }
            await Browser.CoreWebView2.ExecuteScriptAsync("window.saveConfirmed && window.saveConfirmed(false);");
        }
    }

    private void SetMode(string mode)
    {
        if (!_ready || !IsLoaded) return;
        if (mode is not ("dock" or "popup" or "full")) return;

        if (mode == "dock")
        {
            MinWidth = MinHeight = 0;
            Width = Height = 72;
            WindowState = WindowState.Normal;
            ShowInTaskbar = false;
            Topmost = true;
            PlaceDock();
        }
        else if (mode == "popup")
        {
            var workArea = SystemParameters.WorkArea;
            MinWidth = MinHeight = 0;
            Width = Math.Max(280, Math.Min(410, workArea.Width - 16));
            Height = Math.Max(360, Math.Min(650, workArea.Height - 16));
            WindowState = WindowState.Normal;
            ShowInTaskbar = false;
            Topmost = true;
            PlaceDock();
        }
        else
        {
            var area = SystemParameters.WorkArea;
            Width = Math.Max(340, Math.Min(1180, area.Width - 32));
            Height = Math.Max(420, Math.Min(820, area.Height - 32));
            MinWidth = Math.Min(760, Width);
            MinHeight = Math.Min(560, Height);
            WindowState = WindowState.Normal;
            ShowInTaskbar = true;
            Topmost = false;
            Left = area.Left + (area.Width - Width) / 2;
            Top = area.Top + (area.Height - Height) / 2;
        }

        Activate();
        var modeLiteral = JsonSerializer.Serialize(mode);
        _ = Browser.CoreWebView2.ExecuteScriptAsync(
            $"window.hostModeChanged && window.hostModeChanged({modeLiteral});");
        Dispatcher.BeginInvoke(new Action(() => ApplyWindowRegion(mode)), DispatcherPriority.Loaded);
    }

    private void PlaceDock()
    {
        var area = SystemParameters.WorkArea;
        Left = Math.Max(area.Left, area.Right - Width - 18);
        Top = Math.Max(area.Top, area.Bottom - Height - 28);
    }

    private void ApplyWindowRegion(string mode)
    {
        try
        {
            var handle = new System.Windows.Interop.WindowInteropHelper(this).Handle;
            if (handle == IntPtr.Zero) return;

            if (mode == "full")
            {
                SetWindowRgn(handle, IntPtr.Zero, true);
                return;
            }

            var scale = VisualTreeHelper.GetDpi(this).DpiScaleX;
            IntPtr region;

            if (mode == "dock")
            {
                region = CreateRoundRectRgn(
                    (int)(7 * scale), (int)(7 * scale),
                    (int)(65 * scale), (int)(65 * scale),
                    (int)(24 * scale), (int)(24 * scale));
            }
            else
            {
                var panel = CreateRoundRectRgn(
                    (int)(5 * scale), (int)(5 * scale),
                    (int)((Width - 5) * scale), (int)((Height - 70) * scale),
                    (int)(24 * scale), (int)(24 * scale));
                var orb = CreateRoundRectRgn(
                    (int)((Width - 67) * scale), (int)((Height - 65) * scale),
                    (int)((Width - 9) * scale), (int)((Height - 7) * scale),
                    (int)(20 * scale), (int)(20 * scale));
                CombineRgn(panel, panel, orb, RGN_OR);
                DeleteObject(orb);
                region = panel;
            }

            if (SetWindowRgn(handle, region, true) == 0) DeleteObject(region);
        }
        catch (Exception ex)
        {
            AppLog.Exception("ApplyWindowRegion", ex);
        }
    }

    private void OnDeactivated(object? sender, EventArgs e)
    {
        if (!_ready || _overlayOpen || ShowInTaskbar || Height <= 100) return;

        Dispatcher.BeginInvoke(new Action(async () =>
        {
            await Task.Delay(160);
            if (!_overlayOpen && !IsActive && _ready && !ShowInTaskbar && Height > 100)
                SetMode("dock");
        }), DispatcherPriority.Background);
    }

    public void ActivateFromExternalLaunch()
    {
        if (!_ready) return;
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        SetMode("popup");
        Activate();
    }

    private void ExitApp()
    {
        _closing = true;
        if (_tray is not null)
        {
            _tray.Visible = false;
            _tray.Dispose();
            _tray = null;
        }
        Close();
    }

    protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
    {
        if (!_closing && _tray is not null)
        {
            e.Cancel = true;
            SetMode("dock");
            return;
        }

        base.OnClosing(e);
    }

    protected override void OnClosed(EventArgs e)
    {
        if (_tray is not null)
        {
            _tray.Visible = false;
            _tray.Dispose();
            _tray = null;
        }
        base.OnClosed(e);
    }
}
