using Microsoft.Web.WebView2.Core;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using System.Windows.Forms;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Threading;
using Application = System.Windows.Application;
using MessageBox = System.Windows.MessageBox;

namespace ShavinCalendar;

public partial class MainWindow : Window
{
    [DllImport("gdi32.dll", SetLastError = true)] private static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int widthEllipse, int heightEllipse);
    [DllImport("gdi32.dll", SetLastError = true)] private static extern int CombineRgn(IntPtr dest, IntPtr src1, IntPtr src2, int mode);
    [DllImport("gdi32.dll", SetLastError = true)] private static extern bool DeleteObject(IntPtr hObject);
    [DllImport("user32.dll", SetLastError = true)] private static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool redraw);
    private const int RGN_OR = 2;
    private readonly string _root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ShavinCalendar");
    private readonly string _dataPath;
    private NotifyIcon? _tray;
    private bool _ready;
    private bool _closing;

    public MainWindow()
    {
        InitializeComponent();
        _dataPath = Path.Combine(_root, "ShavinCalendar.data.json");
        Directory.CreateDirectory(_root);
        Loaded += OnLoaded;
        SourceInitialized += (_, _) => PlaceDock();
        Deactivated += (_, _) => { if (_ready && !ShowInTaskbar && Height > 100) SetMode("dock"); };
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(_root, "WebView2"));
            Browser.DefaultBackgroundColor = System.Drawing.Color.Transparent;
            await Browser.EnsureCoreWebView2Async(env);
            Browser.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            Browser.CoreWebView2.Settings.AreDevToolsEnabled = false;
            Browser.CoreWebView2.Settings.IsStatusBarEnabled = false;
            Browser.CoreWebView2.Settings.IsZoomControlEnabled = false;
            
            Browser.CoreWebView2.WebMessageReceived += OnWebMessage;
            Browser.CoreWebView2.SetVirtualHostNameToFolderMapping("shavin.local", Path.Combine(AppContext.BaseDirectory, "Web"), CoreWebView2HostResourceAccessKind.DenyCors);
            Browser.Source = new Uri("https://shavin.local/index.html");
            _ready = true;
            SetupTray();
            PlaceDock();
            ApplyWindowRegion("dock");
        }
        catch (Exception ex)
        {
            Log(ex);
            MessageBox.Show("راه‌اندازی WebView2 ناموفق بود. مطمئن شوید Microsoft Edge WebView2 Runtime نصب است.\n\n" + ex.Message,
                "Shavin Calendar", MessageBoxButton.OK, MessageBoxImage.Error);
            Application.Current.Shutdown();
        }
    }

    private void SetupTray()
    {
        _tray = new NotifyIcon { Text = "Shavin Calendar", Icon = File.Exists(Path.Combine(AppContext.BaseDirectory, "Web", "app.ico")) ? new Icon(Path.Combine(AppContext.BaseDirectory, "Web", "app.ico")) : SystemIcons.Application, Visible = true };
        var menu = new ContextMenuStrip();
        menu.Items.Add("باز کردن تقویم", null, (_, _) => SetMode("full"));
        menu.Items.Add("نمایش پاپ‌آپ", null, (_, _) => SetMode("popup"));
        menu.Items.Add("خروج", null, (_, _) => ExitApp());
        _tray.ContextMenuStrip = menu;
        _tray.DoubleClick += (_, _) => SetMode("full");
    }

    private async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            var action = root.GetProperty("action").GetString();
            switch (action)
            {
                case "load":
                    await SendData();
                    break;
                case "save":
                    if (root.TryGetProperty("data", out var data)) await SaveData(data);
                    break;
                case "mode":
                    var mode = root.GetProperty("mode").GetString() ?? "dock";
                    SetMode(mode);
                    break;
                case "close":
                    SetMode("dock");
                    break;
                case "exit":
                    ExitApp();
                    break;
            }
        }
        catch (Exception ex) { Log(ex); }
    }

    private async Task SendData()
    {
        object data = new { version = 2, prefs = new { theme = "dark", fa_digits = true }, notes = new Dictionary<string,string>(), events = new Dictionary<string,object[]>() };
        if (File.Exists(_dataPath))
        {
            try { data = JsonSerializer.Deserialize<JsonElement>(await File.ReadAllTextAsync(_dataPath)); }
            catch { var backup = _dataPath + ".bak"; if (File.Exists(backup)) data = JsonSerializer.Deserialize<JsonElement>(await File.ReadAllTextAsync(backup)); }
        }
        var json = JsonSerializer.Serialize(data);
        await Browser.CoreWebView2.ExecuteScriptAsync($"window.receiveData({JsonSerializer.Serialize(json)});");
    }

    private async Task SaveData(JsonElement data)
    {
        var tmp = _dataPath + ".tmp";
        try
        {
            var json = JsonSerializer.Serialize(data, new JsonSerializerOptions { WriteIndented = true });
            if (File.Exists(_dataPath)) File.Copy(_dataPath, _dataPath + ".bak", true);
            await File.WriteAllTextAsync(tmp, json);
            File.Move(tmp, _dataPath, true);
            await Browser.CoreWebView2.ExecuteScriptAsync("window.saveConfirmed && window.saveConfirmed(true)");
        }
        catch (Exception ex)
        {
            Log(ex);
            try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
            await Browser.CoreWebView2.ExecuteScriptAsync("window.saveConfirmed && window.saveConfirmed(false)");
        }
    }

    private void SetMode(string mode)
    {
        if (!IsLoaded) return;
        if (mode == "dock")
        {
            MinWidth = MinHeight = 0; Width = Height = 72; WindowState = WindowState.Normal; ShowInTaskbar = false; Topmost = true; PlaceDock();
        }
        else if (mode == "popup")
        {
            MinWidth = MinHeight = 0; Width = 410; Height = 650; WindowState = WindowState.Normal; ShowInTaskbar = false; Topmost = true; PlaceDock();
        }
        else if (mode == "full")
        {
            var area = SystemParameters.WorkArea;
            Width = Math.Min(1120, area.Width - 32); Height = Math.Min(760, area.Height - 32);
            MinWidth = Math.Min(900, Width); MinHeight = Math.Min(620, Height);
            WindowState = WindowState.Normal; ShowInTaskbar = true; Topmost = false;
            Left = area.Left + (area.Width - Width) / 2; Top = area.Top + (area.Height - Height) / 2;
        }
        Activate();
        if (_ready) Browser.CoreWebView2.ExecuteScriptAsync($"window.hostModeChanged && window.hostModeChanged('{mode}')");
        Dispatcher.BeginInvoke(new Action(() => ApplyWindowRegion(mode)), DispatcherPriority.Loaded);
    }

    private void PlaceDock()
    {
        var area = SystemParameters.WorkArea;
        Left = area.Right - Width - 18;
        Top = area.Bottom - Height - 28;
    }


    private void ApplyWindowRegion(string mode)
    {
        try
        {
            var hwnd = new System.Windows.Interop.WindowInteropHelper(this).Handle;
            if (hwnd == IntPtr.Zero) return;
            if (mode == "full") { SetWindowRgn(hwnd, IntPtr.Zero, true); return; }
            var scale = VisualTreeHelper.GetDpi(this).DpiScaleX;
            IntPtr region;
            if (mode == "dock")
            {
                region = CreateRoundRectRgn((int)(7 * scale), (int)(7 * scale), (int)(65 * scale), (int)(65 * scale), (int)(24 * scale), (int)(24 * scale));
            }
            else
            {
                var panel = CreateRoundRectRgn((int)(5 * scale), (int)(5 * scale), (int)((Width - 5) * scale), (int)((Height - 70) * scale), (int)(24 * scale), (int)(24 * scale));
                var orb = CreateRoundRectRgn((int)((Width - 67) * scale), (int)((Height - 65) * scale), (int)((Width - 9) * scale), (int)((Height - 7) * scale), (int)(20 * scale), (int)(20 * scale));
                CombineRgn(panel, panel, orb, RGN_OR);
                DeleteObject(orb);
                region = panel;
            }
            if (SetWindowRgn(hwnd, region, true) == 0) DeleteObject(region);
        }
        catch (Exception ex) { Log(ex); }
    }

    private void ExitApp()
    {
        _closing = true;
        if (_tray != null) { _tray.Visible = false; _tray.Dispose(); }
        Close();
    }

    protected override void OnClosing(System.ComponentModel.CancelEventArgs e)
    {
        if (!_closing && _tray != null)
        {
            e.Cancel = true;
            SetMode("dock");
            return;
        }
        base.OnClosing(e);
    }

    private void Log(Exception ex)
    {
        try { File.AppendAllText(Path.Combine(_root, "ShavinCalendar.log"), $"[{DateTime.Now:O}] {ex}\n"); } catch { }
    }
}
