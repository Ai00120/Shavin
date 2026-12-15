using System;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;
using Application = System.Windows.Application;
using MessageBox = System.Windows.MessageBox;

namespace ShavinCalendar;

public partial class App : Application
{
    private Mutex? _instanceMutex;
    private EventWaitHandle? _activateSignal;
    private EventWaitHandle? _quitSignal;
    private Thread? _activationThread;
    private Thread? _quitThread;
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
            _instanceMutex = new Mutex(initiallyOwned: true, name: mutexName, createdNew: out _ownsMutex);

            if (!_ownsMutex)
            {
                try { _activateSignal.Set(); } catch (Exception ex) { AppLog.Exception("ActivateExistingInstance", ex); }
                Shutdown();
                return;
            }

            var window = new MainWindow();
            MainWindow = window;
            window.Show();
            // Logoff/shutdown must flush the pending debounced save before the
            // process is terminated; the window owns the bridge round-trip.
            SessionEnding += (_, _) => window.HandleSessionEnding();
            StartActivationListener(window);
            StartQuitListener(window);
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
                        window.ActivateFromExternalLaunch();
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
        try { _activateSignal?.Set(); } catch { }
        try { _quitSignal?.Set(); } catch { }
        try { _activationThread?.Join(500); } catch { }
        try { _quitThread?.Join(500); } catch { }
        try
        {
            if (_ownsMutex) _instanceMutex?.ReleaseMutex();
        }
        catch (ApplicationException ex) { AppLog.Exception("ReleaseSingleInstanceMutex", ex); }
        finally
        {
            _instanceMutex?.Dispose();
            _activateSignal?.Dispose();
            _quitSignal?.Dispose();
        }
        AppLog.Info($"Application exit. Code={e.ApplicationExitCode}");
        base.OnExit(e);
    }
}
