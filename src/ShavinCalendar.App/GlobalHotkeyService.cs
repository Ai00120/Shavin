using System;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using ShavinCalendar.Core;

namespace ShavinCalendar;

/// <summary>
/// Win32 side of the global quick-capture shortcut: one registration id, one
/// window hook and the real <c>RegisterHotKey</c>/<c>UnregisterHotKey</c> calls.
/// Everything that decides whether a registration may happen lives in
/// <see cref="GlobalHotkeyController"/>, so the lifecycle is testable off
/// Windows; this class only reports what the OS answered.
/// </summary>
internal sealed class GlobalHotkeyService : IGlobalHotkeyRegistrar, IDisposable
{
    // One fixed id: the process never owns more than one global shortcut, so a
    // second registration of the same id would be the duplicate this service
    // must never produce.
    private const int HotkeyId = 0x5348;
    private const int WmHotkey = 0x0312;

    private readonly GlobalHotkeyController _controller;
    private HwndSource? _source;
    private IntPtr _hwnd = IntPtr.Zero;
    private bool _hooked;
    private bool _disposed;

    public GlobalHotkeyService()
    {
        _controller = new GlobalHotkeyController(this);
    }

    /// <summary>Raised on the UI thread when the user presses the shortcut.</summary>
    public event EventHandler? Pressed;

    public GlobalHotkeyController Controller => _controller;
    public bool IsAttached => _hooked;
    public HotkeyGesture? RegisteredGesture => _controller.RegisteredGesture;
    public bool IsRegistered => _controller.IsRegistered;

    public void Attach(IntPtr hwnd)
    {
        if (_disposed || _hooked || hwnd == IntPtr.Zero) return;
        try
        {
            _source = HwndSource.FromHwnd(hwnd);
            if (_source is null)
            {
                AppLog.Warning("Global hotkey: the window has no HwndSource; the shortcut is unavailable.");
                return;
            }
            _hwnd = hwnd;
            _source.AddHook(WndProc);
            _hooked = true;
        }
        catch (Exception error)
        {
            AppLog.Exception("GlobalHotkeyAttach", error);
            _source = null;
            _hwnd = IntPtr.Zero;
            _hooked = false;
        }
    }

    public void Detach()
    {
        if (_hooked)
        {
            try { _controller.Unregister(); }
            catch (Exception error) { AppLog.Exception("GlobalHotkeyDetach", error); }
        }
        if (_hooked && _source is not null)
        {
            try { _source.RemoveHook(WndProc); }
            catch (Exception error) { AppLog.Exception("GlobalHotkeyRemoveHook", error); }
        }
        _hooked = false;
        _source = null;
        _hwnd = IntPtr.Zero;
    }

    public HotkeyRegistrationResult Apply(bool enabled, string? gestureText) => _controller.Apply(enabled, gestureText);

    public HotkeyRegistrationResult Unregister() => _controller.Unregister();

    public void Dispose()
    {
        if (_disposed) return;
        Detach();
        _disposed = true;
    }

    private IntPtr WndProc(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (message == WmHotkey && wParam.ToInt32() == HotkeyId)
        {
            handled = true;
            try { Pressed?.Invoke(this, EventArgs.Empty); }
            catch (Exception error) { AppLog.Exception("GlobalHotkeyPressed", error); }
        }
        return IntPtr.Zero;
    }

    bool IGlobalHotkeyRegistrar.TryRegister(HotkeyGesture gesture, out int errorCode)
    {
        errorCode = 0;
        if (_hwnd == IntPtr.Zero)
        {
            errorCode = -1;
            return false;
        }
        try
        {
            if (NativeMethods.RegisterHotKey(_hwnd, HotkeyId, (uint)gesture.Modifiers, (uint)gesture.VirtualKey)) return true;
            errorCode = Marshal.GetLastWin32Error();
            return false;
        }
        catch (Exception error)
        {
            AppLog.Exception("RegisterGlobalHotkey", error);
            errorCode = -1;
            return false;
        }
    }

    bool IGlobalHotkeyRegistrar.TryUnregister(HotkeyGesture gesture, out int errorCode)
    {
        errorCode = 0;
        if (_hwnd == IntPtr.Zero)
        {
            errorCode = -1;
            return false;
        }
        try
        {
            if (NativeMethods.UnregisterHotKey(_hwnd, HotkeyId)) return true;
            errorCode = Marshal.GetLastWin32Error();
            return false;
        }
        catch (Exception error)
        {
            AppLog.Exception("UnregisterGlobalHotkey", error);
            errorCode = -1;
            return false;
        }
    }

    private static class NativeMethods
    {
        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        internal static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        internal static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    }
}
