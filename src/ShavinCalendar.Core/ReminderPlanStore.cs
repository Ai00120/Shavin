using System.Globalization;
using System.Text;
using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// One reminder delivery the UI computed and the host may have to wake for.
/// The host never derives a fire time of its own: the reminder policy lives in
/// the UI (P5-03) and a second implementation here would be a second source of
/// truth for the same reminder.
/// </summary>
public sealed record ReminderPlanEntry(
    string Key,
    DateTimeOffset FireAt,
    string? Kind,
    string? RecordId,
    string? Date,
    string? Time,
    string? Title);

/// <summary>
/// The persisted delivery plan: the next deliveries the UI already resolved,
/// plus whether reminders are enabled at all.  It is derived state, so it lives
/// beside the document instead of inside it and never needs a schema version.
/// </summary>
public sealed record ReminderPlanSnapshot(bool Enabled, DateTimeOffset GeneratedAt, IReadOnlyList<ReminderPlanEntry> Items);

/// <summary>
/// Validates the plan sidecar.  A damaged entry is dropped instead of blocking
/// startup, and an unreadable envelope is reported as "no plan" so a scheduled
/// tick simply does nothing rather than guessing.
/// </summary>
public static class ReminderPlanParser
{
    public const int Version = 1;
    public const int MaxItems = 64;
    public const int MaxKeyLength = 240;
    public const int MaxTitleLength = 120;
    public const int MaxRecordIdLength = 120;
    public const int MaxInstantLength = 40;

    public static ReminderPlanSnapshot? Parse(string json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var document = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 8 });
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return null;
            if (!root.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number ||
                version.GetInt32() != Version)
                return null;
            var enabled = root.TryGetProperty("enabled", out var enabledElement) && enabledElement.ValueKind == JsonValueKind.True;
            if (!TryReadInstant(root, "generatedAt", out var generatedAt)) return null;

            var items = new List<ReminderPlanEntry>();
            if (root.TryGetProperty("items", out var array) && array.ValueKind == JsonValueKind.Array)
            {
                foreach (var element in array.EnumerateArray())
                {
                    if (items.Count >= MaxItems) break;
                    var entry = ReadEntry(element);
                    if (entry is not null) items.Add(entry);
                }
            }
            return new ReminderPlanSnapshot(enabled, generatedAt, items);
        }
        catch (JsonException)
        {
            return null;
        }
        catch (FormatException)
        {
            return null;
        }
        catch (InvalidOperationException)
        {
            return null;
        }
    }

    private static ReminderPlanEntry? ReadEntry(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.Object) return null;
        // A key is an identity, so an over-long one is rejected rather than
        // truncated: a shortened key would name a different reminder.
        var key = ReadString(element, "key", MaxKeyLength, rejectOverlong: true);
        if (key is null) return null;
        if (!TryReadInstant(element, "fireAt", out var fireAt)) return null;
        var kind = ReadString(element, "kind", 16);
        if (kind is not ("event" or "task")) kind = "event";
        return new ReminderPlanEntry(
            key,
            fireAt,
            kind,
            ReadString(element, "recordId", MaxRecordIdLength),
            ReadString(element, "date", 10),
            ReadString(element, "time", 5),
            ReadString(element, "title", MaxTitleLength));
    }

    private static string? ReadString(JsonElement parent, string name, int maxLength, bool rejectOverlong = false)
    {
        if (!parent.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String) return null;
        var text = value.GetString();
        if (string.IsNullOrWhiteSpace(text)) return null;
        text = text.Trim();
        if (text.Length <= maxLength) return text;
        return rejectOverlong ? null : text[..maxLength];
    }

    /// <summary>
    /// Only a timestamp that carries its own offset is accepted: an offset-less
    /// value would be read in the machine's local zone, which is exactly the
    /// ambiguity this plan exists to avoid.
    /// </summary>
    private static bool TryReadInstant(JsonElement parent, string name, out DateTimeOffset instant)
    {
        instant = default;
        if (!parent.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String) return false;
        var text = value.GetString();
        if (string.IsNullOrWhiteSpace(text) || text.Length > MaxInstantLength) return false;
        if (!text.EndsWith('Z') && !text.Contains('+') && text.LastIndexOf('-') <= 9) return false;
        return DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out instant);
    }
}

/// <summary>
/// Atomic, size-capped storage for the plan sidecar.  The file is derived state:
/// a missing or damaged copy is "no plan", never a startup error.
/// </summary>
public sealed class ReminderPlanStore
{
    public const long MaxBytes = 256 * 1024;

    private readonly string _path;

    public ReminderPlanStore(string? path = null) => _path = path ?? AppPaths.ReminderPlanPath;

    public string FilePath => _path;

    public async Task<(bool Ok, string? Error)> SaveAsync(ReminderPlanSnapshot snapshot, CancellationToken cancellationToken = default)
    {
        if (snapshot is null) return (false, "Reminder plan is missing.");

        var payload = new
        {
            version = ReminderPlanParser.Version,
            generatedAt = Format(snapshot.GeneratedAt),
            enabled = snapshot.Enabled,
            items = snapshot.Items.Take(ReminderPlanParser.MaxItems).Select(item => new
            {
                key = item.Key,
                fireAt = Format(item.FireAt),
                kind = item.Kind ?? "event",
                recordId = item.RecordId,
                date = item.Date,
                time = item.Time,
                title = item.Title
            }).ToArray()
        };
        var json = JsonSerializer.Serialize(payload);
        if (Encoding.UTF8.GetByteCount(json) > MaxBytes)
            return (false, "Reminder plan exceeds the size limit.");

        string? temporary = null;
        try
        {
            AppPaths.EnsureRoot();
            var directory = System.IO.Path.GetDirectoryName(_path);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            temporary = _path + ".tmp";
            await File.WriteAllTextAsync(temporary, json, new UTF8Encoding(false), cancellationToken);
            File.Move(temporary, _path, overwrite: true);
            temporary = null;
            return (true, null);
        }
        catch (Exception error)
        {
            if (temporary is not null)
            {
                try { if (File.Exists(temporary)) File.Delete(temporary); } catch { /* best effort */ }
            }
            return (false, error.Message);
        }
    }

    public async Task<(ReminderPlanSnapshot? Plan, string? Error)> LoadAsync(CancellationToken cancellationToken = default) =>
        await Task.Run(Load, cancellationToken);

    /// <summary>
    /// Synchronous read for the scheduled tick, which runs before any window
    /// exists and has nothing else to do while the file is read.
    /// </summary>
    public (ReminderPlanSnapshot? Plan, string? Error) Load()
    {
        try
        {
            if (!File.Exists(_path)) return (null, null);
            var info = new FileInfo(_path);
            if (info.Length > MaxBytes) return (null, "Reminder plan exceeds the size limit.");
            var text = File.ReadAllText(_path, new UTF8Encoding(false));
            var plan = ReminderPlanParser.Parse(text);
            return (plan, plan is null ? "Reminder plan is unreadable." : null);
        }
        catch (Exception error)
        {
            return (null, error.Message);
        }
    }

    private static string Format(DateTimeOffset instant) =>
        instant.ToUniversalTime().ToString("o", CultureInfo.InvariantCulture);
}
