using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;
using ShavinCalendar.Core;
using Forms = System.Windows.Forms;
using MessageBox = System.Windows.MessageBox;

namespace ShavinCalendar;

public partial class MainWindow : Window
{
    private const string WebHost = "shavin.local";
    private const string WebAppUrl = "https://shavin.local/index.html";
    // Native dock sizes in DIPs. style.css keeps --dock-orb 8px smaller for
    // each scale; tests-js/dock-readability.test.js compares both declarations.
    private const int DockSizeSmall = 76;
    private const int DockSizeMedium = 88;
    private const int DockSizeLarge = 100;
    private const int PopupWidth = 400;
    private const int PopupHeight = 650;
    private const int FullWidth = 1100;
    private const int FullHeight = 780;

    private readonly DataFileStore _store = new();
    private Forms.NotifyIcon? _trayIcon;
    private Forms.ContextMenuStrip? _trayMenu;
    private string _mode = "dock";
    private bool _webReady;
    private bool _uiReady;
    private bool _initialDataSent;
    private bool _initialDataDelivered;
    private string? _deliveredHandshakeId;
    private bool _overlayOpen;
    private bool _dialogOpen;
    // A pinned popup survives deactivation; the UI owns the pin (temporary or
    // persisted) and reports it through the uiState bridge message.
    private bool _popupPinned;
    private bool _reallyExit;
    private bool _shutdownInProgress;
    private TaskCompletionSource<bool>? _shutdownCompletion;
    private bool _effectsApplied;
    private bool _themeDark = true;
    private DateTimeOffset _lastSaveAt = DateTimeOffset.MinValue;
    private string? _lastNotificationDate;
    private double _dockLeft = double.NaN;
    private double _dockTop = double.NaN;
    private bool _hasDockPosition;
    private bool _settingMode;
    private DispatcherTimer? _dockSaveTimer;
    private int _dockSize = DockSizeMedium;
    // Persisted by the UI (preferences.dockSnapDistance) and sent on load and on
    // every settings change; 0 disables edge snapping.
    private int _dockSnapDistance = DockSnap.DefaultDistance;

