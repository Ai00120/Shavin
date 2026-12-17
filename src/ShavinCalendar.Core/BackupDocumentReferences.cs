using System.Text.Json;
using System.Text.RegularExpressions;

namespace ShavinCalendar.Core;

/// <summary>One attachment reference found in the document (metadata only, never a path).</summary>
public sealed record BackupAttachmentReference(string StoredId, string Extension, string? Sha256, long? SizeBytes);

/// <summary>
/// Reads the attachment references a document holds (ADR-009 keeps metadata in
/// the document and the bytes in the managed store).  A backup copies exactly
/// these store files, so an unreferenced file is never duplicated and a
/// reference can never be invented from a file name.
/// </summary>
public static partial class BackupDocumentReferences
{
    [GeneratedRegex("^[0-9a-f]{64}$", RegexOptions.CultureInvariant)]
    private static partial Regex Sha256Pattern();

    private static readonly string[] RecordSections = ["tasks", "inbox", "trades"];

    public static IReadOnlyList<BackupAttachmentReference> Read(JsonElement document)
    {
        if (document.ValueKind != JsonValueKind.Object)
            return Array.Empty<BackupAttachmentReference>();

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var results = new List<BackupAttachmentReference>();
        foreach (var record in Records(document))
        {
            if (record.ValueKind != JsonValueKind.Object) continue;
            if (!record.TryGetProperty("attachments", out var attachments) ||
                attachments.ValueKind != JsonValueKind.Array)
                continue;
            foreach (var attachment in attachments.EnumerateArray())
            {
                if (attachment.ValueKind != JsonValueKind.Object) continue;
                if (!attachment.TryGetProperty("storedId", out var idElement) ||
                    idElement.ValueKind != JsonValueKind.String)
                    continue;
                var id = idElement.GetString();
                if (!AttachmentPolicy.IsValidStoreId(id) || !seen.Add(id!)) continue;

                var extension = attachment.TryGetProperty("extension", out var extensionElement) &&
                                extensionElement.ValueKind == JsonValueKind.String
                    ? AttachmentPolicy.SanitizeExtension(extensionElement.GetString())
                    : string.Empty;

                string? sha256 = null;
                if (attachment.TryGetProperty("sha256", out var hashElement) &&
                    hashElement.ValueKind == JsonValueKind.String)
                {
                    var candidate = hashElement.GetString()?.Trim().ToLowerInvariant();
                    if (candidate is not null && Sha256Pattern().IsMatch(candidate)) sha256 = candidate;
                }

                long? size = null;
                if (attachment.TryGetProperty("sizeBytes", out var sizeElement) &&
                    sizeElement.ValueKind == JsonValueKind.Number &&
                    sizeElement.TryGetInt64(out var value) && value >= 0)
                    size = value;

                results.Add(new BackupAttachmentReference(id!, extension, sha256, size));
            }
        }
        return results;
    }

    public static IReadOnlyList<BackupAttachmentReference> Read(byte[] documentBytes)
    {
        if (documentBytes.Length == 0) return Array.Empty<BackupAttachmentReference>();
        var data = DataShapeValidator.Parse(System.Text.Encoding.UTF8.GetString(documentBytes));
        return Read(data);
    }

    private static IEnumerable<JsonElement> Records(JsonElement document)
    {
        if (document.TryGetProperty("events", out var events))
        {
            if (events.ValueKind == JsonValueKind.Array)
                foreach (var item in events.EnumerateArray()) yield return item;
            else if (events.ValueKind == JsonValueKind.Object)
                foreach (var property in events.EnumerateObject())
                    if (property.Value.ValueKind == JsonValueKind.Object) yield return property.Value;
        }

        foreach (var section in RecordSections)
        {
            if (!document.TryGetProperty(section, out var list) || list.ValueKind != JsonValueKind.Array)
                continue;
            foreach (var item in list.EnumerateArray()) yield return item;
        }
    }
}
