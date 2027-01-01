using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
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
    // Native dock window sizes in DIPs. The dock is a small circular desktop
    // control: width and height are equal at every scale and match
    // --dock-w/--dock-h in style.css, plus the 4 DIP painted frame;
    // tests-js/dock-readability.test.js compares both declarations. The circle
    // carries no clock — today's two date lines sit below the mark.
    private const int DockWidthSmall = 76;
    private const int DockHeightSmall = 76;
    private const int DockWidthMedium = 88;
    private const int DockHeightMedium = 88;
    private const int DockWidthLarge = 100;
    private const int DockHeightLarge = 100;
    // Native popup sizes in DIPs.  The same three steps are declared in
    // js/core/appearance.js (POPUP_SIZES) and tests-js/appearance.test.js
    // compares both declarations, so change them together.
    private const int PopupWidthSmall = 360;
    private const int PopupHeightSmall = 600;
    private const int PopupWidthMedium = 400;
    private const int PopupHeightMedium = 650;
    private const int PopupWidthLarge = 460;
    private const int PopupHeightLarge = 720;
    private const int FullWidth = 1100;
    private const int FullHeight = 780;
    private const int FullMinWidth = 900;
    private const int FullMinHeight = 600;
    // Gap between the edge island and the work-area corner when no position is
    // stored. Small enough to read as an edge-anchored island, large enough to
    // keep the circle's shadow off the monitor border.
    private const double DockDefaultInsetDip = 12;
    // The popup keeps its own registry value so a dock move never rewrites the
    // popup choice.
    private const string PopupPositionValueName = "PopupPosition";
    // The page reports its caption boxes in DIPs of the client box. A report
    // that does not match the window the user sees is dropped, so a stale
    // layout can never turn the whole full surface into a drag handle.
    private const double WindowChromeSizeToleranceDip = 2;
    // Mirrored in js/ui/window-chrome.js (WINDOW_CHROME_MAX_CONTENT): the page
    // reports the header controls that must stay clickable, and a report is
    // untrusted input.
    private const int WindowChromeMaxContent = 16;

    private readonly DataFileStore _store = new();
    // Transactional annual sharding (SHV-07, ADR-016).  The store composes the
    // single-file writer for the core document and owns the physical shard set;
    // the page still receives one logical document.
    private readonly ShardedDocumentStore _shards = new();
    // Set when a shard is missing, damaged or from a newer schema.  A read-only
    // set is never written, so a partial load can never be saved over the rest.
    private string? _storageReadOnlyReason;
    // Emergency journal (SHV-03).  It writes beside the primary document and
    // never through DataFileStore, so a rescue write cannot rotate the .bak or
    // touch the managed backup set.
    private readonly EmergencyDocumentStore _emergency = new();
    // Attachment copies live in their own store; the document only keeps the
    // metadata that the UI receives here.
    private readonly AttachmentStore _attachments = new();
    // Backup lifecycle (P8-03). The service owns create/verify/retain/restore
    // and the scheduler only decides whether a backup is due; both live in Core
    // and are exercised by deterministic tests.
    private readonly BackupService _backups = new();
    // Optional encrypted backup (P8-05, ADR-015).  The user-facing workflow
    // (BACKUP-UI-01) only seals a verified plaintext backup and copies the
    // container out; it never encrypts the live document or an attachment.
    private readonly BackupEncryptionService _encryption = new();
    private readonly BackupScheduler _backupScheduler = new();
    private DispatcherTimer? _backupTimer;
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
    // One exit state machine (Core) so a close request that only returns to the
    // dock is distinct from a shutdown in progress or a committed exit.
    private readonly ShutdownLifecycle _lifecycle = new();
    private TaskCompletionSource<bool>? _shutdownCompletion;
    private bool _effectsApplied;
    private bool _themeDark = true;
    // High contrast owns a solid window and asks for no entrance fade; the UI
    // reports both flags so the native shell never animates what the user (or
    // Windows) asked to keep still.
    private bool _highContrast;
    private bool _reducedMotion;
    // The native shape currently applied. A dock/popup round trip changes it,
    // and that is when the composition surface (blur/shadow) has to be rebuilt.
    private WindowRegionPlan _surfacePlan;
    private bool _hasSurfacePlan;
    private bool _backdropSuspended;
    private DateTimeOffset _lastSaveAt = DateTimeOffset.MinValue;
    private string? _lastNotificationDate;
    // The exact record the last notification was about, so a click opens it
    // instead of only the day it happened on (P5-04 / AC-3).
    private string? _lastNotificationKind;
    private string? _lastNotificationRecordId;
    // Durable reminder scheduler (P5-04 / REM-03). The UI writes the plan; the
    // host owns the Task Scheduler registration and the notification itself.
    private readonly ReminderPlanStore _reminderPlans = new();
    // User-selectable daily storage (P2).  The one authoritative home of daily
    // notes and day attachments: one folder per Gregorian ISO date under the
    // root the user chose (or the default Documents folder), created only when
    // something is actually saved.
    private readonly DailyStorageService _daily = new();
    private ReminderTaskRegistration? _reminderTaskState;
    private bool _reminderTaskEnabled;
    private bool _reminderTaskReported;
    private bool _pendingReminderTick;
    // Canonical dock position in device pixels. A DIP coordinate means a
    // different physical point on every monitor scale, so only device pixels are
    // portable across displays; DIPs are derived when the window is placed.
    private double _dockLeftPx = double.NaN;
    private double _dockTopPx = double.NaN;
    private bool _hasDockPosition;
    // A popup the user dragged has its own canonical device-pixel position. It
    // is only written by a real drag, so programmatic placement never turns
    // into a user choice; a missing or damaged value keeps the dock-relative
    // default placement.
    private double _popupLeftPx = double.NaN;
    private double _popupTopPx = double.NaN;
    private bool _hasPopupPosition;
    private bool _settingMode;
    // A display/DPI re-placement that arrived while the window was minimized is
    // applied when Windows restores it, because a minimized window has no
    // meaningful placement box to move.
    private bool _pendingPlacement;
    // True while a native DragMove owns the mouse; a display change or a
    // position write must not fight the gesture that is in progress.
    private bool _nativeDragActive;
    // A display/DPI change that arrived during a drag is applied once the
    // gesture ends, so a monitor that disappeared cannot leave the window on a
    // box no display covers.
    private bool _pendingReplacementAfterDrag;
    private DispatcherTimer? _dockSaveTimer;
    private int _dockWidth = DockWidthMedium;
    private int _dockHeight = DockHeightMedium;
    // The UI owns the persisted popup scale; the host only applies the matching
    // window box.  An unknown value falls back to the medium default.
    private int _popupWidth = PopupWidthMedium;
    private int _popupHeight = PopupHeightMedium;
    // Genuine desktop fullscreen (FS-01/FS-02). It is a state of the full
    // surface, not a fourth mode: the surface stays "full" while the window is
    // borderless over the whole monitor and the previous presentation is kept
    // for the exit restore.
    private bool _fullscreen;
    private WindowPresentation _fullscreenRestore = WindowPresentation.Normal;
    private WindowPlacement _fullscreenRestorePlacement;
    // The normal (windowed) full-window box in device pixels and DIPs. It is
    // independent of the dock position and survives a fullscreen round-trip.
    private WindowPlacement _fullPlacement;
    private bool _hasFullPlacement;
    // The restore-down box of a maximized Full window that a title-bar drag
    // has restored. Kept so a press that never moves re-maximizes with the same
    // box instead of the anchored one.
    private WindowPlacement _dragRestorePlacement;
    // The presentation the full surface was left in (WIN-WINDOW-01). Maximized
    // and genuine fullscreen are different states: only the first is persisted,
    // because a crash inside fullscreen must not reopen the window over the
    // taskbar. A window that has never been placed opens maximized.
    private WindowPresentation _fullPresentation = WindowPresentation.Normal;
    // The caption geometry the page reports for the full surface, in DIPs of the
    // client box. It is what lets the host answer WM_NCHITTEST like a real
    // desktop window while the page keeps painting its own header.
    private WindowChrome _windowChrome = WindowChrome.None;
    private DispatcherTimer? _fullSaveTimer;
    // WindowState changes raised by our own transitions must not be treated as
    // a user maximize/restore.
    private bool _settingWindowState;
    // Windows reports only Minimized while the window is minimized, so the
    // presentation it had before that has to be remembered to restore a
    // maximized full window as maximized.
    private WindowState _lastWindowState = WindowState.Normal;
    private bool _minimizedFromMaximized;
    // A display re-placement that waits while a maximized window is minimized
    // carries the maximize request to the deferred restore.
    private bool _pendingMaximized;
    // Bounded diagnostics for the reported drag/maximize instability (SHV-15).
    // They only ever hold state names, result codes and numeric geometry; a
    // refused drag and a transition sequence are what the report is made of.
    private readonly WindowTransitionTracker _windowTransitions = new();
    private readonly WindowEventCounter _dragRefusals = new();
    private WindowStateSnapshot _lastWindowSnapshot = WindowStateSnapshot.Unknown;
    private bool _windowRepeatingReported;
    private bool _dragRefusalBurstReported;
    // Window transparency (P7-01).  The UI owns the persisted percent and the
    // high-contrast rule; the host only clamps it to the readability floor.
    private double _windowOpacity = 1;
    // Dock idle dimming (SHV-11).  A second, independent visibility control for
    // the island: it never rewrites `_windowOpacity`, and it only paints while
    // the native window is the dock and the user is looking elsewhere.  Core
    // owns the bounds and the pure state machine; the host owns the clock, the
    // real cursor sample and the native opacity.
    private const double DockIdleFadeMs = 180;
    private readonly DockIdleSession _dockIdle = new();
    private DispatcherTimer? _dockIdleTimer;
    private bool _dockIdleEnabled;
    private int _dockIdleDelayMs = DockIdleDimming.DefaultDelayMs;
    private int _dockIdleOpacityPercent = DockIdleDimming.DefaultOpacityPercent;
    // Persisted by the UI (preferences.dockSnapDistance) and sent on load and on
    // every settings change; 0 disables edge snapping.
    private int _dockSnapDistance = DockSnap.DefaultDistance;
    // Global quick-capture shortcut. The default is registered as soon as the
    // window handle exists so the shortcut works before the UI has reported its
    // stored preference; a later sync with the same gesture is a no-op.
    private GlobalHotkeyService? _hotkeys;
    private bool _hotkeyEnabled = true;
    private string _hotkeyGesture = HotkeyGesture.DefaultText;
    private HotkeyRegistrationStatus _hotkeyStatus = HotkeyRegistrationStatus.Disabled;
    private HotkeyFailureReason _hotkeyReason = HotkeyFailureReason.None;
    private int _hotkeyErrorCode;
    private bool _hotkeyFailureReported;
    private bool _pendingQuickCapture;
    // Hover crossing (UX-DOCK-01). The dock and the popup are two boxes of the
    // same native window, so a pointer travelling over the desktop between
    // them delivers no page event. While a hover-opened popup is open the host
    // samples the real cursor and reports the region, which is the only way to
    // tell "still on the dock" and "in the gap" from "left both".
    private const int HoverPointerPollMs = 100;
    private DispatcherTimer? _hoverPointerTimer;
    private NativeMethods.WindowRect _hoverDockRect;
    private bool _hoverDockRectValid;
    private int _hoverPointerSeq;
    private string _hoverPointerRegion = string.Empty;
    // One hover-opened popup session owns the tracker. The token changes on
    // every start and stop, so a script that was already in flight when the
    // session ended can never report into the next one, and a sample that
    // arrived while a send was pending is coalesced instead of queued behind
    // an unbounded backlog.
    private int _hoverPointerSession;
    private bool _hoverPointerInFlight;
    private string? _hoverPointerPendingRegion;
    private int _hoverPointerPendingSeq;

    public MainWindow()
    {
        InitializeComponent();
        ShowActivated = false;
        Width = _dockWidth;
        Height = _dockHeight;
        LoadDockPosition();
        LoadFullPlacement();
        LoadPopupPosition();
        ApplyDockPlacement();
        _dockSaveTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(400) };
        _dockSaveTimer.Tick += (_, _) => { _dockSaveTimer!.Stop(); SaveDockPosition(); };
        _fullSaveTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(400) };
        _fullSaveTimer.Tick += (_, _) => { _fullSaveTimer!.Stop(); SaveFullPlacement(); };
        LocationChanged += OnLocationChanged;
        Loaded += OnLoaded;
        Activated += OnActivated;
        Deactivated += OnDeactivated;
        Closing += OnClosing;
        Closed += OnClosed;
        SourceInitialized += OnSourceInitialized;
        SizeChanged += OnSizeChanged;
        StateChanged += OnWindowStateChanged;
        // Dock idle dimming (SHV-11): the page reports the pointer boundary over
        // the island, and WPF reports the same boundary when the WebView does not
        // (a reload, or a composition surface that swallows the event). Both end
        // in one state machine, so a click or an arrival always restores the
        // island before the click is handled.
        MouseEnter += (_, _) => SetDockPointerInside(true);
        MouseLeave += (_, _) => SetDockPointerInside(false);
        PreviewMouseDown += (_, _) => SetDockPointerInside(true);
        DpiChanged += (_, _) => OnDpiChanged();
    }

    public void ActivateFromExternalLaunch()
    {
        // A second launch can be signalled after the user already asked to exit
        // (tray "quit", logoff or session ending). Check the real lifecycle
        // before SetMode/Show/Activate, and log the refusal locally instead of
        // letting it reach the dispatcher exception handler.
        var reason = _lifecycle.CanActivate(IsLoaded, Dispatcher.HasShutdownStarted);
        if (reason != ActivationBlockReason.None)
        {
            AppLog.Info($"External activation ignored. Reason={ActivationGuard.Describe(reason)}");
            return;
        }

        try
        {
            if (!IsVisible || _mode == "dock")
            {
                SetMode("popup", force: true);
                return;
            }
            if (WindowState == WindowState.Minimized)
            {
                // SetMode restores the window and re-applies the presentation it
                // had before minimizing, including a maximized full window.
                SetMode(_mode, force: true, activate: true);
                return;
            }
            // A restored fullscreen window must regain the monitor box instead of
            // staying at whatever box Windows restored it to.
            if (_fullscreen) ApplyFullscreenBounds();
            Activate();
        }
        catch (Exception error)
        {
            // The window or its WebView can already be torn down; a late
            // activation is not an application failure.
            AppLog.Exception("ExternalActivation", error);
        }
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        // The native handle exists from here on, so the dock can be placed at its
        // exact device-pixel position instead of an approximated DIP one.
        ApplyDockPlacement();
        ApplyWindowRegion();
        // Baseline for the bounded transition diagnostics: the first sample is
        // the state the window starts in, not a transition into it.
        _lastWindowSnapshot = CaptureWindowSnapshot();
        // A borderless WPF window maximizes to the monitor bounds and covers the
        // taskbar. Constrain the native maximize to the work area so the
        // maximized full surface stays distinct from genuine fullscreen.
        HwndSource.FromHwnd(new WindowInteropHelper(this).Handle)?.AddHook(OnWindowMessage);
        SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;
        SystemEvents.PowerModeChanged += OnPowerModeChanged;
        SystemEvents.TimeChanged += OnSystemTimeChanged;
        SystemEvents.SessionSwitch += OnSessionSwitch;
        SystemParameters.StaticPropertyChanged += OnSystemParametersChanged;
        AttachGlobalHotkey();
    }

    private IntPtr OnWindowMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == NativeMethods.WmGetMinMaxInfo && _mode == "full" && !_fullscreen)
        {
            handled = NativeMethods.TryConstrainMaximizedToWorkArea(hwnd, lParam);
        }
        else if (msg == NativeMethods.WmNcHitTest && _mode == "full")
        {
            // A borderless window has no drawn non-client area, so Windows would
            // treat the whole surface as client pixels. Answering the hit test
            // here is what gives the full window a real resize border, a real
            // caption and real caption buttons (and with them Aero Snap, the
            // Windows 11 Snap Layouts flyout and the system menu).
            if (TryFullWindowHitTest(out var area))
            {
                handled = true;
                return (IntPtr)HitTestCode(area);
            }
        }
        else if (msg == NativeMethods.WmNcLButtonDown && _mode == "full" && !_fullscreen)
        {
            handled = TryFullWindowCaptionPress();
        }
        else if (msg == NativeMethods.WmNcLButtonDblClk && _mode == "full" && !_fullscreen)
        {
            // The first press already ran the action; the double-click must not
            // run it a second time.
            handled = TryFullWindowHitTest(out var doubleArea) &&
                WindowFrameHitTest.IsCaptionButton(doubleArea);
        }
        else if (msg == NativeMethods.WmExitSizeMove && _mode == "full" && !_fullscreen)
        {
            // A native caption move or an edge resize never reaches the page, so
            // the box the user settled on is captured here instead of by the
            // page-driven drag completion.
            CaptureFullPlacement();
            ApplyFullMinimumSize(GetFullTargetMonitor());
            SaveFullPlacement();
        }
        return IntPtr.Zero;
    }

    // Registering the documented default here (instead of waiting for the UI)
    // means the shortcut is live from the first frame; the UI's stored
    // preference replaces it through the `hotkey` bridge action.
    private void AttachGlobalHotkey()
    {
        if (_hotkeys is not null) return;
        try
        {
            var handle = new WindowInteropHelper(this).Handle;
            _hotkeys = new GlobalHotkeyService();
            _hotkeys.Pressed += OnQuickCaptureHotkey;
            _hotkeys.Attach(handle);
            ApplyHotkey(enabled: true, gesture: HotkeyGesture.DefaultText, notifyUi: false);
        }
        catch (Exception error)
        {
            AppLog.Exception("AttachGlobalHotkey", error);
        }
    }

    private void OnQuickCaptureHotkey(object? sender, EventArgs e) => OpenQuickCapture();

    private void DeliverPendingQuickCapture()
    {
        if (!_pendingQuickCapture) return;
        _pendingQuickCapture = false;
        // Queued at background priority so the UI's own init continuation (which
        // runs right after the handshake) has already rendered the popup.
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (!_uiReady || _lifecycle.ExitCommitted) return;
            _ = ExecuteScriptAsync("window.ShavinHost && window.ShavinHost.openQuickCapture();");
        }), DispatcherPriority.Background);
    }

    /// <summary>
    /// Asks the UI to re-evaluate its reminders now.  A scheduled tick, a
    /// resume, a clock change or a session unlock all arrive here, and the UI
    /// keeps ownership of delivery and de-duplication: the host never shows a
    /// reminder on its own.
    /// </summary>
    public void RunReminderTick()
    {
        if (_lifecycle.ExitCommitted || _lifecycle.ShutdownInProgress) return;
        if (!_uiReady || WebView.CoreWebView2 is null)
        {
            // The tick started the application: remember it and run the check as
            // soon as the document has been delivered.
            _pendingReminderTick = true;
            return;
        }
        _pendingReminderTick = false;
        _ = ExecuteScriptAsync("window.ShavinHost && window.ShavinHost.reminderTick();");
    }

    private void DeliverPendingReminderTick()
    {
        if (!_pendingReminderTick) return;
        _pendingReminderTick = false;
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (!_uiReady || _lifecycle.ExitCommitted) return;
            _ = ExecuteScriptAsync("window.ShavinHost && window.ShavinHost.reminderTick();");
        }), DispatcherPriority.Background);
    }

    private void ApplyHotkey(bool enabled, string? gesture, bool notifyUi)
    {
        _hotkeyEnabled = enabled;
        if (!string.IsNullOrWhiteSpace(gesture)) _hotkeyGesture = gesture.Trim();
        if (_hotkeys is null)
        {
            // No window handle yet (or the hook could not be created): keep the
            // requested state so the later attach can honour it.
            _hotkeyStatus = HotkeyRegistrationStatus.Disabled;
            _hotkeyReason = HotkeyFailureReason.None;
            return;
        }

        var result = _hotkeys.Apply(enabled, _hotkeyGesture);
        _hotkeyStatus = result.Status;
        _hotkeyReason = result.Reason;
        _hotkeyErrorCode = result.ErrorCode;
        var requested = HotkeyGesture.TryParse(_hotkeyGesture, out var parsed, out _) ? parsed.ToString() : "invalid";
        AppLog.Info(
            $"Quick capture hotkey. Status={result.Status}; Reason={result.Reason}; Error={result.ErrorCode}; " +
            $"Gesture={requested}");

        if (!result.Succeeded)
        {
            // A conflict or a denied registration must be visible without
            // stopping the application: the shortcut is optional, the calendar
            // is not.
            ReportHotkeyFailure(result);
        }
        else
        {
            _hotkeyFailureReported = false;
        }

        if (notifyUi) NotifyHotkeyState();
    }

    private void ReportHotkeyFailure(HotkeyRegistrationResult result)
    {
        var message = result.Reason switch
        {
            HotkeyFailureReason.AlreadyRegistered =>
                "میانبر سراسری ثبت سریع در حال حاضر توسط برنامه دیگری استفاده می‌شود. تقویم بدون میانبر کار می‌کند؛ از تنظیمات میانبر دیگری انتخاب کنید.",
            HotkeyFailureReason.AccessDenied =>
                "دسترسی به ثبت میانبر سراسری داده نشد. تقویم بدون میانبر کار می‌کند؛ از تنظیمات میانبر دیگری انتخاب کنید.",
            HotkeyFailureReason.InvalidGesture =>
                "میانبر سراسری ثبت سریع معتبر نیست. تقویم بدون میانبر کار می‌کند؛ از تنظیمات یک میانبر معتبر انتخاب کنید.",
            _ =>
                "ثبت میانبر سراسری ثبت سریع ناموفق بود. تقویم بدون میانبر کار می‌کند."
        };
        AppLog.Warning($"Quick capture hotkey is unavailable. Reason={result.Reason}; Error={result.ErrorCode}");
        // One balloon per failure episode: a settings dialog that re-applies the
        // same failing gesture must not spam the tray.
        if (_hotkeyFailureReported) return;
        _hotkeyFailureReported = true;
        ShowNotification("میانبر ثبت سریع", message);
    }

    private object HotkeyStatePayload() => new
    {
        ok = true,
        enabled = _hotkeyEnabled,
        registered = _hotkeys?.IsRegistered == true,
        gesture = _hotkeys?.RegisteredGesture?.ToString() ?? _hotkeyGesture,
        requestedGesture = _hotkeyGesture,
        status = _hotkeyStatus.ToString(),
        reason = _hotkeyReason.ToString(),
        errorCode = _hotkeyErrorCode
    };

    private void NotifyHotkeyState()
    {
        var json = JsonSerializer.Serialize(HotkeyStatePayload());
        _ = ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.hotkeyStateChanged({json});");
    }

    // ---------- durable reminder scheduler (P5-04 / REM-03) ----------

    /// <summary>
    /// Stores the UI-computed plan and keeps the wake-up task in sync with the
    /// user's reminder preference.  The plan is validated by the same parser the
    /// scheduled tick reads, so the file on disk is always readable by it.
    /// </summary>
    private async Task HandleReminderPlanAsync(BridgeMessage message, string? requestId)
    {
        // One accepted envelope: the plan rides under `data` (SHV-02).  The
        // same parser the scheduled tick reads validates it, so the file on
        // disk is always readable by that tick.
        var request = ReminderPlanRequest.Read(message);
        if (request.Plan is null)
        {
            AppLog.Warning("A reminder plan was rejected because it did not match the documented envelope or shape.");
            await RespondAsync(requestId, new { ok = false, error = request.Error });
            return;
        }

        var plan = request.Plan;
        var saved = await _reminderPlans.SaveAsync(plan);
        if (!saved.Ok) AppLog.Warning($"The reminder plan was not stored. Error={saved.Error}");
        SyncReminderTask(plan.Enabled);
        await RespondAsync(requestId, ReminderSchedulerPayload());
    }

    private void SyncReminderTask(bool enabled)
    {
        // Registering is idempotent but not free, so it only runs when the
        // requested state changes.
        if (_reminderTaskState is not null && _reminderTaskEnabled == enabled) return;
        _reminderTaskEnabled = enabled;
        _ = Task.Run(() =>
        {
            var result = ReminderTaskService.Apply(enabled);
            Dispatcher.BeginInvoke(new Action(() =>
            {
                _reminderTaskState = result;
                if (result is ReminderTaskRegistration.Denied
                    or ReminderTaskRegistration.Failed
                    or ReminderTaskRegistration.Unsupported)
                {
                    ReportReminderTaskFallback(result);
                }
            }));
        });
    }

    private void ReportReminderTaskFallback(ReminderTaskRegistration result)
    {
        AppLog.Warning(
            $"The durable reminder scheduler is unavailable. Result={result}; the in-process scheduler keeps running.");
        // One balloon per episode, like the hotkey failure path: a settings page
        // that re-reports the same state must not spam the tray.
        if (_reminderTaskReported) return;
        _reminderTaskReported = true;
        ShowNotification("یادآورها", "زمان‌بند پایدار ویندوز ثبت نشد؛ یادآورها فقط وقتی برنامه در حال اجراست بررسی می‌شوند.");
    }

    private object ReminderSchedulerPayload()
    {
        var capability = NotificationProbe.Read();
        return new
        {
            ok = true,
            scheduler = _reminderTaskState switch
            {
                ReminderTaskRegistration.Registered => "task",
                null => "unknown",
                _ => "in-process"
            },
            reason = _reminderTaskState?.ToString() ?? "unknown",
            intervalMinutes = ReminderTaskDefinition.DefaultIntervalMinutes,
            notifications = new { available = capability.Available, reason = capability.Reason }
        };
    }

    // The hotkey is an explicit user request, so the popup is allowed to take
    // focus and the capture field is focused. Hover-open stays non-activating
    // (R-08) and is untouched by this path.
    private void OpenQuickCapture()
    {
        if (_lifecycle.ExitCommitted || _lifecycle.ShutdownInProgress) return;
        if (!_uiReady || WebView.CoreWebView2 is null)
        {
            // Pressed before the UI handshake finished: remember it and deliver
            // the request once the document is ready.
            _pendingQuickCapture = true;
            SetMode("popup", force: true, activate: true);
            return;
        }
        SetMode("popup", force: true, activate: true);
        _ = ExecuteScriptAsync("window.ShavinHost && window.ShavinHost.openQuickCapture();");
        AppLog.Info("Quick capture opened from the global hotkey.");
    }

    private void OnDisplaySettingsChanged(object? sender, EventArgs e) => OnDisplayEnvironmentChanged();

    private void OnPowerModeChanged(object? sender, PowerModeChangedEventArgs e)
    {
        // A resumed session can come back with a different display set than the
        // one the dock was placed on.
        if (e.Mode != PowerModes.Resume) return;
        OnDisplayEnvironmentChanged();
        // A resume can restore a window that was dimmed before sleep; the delay
        // starts again so the user is never handed a dimmed island.
        RestartDockIdleDimming();
        // A reminder that came due while the machine slept is delivered now
        // (P5-04 / AC-1) instead of waiting for the next in-process poll.
        RunReminderTick();
    }

    // A clock change (including a time-zone change) can move every reminder
    // instant, so the UI re-evaluates its plan immediately.
    private void OnSystemTimeChanged(object? sender, EventArgs e) => RunReminderTick();

    private void OnSessionSwitch(object? sender, SessionSwitchEventArgs e)
    {
        if (e.Reason is SessionSwitchReason.SessionUnlock or SessionSwitchReason.SessionLogon)
        {
            // A monitor or DPI change can happen while the session is locked
            // without reaching this process; re-clamp on unlock as well.
            OnDisplayEnvironmentChanged();
            RunReminderTick();
        }
    }

    private void OnSystemParametersChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        // Moving, resizing or auto-hiding the taskbar only changes the work area
        // and never raises DisplaySettingsChanged.
        if (e.PropertyName is nameof(SystemParameters.WorkArea)
            or nameof(SystemParameters.PrimaryScreenWidth)
            or nameof(SystemParameters.PrimaryScreenHeight))
        {
            OnDisplayEnvironmentChanged();
        }
    }

    // Display changes (unplug, resolution, taskbar, resume) are handled in one
    // place: the canonical dock position is clamped into the monitor that now
    // owns it and the current window mode is re-placed relative to the dock.
    private void OnDisplayEnvironmentChanged()
    {
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (!IsLoaded) return;
            // The drag loop owns the window box until the button is released;
            // the deferred re-placement runs when the gesture ends.
            if (_nativeDragActive)
            {
                _pendingReplacementAfterDrag = true;
                return;
            }
            if (_fullscreen)
            {
                // The monitor the fullscreen window was on may be gone; the
                // bounds are re-derived from the display that now owns it.
                ApplyFullscreenBounds();
                NotifyWindowState();
                AppLog.Info("Display environment changed while fullscreen; bounds re-applied.");
                return;
            }
            ClampDockPosition();
            SetMode(_mode, force: true, activate: false, animate: false);
            // The window may have moved under a stationary pointer, so the dim
            // state is re-evaluated from the real cursor instead of the position
            // it had on the monitor that is now gone.
            RestartDockIdleDimming();
            var dock = _hasDockPosition ? DockPosition.FormatCanonical(_dockLeftPx, _dockTopPx) : "default";
            AppLog.Info($"Display environment changed. Mode={_mode}; Dock={dock}");
        }), DispatcherPriority.Normal);
    }

    private void OnLocationChanged(object? sender, EventArgs e)
    {
        if (_settingMode || !IsLoaded) return;
        if (_mode == "dock")
        {
            // Windows reports the off-screen minimize point through
            // GetWindowRect; persisting it would move the dock to the corner
            // on the next launch. The restore path reports the real box again.
            if (WindowState == WindowState.Minimized) return;
            if (!TryReadDockPixels(out var leftPx, out var topPx)) return;
            _dockLeftPx = leftPx;
            _dockTopPx = topPx;
            _hasDockPosition = true;
            // A native drag is snapped and saved when it ends; persisting every
            // intermediate point would restore a place the user never settled on.
            if (_nativeDragActive) return;
            _dockSaveTimer?.Stop();
            _dockSaveTimer?.Start();
            return;
        }

        // The full window keeps its own geometry. A fullscreen box is not the
        // user's windowed placement, so it must never overwrite it.
        if (_mode == "full" && !_fullscreen && WindowState == WindowState.Normal)
        {
            CaptureFullPlacement();
            if (_nativeDragActive) return;
            // The minimum size belongs to the monitor the window now occupies;
            // a move to a smaller display must not keep the old floor.
            ApplyFullMinimumSize(GetFullTargetMonitor());
            _fullSaveTimer?.Stop();
            _fullSaveTimer?.Start();
        }
    }

    // A minimize/maximize/restore from any source (a window control, Windows
    // itself, Alt+Space) must not leave a fullscreen window at a stale box.
    private void OnWindowStateChanged(object? sender, EventArgs e)
    {
        var state = WindowState;
        if (state == WindowState.Minimized && _lastWindowState == WindowState.Maximized)
            _minimizedFromMaximized = true;
        else if (state != WindowState.Minimized)
            _minimizedFromMaximized = false;
        _lastWindowState = state;
        // Recorded before the host-owned guard returns, so a transition the
        // host asked for and one Windows performed are both visible in the log.
        RecordWindowStateTransition(_settingWindowState || _settingMode ? "host" : "native");
        if (_settingWindowState || !IsLoaded) return;

        // A maximize or restore the host did not perform (Win+Up, the system
        // menu, a Snap gesture, a taskbar command) is the user's choice for the
        // full surface, so it is persisted with the box to return to. The
        // programmatic transitions above are skipped by _settingWindowState.
        if (_mode == "full" && !_fullscreen && !_settingMode && state != WindowState.Minimized)
        {
            var presentation = state == WindowState.Maximized
                ? WindowPresentation.Maximized
                : WindowPresentation.Normal;
            if (presentation != _fullPresentation)
            {
                _fullPresentation = presentation;
                CaptureFullPlacement();
                SaveFullPlacement();
            }
        }

        // A display/DPI re-placement that waited while the window was minimized
        // is applied now that Windows has given it a real placement box.
        if (WindowState != WindowState.Minimized && _pendingPlacement)
        {
            _pendingPlacement = false;
            if (!_fullscreen)
            {
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (!IsLoaded || _lifecycle.ExitCommitted || _fullscreen) return;
                    if (WindowState == WindowState.Minimized)
                    {
                        // Minimized again before the deferred placement ran;
                        // keep the request for the next restore.
                        _pendingPlacement = true;
                        return;
                    }
                    SetMode(_mode, force: true, animate: false);
                }), DispatcherPriority.Loaded);
            }
        }

        if (_fullscreen)
        {
            // Windows itself can maximize a fullscreen window (Win+Up). A
            // maximized state would shrink it to the work area, so the genuine
            // fullscreen box is re-asserted as the normal state.
            if (WindowState == WindowState.Maximized)
            {
                _settingWindowState = true;
                try { WindowState = WindowState.Normal; }
                finally { _settingWindowState = false; }
            }
            if (WindowState != WindowState.Minimized)
            {
                Dispatcher.BeginInvoke(new Action(ApplyFullscreenBounds), DispatcherPriority.Loaded);
            }
        }
        else if (_mode != "full" && WindowState == WindowState.Maximized)
        {
            // The dock and the popup are fixed-size surfaces. A native maximize
            // (Win+Up, a shell command) must not leave the window maximized
            // while the page still paints a dock or a popup.
            _settingWindowState = true;
            try { WindowState = WindowState.Normal; }
            finally { _settingWindowState = false; }
        }
        NotifyWindowState();
    }

    private void LoadDockPosition()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\ShavinCalendar", writable: false);
            if (key is null) return;
            if (key.GetValue("DockPosition") is string canonical &&
                DockPosition.TryParseCanonical(canonical, out var leftPx, out var topPx))
            {
                _dockLeftPx = leftPx;
                _dockTopPx = topPx;
                _hasDockPosition = true;
                return;
            }

            // Builds before canonical storage wrote DIPs of whatever monitor the
            // dock was on, without recording which one. The primary scale is the
            // best guess and the clamp on placement keeps a wrong guess on screen.
            if (key.GetValue("DockLeft") is string legacyLeft && key.GetValue("DockTop") is string legacyTop &&
                DockPosition.TryParse(legacyLeft, legacyTop, out var leftDip, out var topDip))
            {
                var scale = DockGeometry.SafeScale(GetMonitors()[0].Scale);
                _dockLeftPx = DockGeometry.ToPhysical(leftDip, scale);
                _dockTopPx = DockGeometry.ToPhysical(topDip, scale);
                _hasDockPosition = true;
                AppLog.Info("Migrated a legacy DIP dock position to canonical device pixels.");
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
            key.SetValue("DockPosition", DockPosition.FormatCanonical(_dockLeftPx, _dockTopPx), RegistryValueKind.String);
        }
        catch (Exception error)
        {
            AppLog.Exception("SaveDockPosition", error);
        }
    }

    // A popup position is a user choice only when a real drag saved it. The
    // value is parsed with the same invariant canonical form as the dock, so a
    // damaged or newer value falls back to the dock-relative default instead of
    // moving the popup to an unusable point.
    private void LoadPopupPosition()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\ShavinCalendar", writable: false);
            if (key?.GetValue(PopupPositionValueName) is string canonical &&
                DockPosition.TryParseCanonical(canonical, out var leftPx, out var topPx))
            {
                _popupLeftPx = leftPx;
                _popupTopPx = topPx;
                _hasPopupPosition = true;
            }
        }
        catch (Exception error)
        {
            AppLog.Exception("LoadPopupPosition", error);
        }
    }

    private void SavePopupPosition()
    {
        if (!_hasPopupPosition) return;
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\ShavinCalendar", writable: true);
            key?.SetValue(PopupPositionValueName, DockPosition.FormatCanonical(_popupLeftPx, _popupTopPx), RegistryValueKind.String);
        }
        catch (Exception error)
        {
            AppLog.Exception("SavePopupPosition", error);
        }
    }

    private void ClampDockPosition()
    {
        if (!_hasDockPosition) return;
        ApplyDockPlacement();
        SaveDockPosition();
    }

    private void LoadFullPlacement()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\ShavinCalendar", writable: false);
            if (key?.GetValue("FullWindowPlacement") is string text &&
                WindowPlacementText.TryParse(text, out var placement, out var presentation))
            {
                _fullPlacement = placement;
                _fullPresentation = presentation;
                _hasFullPlacement = true;
            }
        }
        catch (Exception error)
        {
            AppLog.Exception("LoadFullPlacement", error);
        }
    }

    private void SaveFullPlacement()
    {
        if (!_hasFullPlacement) return;
        try
        {
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\ShavinCalendar", writable: true);
            key?.SetValue(
                "FullWindowPlacement",
                WindowPlacementText.Format(_fullPlacement, _fullPresentation),
                RegistryValueKind.String);
        }
        catch (Exception error)
        {
            AppLog.Exception("SaveFullPlacement", error);
        }
    }

    // The normal full-window box is captured before a maximize or a fullscreen
    // transition. While maximized, RestoreBounds is the windowed box the user
    // would return to, so it is the value that survives the round-trip.
    private WindowPlacement CaptureFullPlacement()
    {
        WindowPlacement placement;
        if (WindowState == WindowState.Maximized)
        {
            var restore = RestoreBounds;
            var scale = WindowDpiScale();
            placement = new WindowPlacement(
                DockGeometry.ToPhysical(restore.Left, scale),
                DockGeometry.ToPhysical(restore.Top, scale),
                Math.Max(1, restore.Width),
                Math.Max(1, restore.Height));
        }
        else if (TryReadWindowPixels(out var rect))
        {
            var width = ActualWidth > 0 ? ActualWidth : Width;
            var height = ActualHeight > 0 ? ActualHeight : Height;
            placement = new WindowPlacement(rect.Left, rect.Top, Math.Max(1, width), Math.Max(1, height));
        }
        else
        {
            var scale = WindowDpiScale();
            placement = new WindowPlacement(
                DockGeometry.ToPhysical(Left, scale),
                DockGeometry.ToPhysical(Top, scale),
                Math.Max(1, Width),
                Math.Max(1, Height));
        }

        _fullPlacement = placement;
        _hasFullPlacement = true;
        return placement;
    }

    // The fullscreen box is the monitor bounds, not the work area. The monitor
    // is the one the full window currently occupies, so a user who moved the
    // window to another display gets fullscreen there; a display that was
    // unplugged falls back to the nearest remaining one.
    private MonitorWorkArea GetFullscreenMonitorBounds()
    {
        var workAreas = GetMonitors();
        var bounds = MonitorMap.Bounds(WindowDpiScale());
        if (bounds.Count == 0) return GetDockMonitor();
        if (bounds.Count != workAreas.Count) return bounds[0];

        var index = -1;
        if (TryReadWindowPixels(out var rect))
        {
            index = DockGeometry.FindMonitorIndex(
                workAreas, rect.Left, rect.Top, rect.Right - rect.Left, rect.Bottom - rect.Top);
        }
        if (index < 0)
        {
            var placement = _hasFullPlacement
                ? _fullPlacement
                : new WindowPlacement(_dockLeftPx, _dockTopPx, _dockWidth, _dockHeight);
            index = DockGeometry.FindMonitorIndexForPlacement(workAreas, placement);
        }
        return bounds[Math.Max(0, index)];
    }

    private void ApplyFullscreenBounds()
    {
        // A minimized window has no meaningful monitor rectangle (Windows
        // reports the off-screen minimize point), so the box is re-derived
        // when the window is restored instead of here.
        if (WindowState == WindowState.Minimized) return;
        _pendingPlacement = false;
        var monitor = GetFullscreenMonitorBounds();
        var box = WindowPresentationPlanner.FullscreenBox(monitor);
        var scale = DockGeometry.SafeScale(monitor.Scale);
        var widthPx = DockGeometry.ToPhysical(box.WidthDip, scale);
        var heightPx = DockGeometry.ToPhysical(box.HeightDip, scale);

        var previousSetting = _settingMode;
        _settingMode = true;
        try
        {
            Width = box.WidthDip;
            Height = box.HeightDip;
            var handle = new WindowInteropHelper(this).Handle;
            if (handle == IntPtr.Zero ||
                !NativeMethods.TrySetWindowBounds(handle, box.LeftPx, box.TopPx, widthPx, heightPx, topmost: true))
            {
                var dipScale = WindowDpiScale();
                Left = DockGeometry.ToDip(box.LeftPx, dipScale);
                Top = DockGeometry.ToDip(box.TopPx, dipScale);
            }
        }
        finally
        {
            _settingMode = previousSetting;
        }

        UpdateLayout();
        ApplyWindowRegion();
    }

    // The window's real device-pixel rectangle is the canonical truth: it stays
    // correct while the pointer drags the dock across monitors with different
    // scales, where WPF's DIP coordinates change meaning mid-gesture.
    private bool TryReadDockPixels(out double leftPx, out double topPx)
    {
        if (TryReadWindowPixels(out var rect))
        {
            leftPx = rect.Left;
            topPx = rect.Top;
            return true;
        }

        var scale = WindowDpiScale();
        leftPx = DockGeometry.ToPhysical(Left, scale);
        topPx = DockGeometry.ToPhysical(Top, scale);
        return double.IsFinite(leftPx) && double.IsFinite(topPx);
    }

    private bool TryReadWindowPixels(out NativeMethods.WindowRect rect)
    {
        rect = default;
        var handle = new WindowInteropHelper(this).Handle;
        return handle != IntPtr.Zero &&
               NativeMethods.TryGetWindowRect(handle, out rect) &&
               double.IsFinite(rect.Left) && double.IsFinite(rect.Top) &&
               double.IsFinite(rect.Right) && double.IsFinite(rect.Bottom);
    }

    // Places the dock from its canonical position, clamped into the work area of
    // the monitor that owns it, and refreshes the canonical value so a display
    // that disappeared is never written back.
    private void ApplyDockPlacement()
    {
        var area = GetDockMonitor();
        var (leftPx, topPx) = DockPointPx(area);
        var placement = DockGeometry.PlaceDock(leftPx, topPx, _dockWidth, _dockHeight, area, DockSnap.EdgeMargin);
        _dockLeftPx = placement.LeftPx;
        _dockTopPx = placement.TopPx;
        if (_mode != "dock") return;
        ApplyWindowPosition(placement.LeftPx, placement.TopPx);
    }

    // Position in device pixels and size in DIPs. A DIP position would be
    // reinterpreted with another scale when the window lands on a display with a
    // different DPI, which is what moved the dock between sessions.
    private void ApplyPlacement(WindowPlacement placement)
    {
        Width = placement.WidthDip;
        Height = placement.HeightDip;
        ApplyWindowPosition(placement.LeftPx, placement.TopPx);
    }

    private void ApplyWindowPosition(double leftPx, double topPx)
    {
        var handle = new WindowInteropHelper(this).Handle;
        var previousSetting = _settingMode;
        _settingMode = true;
        try
        {
            if (handle != IntPtr.Zero && NativeMethods.TrySetWindowPosition(handle, leftPx, topPx)) return;
            // Before the handle exists WPF is the only writer, so the DIP of the
            // current monitor is the closest approximation.
            var scale = WindowDpiScale();
            Left = DockGeometry.ToDip(leftPx, scale);
            Top = DockGeometry.ToDip(topPx, scale);
        }
        finally { _settingMode = previousSetting; }
    }

    // Window.DragMove() asks the WPF window to run its own move loop, which
    // needs WPF to have observed the button press. A press that starts inside
    // the WebView2 surface can leave that state stale (or already released by
    // the time the bridge message is handled), so the move is followed from the
    // global cursor instead: it works for the dock and both desktop windows and
    // keeps the canonical device-pixel position exact across mixed DPI.
    private bool TryNativeDrag()
    {
        // Every reason to refuse the gesture is read before the window is
        // touched. The refusal used to be decided after a maximized window had
        // already been restored, so a gesture that was over on arrival produced
        // a Normal/Maximized round trip (and persisted the restored box) for a
        // window that never moved. A refusal is a no-op now.
        var plan = WindowDragPolicy.Plan(ReadDragFacts());
        if (!plan.Accepted)
        {
            ReportDragRefusal(plan.Refusal);
            return false;
        }

        _nativeDragActive = true;
        try
        {
            // A title-bar drag on a maximized window restores it first; without
            // this SetWindowPos would leave the maximized box where Windows put
            // it. The dock is never maximized, so this only affects Full.
            if (plan.RestoreFromMaximized) RestoreFromMaximizedForDrag();
            var moved = RunDragLoop();
            // A click that never travelled or Escape must put a maximized window
            // back instead of leaving it restored.
            if (!moved && plan.RestoreFromMaximized && !_fullscreen && _mode == "full" &&
                WindowState == WindowState.Normal)
            {
                ReMaximizeAfterDrag();
            }
            return moved;
        }
        catch (Exception error)
        {
            AppLog.Exception("NativeWindowDrag", error);
            return false;
        }
        finally
        {
            _nativeDragActive = false;
        }
    }

    // Host-owned state change: OnWindowStateChanged must not read it as the
    // user's maximize/restore, so it is not logged as Source=native and not
    // persisted as a presentation choice.
    private void SetWindowStateForDrag(WindowState state)
    {
        _settingWindowState = true;
        try { WindowState = state; }
        finally { _settingWindowState = false; }
    }

    // Restoring a maximized Full window for a title-bar drag. Windows would put
    // the restored box at its old restore-down position, so the pointer would
    // jump away from the header. The box is placed first so the pointer keeps
    // the same relative position over the title bar it had on the maximized
    // window (WindowRestoreAnchor), and the drag loop then follows from there.
    private void RestoreFromMaximizedForDrag()
    {
        // Read the pointer, the maximized box and the restore-down box before
        // Windows changes them. The restore-down box is kept so a press that
        // never moves can re-maximize without saving the anchored position as
        // the user's restore size.
        var hasCursor = NativeMethods.TryGetCursorPosition(out var cursorX, out var cursorY);
        var hasMaximized = TryReadWindowPixels(out var maximized);
        var restore = RestoreBounds;
        var captured = CaptureFullPlacement();
        // A maximized window that Windows reports without a restore box would
        // capture a 1x1 box; the documented 1100x780 size is used instead.
        var hasRestoreBox = !restore.IsEmpty && restore.Width >= 1 && restore.Height >= 1;
        _dragRestorePlacement = hasRestoreBox
            ? captured
            : captured with { WidthDip = FullWidth, HeightDip = FullHeight };
        var restoreWidthDip = _dragRestorePlacement.WidthDip;
        var restoreHeightDip = _dragRestorePlacement.HeightDip;

        SetWindowStateForDrag(WindowState.Normal);
        if (!hasCursor || !hasMaximized) return;

        var monitors = GetMonitors();
        var index = DockGeometry.FindMonitorIndex(
            monitors, maximized.Left, maximized.Top,
            maximized.Right - maximized.Left, maximized.Bottom - maximized.Top);
        if (index < 0) return;
        var scale = DockGeometry.SafeScale(monitors[index].Scale);
        var (left, top) = WindowRestoreAnchor.Anchor(
            cursorX, cursorY,
            maximized.Left, maximized.Top, maximized.Right - maximized.Left,
            DockGeometry.ToPhysical(restoreWidthDip, scale),
            DockGeometry.ToPhysical(restoreHeightDip, scale),
            monitors[index]);
        ApplyWindowPosition(left, top);
    }

    // A press that never moved puts the maximized window back. The maximized
    // presentation is saved once with its restore-down box, and the page is
    // told the new presentation, because host-owned changes are not notified
    // by OnWindowStateChanged.
    private void ReMaximizeAfterDrag()
    {
        _fullPlacement = _dragRestorePlacement;
        _hasFullPlacement = true;
        SetWindowStateForDrag(WindowState.Maximized);
        _fullPresentation = WindowPresentation.Maximized;
        SaveFullPlacement();
        NotifyWindowState();
    }

    // The facts the drag policy decides from, read without touching the window.
    private WindowDragFacts ReadDragFacts() => new(
        Fullscreen: _fullscreen,
        AlreadyDragging: _nativeDragActive,
        CursorAvailable: NativeMethods.TryGetCursorPosition(out _, out _),
        ButtonDown: NativeMethods.IsLeftButtonDown(),
        WindowAvailable: TryReadWindowPixels(out _),
        Maximized: WindowState == WindowState.Maximized);

    // Diagnostics only: the mode, the presentation name and numeric geometry.
    // It never reads the document, a preference or any user-authored text.
    private WindowStateSnapshot CaptureWindowSnapshot()
    {
        var presentation = _fullscreen
            ? WindowPresentation.Fullscreen
            : WindowState == WindowState.Maximized ? WindowPresentation.Maximized : WindowPresentation.Normal;
        var minimized = WindowState == WindowState.Minimized;
        if (TryReadWindowPixels(out var rect))
        {
            return new WindowStateSnapshot(
                _mode,
                presentation,
                minimized,
                rect.Left,
                rect.Top,
                ActualWidth > 0 ? ActualWidth : Width,
                ActualHeight > 0 ? ActualHeight : Height);
        }
        return new WindowStateSnapshot(_mode, presentation, minimized, double.NaN, double.NaN, Width, Height);
    }

    // One line per real transition, plus at most one repeat warning per episode,
    // so a Normal/Maximized sequence can be counted and attributed instead of
    // inferred. A repeated pair inside the tracker window is reported once.
    private void RecordWindowStateTransition(string source)
    {
        var snapshot = CaptureWindowSnapshot();
        var previous = _lastWindowSnapshot;
        var changed = previous.Presentation != snapshot.Presentation ||
            previous.Minimized != snapshot.Minimized ||
            !string.Equals(previous.Mode, snapshot.Mode, StringComparison.Ordinal);
        if (!changed) return;
        // The first sample is the baseline, not a transition.
        if (string.Equals(previous.Mode, WindowStateSnapshot.Unknown.Mode, StringComparison.Ordinal))
        {
            _lastWindowSnapshot = snapshot;
            return;
        }
        _lastWindowSnapshot = snapshot;
        var repeats = _windowTransitions.Record(Environment.TickCount64, previous.Presentation, snapshot.Presentation);
        AppLog.Info(WindowDiagnostics.StateChanged(source, repeats, previous, snapshot));
        if (!WindowTransitionTracker.IsRepeating(repeats))
        {
            _windowRepeatingReported = false;
            return;
        }
        if (_windowRepeatingReported) return;
        _windowRepeatingReported = true;
        AppLog.Warning(WindowDiagnostics.StateRepeating(
            source, repeats, WindowTransitionTracker.FlapWindowMs, snapshot));
    }

    // One bounded line per refusal, plus at most one burst warning while the
    // same gesture keeps being refused, so the reported "Code=0000 events" can
    // be counted from the log without it flooding.
    private void ReportDragRefusal(WindowDragRefusal refusal)
    {
        var state = CaptureWindowSnapshot();
        AppLog.Warning(WindowDiagnostics.DragRefused(refusal, state));
        var count = _dragRefusals.Record(Environment.TickCount64, WindowEventCounter.DefaultWindowMs);
        if (!WindowEventCounter.IsBurst(count))
        {
            _dragRefusalBurstReported = false;
            return;
        }
        if (_dragRefusalBurstReported) return;
        _dragRefusalBurstReported = true;
        AppLog.Warning(
            WindowDiagnostics.DragRefusedBurst(count, WindowEventCounter.DefaultWindowMs, state));
    }

    // The loop runs on a dispatcher frame so the window keeps repainting and
    // the process never looks hung; Escape cancels and restores the start box.
    private bool RunDragLoop()
    {
        var handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero)
        {
            ReportDragRefusal(WindowDragRefusal.WindowUnavailable);
            return false;
        }
        if (!NativeMethods.TryGetCursorPosition(out var cursorX, out var cursorY))
        {
            ReportDragRefusal(WindowDragRefusal.CursorUnavailable);
            return false;
        }
        if (!NativeMethods.IsLeftButtonDown())
        {
            // The fast gesture was released before the bridge message arrived;
            // moving now would jump the window to a stale point.
            ReportDragRefusal(WindowDragRefusal.ButtonReleased);
            return false;
        }
        if (!TryReadWindowPixels(out var start))
        {
            ReportDragRefusal(WindowDragRefusal.WindowUnavailable);
            return false;
        }

        // A save armed before the press must not write an intermediate point
        // while the window is still travelling. A refused drag above leaves the
        // pending save intact because the window never moved.
        _dockSaveTimer?.Stop();
        _fullSaveTimer?.Stop();

        var startLeft = start.Left;
        var startTop = start.Top;
        var lastLeft = double.NaN;
        var lastTop = double.NaN;
        var moved = false;
        var cancelled = false;

        var frame = new DispatcherFrame();
        var timer = new DispatcherTimer(DispatcherPriority.Render)
        {
            Interval = TimeSpan.FromMilliseconds(8)
        };
        timer.Tick += (_, _) =>
        {
            if (NativeMethods.IsKeyDown(NativeMethods.VirtualKeyEscape))
            {
                cancelled = true;
                frame.Continue = false;
                return;
            }
            if (!NativeMethods.IsLeftButtonDown())
            {
                frame.Continue = false;
                return;
            }
            if (!NativeMethods.TryGetCursorPosition(out var x, out var y)) return;

            var (left, top) = DockDragFollow.Follow(startLeft, startTop, cursorX, cursorY, x, y);
            if (DockDragFollow.Moved(startLeft, startTop, left, top, 0.5)) moved = true;
            // A stationary pointer must not repaint the window every tick.
            if (left != lastLeft || top != lastTop)
            {
                lastLeft = left;
                lastTop = top;
                NativeMethods.TrySetWindowPosition(handle, left, top);
            }
        };

        timer.Start();
        try { Dispatcher.PushFrame(frame); }
        finally { timer.Stop(); }

        if (cancelled)
        {
            NativeMethods.TrySetWindowPosition(handle, startLeft, startTop);
            // The move updated the canonical dock/full box on every tick; put
            // the start box back so a cancelled drag cannot persist the point
            // the pointer reached before Escape.
            if (_mode == "dock" && TryReadDockPixels(out var dockLeft, out var dockTop))
            {
                _dockLeftPx = dockLeft;
                _dockTopPx = dockTop;
                _hasDockPosition = true;
                SaveDockPosition();
            }
            else if (_mode == "full" && !_fullscreen)
            {
                CaptureFullPlacement();
                SaveFullPlacement();
            }
            AppLog.Info(WindowDiagnostics.DragCancelled(CaptureWindowSnapshot()));
            return false;
        }

        AppLog.Info(WindowDiagnostics.DragCompleted(moved, CaptureWindowSnapshot()));
        return moved;
    }

    // A drag ends when the move loop returns (it runs until the button is
    // released). Snap only then, so the window does not stick to an edge while
    // the pointer is still moving, and persist the snapped position so the next
    // start restores exactly what the user sees.
    private void CompleteDockDrag()
    {
        if (_mode != "dock" || !IsLoaded) return;
        if (!TryReadDockPixels(out var leftPx, out var topPx)) return;
        _dockLeftPx = leftPx;
        _dockTopPx = topPx;
        _hasDockPosition = true;
        SnapDockPosition();
        _dockSaveTimer?.Stop();
        SaveDockPosition();
    }

    // A full-window drag has no edge snapping: the desktop window goes exactly
    // where the user released it. The box is captured and persisted so the next
    // open and the next fullscreen round-trip return to the same place.
    private void CompleteWindowDrag()
    {
        if (_mode != "full" || _fullscreen || !IsLoaded) return;
        if (WindowState != WindowState.Normal) return;
        // A maximized title-drag that moved has been restored by now; its
        // presentation is the normal one the user moved the window to.
        _fullPresentation = WindowPresentation.Normal;
        CaptureFullPlacement();
        ApplyFullMinimumSize(GetFullTargetMonitor());
        _fullSaveTimer?.Stop();
        SaveFullPlacement();
        NotifyWindowState();
    }

    // A popup drag has no edge snapping, but the dropped box is clamped into
    // the work area that owns it and then persisted, so the next open restores
    // the same place and an off-screen release can never strand the popup.
    private void CompletePopupDrag()
    {
        if (_mode != "popup" || !IsLoaded) return;
        if (WindowState != WindowState.Normal) return;
        if (!TryReadWindowPixels(out var rect)) return;
        var area = GetDockMonitor();
        var (dockLeftPx, dockTopPx) = DockPointPx(area);
        var placement = DockGeometry.ResolvePopup(
            true, rect.Left, rect.Top, dockLeftPx, dockTopPx, _dockWidth, _dockHeight,
            _popupWidth, _popupHeight, GetMonitors(), area);
        ApplyPlacement(placement);
        UpdateLayout();
        ApplyWindowRegion();
        _popupLeftPx = placement.LeftPx;
        _popupTopPx = placement.TopPx;
        _hasPopupPosition = true;
        SavePopupPosition();
        AppLog.Info("Popup position saved.");
    }

    private void ApplyDeferredDragReplacement()
    {
        if (!_pendingReplacementAfterDrag) return;
        _pendingReplacementAfterDrag = false;
        if (_mode == "dock")
        {
            ApplyDockPlacement();
            SaveDockPosition();
        }
        else if (_mode == "full")
        {
            if (_fullscreen) ApplyFullscreenBounds();
            else SetMode("full", force: true, activate: false, animate: false);
        }
        else if (_mode == "popup")
        {
            SetMode("popup", force: true, activate: false, animate: false);
        }
    }

    private void SnapDockPosition()
    {
        if (!_hasDockPosition) return;
        var area = GetDockMonitor();
        var scale = DockGeometry.SafeScale(area.Scale);
        var work = area.InDip();
        var result = DockSnap.Snap(DockGeometry.ToDip(_dockLeftPx, scale), DockGeometry.ToDip(_dockTopPx, scale),
            _dockWidth, _dockHeight, work.Left, work.Top, work.Right, work.Bottom, _dockSnapDistance);
        _dockLeftPx = DockGeometry.ToPhysical(result.Left, scale);
        _dockTopPx = DockGeometry.ToPhysical(result.Top, scale);
        ApplyWindowPosition(_dockLeftPx, _dockTopPx);
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        if (_webReady) return;
        try
        {
            SetMode(_mode, force: true);
            AppPaths.EnsureRoot();
            Directory.CreateDirectory(AppPaths.WebView2Folder);
            Directory.CreateDirectory(Path.Combine(AppPaths.RootPath, "Logs"));

            var runtimeVersion = CoreWebView2Environment.GetAvailableBrowserVersionString();
            if (string.IsNullOrWhiteSpace(runtimeVersion))
                throw new InvalidOperationException("Microsoft Edge WebView2 Runtime is not installed.");

            var environment = await CreateWebViewEnvironmentAsync();
            await WebView.EnsureCoreWebView2Async(environment);
            ConfigureWebView();
            WebView.CoreWebView2.Navigate(WebAppUrl);
            // Keep a popup/full request that arrived before WebView2 finished
            // initializing (external launch, tray or hotkey) instead of forcing
            // the window back to the dock.
            SetMode(_mode, force: true);
            SetupTray();
            StartBackupScheduler();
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

    // Fluent overlay scrollbars are the Windows 11 surface and, unlike the
    // classic Chromium scrollbar, they do not paint a black track under a light
    // page. The stylesheet still owns the thumb/track colours; this only picks
    // the native scrollbar shape. An older runtime that rejects the option
    // falls back to the default style instead of failing startup.
    private static async Task<CoreWebView2Environment> CreateWebViewEnvironmentAsync()
    {
        try
        {
            var options = new CoreWebView2EnvironmentOptions
            {
                ScrollBarStyle = CoreWebView2ScrollbarStyle.FluentOverlay
            };
            return await CoreWebView2Environment.CreateAsync(
                userDataFolder: AppPaths.WebView2Folder, options: options);
        }
        catch (Exception error)
        {
            AppLog.Exception("WebViewScrollbarStyle", error);
            return await CoreWebView2Environment.CreateAsync(userDataFolder: AppPaths.WebView2Folder);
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
        // The CSP already refuses an off-host request; this is the host-side
        // backstop for the same rule (ADR-004, SEC-03).  Filtering every
        // context keeps a future page-initiated request from leaving the app
        // even if a CSP directive is relaxed by mistake.
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += OnWebResourceRequested;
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
        // delivery state must not suppress the new handshake, and a modal or
        // pin from the old document must not keep the host opacity hold.
        _uiReady = false;
        _initialDataSent = false;
        _initialDataDelivered = false;
        _deliveredHandshakeId = null;
        _overlayOpen = false;
        _popupPinned = false;
        _dialogOpen = false;
        // The new document has not reported its caption yet, so the previous
        // geometry must not stay a native drag handle.
        _windowChrome = WindowChrome.None;
        ApplyEffectiveOpacity();
        // The new document reports its own pointer boundary, so the previous
        // session's dim state must not survive a reload.
        RestartDockIdleDimming();
    }

    // Only the local app host may serve a resource.  `data:`, `blob:` and the
    // other non-network schemes stay untouched so a bundled asset still loads;
    // every http(s)/ws(s)/ftp/file request to another origin is refused.
    private void OnWebResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var uri)) return;
        var scheme = uri.Scheme.ToLowerInvariant();
        var isNetworkScheme = scheme is "http" or "https" or "ws" or "wss" or "ftp" or "file";
        if (!isNetworkScheme) return;
        if (scheme == "https" && uri.Host.Equals(WebHost, StringComparison.OrdinalIgnoreCase)) return;

        e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
            null, 403, "Blocked", "Content-Type: text/plain; charset=utf-8");
        AppLog.Warning($"Blocked a WebView resource request to an untrusted origin. Scheme={scheme}; Host={uri.Host}");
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
            if (!IsTrustedWebSource(e.Source))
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
                    DeliverPendingQuickCapture();
                    DeliverPendingReminderTick();
                    break;
                case "save":
                    await HandleSaveAsync(message, requestId);
                    break;
                case "saveEmergency":
                    await HandleSaveEmergencyAsync(message, requestId);
                    break;
                case "emergencyState":
                    await HandleEmergencyStateAsync(requestId);
                    break;
                case "recoverEmergency":
                    await HandleRecoverEmergencyAsync(requestId);
                    break;
                case "discardEmergency":
                    await HandleDiscardEmergencyAsync(requestId);
                    break;
                case "mode":
                    // Hover-open passes activate:false so the popup appears
                    // without stealing focus from the foreground window; the
                    // source lets the host start cursor tracking only for that
                    // gesture (UX-DOCK-01).
                    SetMode(GetString(message.Root, "mode") ?? "dock",
                        activate: GetBool(message.Root, "activate", true),
                        source: GetString(message.Root, "source") ?? "user");
                    break;
                case "uiState":
                    // Both fields are optional so an older payload that only
                    // reports overlayOpen still works.
                    var overlayBefore = _overlayOpen;
                    if (message.Root.TryGetProperty("overlayOpen", out var overlayOpen))
                        _overlayOpen = overlayOpen.ValueKind == JsonValueKind.True;
                    if (message.Root.TryGetProperty("popupPinned", out var popupPinned))
                        _popupPinned = popupPinned.ValueKind == JsonValueKind.True;
                    // Opening or closing a modal changes readability, not the
                    // stored setting, so only the effective opacity is refreshed.
                    if (_overlayOpen != overlayBefore)
                    {
                        ApplyEffectiveOpacity();
                        // A dialog owns the screen while it is open; the dock is
                        // never dimmed behind it (SHV-11).
                        if (_overlayOpen) CancelDockIdleDimming();
                        else RestartDockIdleDimming();
                    }
                    break;
                case "drag":
                {
                    // The move loop runs until the button is released and
                    // refuses a gesture that was already over when the bridge
                    // message arrived. A refused drag must not snap or persist
                    // anything, so completion only runs for a real move.
                    var accepted = TryNativeDrag();
                    if (accepted)
                    {
                        if (_mode == "dock") CompleteDockDrag();
                        else if (_mode == "popup") CompletePopupDrag();
                        else CompleteWindowDrag();
                    }
                    ApplyDeferredDragReplacement();
                    // The native move can swallow the pointerup, so the UI is
                    // told the gesture is over (and whether it moved) instead
                    // of waiting for an event that may never arrive. The id is
                    // the one the drag message carried, so a stale reply cannot
                    // reset a later gesture.
                    var dragId = GetInt(message.Root, "dragId") ?? 0;
                    _ = ExecuteScriptAsync(
                        "window.ShavinHost && window.ShavinHost.dockDragEnded && " +
                        $"window.ShavinHost.dockDragEnded({dragId}, {(accepted ? "true" : "false")});");
                    break;
                }
                case "windowChrome":
                    ApplyWindowChrome(message.Root);
                    break;
                case "fullscreen":
                    // The UI asks for an explicit state so a stale control
                    // cannot toggle the wrong way.
                    if (GetBool(message.Root, "enabled", !_fullscreen)) EnterFullscreen();
                    else ExitFullscreen();
                    break;
                case "maximize":
                    SetMaximized(GetBool(message.Root, "enabled", WindowState != WindowState.Maximized));
                    break;
                case "minimize":
                    MinimizeWindow();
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
                case "attachFile":
                    await HandleAttachFileAsync(requestId);
                    break;
                case "attachmentStatus":
                    await HandleAttachmentStatusAsync(message, requestId);
                    break;
                case "purgeAttachments":
                    await HandlePurgeAttachmentsAsync(message, requestId);
                    break;
                case "openAttachment":
                    await HandleOpenAttachmentAsync(message, requestId);
                    break;
                case "saveFile":
                    await HandleSaveFileAsync(message, requestId);
                    break;
                case "backup":
                    await HandleBackupAsync(requestId);
                    break;
                case "backupHealth":
                    await HandleBackupHealthAsync(requestId);
                    break;
                case "storageUsage":
                    await HandleStorageUsageAsync(requestId);
                    break;
                case "listBackups":
                    await HandleListBackupsAsync(requestId);
                    break;
                case "restoreBackup":
                    await HandleRestoreAsync(message, requestId);
                    break;
                case "createEncryptedBackup":
                    await HandleCreateEncryptedBackupAsync(message, requestId);
                    break;
                case "restoreEncryptedBackup":
                    await HandleRestoreEncryptedBackupAsync(message, requestId);
                    break;
                case "dailyStatus":
                    await HandleDailyStatusAsync(requestId);
                    break;
                case "dailyPickRoot":
                    await HandleDailyPickRootAsync(requestId);
                    break;
                case "dailySetRoot":
                    await HandleDailySetRootAsync(message, requestId);
                    break;
                case "dailyResetRoot":
                    await HandleDailyResetRootAsync(requestId);
                    break;
                case "dailyReadNote":
                    await HandleDailyReadNoteAsync(message, requestId);
                    break;
                case "dailySaveNote":
                    await HandleDailySaveNoteAsync(message, requestId);
                    break;
                case "dailyAttachFile":
                    await HandleDailyAttachFileAsync(message, requestId);
                    break;
                case "dailyListDays":
                    await HandleDailyListDaysAsync(requestId);
                    break;
                case "dailyMigrateNotes":
                    await HandleDailyMigrateNotesAsync(message, requestId);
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
                    _lastNotificationKind = GetString(message.Root, "kind");
                    _lastNotificationRecordId = GetString(message.Root, "recordId");
                    ShowNotification(
                        GetString(message.Root, "title") ?? "Shavin Calendar",
                        GetString(message.Root, "body") ?? string.Empty);
                    var capability = NotificationProbe.Read();
                    // The UI explains a disabled system instead of assuming the
                    // delivery worked (P5-04 / AC-4).
                    await RespondAsync(requestId, new
                    {
                        ok = capability.Available,
                        error = capability.Available ? null : "system-disabled",
                        capability = new { available = capability.Available, reason = capability.Reason }
                    });
                    break;
                case "reminderPlan":
                    await HandleReminderPlanAsync(message, requestId);
                    break;
                case "reminderSchedulerState":
                    await RespondAsync(requestId, ReminderSchedulerPayload());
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
                    var theme = GetString(message.Root, "theme");
                    // IsLightThemeName knows every light identity (Day Glass and
                    // Nordic); high contrast owns its own opaque surface.
                    _themeDark = !IsLightThemeName(theme);
                    _highContrast = string.Equals(theme, "high-contrast", StringComparison.OrdinalIgnoreCase);
                    WindowEffects.Apply(this, _themeDark, OpaqueSurface);
                    WindowEffects.SetSquareCorners(this, _mode == "full");
                    // High contrast (the theme or Windows forced colours) keeps
                    // the dock fully opaque, so the dim state is re-evaluated
                    // instead of being left painted from the previous theme.
                    RestartDockIdleDimming();
                    break;
                case "motion":
                    // Reduced motion and high contrast skip the native entrance
                    // fade; the page owns the same rule for its own transitions.
                    _reducedMotion = GetBool(message.Root, "reduced");
                    break;
                case "dockSize":
                    ApplyDockSize(GetString(message.Root, "size"));
                    break;
                case "popupSize":
                    ApplyPopupSize(GetString(message.Root, "size"));
                    break;
                case "opacity":
                    ApplyWindowOpacity(GetInt(message.Root, "value"));
                    break;
                case "dockSnap":
                    ApplyDockSnapDistance(GetInt(message.Root, "distance"));
                    break;
                // Dock idle dimming (SHV-11).  The three values are clamped here
                // again because a bridge payload is untrusted input.
                case "dockIdle":
                    ApplyDockIdleDimming(
                        GetBool(message.Root, "enabled"),
                        GetInt(message.Root, "delayMs"),
                        GetInt(message.Root, "opacity"));
                    break;
                // A pointer boundary over the island.  It restores at once and
                // only starts the delay; the host still samples the real cursor
                // before it dims, so a stale boundary cannot dim the dock under
                // a pointer the page no longer sees.
                case "dockPointer":
                    SetDockPointerInside(GetBool(message.Root, "inside"));
                    break;
                case "quickCapture":
                    OpenQuickCapture();
                    await RespondAsync(requestId, HotkeyStatePayload());
                    break;
                case "hotkey":
                    ApplyHotkey(GetBool(message.Root, "enabled", true), GetString(message.Root, "gesture"), notifyUi: true);
                    await RespondAsync(requestId, HotkeyStatePayload());
                    break;
                case "hotkeyState":
                    await RespondAsync(requestId, HotkeyStatePayload());
                    break;
                case "dataPath":
                    await RespondAsync(requestId, new { ok = true, path = AppPaths.DataPath });
                    break;
                case "openReleasesPage":
                    await HandleOpenReleasesPageAsync(requestId);
                    break;
                case "appInfo":
                    await RespondAsync(requestId, BuildAppInfoPayload());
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

    /// <summary>
    /// A bridge message is accepted only when the document that posted it is the
    /// local app origin.  The sender URI comes from the message event; the
    /// top-level <see cref="CoreWebView2.Source"/> is only a fallback for a
    /// WebView2 build that reports an empty sender.
    /// </summary>
    private bool IsTrustedWebSource(string? senderSource)
    {
        var source = string.IsNullOrEmpty(senderSource) ? WebView.CoreWebView2?.Source : senderSource;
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
            var load = await _shards.LoadAsync();
            _storageReadOnlyReason = load.ReadOnly ? load.ReadOnlyReason : null;
            string? quarantine = null;
            if (load.PrimaryInvalid)
                quarantine = await _store.QuarantinePrimaryAsync();

            object payload;
            if (load.Data.ValueKind == JsonValueKind.Undefined)
            {
                payload = new
                {
                    // Kept in sync with `SCHEMA_VERSION` in Web/js/core/storage.js
                    // by tests-js/bridge-contract.test.js.
                    schemaVersion = 5,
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
            // A reloaded UI must paint the real fullscreen/maximized state even
            // when the host never left the full surface.
            NotifyWindowState();

            if (load.LoadedFromBackup || quarantine is not null)
            {
                var message = load.LoadedFromBackup
                    ? "داده اصلی قابل خواندن نبود؛ نسخه پشتیبان معتبر بارگذاری شد. فایل اصلی دست‌نخورده کنار گذاشته شد."
                    : load.Warning ?? "داده اصلی قابل خواندن نبود.";
                await SendHostEventAsync(new { type = "warning", message });
            }
            if (load.ReadOnly)
            {
                // Fail closed: the page may render what was readable, but the
                // host refuses every save until the set verifies again.
                AppLog.Warning($"Storage opened read-only. Reason={load.ReadOnlyReason ?? "unknown"}; Issues={load.Issues.Count}");
                await SendHostEventAsync(new { type = "warning", key = "storageReadOnlyShards" });
            }
            else
            {
                // Remove staging files and generations no manifest or verified
                // backup needs.  An untrusted inventory deletes nothing.
                _shards.RecoverIncomplete(() => _backups.ReferencedShardGenerations());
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

        var reason = BridgeMessageValidator.ReadSaveReason(message.Root);
        var migration = reason == "migration";
        if (_storageReadOnlyReason is not null)
        {
            // A shard set that did not verify is never overwritten.
            AppLog.Warning($"Save refused: storage is read-only. Reason={_storageReadOnlyReason}");
            var readOnlyCode = JsonSerializer.Serialize(_storageReadOnlyReason);
            await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.saveConfirmed(false, {readOnlyCode});");
            await RespondAsync(requestId, new { ok = false, error = _storageReadOnlyReason });
            return;
        }

        var result = await _shards.SaveAsync(message.Data.Value, migration);
        if (result.Ok)
        {
            _lastSaveAt = DateTimeOffset.Now;
            AppLog.Info($"Data saved. Reason={reason}; Migration={migration}; Layout={result.Layout}; Generation={result.Generation}; WrittenShards={result.WrittenShards}");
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

    // The emergency journal is a rescue path, not a second primary: it is only
    // written when the normal save refused the document.  The payload is the
    // user's whole document, so only a result code and a byte count are logged.
    private async Task HandleSaveEmergencyAsync(BridgeMessage message, string? requestId)
    {
        if (!_initialDataDelivered)
        {
            await RespondAsync(requestId, new { ok = false, error = "handshake-not-ready" });
            return;
        }
        if (message.Data is null || message.Data.Value.ValueKind != JsonValueKind.Object)
        {
            await RespondAsync(requestId, new { ok = false, error = "invalid-data" });
            return;
        }

        var result = await _emergency.SaveAsync(message.Data.Value);
        if (result.Ok)
            AppLog.Warning($"Emergency journal written. Bytes={result.Size}");
        else
            AppLog.Error("EmergencySave", result.Error ?? "unknown");
        await RespondAsync(requestId, new { ok = result.Ok, size = result.Size, error = result.Error });
    }

    private async Task HandleEmergencyStateAsync(string? requestId)
    {
        try
        {
            var inspection = await _emergency.InspectAsync();
            var primaryExists = File.Exists(_store.DataPath);
            await RespondAsync(requestId, new
            {
                ok = true,
                exists = inspection.Exists,
                valid = inspection.Valid,
                reason = inspection.Reason,
                createdAt = inspection.CreatedAt?.ToString("O"),
                size = inspection.Size,
                newerThanPrimary = inspection.NewerThanPrimary,
                primaryExists,
                primaryUpdatedAt = primaryExists
                    ? new DateTimeOffset(File.GetLastWriteTimeUtc(_store.DataPath), TimeSpan.Zero).ToString("O")
                    : null
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("EmergencyState", error);
            await RespondAsync(requestId, new { ok = false, error = "emergency-state-failed" });
        }
    }

    // The store creates and verifies the `pre-recovery` safety backup before it
    // hands the journal's document back; the UI performs the single save and
    // only a successful save may delete the journal.
    private async Task HandleRecoverEmergencyAsync(string? requestId)
    {
        try
        {
            var result = await _emergency.RecoverAsync(_store);
            if (result.Ok)
            {
                _storageReadOnlyReason = null;
                AppLog.Info($"Emergency journal recovered for the UI. SafetyBackup={(result.SafetyBackup is null ? "none" : "created")}");
            }
            else
                AppLog.Warning($"Emergency recovery refused. Reason={result.Error ?? "unknown"}");
            await RespondAsync(requestId, new
            {
                ok = result.Ok,
                data = result.Ok ? (object)result.Data : null,
                safetyBackup = result.SafetyBackup,
                error = result.Error
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("EmergencyRecover", error);
            await RespondAsync(requestId, new { ok = false, error = "emergency-recover-failed" });
        }
    }

    private async Task HandleDiscardEmergencyAsync(string? requestId)
    {
        var ok = await _emergency.DiscardAsync();
        AppLog.Info($"Emergency journal discard requested. Ok={ok}");
        await RespondAsync(requestId, new { ok });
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

    // The picker is the only way a file enters the store, and the UI never sees
    // or sends a file-system path: it receives the metadata of the managed copy.
    private async Task HandleAttachFileAsync(string? requestId)
    {
        _dialogOpen = true;
        try
        {
            using var dialog = new Forms.OpenFileDialog
            {
                Title = "افزودن پیوست",
                CheckFileExists = true,
                Multiselect = false,
                Filter = "تصویر (*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp)|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp|" +
                         "PDF (*.pdf)|*.pdf|همه فایل‌ها (*.*)|*.*"
            };
            if (dialog.ShowDialog() != Forms.DialogResult.OK)
            {
                await RespondAsync(requestId, new { ok = false, cancelled = true });
                return;
            }

            var result = await _attachments.ImportAsync(dialog.FileName);
            if (!result.Ok || result.File is null)
            {
                // Only the reason code is logged: an attachment name can be
                // personal content, so it never reaches the diagnostic log.
                AppLog.Warning($"Attachment import refused. Reason={result.Error ?? AttachmentStore.CopyFailed}");
                await RespondAsync(requestId, new { ok = false, error = result.Error ?? AttachmentStore.CopyFailed });
                return;
            }

            var file = result.File;
            AppLog.Info($"Attachment stored. Size={file.SizeBytes}; Extension={file.Extension}");
            await RespondAsync(requestId, new
            {
                ok = true,
                attachment = new
                {
                    storedId = file.Id,
                    name = file.Name,
                    extension = file.Extension,
                    mime = file.Mime,
                    sizeBytes = file.SizeBytes,
                    sha256 = file.Sha256
                }
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("AttachFile", error);
            await RespondAsync(requestId, new { ok = false, error = AttachmentStore.CopyFailed });
        }
        finally
        {
            _dialogOpen = false;
        }
    }

    // Existence and size are cheap; the hash is only recomputed when the UI asks
    // for a verification pass, so rendering a record never reads every file.
    private async Task HandleAttachmentStatusAsync(BridgeMessage message, string? requestId)
    {
        try
        {
            var verify = GetBool(message.Root, "verify");
            var statuses = new List<object>();
            if (message.Root.TryGetProperty("items", out var items) && items.ValueKind == JsonValueKind.Array)
            {
                var count = 0;
                foreach (var item in items.EnumerateArray())
                {
                    if (++count > AttachmentPolicy.MaxAttachmentsPerRecord) break;
                    if (item.ValueKind != JsonValueKind.Object) continue;
                    long? size = item.TryGetProperty("sizeBytes", out var sizeElement) &&
                                 sizeElement.ValueKind == JsonValueKind.Number && sizeElement.TryGetInt64(out var parsedSize)
                        ? parsedSize
                        : null;
                    var status = await _attachments.InspectAsync(
                        GetString(item, "storedId"), GetString(item, "extension"), size,
                        verify ? GetString(item, "sha256") : null);
                    statuses.Add(new
                    {
                        storedId = status.Id,
                        state = status.State switch
                        {
                            AttachmentFileState.Ok => "ok",
                            AttachmentFileState.Changed => "changed",
                            _ => "missing"
                        }
                    });
                }
            }
            await RespondAsync(requestId, new { ok = true, statuses });
        }
        catch (Exception error)
        {
            AppLog.Exception("AttachmentStatus", error);
            await RespondAsync(requestId, new { ok = false, statuses = Array.Empty<object>() });
        }
    }

    /// <summary>
    /// Permanent attachment removal for the Trash (SHV-05).  The UI sends the
    /// store ids it proved unreferenced, but the host does not take that proof
    /// on trust: it re-scans the persisted document and keeps every id that
    /// still appears there, and it keeps every candidate when the document
    /// cannot be read or parsed.  Only counts and codes reach the log.
    /// </summary>
    private async Task HandlePurgeAttachmentsAsync(BridgeMessage message, string? requestId)
    {
        var candidates = new List<string>();
        if (message.Root.TryGetProperty("storedIds", out var list) && list.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in list.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.String) continue;
                var id = item.GetString();
                if (AttachmentPolicy.IsValidStoreId(id)) candidates.Add(id!);
                if (candidates.Count >= 500) break;
            }
        }
        if (candidates.Count == 0)
        {
            await RespondAsync(requestId, new
            {
                ok = true, deleted = 0, retained = Array.Empty<string>(), failed = Array.Empty<string>()
            });
            return;
        }

        string documentJson;
        try
        {
            documentJson = File.Exists(AppPaths.DataPath) ? await File.ReadAllTextAsync(AppPaths.DataPath) : string.Empty;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            AppLog.Warning($"Attachment purge skipped. Reason=document-unreadable; Candidates={candidates.Count}");
            await RespondAsync(requestId, new
            {
                ok = false, error = "document-unreadable", deleted = 0, retained = candidates,
                failed = Array.Empty<string>()
            });
            return;
        }

        var scan = AttachmentReferenceIndex.Scan(documentJson);
        if (!scan.Ok)
        {
            // Without a complete reference scan no file may be deleted; the
            // caller is told these are retained, not orphans to retry blindly.
            AppLog.Warning($"Attachment purge skipped. Reason={scan.Error}; Candidates={candidates.Count}");
            await RespondAsync(requestId, new
            {
                ok = false, error = scan.Error, deleted = 0, retained = candidates,
                failed = Array.Empty<string>()
            });
            return;
        }

        var result = _attachments.PurgeUnreferenced(candidates, scan.ReferencedStoredIds);
        AppLog.Info($"Attachment purge. Deleted={result.Deleted}; Retained={result.Retained}; Failed={result.Failed.Count}; Candidates={candidates.Count}");
        await RespondAsync(requestId, new
        {
            ok = true,
            deleted = result.Deleted,
            retained = candidates.Where((id) => scan.ReferencedStoredIds.Contains(id)).ToArray(),
            failed = result.Failed
        });
    }

    // Opens the managed copy, never a path supplied by the UI: the id must be a
    // store id and the resolved path must still sit inside the store.
    private async Task HandleOpenAttachmentAsync(BridgeMessage message, string? requestId)
    {
        try
        {
            var path = _attachments.ResolveStoredPath(GetString(message.Root, "storedId"), GetString(message.Root, "extension"));
            if (path is null || !File.Exists(path))
            {
                await RespondAsync(requestId, new { ok = false, error = "missing-file" });
                return;
            }
            // The store may hold a file imported before the active-content list
            // grew, so the extension is re-checked here instead of trusting the
            // record (R-13).
            if (AttachmentPolicy.IsBlockedExtension(path))
            {
                AppLog.Warning("Refused to open a stored attachment with an active-content extension.");
                await RespondAsync(requestId, new { ok = false, error = "unsafe-type" });
                return;
            }
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
            await RespondAsync(requestId, new { ok = true });
        }
        catch (Exception error)
        {
            AppLog.Exception("OpenAttachment", error);
            await RespondAsync(requestId, new { ok = false, error = "open-failed" });
        }
    }

    // ---------- user-selectable daily storage (P2) ----------

    /// <summary>
    /// The store's own state: location, whether it was the user's choice, and
    /// whether the volume and the folder are reachable.  Read-only: asking never
    /// creates a folder.
    /// </summary>
    private async Task HandleDailyStatusAsync(string? requestId)
    {
        try
        {
            var status = await Task.Run(() => _daily.Status());
            await RespondAsync(requestId, new
            {
                ok = true,
                root = status.Root,
                isCustom = status.IsCustom,
                volume = status.Volume,
                volumeAvailable = status.VolumeAvailable,
                rootExists = status.RootExists,
                writable = status.Writable,
                problem = status.Problem,
                state = status.State
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailyStatus", error);
            await RespondAsync(requestId, new { ok = false, error = "daily-status-failed" });
        }
    }

    /// <summary>
    /// The native folder picker.  It opens on a normal folder dialog (which can
    /// create a new folder and reach any ready drive, including F:), needs no
    /// administrator rights, and the chosen path is validated before it is
    /// accepted: a path inside the application folder, on a missing drive or in
    /// a folder this process cannot write is refused with a code.
    /// </summary>
    private async Task HandleDailyPickRootAsync(string? requestId)
    {
        _dialogOpen = true;
        try
        {
            using var dialog = new Forms.FolderBrowserDialog
            {
                Description = "پوشه ذخیره‌سازی یادداشت‌های روزانه را انتخاب کنید",
                UseDescriptionForTitle = true,
                ShowNewFolderButton = true,
                SelectedPath = Directory.Exists(_daily.Root) ? _daily.Root : string.Empty
            };
            if (dialog.ShowDialog() != Forms.DialogResult.OK)
            {
                await RespondAsync(requestId, new { ok = false, cancelled = true });
                return;
            }
            var validation = await _daily.SetRootAsync(dialog.SelectedPath, createIfMissing: true);
            AppLog.Info($"Daily root selection. Ok={validation.Ok}; Code={validation.Code}");
            await RespondAsync(requestId, new
            {
                ok = validation.Ok,
                root = validation.Root,
                exists = validation.Exists,
                created = validation.Created,
                error = validation.Ok ? null : validation.Code,
                status = DailyStatusPayload()
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailyPickRoot", error);
            await RespondAsync(requestId, new { ok = false, error = "daily-pick-failed" });
        }
        finally
        {
            _dialogOpen = false;
        }
    }

    /// <summary>
    /// Accepts a root the user typed instead of picked.  The same validation
    /// runs, and an existing folder is never created implicitly here: only the
    /// picker creates the folder the user just chose.
    /// </summary>
    private async Task HandleDailySetRootAsync(BridgeMessage message, string? requestId)
    {
        try
        {
            var path = GetString(message.Root, "path");
            var create = GetBool(message.Root, "create", false);
            var validation = await _daily.SetRootAsync(path, createIfMissing: create);
            AppLog.Info($"Daily root set. Ok={validation.Ok}; Code={validation.Code}");
            await RespondAsync(requestId, new
            {
                ok = validation.Ok,
                root = validation.Root,
                exists = validation.Exists,
                created = validation.Created,
                error = validation.Ok ? null : validation.Code,
                status = DailyStatusPayload()
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailySetRoot", error);
            await RespondAsync(requestId, new { ok = false, error = "daily-set-root-failed" });
        }
    }

    private async Task HandleDailyResetRootAsync(string? requestId)
    {
        try
        {
            var settings = await _daily.ResetRootAsync();
            await RespondAsync(requestId, new
            {
                ok = true,
                root = settings.Root,
                isCustom = settings.IsCustom,
                status = DailyStatusPayload()
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailyResetRoot", error);
            await RespondAsync(requestId, new { ok = false, error = "daily-reset-root-failed" });
        }
    }

    private async Task HandleDailyReadNoteAsync(BridgeMessage message, string? requestId)
    {
        try
        {
            var iso = GetString(message.Root, "date");
            var record = await _daily.ReadNoteAsync(iso ?? string.Empty);
            if (record is null)
            {
                await RespondAsync(requestId, new { ok = false, error = "invalid-date" });
                return;
            }
            await RespondAsync(requestId, new
            {
                ok = true,
                date = record.Iso,
                text = record.Text,
                sha256 = record.Sha256,
                bytes = record.Bytes
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailyReadNote", error);
            await RespondAsync(requestId, new { ok = false, error = "daily-read-failed" });
        }
    }

    /// <summary>
    /// One note write.  The answer is the store's own verdict: a failed write,
    /// a failed read-back or an unavailable drive is reported as a code, never as
    /// success, and the note text never reaches the log.
    /// </summary>
    private async Task HandleDailySaveNoteAsync(BridgeMessage message, string? requestId)
    {
        try
        {
            var iso = GetString(message.Root, "date");
            var text = GetString(message.Root, "text") ?? string.Empty;
            var result = await _daily.SaveNoteAsync(iso ?? string.Empty, text);
            if (result.Ok)
            {
                AppLog.Info($"Daily note saved. CreatedFolder={result.CreatedFolder}; Bytes={result.Bytes}");
            }
            else
            {
                AppLog.Warning($"Daily note refused. Reason={result.Error ?? "write-failed"}");
            }
            await RespondAsync(requestId, new
            {
                ok = result.Ok,
                date = result.Iso,
                sha256 = result.Sha256,
                bytes = result.Bytes,
                createdFolder = result.CreatedFolder,
                deleted = result.Deleted,
                error = result.Error
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailySaveNote", error);
            await RespondAsync(requestId, new { ok = false, error = "write-failed" });
        }
    }

    /// <summary>
    /// Stores one attachment inside the day folder the caller names.  The source
    /// file is opened read-only and never moved; an existing file with the same
    /// name is never overwritten (the copy gets the next free name).
    /// </summary>
    private async Task HandleDailyAttachFileAsync(BridgeMessage message, string? requestId)
    {
        _dialogOpen = true;
        try
        {
            var iso = GetString(message.Root, "date");
            if (DailyStoragePolicy.FolderNameForDate(iso) is null)
            {
                await RespondAsync(requestId, new { ok = false, error = "invalid-date" });
                return;
            }
            using var dialog = new Forms.OpenFileDialog
            {
                Title = "افزودن پیوست به پوشه روز",
                CheckFileExists = true,
                Multiselect = false,
                Filter = "همه فایل‌ها (*.*)|*.*"
            };
            if (dialog.ShowDialog() != Forms.DialogResult.OK)
            {
                await RespondAsync(requestId, new { ok = false, cancelled = true });
                return;
            }
            var result = await _daily.ImportAttachmentAsync(iso!, dialog.FileName);
            if (result.Ok)
            {
                AppLog.Info($"Daily attachment stored. Bytes={result.Bytes}; Date={iso}");
            }
            else
            {
                AppLog.Warning($"Daily attachment refused. Reason={result.Error ?? "write-failed"}");
            }
            await RespondAsync(requestId, new
            {
                ok = result.Ok,
                date = result.Iso,
                fileName = result.FileName,
                bytes = result.Bytes,
                sha256 = result.Sha256,
                error = result.Error
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailyAttachFile", error);
            await RespondAsync(requestId, new { ok = false, error = "write-failed" });
        }
        finally
        {
            _dialogOpen = false;
        }
    }

    private async Task HandleDailyListDaysAsync(string? requestId)
    {
        try
        {
            var days = await Task.Run(() => _daily.ListDays());
            await RespondAsync(requestId, new
            {
                ok = true,
                days = days.Select(day => new
                {
                    date = day.Iso,
                    hasNote = day.HasNote,
                    noteBytes = day.NoteBytes,
                    attachments = day.Attachments,
                    // The note text travels with the listing so the page can
                    // refill the index its derived views read; the folder stays
                    // the one home of the text and nothing is written back.
                    text = day.Text
                }).ToArray()
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailyListDays", error);
            await RespondAsync(requestId, new { ok = false, error = "daily-list-failed" });
        }
    }

    /// <summary>
    /// The one controlled migration of the notes the document already holds.
    /// The host answers with the keys it verified in their folders; only those
    /// may leave the document, and anything failed stays where it is.
    /// </summary>
    private async Task HandleDailyMigrateNotesAsync(BridgeMessage message, string? requestId)
    {
        try
        {
            var notes = new Dictionary<string, string>(StringComparer.Ordinal);
            var count = 0;
            if (message.Root.TryGetProperty("notes", out var payload) && payload.ValueKind == JsonValueKind.Object)
            {
                foreach (var property in payload.EnumerateObject())
                {
                    if (++count > 20000) break;
                    if (property.Value.ValueKind != JsonValueKind.String) continue;
                    notes[property.Name] = property.Value.GetString() ?? string.Empty;
                }
            }
            var result = await _daily.MigrateLegacyNotesAsync(notes);
            AppLog.Info(
                $"Daily note migration. Migrated={result.Migrated.Count}; AlreadyPresent={result.AlreadyPresent.Count}; " +
                $"Conflicts={result.PreservedAsConflict.Count}; Failed={result.Failed.Count}");
            await RespondAsync(requestId, new
            {
                ok = true,
                migrated = result.Migrated,
                alreadyPresent = result.AlreadyPresent,
                conflicts = result.PreservedAsConflict,
                failed = result.Failed.Select(issue => new { key = issue.Key, reason = issue.Reason }).ToArray()
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("DailyMigrateNotes", error);
            await RespondAsync(requestId, new { ok = false, error = "daily-migrate-failed" });
        }
    }

    private object DailyStatusPayload()
    {
        var status = _daily.Status();
        return new
        {
            root = status.Root,
            isCustom = status.IsCustom,
            volume = status.Volume,
            volumeAvailable = status.VolumeAvailable,
            rootExists = status.RootExists,
            writable = status.Writable,
            problem = status.Problem,
            state = status.State
        };
    }

    private async Task HandleSaveFileAsync(BridgeMessage message, string? requestId)
    {
        _dialogOpen = true;
        try
        {
            var name = GetString(message.Root, "name") ?? "ShavinCalendar.ics";
            var content = GetString(message.Root, "content") ?? string.Empty;
            // A normal export keeps its documented cap.  The unsaved-document
            // export (SHV-03) is the user's only copy of a document the save
            // path refused, so it uses the emergency bound instead of being
            // rejected for the same size that caused the failure.
            var unsaved = GetBool(message.Root, "unsaved", false);
            var limit = unsaved ? AppPaths.MaxEmergencyBytes : AppPaths.MaxExportBytes;
            if (Encoding.UTF8.GetByteCount(content) > limit)
            {
                await RespondAsync(requestId, new { ok = false, error = "too-large", limit });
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
            var result = await Task.Run(() => _backups.CreateAsync(BackupPolicy.Manual));
            RetentionOutcome? retention = null;
            if (result.Ok)
            {
                retention = await Task.Run(() => _backups.ApplyRetentionAsync());
                AppLog.Info(
                    $"Manual backup created and verified. Retention={retention.Reason}; Deleted={retention.Deleted.Count}; Failed={retention.Failed.Count}");
            }
            else if (!result.Busy)
            {
                AppLog.Warning($"Manual backup failed. Error={result.Error ?? "unknown"}");
            }
            await RespondAsync(requestId, new
            {
                ok = result.Ok,
                path = result.Path,
                busy = result.Busy,
                error = result.Error,
                verified = result.Record?.Verified == true,
                sha256 = result.Record?.Sha256
            });
            if (result.Ok) await PushBackupHealthAsync();
        }
        catch (Exception error)
        {
            AppLog.Exception("Backup", error);
            await RespondAsync(requestId, new { ok = false, error = "backup-failed" });
        }
    }

    // Aggregate usage (SHV-07): the core document, the year shards, Trash and
    // the attachment copies are measured separately, so the settings surface
    // never reports one 5 MiB ceiling for a sharded set.
    private async Task HandleStorageUsageAsync(string? requestId)
    {
        try
        {
            var usage = await Task.Run(() => _shards.Usage());
            await RespondAsync(requestId, new
            {
                ok = true,
                usage = new
                {
                    coreBytes = usage.RootBytes,
                    shardBytes = usage.ShardBytes,
                    attachmentBytes = usage.AttachmentBytes,
                    trashBytes = usage.TrashBytes,
                    trashRecords = usage.TrashRecords,
                    totalBytes = usage.TotalBytes,
                    shardFiles = usage.ShardFiles,
                    largestFileId = usage.LargestFileId,
                    largestFileBytes = usage.LargestFileBytes,
                    maxFileBytes = AppPaths.MaxShardBytes,
                    maxTotalBytes = AppPaths.StorageTotalMaxBytes
                }
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("StorageUsage", error);
            await RespondAsync(requestId, new { ok = false, error = "storage-usage-failed" });
        }
    }

    private async Task HandleBackupHealthAsync(string? requestId)
    {
        try
        {
            var inventory = await Task.Run(() => _backups.Inspect());
            var health = BackupHealthReport.Build(inventory, _backupScheduler.State, DateTimeOffset.Now);
            var backups = inventory.Entries.Select(BackupEntryPayload).ToArray();
            await RespondAsync(requestId, new
            {
                ok = true,
                health = BackupHealthPayload(health),
                trusted = inventory.Trusted,
                backups
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("BackupHealth", error);
            await RespondAsync(requestId, new { ok = false, error = "backup-health-failed" });
        }
    }

    private async Task HandleListBackupsAsync(string? requestId)
    {
        try
        {
            var inventory = await Task.Run(() => _backups.Inspect());
            var backups = inventory.Entries.Select(BackupEntryPayload).ToArray();
            await RespondAsync(requestId, new { ok = true, backups });
        }
        catch (Exception error)
        {
            AppLog.Exception("ListBackups", error);
            await RespondAsync(requestId, new { ok = false, backups = Array.Empty<object>(), error = "list-failed" });
        }
    }

    /// <summary>
    /// Opens the fixed release page in the default browser (ADR-017).  The
    /// address is the compiled <see cref="ReleaseInfo.ReleasesUrl"/> constant and
    /// it is re-checked here, so no caller can hand the shell a different
    /// address; the log carries a code, never the URL.
    /// </summary>
    private async Task HandleOpenReleasesPageAsync(string? requestId)
    {
        if (!ReleaseInfo.IsCanonicalReleasesUrl(ReleaseInfo.ReleasesUrl))
        {
            AppLog.Warning("Release page refused. Reason=not-canonical");
            await RespondAsync(requestId, new { ok = false, error = "open-failed" });
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo(ReleaseInfo.ReleasesUrl) { UseShellExecute = true });
            AppLog.Info("Release page opened.");
            await RespondAsync(requestId, new { ok = true });
        }
        catch (Exception error)
        {
            AppLog.Warning($"Release page failed. Code={error.GetType().Name}");
            await RespondAsync(requestId, new { ok = false, error = "open-failed" });
        }
    }

    /// <summary>
    /// Read-only build identity for the About panel.  The version is the
    /// compiled assembly metadata (derived from VERSION.txt), the architecture
    /// is the running process and the build date is the timestamp of the
    /// installed executable; nothing here comes from the document or from a
    /// preference.
    /// </summary>
    private static object BuildAppInfoPayload()
    {
        var assembly = typeof(App).Assembly;
        var version = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion
            ?? assembly.GetName().Version?.ToString()
            ?? string.Empty;
        string? buildDate = null;
        try
        {
            var path = Environment.ProcessPath;
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) path = assembly.Location;
            if (!string.IsNullOrEmpty(path) && File.Exists(path))
                buildDate = File.GetLastWriteTimeUtc(path).ToString("O", CultureInfo.InvariantCulture);
        }
        catch (Exception error)
        {
            AppLog.Warning($"Build date unavailable. Code={error.GetType().Name}");
        }

        return new
        {
            ok = true,
            version,
            buildDate,
            architecture = RuntimeInformation.ProcessArchitecture.ToString().ToLowerInvariant()
        };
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
            // PrepareRestoreAsync validates the backup, verifies its hash and
            // creates + verifies a safety backup before any data is returned.
            var result = await Task.Run(() => _backups.PrepareRestoreAsync(name));
            if (result.Ok)
                AppLog.Info($"Restore prepared with a verified safety backup. Attachments={result.Attachments.Count}");
            else
                AppLog.Warning($"Restore refused. Error={result.Error ?? "unknown"}");
            await RespondAsync(requestId, new
            {
                ok = result.Ok,
                data = result.Ok ? result.Data : (JsonElement?)null,
                safetyBackup = result.SafetyBackup,
                error = result.Error,
                attachments = result.Attachments.Select(item => new { storedId = item.StoredId, state = item.State }).ToArray()
            });
            if (result.Ok)
            {
                // A verified restore is the recovery path of a read-only shard
                // set; the next save rebuilds the generation from the logical
                // document it returns.
                _storageReadOnlyReason = null;
                await PushBackupHealthAsync();
            }
        }
        catch (Exception error)
        {
            AppLog.Exception("RestoreBackup", error);
            await RespondAsync(requestId, new { ok = false, error = "restore-failed" });
        }
    }

    private static object BackupEntryPayload(BackupInventoryEntry entry) => new
    {
        name = entry.Name,
        size = entry.SizeBytes,
        modified = entry.CreatedAt,
        state = entry.State,
        reason = entry.Reason,
        verified = entry.IsVerified,
        managed = entry.Managed,
        shards = entry.ShardCount,
        missingShards = entry.MissingShardCount
    };

    // ---------- encrypted backup (BACKUP-UI-01) ----------

    /// <summary>
    /// Seals the newest verified plaintext backup into a container and copies
    /// that container to the file the user picked.  The passphrase exists only
    /// in this method's scope: it is never stored, logged, echoed back or
    /// written to disk, and the plaintext backup set stays untouched as the
    /// documented recovery path.
    /// </summary>
    private async Task HandleCreateEncryptedBackupAsync(BridgeMessage message, string? requestId)
    {
        var passphrase = GetString(message.Root, "passphrase") ?? string.Empty;
        if (!GetBool(message.Root, "acknowledgeUnrecoverable"))
        {
            await RespondAsync(requestId, new { ok = false, error = BackupEncryptionErrors.AcknowledgementRequired });
            return;
        }
        var problem = BackupEncryptionPolicy.PassphraseProblem(passphrase);
        if (problem is not null)
        {
            await RespondAsync(requestId, new { ok = false, error = problem });
            return;
        }

        _dialogOpen = true;
        try
        {
            var (source, backupError) = await EnsureVerifiedPlaintextBackupAsync();
            if (source is null)
            {
                await RespondAsync(requestId, new { ok = false, error = backupError });
                return;
            }

            using var dialog = new Forms.SaveFileDialog
            {
                Title = "ذخیره پشتیبان رمزشده",
                FileName = BackupEncryptionPolicy.ContainerName(source.Name),
                // The service refuses an existing target, so the dialog must not
                // offer an overwrite it would then reject.
                OverwritePrompt = false,
                AddExtension = true,
                Filter = "پشتیبان رمزشده شاوین (*.enc)|*.enc|همه فایل‌ها (*.*)|*.*"
            };
            if (dialog.ShowDialog() != Forms.DialogResult.OK)
            {
                await RespondAsync(requestId, new { ok = false, cancelled = true });
                return;
            }

            // The dialog just collected the explicit acknowledgement the switch
            // requires, so enabling here records that one decision only.  The
            // plan is checked first because EnableAsync is a no-op when refused,
            // and a silent no-op would surface later as "disabled".
            var plan = _encryption.PlanEnable(acknowledgeUnrecoverable: true);
            if (!plan.Allowed)
            {
                await RespondAsync(requestId, new
                {
                    ok = false,
                    error = plan.Error ?? BackupEncryptionErrors.EncryptionDisabled
                });
                return;
            }
            await _encryption.EnableAsync(acknowledgeUnrecoverable: true);
            var created = await _encryption.CreateAsync(source.Name, passphrase, acknowledgeUnrecoverable: true);
            if (!created.Ok || created.Record is null)
            {
                AppLog.Warning($"Encrypted backup refused. Error={created.Error ?? "unknown"}");
                await RespondAsync(requestId, new { ok = false, error = created.Error ?? "encryption-failed" });
                return;
            }

            var exported = await _encryption.ExportContainerAsync(created.Record.Name, dialog.FileName);
            if (!exported.Ok)
            {
                // Only the copy failed; the managed container is a valid artifact
                // and is kept.  No success is reported and no partial file stays.
                AppLog.Warning($"Encrypted backup export failed. Error={exported.Error ?? "unknown"}");
                await RespondAsync(requestId, new
                {
                    ok = false,
                    error = exported.Error ?? "export-failed",
                    name = created.Record.Name,
                    sizeBytes = created.Record.SizeBytes
                });
                return;
            }

            AppLog.Info(
                $"Encrypted backup exported. Size={exported.SizeBytes}; Iterations={created.Record.Iterations}; Verified={created.Record.Verified}");
            await RespondAsync(requestId, new
            {
                ok = true,
                path = exported.Path,
                name = created.Record.Name,
                sizeBytes = exported.SizeBytes,
                iterations = created.Record.Iterations,
                createdAt = created.Record.CreatedAt.ToString("o"),
                source = created.Record.SourceName
            });
        }
        catch (Exception error)
        {
            AppLog.Exception("CreateEncryptedBackup", error);
            await RespondAsync(requestId, new { ok = false, error = "encryption-failed" });
        }
        finally
        {
            _dialogOpen = false;
        }
    }

    /// <summary>
    /// The container source must be a verified plaintext backup.  When none
    /// exists yet, one manual backup is created and verified first, so the first
    /// encrypted backup a user makes is never sealed from an unverified file.
    /// </summary>
    private async Task<(BackupInventoryEntry? Source, string? Error)> EnsureVerifiedPlaintextBackupAsync()
    {
        var inventory = await Task.Run(() => _backups.Inspect());
        var newest = NewestVerified(inventory);
        if (newest is not null) return (newest, null);

        var created = await Task.Run(() => _backups.CreateAsync(BackupPolicy.Manual));
        if (!created.Ok || created.Record is null)
            return (null, created.Busy ? BackupEncryptionErrors.Busy : created.Error ?? "backup-failed");
        await PushBackupHealthAsync();
        var verified = NewestVerified(await Task.Run(() => _backups.Inspect()));
        return (verified, verified is null ? BackupEncryptionErrors.SourceNotVerified : null);
    }

    /// <summary>
    /// Authenticates and validates a container file the user picked, then hands
    /// the validated document back.  The host writes nothing over the live
    /// document: the UI asks for confirmation and applies the single replace
    /// through the same path a plaintext restore uses.  Only a result code is
    /// logged, never the passphrase or the decrypted content.
    /// </summary>
    private async Task HandleRestoreEncryptedBackupAsync(BridgeMessage message, string? requestId)
    {
        var passphrase = GetString(message.Root, "passphrase");
        if (string.IsNullOrEmpty(passphrase))
        {
            await RespondAsync(requestId, new { ok = false, error = BackupEncryptionErrors.PassphraseMissing });
            return;
        }

        _dialogOpen = true;
        try
        {
            using var dialog = new Forms.OpenFileDialog
            {
                Title = "انتخاب پشتیبان رمزشده",
                CheckFileExists = true,
                Multiselect = false,
                Filter = "پشتیبان رمزشده شاوین (*.enc)|*.enc|همه فایل‌ها (*.*)|*.*"
            };
            if (dialog.ShowDialog() != Forms.DialogResult.OK)
            {
                await RespondAsync(requestId, new { ok = false, cancelled = true });
                return;
            }

            if (new FileInfo(dialog.FileName).Length > BackupEncryptionPolicy.MaxContainerBytes)
            {
                await RespondAsync(requestId, new
                {
                    ok = false,
                    error = BackupEncryptionErrors.TooLarge,
                    limit = BackupEncryptionPolicy.MaxContainerBytes
                });
                return;
            }

            // Authentication (GCM tag), payload validation and the verified
            // pre-restore safety backup all happen inside this call.
            var restored = await _encryption.PrepareRestoreAsync(dialog.FileName, passphrase);
            if (restored.Ok)
                AppLog.Info($"Encrypted backup authenticated. SafetyBackup={restored.SafetyBackup is not null}");
            else
                AppLog.Warning($"Encrypted backup restore refused. Error={restored.Error ?? "unknown"}");

            await RespondAsync(requestId, new
            {
                ok = restored.Ok,
                data = restored.Ok ? restored.Data : (JsonElement?)null,
                safetyBackup = restored.SafetyBackup,
                error = restored.Error
            });
            if (restored.Ok) await PushBackupHealthAsync();
        }
        catch (Exception error)
        {
            AppLog.Exception("RestoreEncryptedBackup", error);
            await RespondAsync(requestId, new { ok = false, error = "restore-failed" });
        }
        finally
        {
            _dialogOpen = false;
        }
    }

    private static object BackupHealthPayload(BackupHealth health) => new
    {
        state = health.State,
        lastSuccessAt = health.LastSuccessAt?.ToString("o"),
        lastAttemptAt = health.LastAttemptAt?.ToString("o"),
        lastError = health.LastError,
        running = health.Running,
        verified = health.Verified,
        latestName = health.LatestName,
        nextDueAt = health.NextDueAt?.ToString("o"),
        verifiedCount = health.VerifiedCount,
        corruptCount = health.CorruptCount,
        totalCount = health.TotalCount,
        totalBytes = health.TotalBytes
    };

    // ---------- scheduled backup (P8-03) ----------

    /// <summary>
    /// One timer per process.  It only wakes the evaluation; the policy (due,
    /// interval, retry, overlap) lives in <see cref="BackupScheduler"/> and the
    /// newest verified backup on disk seeds it, so a relaunch inside the
    /// interval does not create another backup.
    /// </summary>
    private void StartBackupScheduler()
    {
        if (_backupTimer is not null || _backupScheduler.Initialized) return;
        _backupTimer = new DispatcherTimer { Interval = TimeSpan.FromMinutes(15) };
        _backupTimer.Tick += (_, _) => _ = EvaluateBackupAsync();
        _backupTimer.Start();
        _ = EvaluateBackupAsync();
    }

    private async Task EvaluateBackupAsync()
    {
        if (_lifecycle.ExitCommitted || _lifecycle.ShutdownInProgress) return;
        try
        {
            var inventory = await Task.Run(() => _backups.Inspect());
            if (!_backupScheduler.Initialized)
            {
                var recovered = await Task.Run(() => _backups.RecoverIncomplete());
                _backupScheduler.Initialize(NewestVerified(inventory)?.CreatedAt);
                if (recovered > 0)
                    AppLog.Info($"Backup recovery removed {recovered} incomplete artifact(s).");
                inventory = await Task.Run(() => _backups.Inspect());
            }

            var newest = NewestVerified(inventory);
            var now = DateTimeOffset.Now;
            var decision = _backupScheduler.Evaluate(now, File.Exists(_store.DataPath), newest is not null);
            if (decision.Action != BackupScheduleAction.Due) return;
            if (!_backupScheduler.TryBegin(now)) return;

            await PushBackupHealthAsync();
            var result = await Task.Run(() => _backups.CreateAsync(BackupPolicy.Scheduled));
            _backupScheduler.Complete(DateTimeOffset.Now, result.Ok, result.Error);
            if (result.Ok)
            {
                var retention = await Task.Run(() => _backups.ApplyRetentionAsync());
                AppLog.Info(
                    $"Scheduled backup created and verified. Reason={decision.Reason}; Retention={retention.Reason}; Deleted={retention.Deleted.Count}; Failed={retention.Failed.Count}");
            }
            else
            {
                AppLog.Warning($"Scheduled backup failed. Reason={decision.Reason}; Error={result.Error ?? "unknown"}");
            }
            await PushBackupHealthAsync();
        }
        catch (Exception error)
        {
            AppLog.Exception("ScheduledBackup", error);
        }
    }

    private static BackupInventoryEntry? NewestVerified(BackupInventory inventory) =>
        inventory.Entries
            .Where(entry => entry.Managed && entry.IsVerified)
            .OrderByDescending(entry => entry.CreatedAt)
            .FirstOrDefault();

    private async Task PushBackupHealthAsync()
    {
        if (!_uiReady || WebView.CoreWebView2 is null) return;
        try
        {
            var health = await Task.Run(() => _backups.Health(_backupScheduler.State));
            var payload = JsonSerializer.Serialize(BackupHealthPayload(health));
            await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.backupHealthChanged({payload});");
        }
        catch (Exception error)
        {
            AppLog.Exception("PushBackupHealth", error);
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

    private void SetMode(string? mode, bool force = false, bool activate = true, bool animate = true, string source = "user")
    {
        var next = mode is "dock" or "popup" or "full" ? mode : "dock";
        var previousMode = _mode;
        // Read the presentation before RestoreFromMinimized turns Minimized
        // into Normal; otherwise a maximized full window reopens windowed.
        var wasMaximized = WindowState == WindowState.Maximized || _minimizedFromMaximized || _pendingMaximized;
        // Any explicit surface request brings a minimized window back. Without
        // this, a tray entry or an external launch that asked for the already
        // current mode (especially the fullscreen full surface) returned early
        // and left the window minimized. A re-placement (animate:false) keeps
        // the window minimized instead.
        if (animate) RestoreFromMinimized();
        // A display change or a tray activation may ask for the full surface
        // while it is already fullscreen; re-apply the monitor box instead of
        // dropping back to a windowed full surface. This runs before the
        // same-mode return because restoring a minimized fullscreen window must
        // regain the monitor box rather than whatever Windows restored.
        if (next == "full" && _fullscreen)
        {
            _pendingPlacement = false;
            _pendingMaximized = false;
            ApplyFullscreenBounds();
            NotifyWindowState();
            if (activate && WindowState != WindowState.Minimized) Activate();
            return;
        }
        if (!force && _mode == next && IsVisible)
        {
            // The same-mode path still has to put a maximized full window back
            // into its presentation after RestoreFromMinimized made it normal.
            if (next == "full" && wasMaximized && WindowState != WindowState.Minimized)
                WindowState = WindowState.Maximized;
            if (WindowState != WindowState.Minimized)
            {
                _pendingPlacement = false;
                _pendingMaximized = false;
            }
            // An explicit activation request still reaches the window; a
            // hover-open passes activate:false and stays in the background.
            if (activate && next != "dock" && WindowState != WindowState.Minimized) Activate();
            // WPF rewrites the whole style when it changes the window frame, so
            // the caption bits are re-asserted on every request for the surface.
            if (next == "full") ApplyCaptionStyles(true);
            // Restoring from minimized is host-owned, so StateChanged does not
            // report it; send the current flags for the same-mode request and
            // re-apply the rounded region in case Windows dropped it.
            NotifyWindowState();
            if (next != "full") ApplyWindowRegion();
            return;
        }

        // Leaving the full surface is an explicit mode change: the fullscreen
        // state ends without restoring the old full-window box, because the
        // user asked for the dock or the popup instead.
        if (next != "full" && _fullscreen) LeaveFullscreenState();

        _mode = next;
        // The dock and the popup keep their rounded, transparent, page-dragged
        // shape; only the full surface has a native caption.
        if (next != "full") _windowChrome = WindowChrome.None;
        if (next == "dock")
        {
            // The dialog layer is page-owned and stays mounted when the window
            // returns to the dock (it is what keeps hover suppressed there), so
            // the host's opacity hold is cleared by the page's own overlay
            // message, never by the mode change.
            // A temporary pin ends with the popup session; the UI re-reports a
            // persisted pin when the popup opens again.
            _popupPinned = false;
        }

        // Every window is placed inside the work area of the monitor that owns
        // the dock, so a popup never spills onto a display with another scale.
        var area = GetDockMonitor();
        var (dockLeftPx, dockTopPx) = DockPointPx(area);
        // A full window the user has never placed opens maximized inside the
        // work area; afterwards it returns to the presentation the user left it
        // in, so a maximized full window reopens maximized and a resized one
        // reopens at its own box (WIN-WINDOW-01).
        var firstFullOpen = next == "full" && !_hasFullPlacement;
        var keepMaximized = next == "full" &&
            (wasMaximized || firstFullOpen || _fullPresentation == WindowPresentation.Maximized);
        // A display/DPI re-placement (animate:false) must not unminimize the
        // window; only an explicit surface request brings it back.
        var keepMinimized = WindowState == WindowState.Minimized && !animate;
        _pendingPlacement = keepMinimized;
        if (keepMinimized && keepMaximized) _pendingMaximized = true;
        else if (!keepMinimized) _pendingMaximized = false;
        var monitors = GetMonitors();
        WindowPlacement fullPlacement = default;
        MonitorWorkArea fullMonitor = area;
        if (next == "full")
        {
            // The stored full-window box wins over the centred default, and the
            // restore clamp keeps it visible after a resolution or monitor
            // change. A first run gets the documented 1100x780 box, maximized:
            // the box is what Restore returns to, not what the user first sees.
            var snapshot = firstFullOpen
                ? WindowPresentationPlanner.FirstOpen(area, FullWidth, FullHeight, FullMinWidth, FullMinHeight)
                : WindowPresentationPlanner.Capture(_fullPresentation, _fullPlacement);
            var restored = WindowPresentationPlanner.Restore(snapshot, monitors);
            fullPlacement = restored.Placement;
            _fullPresentation = restored.Presentation;
            var index = DockGeometry.FindMonitorIndexForPlacement(monitors, fullPlacement);
            fullMonitor = monitors[Math.Max(0, index)];
            _fullPlacement = fullPlacement;
            _hasFullPlacement = true;
            // A display change can clamp the box while the window is hidden or
            // minimized; persist the corrected box even if the user never moves
            // the window again.
            SaveFullPlacement();
        }

        _settingMode = true;
        _settingWindowState = true;
        // The dock and the popup are always-on-top tray surfaces; the full
        // window is not. Set it once here so returning from the popup does not
        // drop and re-raise the dock's z-order in the middle of a transition.
        Topmost = next != "full";
        ResizeMode = next == "full" ? ResizeMode.CanResize : ResizeMode.NoResize;
        if (next == "full")
        {
            var work = fullMonitor.InDip();
            var margin = WindowPresentationPlanner.RestoreMarginDip;
            MinWidth = Math.Min(FullMinWidth, Math.Max(320, work.Width - (2 * margin)));
            MinHeight = Math.Min(FullMinHeight, Math.Max(240, work.Height - (2 * margin)));
        }
        else
        {
            MinWidth = 0;
            MinHeight = 0;
        }
        // A full desktop window belongs in the taskbar and Alt+Tab; the dock and
        // the popup are tray surfaces and must stay out of both.
        ShowInTaskbar = next == "full";
        if (!keepMinimized) WindowState = WindowState.Normal;

        // A saved popup box is the user's choice for every open, including the
        // hover preview; the hover transition itself (activate:false, source and
        // pointer tracking) is unchanged.
        var placement = next switch
        {
            "popup" => DockGeometry.ResolvePopup(
                _hasPopupPosition, _popupLeftPx, _popupTopPx,
                dockLeftPx, dockTopPx, _dockWidth, _dockHeight, _popupWidth, _popupHeight, monitors, area),
            "full" => fullPlacement,
            _ => DockGeometry.PlaceDock(dockLeftPx, dockTopPx, _dockWidth, _dockHeight, area, DockSnap.EdgeMargin)
        };

        if (next == "dock")
        {
            _dockLeftPx = placement.LeftPx;
            _dockTopPx = placement.TopPx;
        }
        // Capture the dock box before the placement turns this one window into
        // the popup box; the tracker needs both rectangles to tell the safe
        // crossing from a real leave.
        NativeMethods.WindowRect hoverDockRect = default;
        var trackHoverCrossing = next == "popup" && !activate &&
            string.Equals(source, "hover", StringComparison.Ordinal) &&
            previousMode == "dock" && IsVisible && TryReadWindowPixels(out hoverDockRect);
        // A real surface switch is a new box. Drop the previous rounded region
        // and the blur cached for it before the resize, so the frame between the
        // move and the new shape cannot paint the popup as a rectangle at the
        // dock (the reported desktop residue). ApplyWindowRegion rebuilds both
        // after the layout pass. A same-mode re-placement (tray activation, a
        // display change, a popup size change) keeps its effect: the page has no
        // transparent guard then, so suspending would blink the blur.
        var surfaceSwitch = !string.Equals(previousMode, next, StringComparison.Ordinal);
        if (surfaceSwitch)
        {
            if (IsLoaded)
            {
                WindowEffects.SuspendBackdrop(this);
                _backdropSuspended = true;
            }
            ClearWindowRegion();
        }
        ApplyPlacement(placement);
        if (keepMaximized && !keepMinimized) WindowState = WindowState.Maximized;
        _settingWindowState = false;
        _settingMode = false;

        // Hover-open must not activate: the window is already visible as the
        // dock, so skipping Activate() is enough to keep the foreground
        // application's keyboard focus (R-08).
        ShowActivated = next != "dock" && activate;
        if (!IsVisible) Show();
        if (next == "full")
        {
            Topmost = false;
            if (activate && !keepMinimized) Activate();
        }
        else if (next == "popup")
        {
            if (activate && !keepMinimized) Activate();
        }
        // The region is sized from ActualWidth/ActualHeight, which the layout
        // pass updates, not the Width/Height assignment above; without this the
        // dock -> popup transition can clip the popup to the dock's box.
        UpdateLayout();
        ApplyWindowRegion();
        // A popup opened by hover is the only transition whose pointer path the
        // page cannot observe; every other transition ends the sampling.
        if (next != "popup") StopHoverPointerTracking();
        else if (trackHoverCrossing) BeginHoverPointerTracking(hoverDockRect);
        else if (previousMode != "popup") StopHoverPointerTracking();
        if (!_effectsApplied)
        {
            _effectsApplied = true;
            WindowEffects.Apply(this, _themeDark, OpaqueSurface);
            _backdropSuspended = false;
        }
        WindowEffects.SetSquareCorners(this, next == "full");
        // The system-menu bits are what make Alt+Space, the taskbar menu and the
        // Windows 11 Snap Layouts flyout available without a drawn frame.
        ApplyCaptionStyles(next == "full");

        // Dock idle dimming (SHV-11) only exists on the island, so leaving the
        // dock releases it before the target opacity is painted: a dimmed island
        // must never fade a popup in. The delay is armed after the mode is set,
        // because the gate reads the mode.
        if (next != "dock") CancelDockIdleDimming();
        if (animate && previousMode != next)
        {
            AnimateIn(next);
        }
        else
        {
            // A same-mode re-placement (display/DPI change, popup size, tray
            // activation) must not fade the window out and back in.
            BeginAnimation(OpacityProperty, null);
            Opacity = EffectiveOpacity;
        }
        if (next == "dock") RestartDockIdleDimming();
        _ = ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.hostModeChanged('{next}');");
        NotifyWindowState();
        AppLog.Info($"Mode changed. Mode={next}; Size={Width}x{Height}; Activated={activate}");
    }

    // The popup above the dock is one box of this window, so no page event
    // exists while the pointer is on the desktop between the two boxes. The
    // host samples the real cursor only for a hover-opened popup and reports
    // the region; the UI then owns the close delay and every suppression.
    private void BeginHoverPointerTracking(NativeMethods.WindowRect dockRect)
    {
        StopHoverPointerTracking();
        if (dockRect.Right <= dockRect.Left || dockRect.Bottom <= dockRect.Top) return;
        _hoverDockRect = dockRect;
        _hoverDockRectValid = true;
        // A new session invalidates every script still in flight from the
        // previous one before the first sample is taken.
        _hoverPointerSession++;
        _hoverPointerRegion = string.Empty;
        var timer = new DispatcherTimer(DispatcherPriority.Normal)
        {
            Interval = TimeSpan.FromMilliseconds(HoverPointerPollMs)
        };
        timer.Tick += (_, _) => OnHoverPointerTick();
        _hoverPointerTimer = timer;
        timer.Start();
        // Report at once so the UI does not keep the layout crossing budget
        // running while the pointer is still resting on the orb.
        OnHoverPointerTick();
    }

    private void StopHoverPointerTracking()
    {
        _hoverPointerTimer?.Stop();
        _hoverPointerTimer = null;
        _hoverDockRectValid = false;
        _hoverPointerRegion = string.Empty;
        _hoverPointerPendingRegion = null;
        _hoverPointerPendingSeq = 0;
        // Invalidate in-flight and queued work for the session that is ending.
        _hoverPointerSession++;
        _hoverPointerInFlight = false;
    }

    private void OnHoverPointerTick()
    {
        if (_mode != "popup")
        {
            StopHoverPointerTracking();
            return;
        }
        // A native drag owns the mouse, and a modal or a native file dialog is
        // not part of the dock/popup crossing; keeping the last region leaves
        // the UI's own suppression in charge instead of reporting "outside".
        if (!IsLoaded || _nativeDragActive || _overlayOpen || _dialogOpen ||
            WindowState == WindowState.Minimized) return;
        if (!_hoverDockRectValid || !TryReadWindowPixels(out var popupRect)) return;
        if (!NativeMethods.TryGetCursorPosition(out var x, out var y)) return;

        var region = HoverCrossing.RegionName(HoverCrossing.Classify(
            x, y,
            _hoverDockRect.Left, _hoverDockRect.Top, _hoverDockRect.Right, _hoverDockRect.Bottom,
            popupRect.Left, popupRect.Top, popupRect.Right, popupRect.Bottom));
        // An identical region is already the reported one: repeating it would
        // only add messages for the UI to ignore.
        if (string.Equals(region, _hoverPointerRegion, StringComparison.Ordinal)) return;
        _hoverPointerRegion = region;
        // Each sample gets a new number, so a region that was queued before the
        // popup closed can never arm the next session.
        var seq = ++_hoverPointerSeq;
        if (_hoverPointerInFlight)
        {
            // Single flight: the newest sample wins and the intermediate ones
            // are dropped, which keeps the message stream bounded without
            // slowing the poll.
            _hoverPointerPendingRegion = region;
            _hoverPointerPendingSeq = seq;
            return;
        }
        SendHoverPointerRegion(region, seq);
    }

    private void SendHoverPointerRegion(string region, int seq)
    {
        _hoverPointerInFlight = true;
        var session = _hoverPointerSession;
        _ = SendHoverPointerRegionAsync(region, seq, session);
    }

    private async Task SendHoverPointerRegionAsync(string region, int seq, int session)
    {
        await SendHoverPointerScriptAsync(region, seq);
        // The session ended (or was replaced) while this was in flight: the
        // continuation must not touch the next session's queue or its flag.
        if (session != _hoverPointerSession) return;
        _hoverPointerInFlight = false;
        // Drain the coalesced newest sample, if one arrived meanwhile.
        while (_hoverPointerPendingRegion is not null)
        {
            var pendingRegion = _hoverPointerPendingRegion;
            var pendingSeq = _hoverPointerPendingSeq;
            _hoverPointerPendingRegion = null;
            _hoverPointerPendingSeq = 0;
            _hoverPointerInFlight = true;
            await SendHoverPointerScriptAsync(pendingRegion, pendingSeq);
            if (session != _hoverPointerSession) return;
            _hoverPointerInFlight = false;
        }
    }

    private async Task SendHoverPointerScriptAsync(string region, int seq)
    {
        try
        {
            await ExecuteScriptAsync(
                $"window.ShavinHost && window.ShavinHost.hoverPointerRegion('{region}', {seq});")
                .ConfigureAwait(true);
        }
        catch (Exception ex)
        {
            // A torn-down webview, a lost surface or a dispatcher that is
            // already shutting down is a genuine failure of this message; the
            // UI keeps its layout crossing budget and the session stays live.
            AppLog.Info($"Hover pointer region send failed. Region={region}; Seq={seq}; {ex.Message}");
        }
    }

    // Windows can leave a window minimized when a second launch, a tray entry
    // or a display change asks for a surface. Restoring is a host-owned state
    // change, so the StateChanged it raises is not treated as a user action.
    private void RestoreFromMinimized()
    {
        if (!IsLoaded || WindowState != WindowState.Minimized) return;
        _settingWindowState = true;
        try { WindowState = WindowState.Normal; }
        finally { _settingWindowState = false; }
    }

    // Genuine fullscreen: the window keeps WindowState.Normal (so this is not a
    // maximized window), loses its resize frame and is placed over the monitor
    // bounds, taskbar included. The previous presentation and windowed box are
    // captured first so leaving fullscreen can restore them exactly.
    private void EnterFullscreen()
    {
        if (_mode != "full" || _fullscreen || !IsLoaded) return;
        // A minimized window reports the off-screen minimize point through
        // GetWindowRect; restore it before capturing the box to return to.
        if (WindowState == WindowState.Minimized) return;

        _fullscreenRestore = WindowState == WindowState.Maximized
            ? WindowPresentation.Maximized
            : WindowPresentation.Normal;
        _fullscreenRestorePlacement = CaptureFullPlacement();
        _fullPlacement = _fullscreenRestorePlacement;
        _hasFullPlacement = true;
        SaveFullPlacement();

        _fullscreen = true;
        // Genuine fullscreen owns the whole monitor: no caption, no resize
        // border, no Snap target. The windowed caption comes back on exit.
        _windowChrome = WindowChrome.None;
        _settingMode = true;
        _settingWindowState = true;
        try
        {
            Topmost = true;
            ResizeMode = ResizeMode.NoResize;
            MinWidth = 0;
            MinHeight = 0;
            ShowInTaskbar = true;
            WindowState = WindowState.Normal;
            // A transparent fullscreen surface is unreadable; the stored
            // opacity returns when the window leaves fullscreen.
            BeginAnimation(OpacityProperty, null);
            Opacity = 1;
            ApplyFullscreenBounds();
            UpdateLayout();
            ApplyWindowRegion();
            WindowEffects.SetSquareCorners(this, true);
        }
        finally
        {
            _settingWindowState = false;
            _settingMode = false;
        }

        NotifyWindowState();
        AppLog.Info($"Fullscreen entered. Previous={_fullscreenRestore}");
    }

    // Leaving fullscreen restores the exact previous presentation: a maximized
    // window becomes maximized again, a windowed window returns to its captured
    // device-pixel position and DIP size, clamped if its monitor is gone.
    private void ExitFullscreen()
    {
        if (!_fullscreen) return;

        var restore = _fullscreenRestore;
        var placement = _fullscreenRestorePlacement;
        _fullscreen = false;
        _pendingMaximized = false;
        _settingMode = true;
        _settingWindowState = true;
        try
        {
            Topmost = false;
            ResizeMode = ResizeMode.CanResize;
            ShowInTaskbar = true;
            ApplyEffectiveOpacity();

            var monitors = GetMonitors();
            var restored = WindowPresentationPlanner.Restore(
                WindowPresentationPlanner.Capture(WindowPresentation.Normal, placement), monitors);
            var index = DockGeometry.FindMonitorIndexForPlacement(monitors, restored.Placement);
            ApplyFullMinimumSize(monitors[Math.Max(0, index)]);
            _fullPlacement = restored.Placement;
            _hasFullPlacement = true;
            _fullPresentation = restore == WindowPresentation.Maximized
                ? WindowPresentation.Maximized
                : WindowPresentation.Normal;
            SaveFullPlacement();

            // Apply the windowed box first even when the target is maximized:
            // Windows derives the future restore-down box from this state, so
            // the user's original size and position survive a fullscreen trip.
            WindowState = WindowState.Normal;
            ApplyPlacement(restored.Placement);
            if (restore == WindowPresentation.Maximized) WindowState = WindowState.Maximized;
        }
        finally
        {
            _settingWindowState = false;
            _settingMode = false;
        }

        UpdateLayout();
        ApplyWindowRegion();
        WindowEffects.SetSquareCorners(this, true);
        ApplyCaptionStyles(true);
        NotifyWindowState();
        AppLog.Info($"Fullscreen exited. Restored={restore}");
    }

    // A mode change away from the full surface ends fullscreen without
    // restoring the old full-window box; the caller is placing another surface.
    private void LeaveFullscreenState()
    {
        if (!_fullscreen) return;
        _fullscreen = false;
        _fullscreenRestore = WindowPresentation.Normal;
        _fullscreenRestorePlacement = default;
        _pendingMaximized = false;
        ApplyEffectiveOpacity();
        Topmost = false;
    }

    private void SetMaximized(bool enabled)
    {
        if (_mode != "full" || _fullscreen || !IsLoaded) return;
        if (WindowState == WindowState.Minimized)
        {
            // There is no meaningful box to capture while minimized; carry the
            // request to the restore path instead.
            _pendingMaximized = enabled;
            if (!enabled) _minimizedFromMaximized = false;
            return;
        }
        if (enabled == (WindowState == WindowState.Maximized))
        {
            NotifyWindowState();
            return;
        }

        _settingMode = true;
        _settingWindowState = true;
        try
        {
            _fullPresentation = enabled ? WindowPresentation.Maximized : WindowPresentation.Normal;
            if (enabled)
            {
                CaptureFullPlacement();
                SaveFullPlacement();
                ApplyFullMinimumSize(GetFullTargetMonitor());
                WindowState = WindowState.Maximized;
            }
            else
            {
                WindowState = WindowState.Normal;
                var monitors = GetMonitors();
                var preferred = _hasFullPlacement ? _fullPlacement : CaptureFullPlacement();
                var restored = WindowPresentationPlanner.Restore(
                    WindowPresentationPlanner.Capture(WindowPresentation.Normal, preferred), monitors);
                var index = DockGeometry.FindMonitorIndexForPlacement(monitors, restored.Placement);
                ApplyFullMinimumSize(monitors[Math.Max(0, index)]);
                ApplyPlacement(restored.Placement);
                _fullPlacement = restored.Placement;
                _hasFullPlacement = true;
                SaveFullPlacement();
            }
        }
        finally
        {
            _settingWindowState = false;
            _settingMode = false;
        }

        UpdateLayout();
        ApplyWindowRegion();
        WindowEffects.SetSquareCorners(this, true);
        NotifyWindowState();
        AppLog.Info($"Window maximize changed. Maximized={WindowState == WindowState.Maximized}");
    }

    private void MinimizeWindow()
    {
        if (_mode != "full" || !IsLoaded) return;
        WindowState = WindowState.Minimized;
        AppLog.Info("Window minimized.");
    }

    private MonitorWorkArea GetFullTargetMonitor()
    {
        var monitors = GetMonitors();
        if (_hasFullPlacement)
        {
            var index = DockGeometry.FindMonitorIndexForPlacement(monitors, _fullPlacement);
            return monitors[Math.Max(0, index)];
        }
        return GetDockMonitor();
    }

    private void ApplyFullMinimumSize(MonitorWorkArea monitor)
    {
        var work = monitor.InDip();
        var margin = WindowPresentationPlanner.RestoreMarginDip;
        MinWidth = Math.Min(FullMinWidth, Math.Max(320, work.Width - (2 * margin)));
        MinHeight = Math.Min(FullMinHeight, Math.Max(240, work.Height - (2 * margin)));
    }

    // The full surface is the only surface that behaves like a desktop window,
    // so it is the only one that carries the system-menu style bits. They draw
    // nothing on a borderless window; they are what make Alt+Space, the taskbar
    // menu and the Snap Layouts flyout available (WIN-WINDOW-01).
    private void ApplyCaptionStyles(bool enabled)
    {
        var handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero) return;
        NativeMethods.TrySetCaptionStyles(handle, enabled);
    }

    // WM_NCHITTEST is answered from the geometry the page reports, converted to
    // DIPs of the window it was measured in. The dock and the popup are not
    // touched: they keep their rounded transparent box and the page's own drag.
    private bool TryFullWindowHitTest(out WindowHitArea area)
    {
        area = WindowHitArea.Client;
        if (!IsLoaded || WindowState == WindowState.Minimized) return false;
        if (!NativeMethods.TryGetCursorPosition(out var xPx, out var yPx)) return false;
        // The page reports DIPs of the client box, so the pointer has to be
        // measured from the client origin: a resizable borderless WPF window can
        // carry a thin native frame, and the window rect's top-left would then be
        // off by that frame width.
        var handle = new WindowInteropHelper(this).Handle;
        if (!NativeMethods.TryGetClientOriginPixels(handle, out var originX, out var originY)) return false;
        var scale = WindowDpiScale();
        area = WindowFrameHitTest.HitTest(
            DockGeometry.ToDip(xPx - originX, scale),
            DockGeometry.ToDip(yPx - originY, scale),
            ActualWidth > 0 ? ActualWidth : Width,
            ActualHeight > 0 ? ActualHeight : Height,
            // A maximized window is not resized from its edges, but its caption
            // still moves (which is how dragging a maximized window restores it).
            resizable: !_fullscreen && WindowState == WindowState.Normal,
            _fullscreen ? WindowChrome.None : _windowChrome);
        return true;
    }

    private static int HitTestCode(WindowHitArea area) => area switch
    {
        WindowHitArea.Caption => NativeMethods.HtCaption,
        WindowHitArea.Minimize => NativeMethods.HtMinButton,
        WindowHitArea.Maximize => NativeMethods.HtMaxButton,
        WindowHitArea.Close => NativeMethods.HtClose,
        WindowHitArea.ResizeLeft => NativeMethods.HtLeft,
        WindowHitArea.ResizeRight => NativeMethods.HtRight,
        WindowHitArea.ResizeTop => NativeMethods.HtTop,
        WindowHitArea.ResizeBottom => NativeMethods.HtBottom,
        WindowHitArea.ResizeTopLeft => NativeMethods.HtTopLeft,
        WindowHitArea.ResizeTopRight => NativeMethods.HtTopRight,
        WindowHitArea.ResizeBottomLeft => NativeMethods.HtBottomLeft,
        WindowHitArea.ResizeBottomRight => NativeMethods.HtBottomRight,
        _ => NativeMethods.HtClient
    };

    // The three caption buttons are answered by the host instead of
    // DefWindowProc, so the result does not depend on the window's native style
    // bits and the same host path runs whether the press arrived as a native
    // caption click or as a page button.
    private bool TryFullWindowCaptionPress()
    {
        if (!TryFullWindowHitTest(out var area)) return false;
        if (!WindowFrameHitTest.IsCaptionButton(area)) return false;
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (!IsLoaded || _mode != "full") return;
            switch (area)
            {
                case WindowHitArea.Minimize:
                    MinimizeWindow();
                    break;
                case WindowHitArea.Maximize:
                    SetMaximized(WindowState != WindowState.Maximized);
                    break;
                default:
                    SetMode("dock");
                    break;
            }
        }), DispatcherPriority.Input);
        return true;
    }

    // The page owns the layout of its header, so it reports the caption boxes
    // after every change that can move them. Only a report that matches the
    // window the user sees is kept: a stale box would otherwise turn a part of
    // the surface into a drag handle or a caption button.
    private void ApplyWindowChrome(JsonElement root)
    {
        if (_mode != "full" || _fullscreen || WindowState == WindowState.Minimized)
        {
            _windowChrome = WindowChrome.None;
            return;
        }

        WindowChromeRect minimize = default, maximize = default, close = default;
        if (root.TryGetProperty("buttons", out var buttons) && buttons.ValueKind == JsonValueKind.Object)
        {
            minimize = ReadChromeRect(buttons, "minimize");
            maximize = ReadChromeRect(buttons, "maximize");
            close = ReadChromeRect(buttons, "close");
        }

        // The header also holds page controls; they are client islands inside
        // the caption, not part of the drag strip.
        var content = new List<WindowChromeRect>();
        if (root.TryGetProperty("content", out var islands) && islands.ValueKind == JsonValueKind.Array)
        {
            foreach (var island in islands.EnumerateArray())
            {
                if (content.Count >= WindowChromeMaxContent) break;
                var rect = ReadChromeRect(island);
                if (rect.IsValid) content.Add(rect);
            }
        }

        var chrome = new WindowChrome(ReadChromeRect(root, "drag"), minimize, maximize, close, content);

        var width = ReadChromeNumber(root, "width");
        var height = ReadChromeNumber(root, "height");
        var currentWidth = ActualWidth > 0 ? ActualWidth : Width;
        var currentHeight = ActualHeight > 0 ? ActualHeight : Height;
        var matches = Math.Abs(width - currentWidth) <= WindowChromeSizeToleranceDip &&
                      Math.Abs(height - currentHeight) <= WindowChromeSizeToleranceDip;
        _windowChrome = matches && chrome.IsUsable ? chrome : WindowChrome.None;
    }

    private static WindowChromeRect ReadChromeRect(JsonElement parent, string name) =>
        parent.ValueKind == JsonValueKind.Object && parent.TryGetProperty(name, out var rect)
            ? ReadChromeRect(rect)
            : default;

    private static WindowChromeRect ReadChromeRect(JsonElement rect)
    {
        if (rect.ValueKind != JsonValueKind.Object) return default;
        return new WindowChromeRect(
            ReadChromeNumber(rect, "left"),
            ReadChromeNumber(rect, "top"),
            ReadChromeNumber(rect, "width"),
            ReadChromeNumber(rect, "height"));
    }

    private static double ReadChromeNumber(JsonElement parent, string name) =>
        parent.TryGetProperty(name, out var value) &&
        value.ValueKind == JsonValueKind.Number &&
        value.TryGetDouble(out var number) &&
        double.IsFinite(number)
            ? number
            : double.NaN;

    // The UI paints its window controls from this host-owned state. It carries
    // no user content, only the mode and the three window flags.
    private void NotifyWindowState()
    {
        if (!_uiReady || WebView.CoreWebView2 is null) return;
        var payload = new
        {
            mode = _mode,
            fullscreen = _fullscreen,
            maximized = WindowState == WindowState.Maximized,
            minimized = WindowState == WindowState.Minimized,
            // Maximized and genuine fullscreen are two different states, and the
            // page paints its controls from this name instead of guessing from
            // the two flags.
            presentation = _fullscreen
                ? "fullscreen"
                : WindowState == WindowState.Maximized ? "maximized" : "normal"
        };
        _ = ExecuteScriptAsync(
            $"window.ShavinHost && window.ShavinHost.windowStateChanged({JsonSerializer.Serialize(payload)});");
    }

    // The page paints two light identities (Day Glass and Nordic), so the
    // native title bar and acrylic tint follow the same list as appearance.js
    // instead of treating only "light" as light.
    private static bool IsLightThemeName(string? theme) =>
        string.Equals(theme, "light", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(theme, "nordic", StringComparison.OrdinalIgnoreCase);

    // The UI owns the persisted popup scale; the host only applies the matching
    // window box and re-places an open popup so the change is visible at once.
    private void ApplyPopupSize(string? size)
    {
        var (width, height) = size switch
        {
            "small" => (PopupWidthSmall, PopupHeightSmall),
            "large" => (PopupWidthLarge, PopupHeightLarge),
            _ => (PopupWidthMedium, PopupHeightMedium)
        };
        if (width == _popupWidth && height == _popupHeight) return;
        _popupWidth = width;
        _popupHeight = height;
        AppLog.Info($"Popup size changed. Width={_popupWidth}; Height={_popupHeight}");
        if (_mode == "popup" && IsLoaded) SetMode("popup", force: true, activate: false, animate: false);
    }

    // Window transparency: the UI persists whole percent and already applies
    // the high-contrast rule, so the host only enforces the 60% readability
    // floor and the fully opaque ceiling.
    private void ApplyWindowOpacity(int? percent)
    {
        if (percent is null) return;
        var next = Math.Clamp(percent.Value, 60, 100) / 100.0;
        if (Math.Abs(next - _windowOpacity) < 0.001) return;
        _windowOpacity = next;
        ApplyEffectiveOpacity();
        AppLog.Info($"Window opacity changed. Opacity={_windowOpacity:0.00}");
    }

    // The stored transparency applies to the app surfaces. An open modal (or a
    // genuine fullscreen surface) must stay readable, so the effective opacity
    // is 1 there and the stored value returns when the overlay closes.  The dock
    // idle dim (SHV-11) is applied on top of the stored value as a relative
    // reduction; the stored `_windowOpacity` itself is never rewritten, so
    // leaving the dock restores exactly what the user configured.
    private double EffectiveOpacity => _overlayOpen
        ? 1
        : (_dockIdle.Dimmed ? DockIdleDimming.TargetOpacity(_windowOpacity, _dockIdleOpacityPercent) : _windowOpacity);

    private void ApplyEffectiveOpacity(bool animate = false)
    {
        if (_fullscreen) return;
        // The current value can be an in-flight animation, so it is read before
        // the animation is cleared; otherwise the fade would start from the base
        // value instead of what is on screen.
        var from = Opacity;
        var target = EffectiveOpacity;
        BeginAnimation(OpacityProperty, null);
        if (!animate || AnimationsReduced || !double.IsFinite(from) || Math.Abs(from - target) < 0.001)
        {
            Opacity = target;
            return;
        }
        BeginAnimation(OpacityProperty, new DoubleAnimation(from, target, TimeSpan.FromMilliseconds(DockIdleFadeMs))
        {
            EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut }
        });
        Opacity = target;
    }

    // ---------- dock idle dimming (SHV-11) ----------
    // One state machine, one dispatcher timer and one session token.  A dimmed
    // dock is still the same native window at the same box, so hit-testing and
    // clickability are untouched: only the painted opacity changes, and the
    // target never reaches zero.
    private DockIdleConditions DockIdleState(bool pointerInside) => new()
    {
        Enabled = _dockIdleEnabled,
        InDockMode = _mode == "dock",
        PointerInside = pointerInside,
        OverlayOpen = _overlayOpen || _dialogOpen,
        WindowActive = IsActive,
        HighContrast = OpaqueSurface,
        Dragging = _nativeDragActive,
        Dormant = !IsLoaded || !IsVisible || WindowState == WindowState.Minimized ||
                  _lifecycle.ExitCommitted || _lifecycle.ShutdownInProgress
    };

    // The circle and the desktop are one window, so the real cursor is the only
    // source of truth across the native/WebView boundary.  An unreadable cursor
    // or window rect counts as "over the dock": a dim is never applied on a
    // guess.
    private bool PointerOverDockOrUnknown()
    {
        if (!NativeMethods.TryGetCursorPosition(out var x, out var y)) return true;
        if (!TryReadWindowPixels(out var rect)) return true;
        return x >= rect.Left && x < rect.Right && y >= rect.Top && y < rect.Bottom;
    }

    /// <summary>
    /// Applies the persisted preference.  The UI owns the values; the host
    /// clamps them again and re-evaluates the current moment.
    /// </summary>
    private void ApplyDockIdleDimming(bool enabled, int? delayMs, int? opacityPercent)
    {
        _dockIdleEnabled = enabled;
        if (delayMs is not null) _dockIdleDelayMs = DockIdleDimming.ClampDelayMs(delayMs.Value);
        if (opacityPercent is not null) _dockIdleOpacityPercent = DockIdleDimming.ClampOpacityPercent(opacityPercent.Value);
        RestartDockIdleDimming();
        AppLog.Info(
            $"Dock idle dimming. Enabled={_dockIdleEnabled}; DelayMs={_dockIdleDelayMs}; " +
            $"Opacity={_dockIdleOpacityPercent}; HighContrast={OpaqueSurface}");
    }

    /// <summary>
    /// A pointer boundary over the island, reported by the page or seen by WPF.
    /// Arriving restores immediately (a click must land on a fully painted
    /// island); leaving starts the delay.
    /// </summary>
    private void SetDockPointerInside(bool inside)
    {
        if (inside)
        {
            CancelDockIdleDimming();
            return;
        }
        RestartDockIdleDimming();
    }

    /// <summary>Restores full opacity and starts a fresh idle delay.</summary>
    private void RestartDockIdleDimming()
    {
        StopDockIdleTimer();
        if (_dockIdle.Reset()) ApplyEffectiveOpacity(animate: true);
        ArmDockIdleDimming();
    }

    /// <summary>Restores full opacity and cancels the pending delay.</summary>
    private void CancelDockIdleDimming()
    {
        StopDockIdleTimer();
        if (_dockIdle.Reset()) ApplyEffectiveOpacity(animate: true);
    }

    private void ArmDockIdleDimming()
    {
        StopDockIdleTimer();
        if (!_dockIdleEnabled || _dockIdle.Dimmed) return;
        var conditions = DockIdleState(pointerInside: PointerOverDockOrUnknown());
        if (!DockIdleDimming.CanDim(conditions))
        {
            _dockIdle.Reset();
            return;
        }
        var token = _dockIdle.Arm();
        StartDockIdleTimer(DockIdleDimming.ClampDelayMs(_dockIdleDelayMs), token);
    }

    private void StartDockIdleTimer(int intervalMs, int token)
    {
        StopDockIdleTimer();
        var timer = new DispatcherTimer(DispatcherPriority.Normal)
        {
            Interval = TimeSpan.FromMilliseconds(Math.Max(250, intervalMs))
        };
        timer.Tick += (sender, _) =>
        {
            // A timer from an earlier session can still be queued; only the
            // current one is allowed to change the window.
            if (!ReferenceEquals(sender, _dockIdleTimer)) return;
            OnDockIdleTick(token);
        };
        _dockIdleTimer = timer;
        timer.Start();
    }

    private void StopDockIdleTimer()
    {
        _dockIdleTimer?.Stop();
        _dockIdleTimer = null;
    }

    private void OnDockIdleTick(int token)
    {
        // A superseded session (a mode change, a pointer arrival, a new
        // preference) invalidates this callback instead of dimming the dock.
        if (token != _dockIdle.Token)
        {
            StopDockIdleTimer();
            return;
        }
        var conditions = DockIdleState(pointerInside: PointerOverDockOrUnknown());
        if (!DockIdleDimming.CanDim(conditions))
        {
            CancelDockIdleDimming();
            return;
        }
        if (_dockIdle.Dimmed)
        {
            // The island rests dimmed: keep the one bounded sample alive so a
            // boundary event the page never delivered (a reload, a monitor that
            // moved the window under a stationary pointer) cannot leave the dock
            // dimmed.  This is the only repeating timer, and it runs only while
            // the dock is already dimmed.
            StartDockIdleTimer(DockIdleDimming.SafetyPollMs, token);
            return;
        }
        if (!_dockIdle.Expire(token)) return;
        ApplyEffectiveOpacity(animate: true);
        AppLog.Info($"Dock idle dimming applied. DelayMs={_dockIdleDelayMs}; Opacity={EffectiveOpacity:0.00}");
        StartDockIdleTimer(DockIdleDimming.SafetyPollMs, token);
    }

    // The UI owns the persisted dock scale; the host only applies the matching
    // circular box. An unknown value falls back to the medium default.
    private void ApplyDockSize(string? size)
    {
        var (nextWidth, nextHeight) = size switch
        {
            "small" => (DockWidthSmall, DockHeightSmall),
            "large" => (DockWidthLarge, DockHeightLarge),
            _ => (DockWidthMedium, DockHeightMedium)
        };
        if (nextWidth == _dockWidth && nextHeight == _dockHeight) return;
        _dockWidth = nextWidth;
        _dockHeight = nextHeight;
        if (_mode != "dock" || !IsLoaded) return;
        // The circle changes box, so the previous region and the blur are
        // retired the same way a dock/popup switch retires them.
        WindowEffects.SuspendBackdrop(this);
        _backdropSuspended = true;
        ClearWindowRegion();
        Width = _dockWidth;
        Height = _dockHeight;
        UpdateLayout();
        ApplyDockPlacement();
        if (_hasDockPosition) SaveDockPosition();
        ApplyWindowRegion();
        _pendingPlacement = WindowState == WindowState.Minimized;
        AppLog.Info($"Dock size changed. Size={_dockWidth}x{_dockHeight}");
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
        // Dock expansion is immediate on purpose (an entrance fade on the orb
        // is the dock "appearing" every time the popup closes). Reduced motion,
        // Windows' own animation setting and high contrast also keep the change
        // instant; the window is already at its final box and opacity.
        if (mode == "dock" || AnimationsReduced)
        {
            BeginAnimation(OpacityProperty, null);
            Opacity = EffectiveOpacity;
            return;
        }
        BeginAnimation(OpacityProperty, new DoubleAnimation(0, EffectiveOpacity, TimeSpan.FromMilliseconds(130))
        {
            EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut }
        });
    }

    private bool AnimationsReduced
    {
        get
        {
            if (_reducedMotion) return true;
            try
            {
                return SystemParameters.HighContrast || !SystemParameters.ClientAreaAnimation;
            }
            catch
            {
                return false;
            }
        }
    }

    private bool OpaqueSurface
    {
        get
        {
            if (_highContrast) return true;
            try { return SystemParameters.HighContrast; }
            catch { return false; }
        }
    }

    private IReadOnlyList<MonitorWorkArea> GetMonitors() => MonitorMap.WorkAreas(WindowDpiScale());

    // WPF positions a window in DIPs of the monitor it is on, so this is the
    // scale of the current window and the fallback for a system-DPI process.
    private double WindowDpiScale()
    {
        try
        {
            return DockGeometry.SafeScale(VisualTreeHelper.GetDpi(this).DpiScaleX);
        }
        catch
        {
            return 1;
        }
    }

    // The monitor that owns the dock: the one containing the canonical position,
    // or the nearest one when that display was unplugged. Without a stored
    // position the dock belongs to the primary monitor.
    private MonitorWorkArea GetDockMonitor()
    {
        var monitors = GetMonitors();
        if (!_hasDockPosition || !double.IsFinite(_dockLeftPx) || !double.IsFinite(_dockTopPx)) return monitors[0];
        // The size is DIP, so each candidate monitor's own scale has to be used
        // when measuring overlap; the window scale can still be the previous
        // monitor's during a drag across displays with different DPI.
        var index = DockGeometry.FindMonitorIndexForPlacement(
            monitors, new WindowPlacement(_dockLeftPx, _dockTopPx, _dockWidth, _dockHeight));
        return monitors[Math.Max(0, index)];
    }

    private (double Left, double Top) DockPointPx(MonitorWorkArea area)
    {
        if (_hasDockPosition && double.IsFinite(_dockLeftPx) && double.IsFinite(_dockTopPx))
        {
            return (_dockLeftPx, _dockTopPx);
        }
        var scale = DockGeometry.SafeScale(area.Scale);
        var widthPx = _dockWidth * scale;
        var heightPx = _dockHeight * scale;
        var insetPx = DockDefaultInsetDip * scale;
        return (area.Right - widthPx - insetPx, area.Bottom - heightPx - insetPx);
    }

    private void ApplyWindowRegion()
    {
        if (!IsLoaded) return;
        try
        {
            var handle = new WindowInteropHelper(this).Handle;
            if (handle == IntPtr.Zero) return;

            var dpi = VisualTreeHelper.GetDpi(this);
            var plan = WindowSurface.Plan(
                _mode,
                _fullscreen,
                WindowState == WindowState.Maximized,
                ActualWidth,
                ActualHeight,
                Width,
                Height,
                dpi.DpiScaleX,
                dpi.DpiScaleY);

            // A full desktop surface is square and owns the monitor edges; the
            // rounded region is only for the dock orb and the popup card. A
            // maximized window must also drop the previous region, otherwise the
            // maximized corners would be clipped.
            if (plan.Square)
            {
                NativeMethods.SetWindowRgn(handle, IntPtr.Zero, true);
            }
            else
            {
                var region = NativeMethods.CreateRoundRectRgn(
                    0, 0, plan.WidthPx + 1, plan.HeightPx + 1, plan.RadiusPx, plan.RadiusPx);
                NativeMethods.SetWindowRgn(handle, region, true);
            }
            RefreshCompositionSurface(handle, plan);
        }
        catch (Exception error)
        {
            AppLog.Exception("ApplyWindowRegion", error);
        }
    }

    // The window is one composition surface that changes box between the dock
    // and the popup. A shape from the previous box (and the blur DWM cached for
    // it) must not survive the switch: re-apply the effect for the new box,
    // force the window manager to recalculate the frame and flush composition
    // before the page is revealed. A same-shape call is a no-op, so a live
    // resize never pays for this.
    private void RefreshCompositionSurface(IntPtr handle, WindowRegionPlan plan)
    {
        var changed = !_hasSurfacePlan || !string.Equals(_surfacePlan.Signature, plan.Signature, StringComparison.Ordinal);
        _surfacePlan = plan;
        _hasSurfacePlan = true;
        if (_backdropSuspended) changed = true;
        if (!changed) return;
        // The very first paint applies the full effect set in SetMode; there is
        // no previous surface to retire yet.
        if (!_effectsApplied) return;

        _backdropSuspended = false;
        WindowEffects.RefreshSurface(this, _themeDark, OpaqueSurface);
        NativeMethods.ForceFrameRefresh(handle);
        NativeMethods.DwmFlushComposition();
        AppLog.Info($"Surface shape applied. Region={plan.Signature}");
    }

    private void ClearWindowRegion()
    {
        try
        {
            var handle = new WindowInteropHelper(this).Handle;
            if (handle != IntPtr.Zero) NativeMethods.SetWindowRgn(handle, IntPtr.Zero, false);
        }
        catch (Exception error)
        {
            AppLog.Exception("ClearWindowRegion", error);
        }
    }

    private void OnSizeChanged(object sender, SizeChangedEventArgs e)
    {
        // Every mode owns a rounded region; a size change that only re-applied
        // it in full mode left the popup clipped after a dock -> popup switch.
        // A full or fullscreen surface has no region, so a live resize of that
        // window never needs a native SetWindowRgn call per size event. A
        // maximized window is still passed through so the one transition that
        // clears a previous region is kept.
        if (!IsLoaded) return;
        // A mode change applies the final region itself after the layout pass;
        // the intermediate sizes in between must not paint a stale radius.
        if (_settingMode) return;
        if (_fullscreen) return;
        if (_mode == "full")
        {
            // A full surface has no region, but a user resize (the bottom-right
            // grip changes no window position) still has to become the saved
            // restore-down box. The same debounce as a move keeps a live drag
            // from writing the registry on every size event.
            if (WindowState == WindowState.Normal)
            {
                CaptureFullPlacement();
                if (_nativeDragActive) return;
                _fullSaveTimer?.Stop();
                _fullSaveTimer?.Start();
            }
            return;
        }
        ApplyWindowRegion();
    }

    // A new scale changes the physical size of the same DIP box, so a dock or
    // full window that was flush with an edge can hang outside the work area
    // after a DPI change. Fullscreen is re-derived from the monitor bounds.
    private void OnDpiChanged()
    {
        ApplyWindowRegion();
        if (!IsLoaded) return;
        if (_nativeDragActive)
        {
            _pendingReplacementAfterDrag = true;
            return;
        }

        if (_fullscreen)
        {
            Dispatcher.BeginInvoke(new Action(ApplyFullscreenBounds), DispatcherPriority.Loaded);
            return;
        }

        if (_mode == "full")
        {
            // SetMode re-applies the stored windowed box, the minimum size and
            // the maximized state against the monitor's new DPI.
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (_mode != "full" || _fullscreen || !IsLoaded || _nativeDragActive) return;
                SetMode("full", force: true, activate: false, animate: false);
            }), DispatcherPriority.Loaded);
            return;
        }

        if (_mode == "popup")
        {
            // The popup is positioned next to the dock in device pixels and its
            // DIP box is host-owned. A new scale changes both, so it is placed
            // again against the dock monitor's new work area. It stays
            // unactivated: a DPI change must not pull focus from the user.
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (_mode != "popup" || !IsLoaded || _nativeDragActive) return;
                SetMode("popup", force: true, activate: false, animate: false);
            }), DispatcherPriority.Loaded);
            return;
        }

        if (_mode != "dock") return;
        Dispatcher.BeginInvoke(new Action(() =>
        {
            if (_mode != "dock" || !IsLoaded || _nativeDragActive) return;
            ApplyDockPlacement();
            UpdateLayout();
            ApplyWindowRegion();
            SaveDockPosition();
            _pendingPlacement = WindowState == WindowState.Minimized;
            // The circle box changed scale, so the pointer may no longer be
            // over it: re-evaluate from the real cursor.
            RestartDockIdleDimming();
        }), DispatcherPriority.Loaded);
    }

    // Keyboard focus on the dock is a request to read it: the island is never
    // dimmed while it is active, and losing focus starts a fresh delay.
    private void OnActivated(object? sender, EventArgs e) => CancelDockIdleDimming();

    private void OnDeactivated(object? sender, EventArgs e)
    {
        // A native move can deactivate the window for a moment; closing the
        // popup then would yank it back to the dock in the middle of the drag.
        if (_nativeDragActive) return;
        // The user moved to another application: the dock may rest dimmed, but
        // only after the configured delay and only if the cursor is away.
        RestartDockIdleDimming();
        // A pinned popup survives losing focus. Hover-opened popups are never
        // activated, so their dismissal is the UI's own hover-close timer.
        if (_mode == "popup" && !_overlayOpen && !_dialogOpen && !_popupPinned)
        {
            SetMode("dock");
        }
    }

    private void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_lifecycle.ExitCommitted) return;
        // Closing the surface returns to the dock; the close is cancelled here
        // and the exit lifecycle stays untouched, so a later second launch can
        // still activate this window. Only ShutdownApplication or the Windows
        // session-ending path commits the exit.
        e.Cancel = true;
        SetMode("dock");
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        try
        {
            SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged;
            SystemEvents.PowerModeChanged -= OnPowerModeChanged;
            SystemEvents.TimeChanged -= OnSystemTimeChanged;
            SystemEvents.SessionSwitch -= OnSessionSwitch;
            SystemParameters.StaticPropertyChanged -= OnSystemParametersChanged;
        }
        catch { }
        // A debounced placement write is the newest user choice; flush it
        // before the timers are stopped so an exit inside the 400 ms window
        // does not restore the previous position next launch.
        if (_dockSaveTimer?.IsEnabled == true) SaveDockPosition();
        if (_fullSaveTimer?.IsEnabled == true) SaveFullPlacement();
        _dockSaveTimer?.Stop();
        _fullSaveTimer?.Stop();
        StopHoverPointerTracking();
        // No timer outlives the window that owns it, so a queued idle tick can
        // never touch a disposed surface.
        StopDockIdleTimer();
        _dockIdle.Reset();
        // No new scheduled backup starts after the window closes; a backup that
        // is already writing finishes or leaves a .partial that the next start
        // removes (RecoverIncomplete).
        _backupTimer?.Stop();
        // The global shortcut is released with the window that owns it, so a
        // relaunch starts from a clean registration.
        try { _hotkeys?.Dispose(); } catch (Exception error) { AppLog.Exception("DisposeGlobalHotkey", error); }
        _hotkeys = null;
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
        _trayMenu.Items.Add("ثبت سریع", null, (_, _) => Dispatcher.BeginInvoke(new Action(OpenQuickCapture)));
        _trayMenu.Items.Add("پشتیبان‌گیری اکنون", null, async (_, _) =>
        {
            // The tray entry uses the same verified path as the settings button,
            // so a tray backup is hashed, recorded and counted by retention.
            var result = await Task.Run(() => _backups.CreateAsync(BackupPolicy.Manual));
            if (result.Ok) await Task.Run(() => _backups.ApplyRetentionAsync());
            ShowNotification("تقویم شاوین", result.Ok
                ? "نسخه پشتیبان ساخته و با SHA-256 تأیید شد."
                : "ساخت نسخه پشتیبان ناموفق بود.");
            if (result.Ok) await PushBackupHealthAsync();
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
            // The click carries the exact record, so the UI opens that event or
            // task instead of only the day (P5-04 / AC-3).
            var payload = new
            {
                date = _lastNotificationDate,
                kind = _lastNotificationKind,
                recordId = _lastNotificationRecordId,
                eventId = string.Equals(_lastNotificationKind, "task", StringComparison.OrdinalIgnoreCase)
                    ? null
                    : _lastNotificationRecordId
            };
            await ExecuteScriptAsync($"window.ShavinHost && window.ShavinHost.notificationClicked({JsonSerializer.Serialize(payload)});");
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
        if (_lifecycle.ExitCommitted || _lifecycle.ShutdownInProgress) return;
        if (!_lifecycle.BeginShutdown()) return;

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
                _lifecycle.CancelShutdown();
                _shutdownCompletion = null;
                return;
            }
        }

        _lifecycle.CommitExit();
        try { _trayIcon?.Dispose(); } catch { }
        System.Windows.Application.Current.Shutdown();
    }

    // Windows logoff/shutdown raises SessionEnding on the dispatcher thread and
    // then terminates the process, so an async continuation would never run. The
    // pending debounced save is therefore flushed inside a nested dispatcher
    // frame, bounded by a deadline so the OS is never blocked indefinitely.
    internal void HandleSessionEnding()
    {
        if (_lifecycle.ExitCommitted) return;
        if (_lifecycle.ShutdownInProgress)
        {
            // Another exit path already owns the flush and the completion source.
            _lifecycle.CommitExit();
            return;
        }

        if (_webReady && WebView.CoreWebView2 is not null)
        {
            var saved = false;
            _lifecycle.BeginShutdown();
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

        _lifecycle.CommitExit();
        try { System.Windows.Application.Current.Shutdown(); }
        catch (Exception error) { AppLog.Exception("SessionEndingShutdown", error); }
    }

    private static class NativeMethods
    {
        internal const int WmGetMinMaxInfo = 0x0024;
        internal const int WmNcHitTest = 0x0084;
        internal const int WmNcLButtonDown = 0x00A1;
        internal const int WmNcLButtonDblClk = 0x00A3;
        internal const int WmExitSizeMove = 0x0232;
        private const uint MonitorDefaultToNearest = 2;

        // Non-client hit-test codes (HT*). The caption buttons are what make the
        // Windows 11 Snap Layouts flyout appear on hover.
        internal const int HtClient = 1;
        internal const int HtCaption = 2;
        internal const int HtMinButton = 8;
        internal const int HtMaxButton = 9;
        internal const int HtLeft = 10;
        internal const int HtRight = 11;
        internal const int HtTop = 12;
        internal const int HtTopLeft = 13;
        internal const int HtTopRight = 14;
        internal const int HtBottom = 15;
        internal const int HtBottomLeft = 16;
        internal const int HtBottomRight = 17;
        internal const int HtClose = 20;

        private const int GwlStyle = -16;
        private const int WsSysMenu = 0x00080000;
        private const int WsMinimizeBox = 0x00020000;
        private const int WsMaximizeBox = 0x00010000;
        private const int WsCaptionBits = WsSysMenu | WsMinimizeBox | WsMaximizeBox;

        // GetWindowLongPtrW only exists as a real export in 64-bit user32; on a
        // 32-bit process the pointer-width call is GetWindowLongW.
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int index);

        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int index, IntPtr value);

        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindowLongW", SetLastError = true)]
        private static extern int GetWindowLong32(IntPtr hWnd, int index);

        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "SetWindowLongW", SetLastError = true)]
        private static extern int SetWindowLong32(IntPtr hWnd, int index, int value);

        private static long GetWindowStyle(IntPtr hWnd) =>
            IntPtr.Size == 8 ? GetWindowLongPtr64(hWnd, GwlStyle).ToInt64() : GetWindowLong32(hWnd, GwlStyle);

        private static void SetWindowStyle(IntPtr hWnd, long style)
        {
            if (IntPtr.Size == 8) SetWindowLongPtr64(hWnd, GwlStyle, new IntPtr(style));
            else SetWindowLong32(hWnd, GwlStyle, unchecked((int)style));
        }

        // The dock and the popup are tray surfaces and must not offer a system
        // menu, a taskbar maximize or a Snap target; the full window must. These
        // bits draw nothing on a WS_POPUP window, so adding and removing them at
        // runtime never changes the painted frame or the composition surface.
        internal static bool TrySetCaptionStyles(IntPtr hWnd, bool enabled)
        {
            if (hWnd == IntPtr.Zero) return false;
            try
            {
                var style = GetWindowStyle(hWnd);
                if (style == 0) return false;
                var next = enabled ? style | WsCaptionBits : style & ~WsCaptionBits;
                if (next == style) return true;
                SetWindowStyle(hWnd, next);
                return true;
            }
            catch
            {
                return false;
            }
        }

        [System.Runtime.InteropServices.DllImport("gdi32.dll")]
        internal static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int width, int height);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        internal static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool redraw);

        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        internal struct WindowRect
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
        private static extern bool GetWindowRect(IntPtr hWnd, out WindowRect rect);

        private const uint SwpNoSize = 0x0001;
        private const uint SwpNoMove = 0x0002;
        private const uint SwpNoZOrder = 0x0004;
        private const uint SwpNoActivate = 0x0010;
        private const uint SwpFrameChanged = 0x0020;

        [System.Runtime.InteropServices.DllImport("user32.dll", SetLastError = true)]
        [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
        private static extern bool SetWindowPos(
            IntPtr hWnd, IntPtr insertAfter, int x, int y, int width, int height, uint flags);

        [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
        private static extern int DwmFlush();

        // Makes the window manager recalculate the frame/shape after
        // SetWindowRgn. The size, position and z-order are untouched, so this
        // never raises or moves the window.
        internal static bool ForceFrameRefresh(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return false;
            try
            {
                return SetWindowPos(hWnd, IntPtr.Zero, 0, 0, 0, 0,
                    SwpNoMove | SwpNoSize | SwpNoZOrder | SwpNoActivate | SwpFrameChanged);
            }
            catch
            {
                return false;
            }
        }

        // Waits for the desktop compositor to present the new frame. It is a
        // synchronisation point, not a delay: it returns as soon as the frame
        // being composed is on screen, so a stale surface cannot be shown to
        // the user before the page paints the next one.
        internal static void DwmFlushComposition()
        {
            try { DwmFlush(); }
            catch { }
        }

        // Device pixels, not DIPs: this is the canonical dock coordinate.
        internal static bool TryGetWindowRect(IntPtr hWnd, out WindowRect rect)
        {
            rect = default;
            try
            {
                return GetWindowRect(hWnd, out rect);
            }
            catch
            {
                return false;
            }
        }

        // Moves the window to a device-pixel position without touching its size,
        // its z-order or the foreground window.
        internal static bool TrySetWindowPosition(IntPtr hWnd, double leftPx, double topPx)
        {
            if (hWnd == IntPtr.Zero || !double.IsFinite(leftPx) || !double.IsFinite(topPx)) return false;
            try
            {
                return SetWindowPos(hWnd, IntPtr.Zero,
                    (int)Math.Round(leftPx), (int)Math.Round(topPx), 0, 0,
                    SwpNoSize | SwpNoZOrder | SwpNoActivate);
            }
            catch
            {
                return false;
            }
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
        private static extern bool GetClientRect(IntPtr hWnd, out WindowRect rect);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
        private static extern bool ClientToScreen(IntPtr hWnd, ref NativePoint point);

        // Device pixels of the client area's top-left corner. The client origin
        // is what a page-measured DIP belongs to; the window rect's top-left is
        // only the same point when the window has no native frame.
        internal static bool TryGetClientOriginPixels(IntPtr hWnd, out double x, out double y)
        {
            x = 0;
            y = 0;
            if (hWnd == IntPtr.Zero) return false;
            try
            {
                if (!GetClientRect(hWnd, out var client) || client.Right <= client.Left) return false;
                var origin = new NativePoint();
                if (!ClientToScreen(hWnd, ref origin)) return false;
                x = origin.X;
                y = origin.Y;
                return true;
            }
            catch
            {
                return false;
            }
        }

        internal const int VirtualKeyEscape = 0x1B;
        private const int VirtualKeyLeftButton = 0x01;

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
        private static extern bool GetCursorPos(out NativePoint point);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int virtualKey);

        // The global cursor is the truth while the window moves: it is in the
        // same device-pixel space as SetWindowPos on every monitor scale.
        internal static bool TryGetCursorPosition(out double x, out double y)
        {
            x = 0;
            y = 0;
            try
            {
                if (!GetCursorPos(out var point)) return false;
                x = point.X;
                y = point.Y;
                return true;
            }
            catch
            {
                return false;
            }
        }

        internal static bool IsLeftButtonDown()
        {
            try
            {
                return (GetAsyncKeyState(VirtualKeyLeftButton) & 0x8000) != 0;
            }
            catch
            {
                return false;
            }
        }

        internal static bool IsKeyDown(int virtualKey)
        {
            try
            {
                return (GetAsyncKeyState(virtualKey) & 0x8000) != 0;
            }
            catch
            {
                return false;
            }
        }

        // Fullscreen needs the size as well as the position in device pixels:
        // the monitor bounds include the taskbar, and a DIP round-trip would
        // leave a sliver of desktop or taskbar visible at the edges. HWND_TOPMOST
        // puts the box above the taskbar, which is what makes the mode genuine
        // fullscreen rather than a maximized work-area window.
        internal static bool TrySetWindowBounds(
            IntPtr hWnd, double leftPx, double topPx, double widthPx, double heightPx, bool topmost)
        {
            if (hWnd == IntPtr.Zero ||
                !double.IsFinite(leftPx) || !double.IsFinite(topPx) ||
                !double.IsFinite(widthPx) || !double.IsFinite(heightPx) ||
                widthPx <= 0 || heightPx <= 0)
            {
                return false;
            }
            try
            {
                var insertAfter = topmost ? HwndTopmost : IntPtr.Zero;
                var flags = topmost ? SwpNoActivate : SwpNoZOrder | SwpNoActivate;
                return SetWindowPos(hWnd, insertAfter,
                    (int)Math.Round(leftPx), (int)Math.Round(topPx),
                    (int)Math.Round(widthPx), (int)Math.Round(heightPx), flags);
            }
            catch
            {
                return false;
            }
        }

        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        internal struct NativePoint
        {
            public int X;
            public int Y;
        }

        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        internal struct MinMaxInfo
        {
            public NativePoint Reserved;
            public NativePoint MaxSize;
            public NativePoint MaxPosition;
            public NativePoint MinTrackSize;
            public NativePoint MaxTrackSize;
        }

        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        internal struct MonitorInfo
        {
            public int Size;
            public WindowRect Monitor;
            public WindowRect Work;
            public uint Flags;
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
        private static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);

        // WM_GETMINMAXINFO is the supported way to keep a borderless WPF window's
        // native maximize inside the work area instead of over the taskbar.
        internal static bool TryConstrainMaximizedToWorkArea(IntPtr hWnd, IntPtr lParam)
        {
            if (hWnd == IntPtr.Zero || lParam == IntPtr.Zero) return false;
            try
            {
                var monitor = MonitorFromWindow(hWnd, MonitorDefaultToNearest);
                if (monitor == IntPtr.Zero) return false;
                var info = new MonitorInfo { Size = System.Runtime.InteropServices.Marshal.SizeOf<MonitorInfo>() };
                if (!GetMonitorInfo(monitor, ref info)) return false;

                var minMax = System.Runtime.InteropServices.Marshal.PtrToStructure<MinMaxInfo>(lParam);
                // MaxPosition is relative to the monitor's top-left corner.
                minMax.MaxPosition.X = info.Work.Left - info.Monitor.Left;
                minMax.MaxPosition.Y = info.Work.Top - info.Monitor.Top;
                minMax.MaxSize.X = info.Work.Right - info.Work.Left;
                minMax.MaxSize.Y = info.Work.Bottom - info.Work.Top;
                System.Runtime.InteropServices.Marshal.StructureToPtr(minMax, lParam, true);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static readonly IntPtr HwndTopmost = new(-1);
    }
}