    public MainWindow()
    {
        InitializeComponent();
        ShowActivated = false;
        Width = _dockSize;
        Height = _dockSize;
        LoadDockPosition();
        var initialArea = SystemParameters.WorkArea;
        if (!_hasDockPosition)
        {
            _dockLeft = initialArea.Right - _dockSize - 16;
            _dockTop = initialArea.Bottom - _dockSize - 16;
        }
        Left = _hasDockPosition ? _dockLeft : Clamp(_dockLeft, initialArea.Left + 8, initialArea.Right - _dockSize - 8);
        Top = _hasDockPosition ? _dockTop : Clamp(_dockTop, initialArea.Top + 8, initialArea.Bottom - _dockSize - 8);
        _dockSaveTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(400) };
        _dockSaveTimer.Tick += (_, _) => { _dockSaveTimer!.Stop(); SaveDockPosition(); };
        LocationChanged += OnLocationChanged;
        Loaded += OnLoaded;
        Deactivated += OnDeactivated;
        Closing += OnClosing;
        Closed += OnClosed;
        SourceInitialized += OnSourceInitialized;
        SizeChanged += OnSizeChanged;
        DpiChanged += (_, _) => ApplyWindowRegion();
    }

    public void ActivateFromExternalLaunch()
    {
        if (!IsVisible || _mode == "dock")
        {
            SetMode("popup", force: true);
            return;
        }
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Activate();
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        ApplyWindowRegion();
        SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;
    }

    private void OnDisplaySettingsChanged(object? sender, EventArgs e)
    {
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (!IsLoaded) return;
            SetMode(_mode, force: true);
            ClampDockPosition();
        }), DispatcherPriority.Normal);
    }

    private void OnLocationChanged(object? sender, EventArgs e)
    {
        if (_settingMode || _mode != "dock" || !IsLoaded) return;
        _dockLeft = Left;
        _dockTop = Top;
        _hasDockPosition = true;
        _dockSaveTimer?.Stop();
        _dockSaveTimer?.Start();
    }

    private void LoadDockPosition()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\ShavinCalendar", writable: false);
            if (key?.GetValue("DockLeft") is string left && key.GetValue("DockTop") is string top &&
                DockPosition.TryParse(left, top, out var l, out var t))
            {
                _dockLeft = l;
                _dockTop = t;
                _hasDockPosition = true;
            }
        }
        catch (Exception error)
        {
            AppLog.Exception("LoadDockPosition", error);
        }
    }

    private void SaveDockPosition()
    {
        if (!_hasDockPosition) return;
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\ShavinCalendar", writable: true);
            if (key is null) return;
            key.SetValue("DockLeft", DockPosition.Format(_dockLeft), RegistryValueKind.String);
            key.SetValue("DockTop", DockPosition.Format(_dockTop), RegistryValueKind.String);
        }
        catch (Exception error)
        {
            AppLog.Exception("SaveDockPosition", error);
        }
    }

    private void ClampDockPosition()
    {
        if (!_hasDockPosition) return;
        var work = GetWorkArea();
        _dockLeft = Clamp(_dockLeft, work.Left + DockSnap.EdgeMargin, work.Right - _dockSize - DockSnap.EdgeMargin);
        _dockTop = Clamp(_dockTop, work.Top + DockSnap.EdgeMargin, work.Bottom - _dockSize - DockSnap.EdgeMargin);
        if (_mode == "dock")
        {
            _settingMode = true;
            try { Left = _dockLeft; Top = _dockTop; }
            finally { _settingMode = false; }
        }
        SaveDockPosition();
    }

    // A drag ends when DragMove() returns (it blocks until the button is
    // released). Snap only then, so the window does not stick to an edge while
    // the pointer is still moving, and persist the snapped position so the next
    // start restores exactly what the user sees.
    private void CompleteDockDrag()
    {
        if (_mode != "dock" || !IsLoaded) return;
        _dockLeft = Left;
        _dockTop = Top;
        _hasDockPosition = true;
        SnapDockPosition();
        _dockSaveTimer?.Stop();
        SaveDockPosition();
    }

    private void SnapDockPosition()
    {
        if (!_hasDockPosition) return;
        var work = GetWorkArea();
        var result = DockSnap.Snap(_dockLeft, _dockTop, _dockSize, _dockSize,
            work.Left, work.Top, work.Right, work.Bottom, _dockSnapDistance);
        _dockLeft = result.Left;
        _dockTop = result.Top;
        if (Math.Abs(Left - _dockLeft) > 0.5 || Math.Abs(Top - _dockTop) > 0.5)
        {
            _settingMode = true;
            try { Left = _dockLeft; Top = _dockTop; }
            finally { _settingMode = false; }
        }
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        if (_webReady) return;
        try
        {
            SetMode("dock", force: true);
            AppPaths.EnsureRoot();
            Directory.CreateDirectory(AppPaths.WebView2Folder);
            Directory.CreateDirectory(Path.Combine(AppPaths.RootPath, "Logs"));

            var runtimeVersion = CoreWebView2Environment.GetAvailableBrowserVersionString();
            if (string.IsNullOrWhiteSpace(runtimeVersion))
                throw new InvalidOperationException("Microsoft Edge WebView2 Runtime is not installed.");

            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: AppPaths.WebView2Folder);
            await WebView.EnsureCoreWebView2Async(environment);
            ConfigureWebView();
            WebView.CoreWebView2.Navigate(WebAppUrl);
            SetMode("dock", force: true);
            SetupTray();
            AppLog.Info($"WebView2 initialized. Runtime={runtimeVersion}; WebRoot={ResolveWebRoot()}");
        }
        catch (Exception error)
        {
            AppLog.Exception("WebViewInitialization", error);
            MessageBox.Show(
                "اجرای رابط کاربری به Microsoft Edge WebView2 Runtime نیاز دارد.\n" +
                "لطفاً بسته Runtime را از وب‌سایت رسمی مایکروسافت نصب کنید و برنامه را دوباره اجرا کنید.\n\n" +
                $"جزئیات فنی: {error.Message}",
                "Shavin Calendar", MessageBoxButton.OK, MessageBoxImage.Error);
            ShutdownApplication();
        }
    }

    private void ConfigureWebView()
    {
        var core = WebView.CoreWebView2;
        var settings = core.Settings;
        settings.IsStatusBarEnabled = false;
        settings.AreDevToolsEnabled = false;
        settings.AreDefaultContextMenusEnabled = false;
        settings.AreDefaultScriptDialogsEnabled = false;
        settings.IsWebMessageEnabled = true;
        settings.IsZoomControlEnabled = false;
        settings.IsSwipeNavigationEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;
        settings.IsGeneralAutofillEnabled = false;
        settings.UserAgent = $"{settings.UserAgent} ShavinCalendar/4.0";

        WebView.DefaultBackgroundColor = System.Drawing.Color.Transparent;
        core.SetVirtualHostNameToFolderMapping(WebHost, ResolveWebRoot(), CoreWebView2HostResourceAccessKind.DenyCors);

        core.WebMessageReceived += OnWebMessageReceived;
        core.NavigationStarting += OnNavigationStarting;
        core.NavigationCompleted += OnNavigationCompleted;
        core.NewWindowRequested += (_, args) => args.Handled = true;
        core.PermissionRequested += (_, args) => args.State = CoreWebView2PermissionState.Deny;
        core.DownloadStarting += (_, args) => args.Cancel = true;
        core.ProcessFailed += (_, args) =>
        {
            AppLog.Error("WebViewProcessFailed", args.ProcessFailedKind.ToString());
            Dispatcher.BeginInvoke(new Action(() => SetMode("dock", force: true)));
        };
    }

    private static string ResolveWebRoot()
    {
        var candidates = new[]
        {
            Path.Combine(AppContext.BaseDirectory, "Web"),
            Path.Combine(Environment.CurrentDirectory, "Web")
        };
        foreach (var candidate in candidates)
        {
            if (File.Exists(Path.Combine(candidate, "index.html"))) return candidate;
        }
        throw new DirectoryNotFoundException("The bundled Web application folder was not found.");
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) ||
            !uri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) ||
            !uri.Host.Equals(WebHost, StringComparison.OrdinalIgnoreCase))
        {
            e.Cancel = true;
            AppLog.Warning($"Blocked navigation to an untrusted origin. Host={uri?.Host ?? "unknown"}");
            return;
        }
        // A reload creates a fresh document: the previous page's ready flag and
        // delivery state must not suppress the new handshake.
        _uiReady = false;
        _initialDataSent = false;
        _initialDataDelivered = false;
        _deliveredHandshakeId = null;
    }

    private async void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs e)
    {
        if (!e.IsSuccess)
        {
            AppLog.Error("WebViewNavigation", e.WebErrorStatus.ToString());
            return;
        }
        _webReady = true;
        await PushInitialDataAsync();
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string? requestId = null;
        try
        {
            if (!IsTrustedWebSource())
            {
                AppLog.Warning("Rejected a bridge message from an untrusted document origin.");
                return;
            }

            var message = BridgeMessageValidator.Validate(e.WebMessageAsJson);
            requestId = GetRequestId(message.Root);
            switch (message.Action)
            {
                case "ready":
                    _uiReady = true;
                    await PushInitialDataAsync(BridgeMessageValidator.ReadHandshakeId(message.Root));
                    break;
                case "save":
                    await HandleSaveAsync(message, requestId);
                    break;
                case "mode":
                    // Hover-open passes activate:false so the popup appears
                    // without stealing focus from the foreground window.
                    SetMode(GetString(message.Root, "mode") ?? "dock",
                        activate: GetBool(message.Root, "activate", true));
                    break;
                case "uiState":
                    // Both fields are optional so an older payload that only
                    // reports overlayOpen still works.
                    if (message.Root.TryGetProperty("overlayOpen", out var overlayOpen))
                        _overlayOpen = overlayOpen.ValueKind == JsonValueKind.True;
                    if (message.Root.TryGetProperty("popupPinned", out var popupPinned))
                        _popupPinned = popupPinned.ValueKind == JsonValueKind.True;
                    break;
                case "drag":
                    try { DragMove(); }
                    catch (InvalidOperationException) { }
                    finally { CompleteDockDrag(); }
                    break;
                case "close":
                    SetMode("dock");
                    break;
                case "exit":
                    ShutdownApplication();
                    break;
                case "shutdownComplete":
                    _shutdownCompletion?.TrySetResult(GetBool(message.Root, "ok"));
                    break;
                case "pickFile":
                    await HandlePickFileAsync(message, requestId);
                    break;
                case "saveFile":
                    await HandleSaveFileAsync(message, requestId);
                    break;
                case "backup":
                    await HandleBackupAsync(requestId);
                    break;
                case "listBackups":
                    await HandleListBackupsAsync(requestId);
                    break;
                case "restoreBackup":
                    await HandleRestoreAsync(message, requestId);
                    break;
                case "openDataFolder":
                    Process.Start(new ProcessStartInfo("explorer.exe", $"\"{AppPaths.RootPath}\"") { UseShellExecute = true });
                    await RespondAsync(requestId, new { ok = true });
                    break;
                case "diagnostics":
                    var diagnostics = DiagnosticsService.Export();
                    await RespondAsync(requestId, new { ok = true, path = diagnostics });
                    break;
                case "notify":
                    _lastNotificationDate = GetString(message.Root, "date");
                    ShowNotification(
                        GetString(message.Root, "title") ?? "Shavin Calendar",
                        GetString(message.Root, "body") ?? string.Empty);
                    await RespondAsync(requestId, new { ok = true });
                    break;
                case "setStartup":
                    var enabled = GetBool(message.Root, "enabled");
                    var startup = StartupRegistration.SetEnabled(enabled);
                    await RespondAsync(requestId, new { ok = startup.Ok, error = startup.Error });
                    break;
                case "startupState":
                    await RespondAsync(requestId, new { ok = true, enabled = StartupRegistration.IsEnabled() });
                    break;
                case "theme":
                    _themeDark = !string.Equals(GetString(message.Root, "theme"), "light", StringComparison.OrdinalIgnoreCase);
                    WindowEffects.Apply(this, _themeDark);
                    break;
                case "dockSize":
                    ApplyDockSize(GetString(message.Root, "size"));
                    break;
                case "dockSnap":
                    ApplyDockSnapDistance(GetInt(message.Root, "distance"));
                    break;
                case "dataPath":
                    await RespondAsync(requestId, new { ok = true, path = AppPaths.DataPath });
                    break;
                default:
                    await RespondAsync(requestId, new { ok = false, error = "unsupported-action" });
                    break;
            }
        }
        catch (Exception error)
        {
            AppLog.Exception("BridgeMessage", error);
            if (requestId is not null) await RespondAsync(requestId, new { ok = false, error = error.Message });
        }
    }

    private bool IsTrustedWebSource()
    {
        var source = WebView.CoreWebView2?.Source;
        if (!Uri.TryCreate(source, UriKind.Absolute, out var uri)) return false;
        return uri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) &&
               uri.Host.Equals(WebHost, StringComparison.OrdinalIgnoreCase);
    }

    private async Task PushInitialDataAsync(string? handshakeId = null)
    {
        if (!_webReady || !_uiReady) return;
        // A repeated ready with the same id is a duplicate; a new id is the UI
        // retrying, which must re-deliver the document.
        if (_initialDataSent && string.Equals(handshakeId, _deliveredHandshakeId, StringComparison.Ordinal)) return;
        _initialDataSent = true;
        _deliveredHandshakeId = handshakeId;
        try
        {
            var load = await _store.LoadAsync();
            string? quarantine = null;
            if (load.PrimaryInvalid)
                quarantine = await _store.QuarantinePrimaryAsync();

            object payload;
            if (load.Data.ValueKind == JsonValueKind.Undefined)
            {
                payload = new
                {
                    schemaVersion = 3,
                    preferences = new { uiLocale = "fa" },
                    notes = new Dictionary<string, string>(),
                    events = Array.Empty<object>(),
                    tasks = Array.Empty<object>()
                };
            }
            else
            {
                payload = load.Data;
            }

            var json = JsonSerializer.Serialize(payload);
            var handshakeLiteral = handshakeId is null ? "null" : JsonSerializer.Serialize(handshakeId);
            await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.receiveData({json}, {handshakeLiteral});");
            _initialDataDelivered = true;
            await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.hostModeChanged('{_mode}');");

            if (load.LoadedFromBackup || quarantine is not null)
            {
                var message = load.LoadedFromBackup
                    ? "داده اصلی قابل خواندن نبود؛ نسخه پشتیبان معتبر بارگذاری شد. فایل اصلی دست‌نخورده کنار گذاشته شد."
                    : load.Warning ?? "داده اصلی قابل خواندن نبود.";
                await SendHostEventAsync(new { type = "warning", message });
            }
            AppLog.Info($"Initial data delivered. LoadedFromBackup={load.LoadedFromBackup}; PrimaryInvalid={load.PrimaryInvalid}; Quarantined={quarantine is not null}; Handshake={handshakeId is not null}");
        }
        catch (Exception error)
        {
            _initialDataSent = false;
            _initialDataDelivered = false;
            AppLog.Exception("PushInitialData", error);
            await SendHandshakeErrorAsync(handshakeId);
        }
    }

    // The UI retries the handshake on this signal instead of waiting for its
    // own timeout. The payload is a stable code; no user content is sent.
    private async Task SendHandshakeErrorAsync(string? handshakeId)
    {
        try
        {
            var handshakeLiteral = handshakeId is null ? "null" : JsonSerializer.Serialize(handshakeId);
            await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.handshakeError({{ handshakeId: {handshakeLiteral}, error: 'initial-data-failed', retryable: true }});");
        }
        catch (Exception error)
        {
            AppLog.Exception("SendHandshakeError", error);
        }
    }

    private async Task HandleSaveAsync(BridgeMessage message, string? requestId)
    {
        if (!_initialDataDelivered)
        {
            // The UI cannot hold a real document yet, so persisting it would
            // replace the user's file with defaults.
            AppLog.Warning("Rejected a save before the initial-data handshake completed.");
            await ExecuteScriptAsync("window.ShavinHost && window.ShavinHost.saveConfirmed(false, 'handshake-not-ready');");
            await RespondAsync(requestId, new { ok = false, error = "handshake-not-ready" });
            return;
        }

        if (message.Data is null || message.Data.Value.ValueKind != JsonValueKind.Object)
        {
            await ExecuteScriptAsync("window.ShavinHost && window.ShavinHost.saveConfirmed(false, 'invalid-data');");
            await RespondAsync(requestId, new { ok = false, error = "invalid-data" });
            return;
        }

        var reason = GetString(message.Root, "reason") ?? "change";
        var migration = reason.Equals("migration", StringComparison.OrdinalIgnoreCase);
        var result = await _store.SaveAsync(message.Data.Value, migration);
        if (result.Ok)
        {
            _lastSaveAt = DateTimeOffset.Now;
            AppLog.Info($"Data saved. Reason={reason}; Migration={migration}");
        }
        else
        {
            AppLog.Error("DataSave", result.Error ?? "unknown");
        }

        var info = result.Ok ? "saved" : (result.Error ?? "save-failed");
        var escaped = JsonSerializer.Serialize(info);
        await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.saveConfirmed({(result.Ok ? "true" : "false")}, {escaped});");
        await RespondAsync(requestId, new { ok = result.Ok, error = result.Error });
    }

    // Only iCalendar files get the smaller documented cap; anything else is
    // treated as a JSON document so a misnamed backup can still be imported.
    private static bool IsIcsFile(string path) =>
        path.EndsWith(".ics", StringComparison.OrdinalIgnoreCase);

    private async Task HandlePickFileAsync(BridgeMessage message, string? requestId)
    {
        _dialogOpen = true;
        try
        {
            using var dialog = new Forms.OpenFileDialog
            {
                Title = "انتخاب فایل تقویم",
                CheckFileExists = true,
                Multiselect = false,
                Filter = "تقویم iCalendar (*.ics)|*.ics|پشتیبان JSON (*.json)|*.json|همه فایل‌ها (*.*)|*.*"
            };
            if (dialog.ShowDialog() != Forms.DialogResult.OK)
            {
                await RespondAsync(requestId, new { ok = false, cancelled = true });
                return;
            }

            var info = new FileInfo(dialog.FileName);
            var limit = IsIcsFile(dialog.FileName) ? AppPaths.MaxIcsImportBytes : AppPaths.MaxJsonImportBytes;
            if (info.Length > limit)
            {
                await RespondAsync(requestId, new { ok = false, error = "too-large", limit });
                return;
            }
            var content = await File.ReadAllTextAsync(dialog.FileName, Encoding.UTF8);
            await RespondAsync(requestId, new
            {
                ok = true,
                name = Path.GetFileName(dialog.FileName),
                content = content.TrimStart('\uFEFF')
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("PickFile", error);
            await RespondAsync(requestId, new { ok = false, error = error.Message });
        }
        finally
        {
            _dialogOpen = false;
        }
    }

    private async Task HandleSaveFileAsync(BridgeMessage message, string? requestId)
    {
        _dialogOpen = true;
        try
        {
            var name = GetString(message.Root, "name") ?? "ShavinCalendar.ics";
            var content = GetString(message.Root, "content") ?? string.Empty;
            if (Encoding.UTF8.GetByteCount(content) > AppPaths.MaxExportBytes)
            {
                await RespondAsync(requestId, new { ok = false, error = "too-large", limit = AppPaths.MaxExportBytes });
                return;
            }
            using var dialog = new Forms.SaveFileDialog
            {
                Title = "ذخیره خروجی",
                FileName = name,
                OverwritePrompt = true,
                AddExtension = true,
                Filter = name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)
                    ? "پشتیبان JSON (*.json)|*.json|همه فایل‌ها (*.*)|*.*"
                    : "تقویم iCalendar (*.ics)|*.ics|همه فایل‌ها (*.*)|*.*"
            };
            if (dialog.ShowDialog() != Forms.DialogResult.OK)
            {
                await RespondAsync(requestId, new { ok = false, cancelled = true });
                return;
            }
            await File.WriteAllTextAsync(dialog.FileName, content, new UTF8Encoding(false));
            await RespondAsync(requestId, new { ok = true, path = dialog.FileName });
        }
        catch (Exception error)
        {
            AppLog.Exception("SaveFile", error);
            await RespondAsync(requestId, new { ok = false, error = error.Message });
        }
        finally
        {
            _dialogOpen = false;
        }
    }

    private async Task HandleBackupAsync(string? requestId)
    {
        try
        {
            var path = await _store.CreateTimestampedBackupAsync();
            await RespondAsync(requestId, new { ok = path is not null, path, error = path is null ? "no-data" : null });
        }
        catch (Exception error)
        {
            AppLog.Exception("Backup", error);
            await RespondAsync(requestId, new { ok = false, error = error.Message });
        }
    }

    private async Task HandleListBackupsAsync(string? requestId)
    {
        try
        {
            var backups = _store.ListBackups().Select(item => new
            {
                name = item.Name,
                size = item.Size,
                modified = item.Modified
            }).ToArray();
            await RespondAsync(requestId, new { ok = true, backups });
        }
        catch (Exception error)
        {
            AppLog.Exception("ListBackups", error);
            await RespondAsync(requestId, new { ok = false, backups = Array.Empty<object>(), error = error.Message });
        }
    }

    private async Task HandleRestoreAsync(BridgeMessage message, string? requestId)
    {
        try
        {
            var name = GetString(message.Root, "name");
            if (string.IsNullOrWhiteSpace(name))
            {
                await RespondAsync(requestId, new { ok = false, error = "missing-name" });
                return;
            }
            var result = await _store.RestoreAsync(name);
            await RespondAsync(requestId, new
            {
                ok = result.Ok,
                data = result.Ok ? result.Data : (JsonElement?)null,
                safetyBackup = result.SafetyBackup,
                error = result.Error
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("RestoreBackup", error);
            await RespondAsync(requestId, new { ok = false, error = error.Message });
        }
    }

    private async Task RespondAsync(string? requestId, object payload)
    {
        if (requestId is null) return;
        var json = JsonSerializer.Serialize(payload);
        // Inject the request id without re-serializing the payload twice.
        var withId = json.Length > 2 ? json[..^1] + $",\"requestId\":{JsonSerializer.Serialize(requestId)}" + "}" : json;
        await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.hostEvent({withId});");
    }

    private async Task SendHostEventAsync(object payload)
    {
        var json = JsonSerializer.Serialize(payload);
        await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.hostEvent({json});");
    }

    private Task ExecuteScriptAsync(string script)
    {
        if (!_webReady || WebView.CoreWebView2 is null) return Task.CompletedTask;
        return WebView.CoreWebView2.ExecuteScriptAsync(script);
    }

    private static string? GetString(JsonElement root, string name) =>
        root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static bool GetBool(JsonElement root, string name, bool fallback = false) =>
        root.TryGetProperty(name, out var value) && value.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? value.GetBoolean()
            : fallback;

    private static int? GetInt(JsonElement root, string name) =>
        root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number)
            ? number
            : null;

    private static string? GetRequestId(JsonElement root) => GetString(root, "requestId");

    private void SetMode(string? mode, bool force = false, bool activate = true)
    {
        var next = mode is "dock" or "popup" or "full" ? mode : "dock";
        if (!force && _mode == next && IsVisible) return;
        _mode = next;
        if (next == "dock")
        {
            _overlayOpen = false;
            // A temporary pin ends with the popup session; the UI re-reports a
            // persisted pin when the popup opens again.
            _popupPinned = false;
        }

        var work = GetWorkArea();
        _settingMode = true;
        var previousTopmost = Topmost;
        Topmost = next != "full";
        ResizeMode = next == "full" ? ResizeMode.CanResize : ResizeMode.NoResize;
        MinWidth = next == "full" ? 900 : 0;
        MinHeight = next == "full" ? 600 : 0;
        WindowState = WindowState.Normal;

        switch (next)
        {
            case "popup":
                Width = Math.Min(PopupWidth, work.Width - 24);
                Height = Math.Min(PopupHeight, work.Height - 24);
                var dockLeft = _hasDockPosition ? _dockLeft : work.Right - _dockSize - 16;
                var dockTop = _hasDockPosition ? _dockTop : work.Bottom - _dockSize - 16;
                Left = Clamp(dockLeft + _dockSize - Width, work.Left + 8, work.Right - Width - 8);
                var above = dockTop - Height - 12;
                Top = Clamp(above >= work.Top + 8 ? above : dockTop + _dockSize + 12,
                    work.Top + 8, work.Bottom - Height - 8);
                break;
            case "full":
                Width = Math.Min(FullWidth, Math.Max(900, work.Width - 40));
                Height = Math.Min(FullHeight, Math.Max(600, work.Height - 40));
                Left = work.Left + (work.Width - Width) / 2;
                Top = work.Top + (work.Height - Height) / 2;
                break;
            default:
                Width = _dockSize;
                Height = _dockSize;
                if (!_hasDockPosition)
                {
                    _dockLeft = work.Right - _dockSize - 16;
                    _dockTop = work.Bottom - _dockSize - 16;
                }
                Left = Clamp(_dockLeft, work.Left + 8, work.Right - _dockSize - 8);
                Top = Clamp(_dockTop, work.Top + 8, work.Bottom - _dockSize - 8);
                break;
        }
        _settingMode = false;

        // Hover-open must not activate: the window is already visible as the
        // dock, so skipping Activate() is enough to keep the foreground
        // application's keyboard focus (R-08).
        ShowActivated = next != "dock" && activate;
        if (!IsVisible) Show();
        if (next == "full")
        {
            Topmost = false;
            if (activate) Activate();
        }
        else if (next == "popup")
        {
            if (activate) Activate();
        }
        else if (previousTopmost)
        {
            Topmost = true;
        }

        ApplyWindowRegion();
        if (!_effectsApplied)
        {
            _effectsApplied = true;
            WindowEffects.Apply(this, _themeDark);
        }

        AnimateIn(next);
        _ = ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.hostModeChanged('{next}');");
        AppLog.Info($"Mode changed. Mode={next}; Size={Width}x{Height}; Activated={activate}");
    }

    private static double Clamp(double value, double min, double max) =>
        max < min ? min : Math.Min(Math.Max(value, min), max);

    // The UI owns the persisted dock scale; the host only applies the matching
    // window size. An unknown value falls back to the medium default.
    private void ApplyDockSize(string? size)
    {
        var next = size switch
        {
            "small" => DockSizeSmall,
            "large" => DockSizeLarge,
            _ => DockSizeMedium
        };
        if (next == _dockSize) return;
        _dockSize = next;
        if (_mode != "dock" || !IsLoaded) return;
        Width = _dockSize;
        Height = _dockSize;
        UpdateLayout();
        if (_hasDockPosition)
        {
            ClampDockPosition();
        }
        else
        {
            var work = GetWorkArea();
            Left = Clamp(Left, work.Left + 8, work.Right - _dockSize - 8);
            Top = Clamp(Top, work.Top + 8, work.Bottom - _dockSize - 8);
        }
        ApplyWindowRegion();
        AppLog.Info($"Dock size changed. Size={_dockSize}");
    }

    // The UI owns the persisted snap distance; the host only applies and bounds
    // it. An unchanged value is a no-op so the frequent preference refresh does
    // not write the same setting repeatedly.
    private void ApplyDockSnapDistance(int? distance)
    {
        if (distance is null) return;
        var next = DockSnap.ClampDistance(distance.Value);
        if (next == _dockSnapDistance) return;
        _dockSnapDistance = next;
        AppLog.Info($"Dock snap distance changed. Distance={_dockSnapDistance}");
    }

    private void AnimateIn(string mode)
    {
        if (mode == "dock")
        {
            BeginAnimation(OpacityProperty, null);
            Opacity = 1;
            return;
        }
        BeginAnimation(OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(130))
        {
            EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut }
        });
    }

    private Rect GetWorkArea()
    {
        try
        {
            var handle = new WindowInteropHelper(this).Handle;
            var screen = handle != IntPtr.Zero ? Forms.Screen.FromHandle(handle) : Forms.Screen.PrimaryScreen;
            screen ??= Forms.Screen.PrimaryScreen;
            if (screen is null) return SystemParameters.WorkArea;
            var area = screen.WorkingArea;
            var dpi = VisualTreeHelper.GetDpi(this);
            return new Rect(
                area.Left / dpi.DpiScaleX,
                area.Top / dpi.DpiScaleY,
                area.Width / dpi.DpiScaleX,
                area.Height / dpi.DpiScaleY);
        }
        catch
        {
            return SystemParameters.WorkArea;
        }
    }

    private void ApplyWindowRegion()
    {
        if (!IsLoaded || WindowState == WindowState.Maximized) return;
        try
        {
            var dpi = VisualTreeHelper.GetDpi(this);
            var logicalWidth = ActualWidth > 0 ? ActualWidth : Width;
            var logicalHeight = ActualHeight > 0 ? ActualHeight : Height;
            var width = (int)Math.Max(1, Math.Round(logicalWidth * dpi.DpiScaleX));
            var height = (int)Math.Max(1, Math.Round(logicalHeight * dpi.DpiScaleY));
            var radius = _mode == "dock"
                ? (int)Math.Max(1, Math.Round(_dockSize * 0.55 * dpi.DpiScaleX))
                : _mode == "popup" ? 44 : 36;
            var handle = new WindowInteropHelper(this).Handle;
            if (handle == IntPtr.Zero) return;
            var region = NativeMethods.CreateRoundRectRgn(0, 0, width + 1, height + 1, radius, radius);
            NativeMethods.SetWindowRgn(handle, region, true);
        }
        catch (Exception error)
        {
            AppLog.Exception("ApplyWindowRegion", error);
        }
    }

    private void OnSizeChanged(object sender, SizeChangedEventArgs e)
    {
        if (_mode == "full") ApplyWindowRegion();
    }

    private void OnDeactivated(object? sender, EventArgs e)
    {
        // A pinned popup survives losing focus. Hover-opened popups are never
        // activated, so their dismissal is the UI's own hover-close timer.
        if (_mode == "popup" && !_overlayOpen && !_dialogOpen && !_popupPinned)
        {
            SetMode("dock");
        }
    }

    private void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_reallyExit) return;
        e.Cancel = true;
        SetMode("dock");
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        try { SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged; } catch { }
        _dockSaveTimer?.Stop();
        _trayIcon?.Dispose();
        _trayMenu?.Dispose();
        WebView.Dispose();
    }

    private void SetupTray()
    {
        if (_trayIcon is not null) return;
        var icon = System.Drawing.Icon.ExtractAssociatedIcon(Environment.ProcessPath ?? string.Empty)
                   ?? System.Drawing.SystemIcons.Application;
        _trayMenu = new Forms.ContextMenuStrip();
        _trayMenu.Items.Add("باز کردن تقویم", null, (_, _) => Dispatcher.BeginInvoke(new Action(() => SetMode("full", force: true))));
        _trayMenu.Items.Add("نمای سریع", null, (_, _) => Dispatcher.BeginInvoke(new Action(() => SetMode("popup", force: true))));
        _trayMenu.Items.Add("پشتیبان‌گیری اکنون", null, async (_, _) =>
        {
            var path = await _store.CreateTimestampedBackupAsync();
            ShowNotification("تقویم شاوین", path is null ? "داده‌ای برای پشتیبان‌گیری وجود ندارد." : "نسخه پشتیبان ساخته شد.");
        });
        _trayMenu.Items.Add("پوشه داده", null, (_, _) =>
            Process.Start(new ProcessStartInfo("explorer.exe", $"\"{AppPaths.RootPath}\"") { UseShellExecute = true }));
        _trayMenu.Items.Add(new Forms.ToolStripSeparator());
        _trayMenu.Items.Add("خروج", null, (_, _) => ShutdownApplication());

        _trayIcon = new Forms.NotifyIcon
        {
            Icon = icon,
            Text = "Shavin Calendar 4.0",
            Visible = true,
            ContextMenuStrip = _trayMenu
        };
        _trayIcon.DoubleClick += (_, _) => Dispatcher.BeginInvoke(new Action(() => SetMode("popup", force: true)));
        _trayIcon.BalloonTipClicked += (_, _) => Dispatcher.BeginInvoke(new Action(async () =>
        {
            var date = _lastNotificationDate;
            await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.notificationClicked({System.Text.Json.JsonSerializer.Serialize(new { date })});");
            SetMode("popup", force: true);
        }));
        AppLog.Info("Tray icon initialized.");
    }

    private void ShowNotification(string title, string body)
    {
        try
        {
            SetupTray();
            _trayIcon?.ShowBalloonTip(5000, title, body, Forms.ToolTipIcon.Info);
        }
        catch (Exception error)
        {
            AppLog.Exception("Notification", error);
        }
    }

    public async void ShutdownApplication()
    {
        if (_reallyExit || _shutdownInProgress) return;
        _shutdownInProgress = true;

        var saved = true;
        if (_webReady && WebView.CoreWebView2 is not null)
        {
            _shutdownCompletion = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            try
            {
                await ExecuteScriptAsync("window.ShavinHost && window.ShavinHost.prepareForShutdown();");
                var completed = await Task.WhenAny(_shutdownCompletion.Task, Task.Delay(TimeSpan.FromSeconds(8)));
                saved = completed == _shutdownCompletion.Task && await _shutdownCompletion.Task;
            }
            catch (Exception error)
            {
                AppLog.Exception("ShutdownFlush", error);
                saved = false;
            }
        }

        if (!saved)
        {
            var choice = MessageBox.Show(
                "ذخیره آخرین تغییرات تأیید نشد. آیا با وجود احتمال از دست رفتن تغییرات خارج می‌شوید؟",
                "Shavin Calendar - ذخیره‌سازی",
                MessageBoxButton.YesNo,
                MessageBoxImage.Warning);
            if (choice != MessageBoxResult.Yes)
            {
                _shutdownInProgress = false;
                _shutdownCompletion = null;
                return;
            }
        }

        _reallyExit = true;
        try { _trayIcon?.Dispose(); } catch { }
        System.Windows.Application.Current.Shutdown();
    }

    // Windows logoff/shutdown raises SessionEnding on the dispatcher thread and
    // then terminates the process, so an async continuation would never run. The
    // pending debounced save is therefore flushed inside a nested dispatcher
    // frame, bounded by a deadline so the OS is never blocked indefinitely.
    internal void HandleSessionEnding()
    {
        if (_reallyExit) return;
        if (_shutdownInProgress)
        {
            // Another exit path already owns the flush and the completion source.
            _reallyExit = true;
            return;
        }

        if (_webReady && WebView.CoreWebView2 is not null)
        {
            var saved = false;
            _shutdownInProgress = true;
            _shutdownCompletion = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            try
            {
                _ = ExecuteScriptAsync("window.ShavinHost && window.ShavinHost.prepareForShutdown();");
                var frame = new DispatcherFrame();
                var deadline = new DispatcherTimer(DispatcherPriority.Background)
                {
                    Interval = TimeSpan.FromSeconds(5)
                };
                deadline.Tick += (_, _) => frame.Continue = false;
                deadline.Start();
                _shutdownCompletion.Task.ContinueWith(
                    _ => Dispatcher.BeginInvoke(new Action(() => frame.Continue = false)),
                    TaskScheduler.Default);
                Dispatcher.PushFrame(frame);
                deadline.Stop();
                saved = _shutdownCompletion.Task.IsCompletedSuccessfully && _shutdownCompletion.Task.Result;
            }
            catch (Exception error)
            {
                AppLog.Exception("SessionEndingFlush", error);
            }

            // A modal prompt is not usable while Windows is ending, so the result
            // is recorded in the diagnostics log instead of failing silently.
            if (saved) AppLog.Info("Pending changes were flushed before the Windows session ended.");
            else AppLog.Warning("Windows session ended before the pending save was acknowledged; unsaved changes may be lost.");
        }

        _reallyExit = true;
        try { System.Windows.Application.Current.Shutdown(); }
        catch (Exception error) { AppLog.Exception("SessionEndingShutdown", error); }
    }

    private static class NativeMethods
    {
        [System.Runtime.InteropServices.DllImport("gdi32.dll")]
        internal static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int width, int height);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        internal static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool redraw);
    }
}
