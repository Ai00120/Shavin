using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// Structural validation for the local calendar document.  It deliberately
/// accepts both the legacy v2 shape and the v3 shape so a migration can be
/// performed by the UI without the host rewriting user data.
/// </summary>
public static class DataShapeValidator
{
    /// <summary>
    /// Document contract this build writes (ADR-014, ADR-016).  The host does
    /// not migrate and does not rewrite records: the UI owns `upgradeData`, so a
    /// document from a newer schema is accepted here and opened read-only by the
    /// UI instead of being rejected (or downgraded) by the storage layer.
    /// Version 5 is the sharded layout (SHV-07); a v4 build must see it as
    /// newer and open it read-only instead of an empty calendar.
    /// </summary>
    public const int CurrentSchemaVersion = ShardLayout.DocumentSchemaVersion;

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

        // Preferences are field-level data: the UI validates and defaults every
        // key on load, so a damaged settings block is passed through instead of
        // rejecting a document whose events are still readable.

        if (data.TryGetProperty("tasks", out var tasks) && tasks.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Calendar tasks must be an array.");

        // The inbox is an optional, additive section: a v3 document written
        // before it existed must keep loading, and a damaged inbox must be
        // normalised by the UI (quarantined per item) instead of blocking
        // startup, so only the container type is checked here.
        if (data.TryGetProperty("inbox", out var inbox) && inbox.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Calendar inbox must be an array.");

        // Focus sessions (P5-05) are the same kind of additive, optional
        // section: the UI normalises a damaged one entry by entry, so only the
        // container type is structural here.
        if (data.TryGetProperty("focus", out var focus) && focus.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar focus must be an object.");

        // Pre-trade plans (P6-02) are additive and optional too: an entry the UI
        // cannot read is quarantined, so only the container type is checked.
        if (data.TryGetProperty("trades", out var trades) && trades.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Calendar trades must be an array.");

        // The migration ledger (v4, ADR-014) is history the UI repairs entry by
        // entry, so only a wrong container type is structural here.  Unknown
        // top-level keys are deliberately not rejected: a key this build does
        // not know is still the user's data and must survive a save.
        if (data.TryGetProperty("meta", out var meta) &&
            meta.ValueKind == JsonValueKind.Object &&
            meta.TryGetProperty("schemaMigrations", out var ledger) &&
            ledger.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Calendar meta.schemaMigrations must be an array.");

        // The shard manifest (v5, ADR-016) is host-owned: the UI never builds
        // it, but a document that carries one must have the right container
        // type.  Its content is validated entry by entry by the shard store.
        if (data.TryGetProperty("shards", out var shards) && shards.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Calendar shards must be an object.");
    }

    public static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json, ParseOptions);
        Validate(document.RootElement);
        return document.RootElement.Clone();
    }
}
