using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Windows;
using ShavinCalendar.Core;
using Forms = System.Windows.Forms;

namespace ShavinCalendar;

/// <summary>
/// One display as both its full monitor bounds and its work area, in device
/// pixels. Fullscreen uses the bounds; the dock, popup and maximized window use
/// the work area.
/// </summary>
internal readonly record struct MonitorDescriptor(MonitorWorkArea Bounds, MonitorWorkArea WorkArea);

/// <summary>
/// Turns WinForms/Win32 monitor data into the canonical pixel geometry used by
/// <see cref="DockGeometry"/>. Work areas and bounds are device pixels. The DIP
/// scale of a monitor only matters when the process is per-monitor DPI aware;
/// otherwise WPF positions every window in one system-DPI space and the window
/// scale is the only scale that applies.
/// </summary>
internal static class MonitorMap
{
    private const int MdtEffectiveDpi = 0;
    private const uint MonitorDefaultToNearest = 2;
    private const int DpiAwarenessPerMonitor = 2;

    private static readonly Lazy<bool> PerMonitorDpi = new(DetectPerMonitorDpi);

    /// <summary>Every display, primary first, with bounds and work area.</summary>
    public static IReadOnlyList<MonitorDescriptor> All(double windowScale)
    {
        var scale = DockGeometry.SafeScale(windowScale);
        var monitors = new List<MonitorDescriptor>(3);
        try
        {
            var primary = Forms.Screen.PrimaryScreen;
            if (primary is not null) monitors.Add(ToDescriptor(primary, scale));
            foreach (var screen in Forms.Screen.AllScreens)
            {
                if (primary is not null && screen.DeviceName == primary.DeviceName) continue;
                monitors.Add(ToDescriptor(screen, scale));
            }
        }
        catch
        {
            monitors.Clear();
        }
        if (monitors.Count == 0) monitors.Add(Fallback(scale));
        return monitors;
    }

    /// <summary>Monitor work areas in device pixels, primary first.</summary>
    public static IReadOnlyList<MonitorWorkArea> WorkAreas(double windowScale) =>
        Select(All(windowScale), descriptor => descriptor.WorkArea);

    /// <summary>Full monitor bounds in device pixels, primary first.</summary>
    public static IReadOnlyList<MonitorWorkArea> Bounds(double windowScale) =>
        Select(All(windowScale), descriptor => descriptor.Bounds);

    private static IReadOnlyList<MonitorWorkArea> Select(
        IReadOnlyList<MonitorDescriptor> monitors, Func<MonitorDescriptor, MonitorWorkArea> selector)
    {
        var areas = new List<MonitorWorkArea>(monitors.Count);
        foreach (var monitor in monitors) areas.Add(selector(monitor));
        return areas;
    }

    private static MonitorDescriptor ToDescriptor(Forms.Screen screen, double windowScale)
    {
        var bounds = screen.Bounds;
        var work = screen.WorkingArea;
        var scale = ScaleFor(bounds, windowScale);
        return new MonitorDescriptor(ToArea(bounds, scale), ToArea(work, scale));
    }

    private static MonitorWorkArea ToArea(System.Drawing.Rectangle rectangle, double scale) =>
        new(rectangle.Left, rectangle.Top, rectangle.Right, rectangle.Bottom, scale);

    // Last resort when the screen enumeration fails: SystemParameters.WorkArea
    // is the primary work area in DIPs of the current window scale. There is no
    // separate bounds value in that fallback, so fullscreen covers the work
    // area rather than inventing a monitor that cannot be measured.
    private static MonitorDescriptor Fallback(double scale)
    {
        var area = SystemParameters.WorkArea;
        var work = new MonitorWorkArea(
            area.Left * scale, area.Top * scale, area.Right * scale, area.Bottom * scale, scale);
        return new MonitorDescriptor(work, work);
    }

    private static double ScaleFor(System.Drawing.Rectangle bounds, double windowScale)
    {
        if (!PerMonitorDpi.Value) return windowScale;
        try
        {
            var center = new NativePoint(bounds.Left + (bounds.Width / 2), bounds.Top + (bounds.Height / 2));
            var monitor = MonitorFromPoint(center, MonitorDefaultToNearest);
            if (monitor == IntPtr.Zero) return windowScale;
            if (GetDpiForMonitor(monitor, MdtEffectiveDpi, out var dpiX, out _) != 0) return windowScale;
            return DockGeometry.SafeScale(dpiX / 96.0);
        }
        catch
        {
            return windowScale;
        }
    }

    private static bool DetectPerMonitorDpi()
    {
        try
        {
            return GetAwarenessFromDpiAwarenessContext(GetThreadDpiAwarenessContext()) == DpiAwarenessPerMonitor;
        }
        catch
        {
            // Older builds without the awareness API behave like a system-DPI
            // process, which is what the window scale fallback already models.
            return false;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint
    {
        public NativePoint(int x, int y)
        {
            X = x;
            Y = y;
        }

        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromPoint(NativePoint point, uint flags);

    [DllImport("user32.dll")]
    private static extern IntPtr GetThreadDpiAwarenessContext();

    [DllImport("user32.dll")]
    private static extern int GetAwarenessFromDpiAwarenessContext(IntPtr value);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr monitor, int dpiType, out uint dpiX, out uint dpiY);
}
