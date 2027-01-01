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
    // A save carries the canonical document; a saveFile carries an export file
    // whose content is embedded as a JSON string, where every quote, backslash
    // and newline can double.  The emergency journal (SHV-03) carries the whole
    // dirty document and is documented at the larger emergency cap, because it
    // exists to rescue a document the 5 MB save path refuses.  The bound is the
    // emergency cap plus an envelope allowance; each handler still enforces its
    // own limit before writing anything.
    public const int MaxMessageBytes = (int)AppPaths.MaxEmergencyBytes + 1024 * 1024;
    public const int MaxActionLength = 32;
    public const int MaxHandshakeIdLength = 64;

    public static readonly IReadOnlySet<string> AllowedActions = new HashSet<string>(StringComparer.Ordinal)
    {
        "ready", "save", "mode", "uiState", "drag", "fullscreen", "maximize", "minimize",
        // The page reports its caption geometry so the host can answer the full
        // window's native hit test (WIN-WINDOW-01). Geometry only: no content.
        "windowChrome",
        "close", "exit", "shutdownComplete",
        // The emergency journal (SHV-03): one narrowly scoped write, plus the
        // read/recover/discard actions the startup offer needs.  The payload is
        // the user's document, so the host answers with codes only and never
        // logs content.
        "saveEmergency", "emergencyState", "recoverEmergency", "discardEmergency",
        "pickFile", "saveFile", "backup", "backupHealth", "storageUsage", "listBackups", "restoreBackup",
        // Encrypted backup (BACKUP-UI-01).  Both actions carry a passphrase, so
        // the host only ever answers with a result code: the payload is never
        // logged, and the passphrase is not stored, sent or echoed back.
        "createEncryptedBackup", "restoreEncryptedBackup",
        "attachFile", "attachmentStatus", "openAttachment",
        // Trash (SHV-05): the only action that can remove a stored file.  It
        // carries store ids, never a path, and the host re-checks the persisted
        // document before it deletes anything.
        "purgeAttachments",
        "openDataFolder", "diagnostics", "notify", "setStartup", "startupState", "theme", "dataPath",
        // Manual, offline update policy (ADR-017): one action opens the fixed
        // release page in the system browser and one reports the read-only
        // build identity for the About panel.  Neither carries a URL, a path or
        // any text: the address is the compiled ReleaseInfo constant.
        "openReleasesPage", "appInfo",
        "dockSize", "dockSnap", "popupSize", "opacity", "motion", "quickCapture", "hotkey", "hotkeyState",
        // Dock idle dimming (SHV-11): three clamped numbers and one boolean
        // boundary flag.  No text, no path and no content reaches the host.
        "dockIdle", "dockPointer",
        "reminderPlan", "reminderSchedulerState",
        // User-selectable daily storage (P2): one native folder picker, the root
        // selection, and the per-day note/attachment writes.  A note carries the
        // day's own text and an attachment carries only a day — never a path: the
        // host owns every file name and every containment check.
        "dailyStatus", "dailyPickRoot", "dailySetRoot", "dailyResetRoot",
        "dailyReadNote", "dailySaveNote", "dailyAttachFile", "dailyListDays", "dailyMigrateNotes"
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

    /// <summary>
    /// Normalizes the optional save <c>reason</c> to one of two host codes.
    /// The UI sends <c>migration</c> for the first write after a schema
    /// migration; everything else is a normal change.  The host logs this code,
    /// never the raw string, so an arbitrary value can never reach the
    /// diagnostic log (SEC-02).
    /// </summary>
    public static string ReadSaveReason(JsonElement root)
    {
        var value = root.TryGetProperty("reason", out var element) && element.ValueKind == JsonValueKind.String
            ? element.GetString()
            : null;
        return string.Equals(value, "migration", StringComparison.OrdinalIgnoreCase) ? "migration" : "change";
    }

    /// <summary>
    /// Reads the optional handshake id of a <c>ready</c> message. The host
    /// interpolates the id into a script literal, so only a short identifier
    /// alphabet is accepted; anything else is treated as "no id".
    /// </summary>
    public static string? ReadHandshakeId(JsonElement root)
    {
        if (!root.TryGetProperty("handshakeId", out var value) || value.ValueKind != JsonValueKind.String) return null;
        var id = value.GetString();
        if (string.IsNullOrEmpty(id) || id.Length > MaxHandshakeIdLength) return null;
        foreach (var ch in id)
        {
            if (!char.IsAsciiLetterOrDigit(ch) && ch != '_' && ch != '-') return null;
        }
        return id;
    }
}
