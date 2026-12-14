using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// Structural validation for the local calendar document.  It deliberately
/// accepts both the legacy v2 shape and the v3 shape so a migration can be
/// performed by the UI without the host rewriting user data.
/// </summary>
public static class DataShapeValidator
{
    public static readonly JsonDocumentOptions ParseOptions = new()
    {
        MaxDepth = 64,
        AllowTrailingCommas = false,
        CommentHandling = JsonCommentHandling.Disallow
    };

    public static void Validate(JsonElement data)
    {
        if (data.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar data root must be a JSON object.");

        if (data.TryGetProperty("schemaVersion", out var schema) && schema.ValueKind != JsonValueKind.Number)
            throw new InvalidDataException("schemaVersion must be a number.");

        if (!data.TryGetProperty("notes", out var notes) || notes.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar data notes must be an object.");

        if (!data.TryGetProperty("events", out var events) ||
            (events.ValueKind != JsonValueKind.Object && events.ValueKind != JsonValueKind.Array))
            throw new InvalidDataException("Calendar data events must be an object or array.");

        var preferences = data.TryGetProperty("preferences", out var p) ? p
            : data.TryGetProperty("prefs", out var legacy) ? legacy : default;
        if (preferences.ValueKind != JsonValueKind.Undefined && preferences.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar preferences must be an object.");

        if (data.TryGetProperty("tasks", out var tasks) && tasks.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Calendar tasks must be an array.");
    }

    public static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json, ParseOptions);
        Validate(document.RootElement);
        return document.RootElement.Clone();
    }
}
