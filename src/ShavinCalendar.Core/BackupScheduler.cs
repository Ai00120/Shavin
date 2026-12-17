namespace ShavinCalendar.Core;

public enum BackupScheduleAction
{
    Due,
    NotDue,
    Busy
}

public sealed record BackupScheduleDecision(BackupScheduleAction Action, string Reason, DateTimeOffset? NextDueAt);

public sealed record BackupSchedulerState(
    bool Initialized,
    bool Running,
    DateTimeOffset? LastSuccessAt,
    DateTimeOffset? LastAttemptAt,
    DateTimeOffset? NextDueAt,
    string? LastError);

/// <summary>
/// Pure backup schedule state machine (P8-03).  It owns no timer and no file:
/// the host asks it whether a backup is due and reports the outcome, so the
/// whole policy is deterministic and testable with an injected clock.
///
/// A backup is due when the newest verified backup is older than
/// <see cref="BackupPolicy.ScheduleInterval"/>, when no verified backup exists,
/// or when the newest completed backup is not verified.  A failed attempt waits
/// <see cref="BackupPolicy.RetryInterval"/> instead of retrying in a loop, and
/// one operation at a time is enforced by <see cref="TryBegin"/>.
/// </summary>
public sealed class BackupScheduler
{
    private readonly Func<DateTimeOffset> _clock;
    private bool _initialized;
    private bool _running;
    private DateTimeOffset? _lastSuccessAt;
    private DateTimeOffset? _lastAttemptAt;
    private DateTimeOffset? _nextDueAt;
    private DateTimeOffset? _retryAt;
    private string? _lastError;

    public BackupScheduler(Func<DateTimeOffset>? clock = null) =>
        _clock = clock ?? (() => DateTimeOffset.Now);

    public bool Initialized => _initialized;
    public bool Running => _running;

    public BackupSchedulerState State =>
        new(_initialized, _running, _lastSuccessAt, _lastAttemptAt, _retryAt ?? _nextDueAt, _lastError);

    /// <summary>
    /// Seeds the schedule from the newest verified backup on disk.  Idempotent:
    /// a second call (a second startup wiring, a re-entry) changes nothing, so a
    /// repeated initialization cannot schedule the same backup twice.
    /// </summary>
    /// <returns><c>true</c> for the first call, <c>false</c> for a duplicate.</returns>
    public bool Initialize(DateTimeOffset? newestVerifiedAt)
    {
        if (_initialized) return false;
        _initialized = true;
        _lastSuccessAt = newestVerifiedAt;
        _nextDueAt = newestVerifiedAt is { } at ? at + BackupPolicy.ScheduleInterval : null;
        return true;
    }

    /// <param name="latestVerified">
    /// Whether the newest completed backup passed its hash check.  A corrupt
    /// newest backup makes a new backup due even inside the interval.
    /// </param>
    public BackupScheduleDecision Evaluate(DateTimeOffset now, bool hasData, bool latestVerified)
    {
        if (!_initialized) return new(BackupScheduleAction.NotDue, "not-initialized", _retryAt ?? _nextDueAt);
        if (_running) return new(BackupScheduleAction.Busy, "running", _retryAt ?? _nextDueAt);
        if (!hasData) return new(BackupScheduleAction.NotDue, "no-data", _retryAt ?? _nextDueAt);
        // A failed attempt waits out the retry interval before anything else.
        if (_retryAt is { } retry && now < retry)
            return new(BackupScheduleAction.NotDue, "waiting", retry);
        if (_lastSuccessAt is null) return new(BackupScheduleAction.Due, "never", now);
        if (!latestVerified) return new(BackupScheduleAction.Due, "latest-unverified", now);
        if (_nextDueAt is { } due && now < due)
            return new(BackupScheduleAction.NotDue, "waiting", due);
        return new(BackupScheduleAction.Due, "interval", now);
    }

    /// <summary>Claims the single operation slot; a concurrent request is refused.</summary>
    public bool TryBegin(DateTimeOffset now)
    {
        if (!_initialized || _running) return false;
        _running = true;
        _lastAttemptAt = now;
        return true;
    }

    /// <summary>
    /// Publishes the outcome.  A failure stays visible as an error and moves the
    /// next attempt to the retry interval; it is never reported as success.
    /// </summary>
    public void Complete(DateTimeOffset now, bool ok, string? error)
    {
        _running = false;
        _lastAttemptAt = now;
        if (ok)
        {
            _lastSuccessAt = now;
            _lastError = null;
            _nextDueAt = now + BackupPolicy.ScheduleInterval;
            _retryAt = null;
            return;
        }
        _lastError = string.IsNullOrWhiteSpace(error) ? "unknown" : error;
        _retryAt = now + BackupPolicy.RetryInterval;
    }

    /// <summary>Test/diagnostic helper: the scheduler never calls this itself.</summary>
    public void Reset()
    {
        _initialized = false;
        _running = false;
        _lastSuccessAt = null;
        _lastAttemptAt = null;
        _nextDueAt = null;
        _retryAt = null;
        _lastError = null;
    }
}
