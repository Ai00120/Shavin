using System;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using ShavinCalendar.Core;
using Application = System.Windows.Application;
using MessageBox = System.Windows.MessageBox;

namespace ShavinCalendar;

public partial class App : Application
{
    private Mutex? _instanceMutex;
    private EventWaitHandle? _activateSignal;
    private EventWaitHandle? _quitSignal;
    private EventWaitHandle? _reminderTickSignal;
    private Thread? _activationThread;
    private Thread? _quitThread;
    private Thread? _reminderTickThread;
    private bool _ownsMutex;
    private volatile bool _stopping;

    protected override void OnStartup(StartupEventArgs e)
    {
        AppLog.Initialize();
        DispatcherUnhandledException += OnDispatcherUnhandledException;
        AppDomain.CurrentDomain.UnhandledException += OnDomainUnhandledException;
        TaskScheduler.UnobservedTaskException += OnUnobservedTaskException;

        base.OnStartup(e);

        try
        {
            var sid = WindowsIdentity.GetCurrent().User?.Value ?? Environment.UserName;
            var suffix = sid.Replace('-', '_').Replace('\\', '_');
            var mutexName = $"Local\\ShavinCalendar.Instance.{suffix}";
            var eventName = $"Local\\ShavinCalendar.Activate.{suffix}";
            var quitName = $"Local\\ShavinCalendar.Quit.{suffix}";
            var tickName = $"Local\\ShavinCalendar.ReminderTick.{suffix}";
            // The scheduled tick (P5-04 / REM-03) is a wake signal, not a
            // notification path: it either nudges the running instance or starts
            // the application, which then delivers the due reminder itself.
            var isReminderTick = e.Args.Any(arg => arg.Equals("--remind-tick", StringComparison.OrdinalIgnoreCase));

            if (e.Args.Any(arg => arg.Equals("--quit", StringComparison.OrdinalIgnoreCase)))
            {
                using var quit = new EventWaitHandle(false, EventResetMode.AutoReset, quitName);
                quit.Set();
                Shutdown();
                return;
            }

            // The activation event is created before the mutex so a second
            // launch can always signal the first process after the mutex check.
            _activateSignal = new EventWaitHandle(false, EventResetMode.AutoReset, eventName);
            _quitSignal = new EventWaitHandle(false, EventResetMode.AutoReset, quitName);
            _reminderTickSignal = new EventWaitHandle(false, EventResetMode.AutoReset, tickName);
            _instanceMutex = new Mutex(initiallyOwned: true, name: mutexName, createdNew: out _ownsMutex);

            if (!_ownsMutex)
            {
                if (isReminderTick)
                {
                    // One delivery path only: the running instance owns the
                    // reminder state, so the tick asks it to re-check and leaves.
                    try { _reminderTickSignal.Set(); } catch (Exception ex) { AppLog.Exception("ReminderTickSignal", ex); }
                    AppLog.Info("Reminder tick handed to the running instance.");
                    Shutdown();
                    return;
                }
                try { _activateSignal.Set(); } catch (Exception ex) { AppLog.Exception("ActivateExistingInstance", ex); }
                Shutdown();
                return;
            }

            // Older preview builds started the application from a Startup-folder
            // shortcut while the checked installer registers the HKCU Run entry
            // only. A verified Shavin shortcut belonging to this installation or
            // the installer's own folder is removed so sign-in never launches
            // the product twice; anything else is left untouched.
            LegacyStartupShortcut.RemoveIfOwned();

            if (isReminderTick && !ShouldWakeForReminder())
            {
                Shutdown();
                return;
            }

            var window = new MainWindow();
            MainWindow = window;
            window.Show();
            if (isReminderTick) window.RunReminderTick();
            // Logoff/shutdown must flush the pending debounced save before the
            // process is terminated; the window owns the bridge round-trip.
            SessionEnding += (_, _) => window.HandleSessionEnding();
            StartActivationListener(window);
            StartQuitListener(window);
            StartReminderTickListener(window);
            AppLog.Info("Main window created and shown.");
        }
        catch (Exception ex)
        {
            AppLog.Exception("ApplicationStartup", ex);
            MessageBox.Show(
                "راه‌اندازی تقویم شاوین با خطا روبه‌رو شد.\n\nگزارش خطا در پوشه LocalAppData ذخیره شده است.",
                "Shavin Calendar", MessageBoxButton.OK, MessageBoxImage.Error);
            Shutdown(-1);
        }
    }

    /// <summary>
    /// The scheduled tick starts the application only when the UI-computed plan
    /// says a reminder is due.  The plan carries absolute instants, so this check
    /// needs no time-zone conversion and no second copy of the reminder policy.
    /// </summary>
    private static bool ShouldWakeForReminder()
    {
        var (plan, error) = new ReminderPlanStore().Load();
        var decision = ReminderTick.Decide(plan, DateTimeOffset.UtcNow);
        AppLog.Info(
            $"Reminder tick. Wake={decision.Wake}; Reason={decision.Reason}; Due={decision.DueKeys.Count}; " +
            $"NextFireAt={decision.NextFireAt?.ToString("o") ?? "none"}; PlanError={error ?? "none"}");
        return decision.Wake;
    }

