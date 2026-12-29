using System.Text.Json;
using System.Text.RegularExpressions;

namespace ShavinCalendar.Core;

public sealed record AttachmentReferenceScan(bool Ok, IReadOnlySet<string> ReferencedStoredIds, string? Error)
{
    public static AttachmentReferenceScan Failed(string error) =>
        new(false, new HashSet<string>(StringComparer.Ordinal), error);
}

/// <summary>
/// Reads the attachment store ids a persisted document references (SHV-05).
/// The scan is deliberately conservative: it collects every <c>att_</c> id that
/// appears in any string value anywhere in the document, so a reference in a
/// shape this build does not know (an unknown top-level key, a nested trade
/// relation, a future field) still protects its file.  A document that cannot
/// be read or parsed yields <see cref="AttachmentReferenceScan.Ok"/> = false,
/// which makes the caller keep every candidate instead of deleting one.
/// </summary>
public static partial class AttachmentReferenceIndex
{
    [GeneratedRegex("att_[0-9a-f]{32}", RegexOptions.CultureInvariant)]
    private static partial Regex StoredIdPattern();

    public static AttachmentReferenceScan Scan(string? documentJson)
    {
        if (string.IsNullOrWhiteSpace(documentJson)) return AttachmentReferenceScan.Failed("empty-document");
        try
        {
            using var document = JsonDocument.Parse(documentJson, new JsonDocumentOptions { MaxDepth = 64 });
            var ids = new HashSet<string>(StringComparer.Ordinal);
            Collect(document.RootElement, ids);
            return new AttachmentReferenceScan(true, ids, null);
        }
        catch (JsonException)
        {
            return AttachmentReferenceScan.Failed("invalid-document");
        }
    }

    private static void Collect(JsonElement element, HashSet<string> ids)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in element.EnumerateObject()) Collect(property.Value, ids);
                break;
            case JsonValueKind.Array:
                foreach (var item in element.EnumerateArray()) Collect(item, ids);
                break;
            case JsonValueKind.String:
                var value = element.GetString();
                if (string.IsNullOrEmpty(value)) return;
                foreach (Match match in StoredIdPattern().Matches(value)) ids.Add(match.Value);
                break;
        }
    }
}
