using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace ShavinCalendar;

/// <summary>
/// Best-effort native window polish.  Every call is optional: unsupported
/// Windows builds keep the solid fallback background and the app remains fully
/// usable.
/// </summary>
internal static class WindowEffects
{
    private const int DwmwaUseImmersiveDarkMode = 20;
    private const int DwmwaWindowCornerPreference = 33;
    private const int DwmwaSystemBackdropType = 38;

    private const int DwmsbtAuto = 0;
    private const int DwmsbtNone = 1;
    private const int DwmsbtMainWindow = 2;
    private const int DwmsbtTransientWindow = 3;

    private const int AccentDisabled = 0;
    private const int AccentEnableAcrylicBlurBehind = 4;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    [DllImport("user32.dll")]
    private static extern int SetWindowCompositionAttribute(IntPtr hwnd, ref WindowCompositionAttributeData data);

    [StructLayout(LayoutKind.Sequential)]
    private struct AccentPolicy
    {
        public int AccentState;
        public int AccentFlags;
        public int GradientColor;
        public int AnimationId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowCompositionAttributeData
    {
        public int Attribute;
        public IntPtr Data;
        public int SizeOfData;
    }

    /// <summary>
    /// A fullscreen or maximized window owns the monitor corners, so the
    /// rounded DWM preference used by the dock and popup is switched off and
    /// restored when the window returns to a smaller surface.
    /// </summary>
    public static void SetSquareCorners(Window window, bool square)
    {
        try
        {
            var handle = new WindowInteropHelper(window).Handle;
            if (handle == IntPtr.Zero) return;
            var corner = square ? 1 : 2; // DWMWCP_DONOTROUND / DWMWCP_ROUND
            DwmSetWindowAttribute(handle, DwmwaWindowCornerPreference, ref corner, sizeof(int));
        }
        catch
        {
            // Visual polish must never be a window-state requirement.
        }
    }

    public static void Apply(Window window, bool dark, bool opaque = false)
    {
        try
        {
            var handle = new WindowInteropHelper(window).Handle;
            if (handle == IntPtr.Zero) return;

            var darkValue = dark ? 1 : 0;
            DwmSetWindowAttribute(handle, DwmwaUseImmersiveDarkMode, ref darkValue, sizeof(int));

            var corner = 2; // DWMWCP_ROUND
            DwmSetWindowAttribute(handle, DwmwaWindowCornerPreference, ref corner, sizeof(int));

            // A solid surface asks for no system backdrop either: the acrylic
            // material is drawn by DWM and would survive the accent opt-out.
            var backdrop = opaque ? DwmsbtNone : DwmsbtTransientWindow;
            DwmSetWindowAttribute(handle, DwmwaSystemBackdropType, ref backdrop, sizeof(int));

            if (opaque) SetAccent(handle, AccentDisabled, dark);
            else TryEnableAcrylic(handle, dark);
        }
        catch
        {
            // Visual polish must never be a startup requirement.
        }
    }

    /// <summary>
    /// Rebuilds the composition surface for a new window box. The blur behind
    /// is cached per window rectangle, so a dock -> popup -> dock round trip
    /// can leave the previous (larger) blur rectangle on the desktop when the
    /// window shrinks. Re-applying the policy after the resize, and dropping it
    /// first for an opaque surface, retires that cached surface.
    /// </summary>
    public static void RefreshSurface(Window window, bool dark, bool opaque)
    {
        try
        {
            var handle = new WindowInteropHelper(window).Handle;
            if (handle == IntPtr.Zero) return;

            var darkValue = dark ? 1 : 0;
            DwmSetWindowAttribute(handle, DwmwaUseImmersiveDarkMode, ref darkValue, sizeof(int));
            if (opaque)
            {
                SetAccent(handle, AccentDisabled, dark);
                return;
            }

            var backdrop = opaque ? DwmsbtNone : DwmsbtTransientWindow;
            DwmSetWindowAttribute(handle, DwmwaSystemBackdropType, ref backdrop, sizeof(int));
            TryEnableAcrylic(handle, dark);
        }
        catch
        {
            // A surface switch still completes without the optional effect.
        }
    }

    /// <summary>
    /// Turns the blur behind off for the duration of a surface resize, so the
    /// window cannot paint a rectangle of the previous box while it moves.
    /// <see cref="RefreshSurface"/> restores it for the new box.
    /// </summary>
    public static void SuspendBackdrop(Window window)
    {
        try
        {
            var handle = new WindowInteropHelper(window).Handle;
            if (handle == IntPtr.Zero) return;
            var backdrop = DwmsbtNone;
            DwmSetWindowAttribute(handle, DwmwaSystemBackdropType, ref backdrop, sizeof(int));
            SetAccent(handle, AccentDisabled, dark: true);
        }
        catch
        {
            // Optional polish only.
        }
    }

    private static void TryEnableAcrylic(IntPtr handle, bool dark)
    {
        try
        {
            SetAccent(handle, AccentEnableAcrylicBlurBehind, dark);
        }
        catch
        {
            // Ignore on builds without the composition API.
        }
    }

    private static void SetAccent(IntPtr handle, int state, bool dark)
    {
        var policy = new AccentPolicy
        {
            AccentState = state,
            AccentFlags = state == AccentDisabled ? 0 : 2,
            GradientColor = state == AccentDisabled ? 0 : dark ? unchecked((int)0xCC0A1020) : unchecked((int)0xCCF2F6FF),
            AnimationId = 0
        };

        var size = Marshal.SizeOf<AccentPolicy>();
        var pointer = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.StructureToPtr(policy, pointer, false);
            var data = new WindowCompositionAttributeData
            {
                Attribute = 19, // WCA_ACCENT_POLICY
                Data = pointer,
                SizeOfData = size
            };
            SetWindowCompositionAttribute(handle, ref data);
        }
        finally
        {
            Marshal.FreeHGlobal(pointer);
        }
    }
}