    private void StartReminderTickListener(MainWindow window)
    {
        _reminderTickThread = new Thread(() =>
        {
            while (!_stopping)
            {
                try
                {
                    _reminderTickSignal?.WaitOne();
                    if (_stopping) break;
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        if (!_stopping && window.IsLoaded) window.RunReminderTick();
                    }), DispatcherPriority.Normal);
                }
                catch (ObjectDisposedException) { break; }
                catch (Exception ex) { AppLog.Exception("ReminderTickListener", ex); }
            }
        })
        {
            IsBackground = true,
            Name = "ShavinCalendar.ReminderTickListener"
        };
        _reminderTickThread.Start();
    }

    private void StartActivationListener(MainWindow window)
    {
        _activationThread = new Thread(() =>
        {
            while (!_stopping)
            {
                try
                {
                    _activateSignal?.WaitOne();
                    if (_stopping) break;

                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        if (_stopping || !window.IsLoaded) return;
                        try
                        {
                            window.ActivateFromExternalLaunch();
                        }
                        catch (Exception error)
                        {
                            // A late activation must never reach the global
                            // dispatcher handler, which would show the error
                            // dialog and terminate the application.
                            AppLog.Exception("SingleInstanceActivationDispatch", error);
                        }
                    }), DispatcherPriority.Normal);
                }
                catch (ObjectDisposedException) { break; }
                catch (Exception ex) { AppLog.Exception("SingleInstanceActivation", ex); }
            }
        })
        {
            IsBackground = true,
            Name = "ShavinCalendar.ActivationListener"
        };
        _activationThread.Start();
    }

    private void StartQuitListener(MainWindow window)
    {
        _quitThread = new Thread(() =>
        {
            while (!_stopping)
            {
                try
                {
                    _quitSignal?.WaitOne();
                    if (_stopping) break;
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        if (!_stopping) window.ShutdownApplication();
                    }), DispatcherPriority.Normal);
                }
                catch (ObjectDisposedException) { break; }
                catch (Exception ex) { AppLog.Exception("QuitSignalListener", ex); }
            }
        })
        {
            IsBackground = true,
            Name = "ShavinCalendar.QuitListener"
        };
        _quitThread.Start();
    }

    private void OnDispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        AppLog.Exception("DispatcherUnhandledException", e.Exception);
        e.Handled = true;
        MessageBox.Show(
            "خطای پیش‌بینی‌نشده‌ای رخ داد. جزئیات فنی در فایل گزارش ثبت شد.",
            "Shavin Calendar", MessageBoxButton.OK, MessageBoxImage.Error);
        Shutdown(-1);
    }

    private static void OnDomainUnhandledException(object sender, UnhandledExceptionEventArgs e)
    {
        if (e.ExceptionObject is Exception ex) AppLog.Exception("AppDomainUnhandledException", ex);
        else AppLog.Error("AppDomainUnhandledException", "An unknown unhandled exception occurred.");
    }

    private static void OnUnobservedTaskException(object? sender, UnobservedTaskExceptionEventArgs e)
    {
        AppLog.Exception("UnobservedTaskException", e.Exception);
        e.SetObserved();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _stopping = true;
        // The activation, quit and reminder-tick events are named and shared by
        // every Shavin process of this user. Only the process that owns the
        // instance mutex has listener threads behind them, so a secondary
        // process finishing its own Shutdown must not signal the primary
        // process's quit event here.
        var signals = InstanceSignalPlan.ForExit(
            _ownsMutex,
            _activationThread is { IsAlive: true },
            _quitThread is { IsAlive: true },
            _reminderTickThread is { IsAlive: true });
        if (signals.SetActivate) Wake(_activateSignal, "ActivateSignalWake");
        if (signals.SetQuit) Wake(_quitSignal, "QuitSignalWake");
        if (signals.SetReminderTick) Wake(_reminderTickSignal, "ReminderTickSignalWake");
        try { _activationThread?.Join(500); } catch { }
        try { _quitThread?.Join(500); } catch { }
        try { _reminderTickThread?.Join(500); } catch { }
        try
        {
            if (signals.ReleaseMutex) _instanceMutex?.ReleaseMutex();
        }
        catch (ApplicationException ex) { AppLog.Exception("ReleaseSingleInstanceMutex", ex); }
        finally
        {
            _instanceMutex?.Dispose();
            _activateSignal?.Dispose();
            _quitSignal?.Dispose();
            _reminderTickSignal?.Dispose();
        }
        AppLog.Info(
            $"Application exit. Code={e.ApplicationExitCode}; Owner={_ownsMutex}; " +
            $"WokeActivate={signals.SetActivate}; WokeQuit={signals.SetQuit}; WokeReminderTick={signals.SetReminderTick}");
        base.OnExit(e);
    }

    private static void Wake(EventWaitHandle? handle, string area)
    {
        if (handle is null) return;
        try { handle.Set(); } catch (Exception ex) { AppLog.Exception(area, ex); }
    }
}
