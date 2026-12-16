using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// Stands in for the Win32 boundary only: the controller under test is the real
/// implementation, and every assertion is about what it asked the platform to do.
/// </summary>
internal sealed class FakeHotkeyRegistrar : IGlobalHotkeyRegistrar
{
    public List<HotkeyGesture> Registered { get; } = new();
    public List<HotkeyGesture> Unregistered { get; } = new();
    public int RegisterErrorCode { get; set; }
    public int UnregisterErrorCode { get; set; }
    public bool FailRegister { get; set; }
    public bool FailUnregister { get; set; }

    public bool TryRegister(HotkeyGesture gesture, out int errorCode)
    {
        if (FailRegister)
        {
            errorCode = RegisterErrorCode;
            return false;
        }
        Registered.Add(gesture);
        errorCode = 0;
        return true;
    }

    public bool TryUnregister(HotkeyGesture gesture, out int errorCode)
    {
        Unregistered.Add(gesture);
        if (FailUnregister)
        {
            errorCode = UnregisterErrorCode;
            return false;
        }
        errorCode = 0;
        return true;
    }
}

public sealed class GlobalHotkeyControllerTests
{
    [Fact]
    public void The_default_gesture_is_registered_once()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);

        var result = controller.Apply(true, HotkeyGesture.DefaultText);

        Assert.Equal(HotkeyRegistrationStatus.Registered, result.Status);
        Assert.True(result.IsActive);
        Assert.True(controller.IsRegistered);
        Assert.Equal(HotkeyGesture.Default, controller.RegisteredGesture);
        Assert.Single(registrar.Registered);
        Assert.Empty(registrar.Unregistered);
    }

    [Fact]
    public void Applying_the_same_gesture_again_does_not_register_twice()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);

        controller.Apply(true, HotkeyGesture.DefaultText);
        var again = controller.Apply(true, "ctrl+alt+s");

        Assert.Equal(HotkeyRegistrationStatus.Unchanged, again.Status);
        Assert.Single(registrar.Registered);
        Assert.Equal(1, controller.RegisterAttempts);
        Assert.Equal(1, controller.RegisterSuccesses);
        Assert.Empty(registrar.Unregistered);
    }

    [Fact]
    public void A_changed_gesture_releases_the_old_one_before_registering()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);

        controller.Apply(true, "Ctrl+Alt+S");
        var result = controller.Apply(true, "Ctrl+Shift+Space");

        Assert.Equal(HotkeyRegistrationStatus.Updated, result.Status);
        Assert.Equal(new[] { HotkeyGesture.Parse("Ctrl+Alt+S") }, registrar.Unregistered);
        Assert.Equal(new[] { HotkeyGesture.Parse("Ctrl+Alt+S"), HotkeyGesture.Parse("Ctrl+Shift+Space") }, registrar.Registered);
        Assert.Equal(HotkeyGesture.Parse("Ctrl+Shift+Space"), controller.RegisteredGesture);
    }

    [Fact]
    public void A_conflict_is_reported_and_leaves_nothing_registered()
    {
        var registrar = new FakeHotkeyRegistrar { FailRegister = true, RegisterErrorCode = GlobalHotkeyController.ErrorHotkeyAlreadyRegistered };
        var controller = new GlobalHotkeyController(registrar);

        var result = controller.Apply(true, "Ctrl+Alt+S");

        Assert.Equal(HotkeyRegistrationStatus.Conflict, result.Status);
        Assert.Equal(HotkeyFailureReason.AlreadyRegistered, result.Reason);
        Assert.Equal(1409, result.ErrorCode);
        Assert.False(result.Succeeded);
        Assert.False(controller.IsRegistered);
    }

    [Fact]
    public void A_permission_failure_is_reported_as_a_failure_not_a_conflict()
    {
        var registrar = new FakeHotkeyRegistrar { FailRegister = true, RegisterErrorCode = GlobalHotkeyController.ErrorAccessDenied };
        var controller = new GlobalHotkeyController(registrar);

        var result = controller.Apply(true, "Ctrl+Alt+S");

        Assert.Equal(HotkeyRegistrationStatus.Failed, result.Status);
        Assert.Equal(HotkeyFailureReason.AccessDenied, result.Reason);
        Assert.False(result.IsActive);
        Assert.False(controller.IsRegistered);
    }

    [Fact]
    public void A_failed_change_releases_the_previous_gesture()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);
        controller.Apply(true, "Ctrl+Alt+S");

        registrar.FailRegister = true;
        registrar.RegisterErrorCode = GlobalHotkeyController.ErrorHotkeyAlreadyRegistered;
        var result = controller.Apply(true, "Ctrl+Alt+N");

        Assert.Equal(HotkeyRegistrationStatus.Conflict, result.Status);
        Assert.False(controller.IsRegistered);
        Assert.Single(registrar.Unregistered);
    }

    [Fact]
    public void Disabling_releases_the_shortcut_and_is_idempotent()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);
        controller.Apply(true, "Ctrl+Alt+S");

        var disabled = controller.Apply(false, "Ctrl+Alt+S");
        var again = controller.Apply(false, "Ctrl+Alt+S");

        Assert.Equal(HotkeyRegistrationStatus.Disabled, disabled.Status);
        Assert.Equal(HotkeyRegistrationStatus.Disabled, again.Status);
        Assert.Single(registrar.Unregistered);
        Assert.Equal(1, controller.UnregisterCalls);
        Assert.False(controller.IsRegistered);
    }

    [Fact]
    public void An_unusable_gesture_never_leaves_the_old_shortcut_active()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);
        controller.Apply(true, "Ctrl+Alt+S");

        var result = controller.Apply(true, "Shift+S");

        Assert.Equal(HotkeyRegistrationStatus.Invalid, result.Status);
        Assert.Equal(HotkeyFailureReason.InvalidGesture, result.Reason);
        Assert.False(controller.IsRegistered);
        Assert.Single(registrar.Unregistered);
        Assert.Single(registrar.Registered);
    }

    [Fact]
    public void An_invalid_gesture_before_any_registration_is_not_a_crash()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);

        var result = controller.Apply(true, "");

        Assert.Equal(HotkeyRegistrationStatus.Invalid, result.Status);
        Assert.Empty(registrar.Registered);
        Assert.Empty(registrar.Unregistered);
    }

    [Fact]
    public void A_failed_release_is_reported_but_the_controller_forgets_the_gesture()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);
        controller.Apply(true, "Ctrl+Alt+S");

        registrar.FailUnregister = true;
        registrar.UnregisterErrorCode = 5;
        var result = controller.Unregister();

        Assert.Equal(HotkeyRegistrationStatus.Failed, result.Status);
        Assert.Equal(HotkeyFailureReason.AccessDenied, result.Reason);
        Assert.False(controller.IsRegistered);
    }

    [Fact]
    public void Repeated_startup_and_relaunch_sync_produce_one_os_registration()
    {
        var registrar = new FakeHotkeyRegistrar();
        var controller = new GlobalHotkeyController(registrar);

        // The host registers the default at startup, then the UI reports the
        // stored preference; both describe the same shortcut.
        controller.Apply(true, HotkeyGesture.DefaultText);
        controller.Apply(true, "Ctrl+Alt+S");
        controller.Apply(true, "CTRL+ALT+S");

        Assert.Equal(1, controller.RegisterAttempts);
        Assert.Single(registrar.Registered);
    }

    [Theory]
    [InlineData(1409, HotkeyFailureReason.AlreadyRegistered)]
    [InlineData(5, HotkeyFailureReason.AccessDenied)]
    [InlineData(0, HotkeyFailureReason.None)]
    [InlineData(87, HotkeyFailureReason.Unknown)]
    public void Error_codes_map_to_a_reason(int errorCode, HotkeyFailureReason expected)
    {
        Assert.Equal(expected, GlobalHotkeyController.Describe(errorCode));
    }
}
