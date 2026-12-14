using System.Text.Json;

namespace ShavinCalendar.Core;

public sealed record BridgeMessage(string Action, JsonElement Root, JsonElement? Data);

/// <summary>
/// Validates the WebView2 bridge envelope before any host action is executed.
/// The host still checks the message source origin separately.
/// </summary>
public static class BridgeMessageValidator
{
    public const int ProtocolVersion = 1;
    // A save can legitimately carry the 5 MB document plus envelope/JSON overhead.
    public const int MaxMessageBytes = 6 * 1024 * 1024;
    public const int MaxActionLength = 32;

    public static readonly IReadOnlySet<string> AllowedActions = new HashSet<string>(StringComparer.Ordinal)
    {
        "ready", "save", "mode", "uiState", "drag", "close", "exit",
        "pickFile", "saveFile", "backup", "listBackups", "restoreBackup",
        "openDataFolder", "diagnostics", "notify", "setStartup", "startupState", "theme", "dataPath"
    };

    public static BridgeMessage Validate(string json)
    {
        if (string.IsNullOrWhiteSpace(json))
            throw new InvalidDataException("Bridge message is empty.");
        if (System.Text.Encoding.UTF8.GetByteCount(json) > MaxMessageBytes)
            throw new InvalidDataException("Bridge message exceeds the size limit.");

        using var document = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 32 });
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Bridge message must be a JSON object.");
        if (!root.TryGetProperty("protocol", out var protocol) || protocol.ValueKind != JsonValueKind.Number ||
            protocol.GetInt32() != ProtocolVersion)
            throw new InvalidDataException("Unsupported bridge protocol.");
        if (!root.TryGetProperty("action", out var actionElement) || actionElement.ValueKind != JsonValueKind.String)
            throw new InvalidDataException("Bridge action is missing.");
        var action = actionElement.GetString() ?? string.Empty;
        if (action.Length is 0 or > MaxActionLength)
            throw new InvalidDataException("Bridge action is invalid.");
        if (!AllowedActions.Contains(action))
            throw new InvalidDataException($"Bridge action is not allowed: {action}");

        JsonElement? data = root.TryGetProperty("data", out var payload) ? payload.Clone() : null;
        return new BridgeMessage(action, root.Clone(), data);
    }
}
