namespace ShavinCalendar.Core;

public enum HotkeyRegistrationStatus
{
    /// <summary>The user turned the shortcut off; nothing is registered.</summary>
    Disabled,
    Registered,
    Updated,
    /// <summary>The requested gesture is already the registered one; the OS was not asked again.</summary>
    Unchanged,
    Invalid,
    /// <summary>Another process owns the gesture (Win32 ERROR_HOTKEY_ALREADY_REGISTERED).</summary>
    Conflict,
    Failed
}

public enum HotkeyFailureReason
{
    None = 0,
    InvalidGesture,
    AlreadyRegistered,
    AccessDenied,
    Unknown
}

public readonly record struct HotkeyRegistrationResult(
    HotkeyRegistrationStatus Status,
    HotkeyGesture? Gesture,
    HotkeyFailureReason Reason,
    int ErrorCode)
{
    public bool IsActive => Status is HotkeyRegistrationStatus.Registered
        or HotkeyRegistrationStatus.Updated
        or HotkeyRegistrationStatus.Unchanged;

    /// <summary>False only for a state the user must be told about.</summary>
    public bool Succeeded => Status is not (HotkeyRegistrationStatus.Invalid
        or HotkeyRegistrationStatus.Conflict
        or HotkeyRegistrationStatus.Failed);
}

/// <summary>The platform boundary: the host owns the real Win32 calls.</summary>
public interface IGlobalHotkeyRegistrar
{
    bool TryRegister(HotkeyGesture gesture, out int errorCode);
    bool TryUnregister(HotkeyGesture gesture, out int errorCode);
}

/// <summary>
/// Registration lifecycle for the single global quick-capture shortcut. Kept
/// out of the WPF host so the duplicate, conflict and disable paths can be
/// tested on a non-Windows build host.
///
/// Policy:
/// - the same gesture is never registered twice (startup + UI preference sync
///   both call <see cref="Apply"/>, the second call is <c>Unchanged</c>);
/// - a changed gesture unregisters the old one before the new one is tried;
/// - a failed registration leaves the controller unregistered and reports the
///   reason instead of throwing, so the application keeps running;
/// - an unusable stored gesture unregisters the previous shortcut rather than
///   leaving a stale one active.
/// </summary>
public sealed class GlobalHotkeyController
{
    // Win32 error codes returned by RegisterHotKey through GetLastError.
    public const int ErrorAccessDenied = 5;
    public const int ErrorHotkeyAlreadyRegistered = 1409;

    private readonly IGlobalHotkeyRegistrar _registrar;
    private HotkeyGesture? _registered;

    public GlobalHotkeyController(IGlobalHotkeyRegistrar registrar)
    {
        _registrar = registrar ?? throw new ArgumentNullException(nameof(registrar));
    }

    public HotkeyGesture? RegisteredGesture => _registered;
    public bool IsRegistered => _registered.HasValue;

    /// <summary>How many times the OS was actually asked to register.</summary>
    public int RegisterAttempts { get; private set; }
    public int RegisterSuccesses { get; private set; }
    public int UnregisterCalls { get; private set; }

    public HotkeyRegistrationResult Apply(bool enabled, string? gestureText)
    {
        if (!enabled) return Unregister(HotkeyRegistrationStatus.Disabled);

        if (!HotkeyGesture.TryParse(gestureText, out var desired, out _))
        {
            Unregister(HotkeyRegistrationStatus.Disabled);
            return new HotkeyRegistrationResult(
                HotkeyRegistrationStatus.Invalid, null, HotkeyFailureReason.InvalidGesture, 0);
        }

        if (_registered is { } current && current == desired)
            return new HotkeyRegistrationResult(
                HotkeyRegistrationStatus.Unchanged, desired, HotkeyFailureReason.None, 0);

        var replacing = _registered.HasValue;
        // A stale registration would make the new gesture look like a conflict
        // with ourselves, so the old one is released first. A failed release is
        // reported by the following registration attempt instead of hidden.
        if (replacing) Unregister(HotkeyRegistrationStatus.Disabled);

        RegisterAttempts++;
        if (_registrar.TryRegister(desired, out var errorCode))
        {
            RegisterSuccesses++;
            _registered = desired;
            return new HotkeyRegistrationResult(
                replacing ? HotkeyRegistrationStatus.Updated : HotkeyRegistrationStatus.Registered,
                desired, HotkeyFailureReason.None, 0);
        }

        var reason = Describe(errorCode);
        return new HotkeyRegistrationResult(
            reason == HotkeyFailureReason.AlreadyRegistered
                ? HotkeyRegistrationStatus.Conflict
                : HotkeyRegistrationStatus.Failed,
            desired, reason, errorCode);
    }

    /// <summary>
    /// Releases the shortcut. Idempotent: calling it when nothing is registered
    /// reports <paramref name="whenIdle"/> and never calls the platform.
    /// </summary>
    public HotkeyRegistrationResult Unregister(HotkeyRegistrationStatus whenIdle = HotkeyRegistrationStatus.Disabled)
    {
        if (_registered is not { } current)
            return new HotkeyRegistrationResult(whenIdle, null, HotkeyFailureReason.None, 0);

        // The controller forgets the gesture even when the release fails: the
        // process is the only owner of that registration and a later Apply must
        // not try to release a handle the OS no longer knows.
        _registered = null;
        UnregisterCalls++;
        return _registrar.TryUnregister(current, out var errorCode)
            ? new HotkeyRegistrationResult(whenIdle, null, HotkeyFailureReason.None, 0)
            : new HotkeyRegistrationResult(
                HotkeyRegistrationStatus.Failed, null, Describe(errorCode), errorCode);
    }

    public static HotkeyFailureReason Describe(int errorCode) => errorCode switch
    {
        ErrorHotkeyAlreadyRegistered => HotkeyFailureReason.AlreadyRegistered,
        ErrorAccessDenied => HotkeyFailureReason.AccessDenied,
        0 => HotkeyFailureReason.None,
        _ => HotkeyFailureReason.Unknown
    };
}
