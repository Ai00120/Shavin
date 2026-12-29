using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// The one accepted UI-to-host reminder-plan envelope (SHV-02).  The plan
/// travels under <c>data</c>, exactly like <c>save</c>, because that is the
/// property <see cref="BridgeMessageValidator"/> extracts.  A plan posted at
/// the root is deliberately not read: one accepted shape keeps the UI and the
/// host from drifting apart again.
/// </summary>
public static class ReminderPlanRequest
{
    public const string InvalidPlanError = "invalid-plan";

    public static ReminderPlanRequestResult Read(BridgeMessage message)
    {
        if (!string.Equals(message.Action, "reminderPlan", StringComparison.Ordinal))
            return ReminderPlanRequestResult.Reject();
        if (message.Data is not { ValueKind: JsonValueKind.Object } data)
            return ReminderPlanRequestResult.Reject();
        var plan = ReminderPlanParser.Parse(data.GetRawText());
        return plan is null ? ReminderPlanRequestResult.Reject() : new ReminderPlanRequestResult(plan, null);
    }
}

public sealed record ReminderPlanRequestResult(ReminderPlanSnapshot? Plan, string? Error)
{
    public static ReminderPlanRequestResult Reject() => new(null, ReminderPlanRequest.InvalidPlanError);
}
