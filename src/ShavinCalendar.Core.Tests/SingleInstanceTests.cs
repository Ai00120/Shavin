using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class InstanceSignalPlanTests
{
    [Fact]
    public void The_owner_wakes_its_own_listeners_and_releases_the_mutex()
    {
        var plan = InstanceSignalPlan.ForExit(
            ownsInstanceMutex: true,
            activationListenerStarted: true,
            quitListenerStarted: true,
            reminderTickListenerStarted: true);

        Assert.True(plan.SetActivate);
        Assert.True(plan.SetQuit);
        Assert.True(plan.SetReminderTick);
        Assert.True(plan.ReleaseMutex);
        Assert.True(plan.SetsAnySignal);
    }

    [Fact]
    public void A_secondary_process_sets_no_shared_event()
    {
        // The reported bug: a second launch signalled activation, then its own
        // Shutdown ran OnExit and set the primary process's quit event.
        var plan = InstanceSignalPlan.ForExit(
            ownsInstanceMutex: false,
            activationListenerStarted: true,
            quitListenerStarted: true,
            reminderTickListenerStarted: true);

        Assert.Equal(InstanceSignalPlan.None, plan);
        Assert.False(plan.SetQuit);
        Assert.False(plan.SetActivate);
        Assert.False(plan.SetReminderTick);
        Assert.False(plan.ReleaseMutex);
        Assert.False(plan.SetsAnySignal);
    }

    [Fact]
    public void An_owner_without_listeners_releases_only_the_mutex()
    {
        // Startup failed before the listeners were created: there is nothing to
        // wake, and the mutex must still be released at exit.
        var plan = InstanceSignalPlan.ForExit(
            ownsInstanceMutex: true,
            activationListenerStarted: false,
            quitListenerStarted: false,
            reminderTickListenerStarted: false);

        Assert.False(plan.SetsAnySignal);
        Assert.True(plan.ReleaseMutex);
    }

    [Fact]
    public void Each_event_is_set_only_when_its_listener_started()
    {
        var plan = InstanceSignalPlan.ForExit(
            ownsInstanceMutex: true,
            activationListenerStarted: true,
            quitListenerStarted: false,
            reminderTickListenerStarted: false);

        Assert.True(plan.SetActivate);
        Assert.False(plan.SetQuit);
        Assert.False(plan.SetReminderTick);
        Assert.True(plan.ReleaseMutex);
    }
}

public sealed class ActivationGuardTests
{
    [Fact]
    public void A_healthy_loaded_window_accepts_activation()
    {
        var reason = ActivationGuard.Evaluate(
            isLoaded: true,
            shutdownInProgress: false,
            exitCommitted: false,
            dispatcherShutdownStarted: false);

        Assert.Equal(ActivationBlockReason.None, reason);
        Assert.Equal("allowed", ActivationGuard.Describe(reason));
    }

    [Fact]
    public void A_committed_exit_refuses_activation_even_without_a_flush()
    {
        // The Windows session-ending path commits the exit without a flush when
        // the WebView is not ready, so the committed flag must stand alone.
        var reason = ActivationGuard.Evaluate(
            isLoaded: true,
            shutdownInProgress: false,
            exitCommitted: true,
            dispatcherShutdownStarted: false);

        Assert.Equal(ActivationBlockReason.ExitCommitted, reason);
        Assert.Equal("exit-committed", ActivationGuard.Describe(reason));
    }

    [Fact]
    public void An_activation_during_the_shutdown_flush_is_refused()
    {
        var reason = ActivationGuard.Evaluate(
            isLoaded: true,
            shutdownInProgress: true,
            exitCommitted: false,
            dispatcherShutdownStarted: false);

        Assert.Equal(ActivationBlockReason.ShutdownInProgress, reason);
        Assert.Equal("shutdown-in-progress", ActivationGuard.Describe(reason));
    }

    [Fact]
    public void A_dispatcher_that_is_shutting_down_refuses_activation()
    {
        var reason = ActivationGuard.Evaluate(
            isLoaded: true,
            shutdownInProgress: false,
            exitCommitted: false,
            dispatcherShutdownStarted: true);

        Assert.Equal(ActivationBlockReason.DispatcherShutdownStarted, reason);
        Assert.Equal("dispatcher-shutdown", ActivationGuard.Describe(reason));
    }

    [Fact]
    public void A_window_that_is_not_loaded_refuses_activation()
    {
        var reason = ActivationGuard.Evaluate(
            isLoaded: false,
            shutdownInProgress: false,
            exitCommitted: false,
            dispatcherShutdownStarted: false);

        Assert.Equal(ActivationBlockReason.WindowNotLoaded, reason);
        Assert.Equal("window-not-loaded", ActivationGuard.Describe(reason));
    }

    [Fact]
    public void The_committed_exit_wins_over_every_other_state()
    {
        var reason = ActivationGuard.Evaluate(
            isLoaded: false,
            shutdownInProgress: true,
            exitCommitted: true,
            dispatcherShutdownStarted: true);

        Assert.Equal(ActivationBlockReason.ExitCommitted, reason);
    }
}

public sealed class ShutdownLifecycleTests
{
    [Fact]
    public void A_close_request_that_returns_to_the_dock_does_not_block_activation()
    {
        // Closing the surface only cancels the close and returns to the dock, so
        // the lifecycle is untouched and a later second launch still activates.
        var lifecycle = new ShutdownLifecycle();

        Assert.Equal(ActivationBlockReason.None, lifecycle.CanActivate(isLoaded: true, dispatcherShutdownStarted: false));
        Assert.False(lifecycle.ShutdownInProgress);
        Assert.False(lifecycle.ExitCommitted);
    }

    [Fact]
    public void A_running_shutdown_blocks_activation()
    {
        var lifecycle = new ShutdownLifecycle();
        Assert.True(lifecycle.BeginShutdown());
        Assert.False(lifecycle.BeginShutdown());

        Assert.Equal(
            ActivationBlockReason.ShutdownInProgress,
            lifecycle.CanActivate(isLoaded: true, dispatcherShutdownStarted: false));
    }

    [Fact]
    public void Declining_the_save_prompt_allows_activation_again()
    {
        var lifecycle = new ShutdownLifecycle();
        lifecycle.BeginShutdown();
        lifecycle.CancelShutdown();

        Assert.False(lifecycle.ShutdownInProgress);
        Assert.False(lifecycle.ExitCommitted);
        Assert.Equal(ActivationBlockReason.None, lifecycle.CanActivate(isLoaded: true, dispatcherShutdownStarted: false));
    }

    [Fact]
    public void A_committed_exit_is_one_way()
    {
        var lifecycle = new ShutdownLifecycle();
        lifecycle.BeginShutdown();
        lifecycle.CommitExit();
        lifecycle.CancelShutdown();

        Assert.True(lifecycle.ExitCommitted);
        Assert.False(lifecycle.ShutdownInProgress);
        Assert.False(lifecycle.BeginShutdown());
        Assert.Equal(
            ActivationBlockReason.ExitCommitted,
            lifecycle.CanActivate(isLoaded: true, dispatcherShutdownStarted: false));
    }

    [Fact]
    public void An_activation_after_the_window_closed_is_refused()
    {
        var lifecycle = new ShutdownLifecycle();
        lifecycle.CommitExit();

        Assert.Equal(
            ActivationBlockReason.ExitCommitted,
            lifecycle.CanActivate(isLoaded: false, dispatcherShutdownStarted: true));
    }
}
