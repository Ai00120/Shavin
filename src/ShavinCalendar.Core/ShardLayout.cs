using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace ShavinCalendar.Core;

/// <summary>
/// The physical storage contract of ADR-016 (SHV-07): `events` and `trades` are
/// stored in one file per Jalali year, the manifest lives in the core document,
/// and every consumer still sees one logical document.
///
/// Everything here is pure: the Jalali year key is computed from the record's
/// own wall date with the same deterministic algorithm the page uses
/// (<c>js/core/jalali.js</c>), never from <see cref="DateTime"/> culture, the
/// machine time zone or the user's primary calendar.
/// </summary>
public static class ShardLayout
{
    /// <summary>Manifest format marker written in the core document.</summary>
    public const string Format = "shavin-shards";

    /// <summary>Manifest format version.</summary>
    public const int Version = 1;

    /// <summary>Layout value for a sharded document.</summary>
    public const string LayoutYear = "year";

    /// <summary>Layout value for a document that keeps every record inline.</summary>
    public const string LayoutInline = "inline";

    /// <summary>One shard file's format marker.</summary>
    public const string ShardFormat = "shavin-shard";

    /// <summary>One shard file's format version.</summary>
    public const int ShardVersion = 1;

    /// <summary>Only these two collections are sharded (ADR-016 section 4).</summary>
    public static readonly IReadOnlyList<string> Collections = new[] { "events", "trades" };

    /// <summary>Folder that holds every generation of shard files.</summary>
    public const string ShardsFolderName = AppPaths.ShardsFolderName;

    public const int YearMin = 1;
    public const int YearMax = 9999;

    /// <summary>
    /// Document schema version that carries the shard manifest (ADR-016).  A v4
    /// build sees a newer number and opens the document read-only instead of an
    /// empty calendar.
    /// </summary>
    public const int DocumentSchemaVersion = 5;

    /// <summary>Per-shard cap (ADR-016): the 5 MiB document cap is not raised.</summary>
    public const long MaxShardBytes = AppPaths.MaxShardBytes;

    /// <summary>Aggregate budget for the core document plus every referenced shard.</summary>
    public const long TotalMaxBytes = AppPaths.StorageTotalMaxBytes;

    public static bool IsValidCollection(string? collection) =>
        collection is "events" or "trades";

    /// <summary>Manifest order: events before trades.</summary>
    public static int CollectionIndex(string? collection) => collection switch
    {
        "events" => 0,
        "trades" => 1,
        _ => int.MaxValue
    };

    public static string GenerationFolder(int generation) => $"g{generation:D6}";

    public static string RelativePath(string collection, int year, int generation) =>
        $"{ShardsFolderName}/{GenerationFolder(generation)}/{collection}-{year:D4}.json";

    public static string ShardId(string collection, int year) => $"{collection}-{year:D4}";

    /// <summary>
    /// True when a manifest path is a relative, forward-slash path inside
    /// <c>shards/</c>.  A drive, a UNC prefix, an absolute path or any <c>..</c>
    /// segment is refused, exactly like the attachment containment rule.
    /// </summary>
    public static bool IsSafeRelativePath(string? relative)
    {
        if (string.IsNullOrWhiteSpace(relative)) return false;
        if (relative.Length > 260) return false;
        if (relative.Contains('\\', StringComparison.Ordinal)) return false;
        if (relative.Contains(':', StringComparison.Ordinal)) return false;
        if (relative.StartsWith('/')) return false;
        if (!relative.StartsWith(ShardsFolderName + "/", StringComparison.Ordinal)) return false;

        var segments = relative.Split('/');
        if (segments.Length != 3) return false;
        if (segments[0] != ShardsFolderName) return false;
        if (!IsGenerationFolder(segments[1])) return false;
        var file = segments[2];
        if (file is "." or ".." || file.Length == 0) return false;
        foreach (var segment in segments)
        {
            if (segment is "" or "." or "..") return false;
        }
        return true;
    }

    public static bool IsGenerationFolder(string? name) =>
        name is { Length: 7 } &&
        name[0] == 'g' &&
        name.AsSpan(1).IndexOfAnyExceptInRange('0', '9') < 0;

    /// <summary>
    /// Canonical hash of one record, used only for change detection.  The
    /// volatile <c>updatedAt</c> field is excluded: <c>normalizeEvent</c> and
    /// <c>normalizeTradeEntry</c> rewrite it on every load, so including it
    /// would make every record look edited and rewrite every historical shard
    /// for one small change (ADR-016 section 7.2).
    /// </summary>
    public static string RecordHash(JsonElement record)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, CompactWriterOptions))
        {
            writer.WriteStartObject();
            foreach (var property in record.EnumerateObject())
            {
                if (property.NameEquals("updatedAt")) continue;
                property.WriteTo(writer);
            }
            writer.WriteEndObject();
        }
        return Convert.ToHexString(SHA256.HashData(buffer.ToArray()));
    }

    private static readonly JsonWriterOptions CompactWriterOptions = new()
    {
        Indented = false,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    /// <summary>
    /// The Jalali year of an ISO wall date (<c>yyyy-MM-dd</c>).  Returns false
    /// for anything that is not a valid ISO date or whose Jalali year is outside
    /// <see cref="YearMin"/>..<see cref="YearMax"/>; the caller treats that as an
    /// invalid record instead of inventing a default key.
    /// </summary>
    public static bool TryYearOfIso(string? iso, out int year)
    {
        year = 0;
        if (string.IsNullOrWhiteSpace(iso)) return false;
        if (!DateOnly.TryParseExact(iso, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var date)) return false;
        var jdn = GregorianToJdn(date.Year, date.Month, date.Day);
        var (jy, _, _) = JdnToJalali(jdn);
        if (jy < YearMin || jy > YearMax) return false;
        year = (int)jy;
        return true;
    }

    /// <summary>
    /// The full Jalali date of an ISO wall date (<c>yyyy-MM-dd</c>), used by the
    /// daily storage (P2) to migrate a document note key
    /// (<c>1405/10/11</c>) to its one deterministic day folder.  The same
    /// deterministic algorithm the page uses decides both directions, so the
    /// folder a note migrates to is the day the UI already shows for it.
    /// </summary>
    public static bool TryJalaliDateOfIso(string? iso, out int jy, out int jm, out int jd)
    {
        jy = jm = jd = 0;
        if (string.IsNullOrWhiteSpace(iso)) return false;
        if (!DateOnly.TryParseExact(iso, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var date)) return false;
        var jdn = GregorianToJdn(date.Year, date.Month, date.Day);
        var (year, month, day) = JdnToJalali(jdn);
        if (year < YearMin || year > YearMax) return false;
        jy = (int)year;
        jm = (int)month;
        jd = (int)day;
        return true;
    }

    /// <summary>The Gregorian date of a Jalali date, mirroring <c>jalaliToISO</c> in js/core/jalali.js.</summary>
    public static (int Gy, int Gm, int Gd) JalaliToGregorian(int jy, int jm, int jd)
    {
        if (jm < 1 || jm > 12) throw new ArgumentOutOfRangeException(nameof(jm), "Invalid Jalali month.");
        var r = JalCal(jy, withoutLeap: true);
        var length = jm <= 6 ? 31 : jm <= 11 ? 30 : (JalCal(jy).Leap == 0 ? 30 : 29);
        if (jd < 1 || jd > length) throw new ArgumentOutOfRangeException(nameof(jd), "Invalid Jalali day for month.");
        var jdn = GregorianToJdn(r.Gy, 3, r.March) + (jm - 1) * 31 - Div(jm, 7) * (jm - 7) + jd - 1;
        var (gy, gm, gd) = JdnToGregorian(jdn);
        return ((int)gy, (int)gm, (int)gd);
    }

    // --- jalaali-js port (MIT, Behrang Noruzi Niya / Kheyrollah) -------------

    private static readonly int[] Breaks =
    {
        -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181,
        1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178
    };

    private static long Div(long a, long b) => a / b;
    private static long Mod(long a, long b) => a - Div(a, b) * b;

    private static (long Leap, long Gy, long March) JalCal(long jy, bool withoutLeap = false)
    {
        var bl = Breaks.Length;
        var gy = jy + 621;
        long leapJ = -14;
        var jp = Breaks[0];
        long jump = 0;
        for (var i = 1; i < bl; i += 1)
        {
            var jm = Breaks[i];
            jump = jm - jp;
            if (jy < jm) break;
            leapJ += Div(jump, 33) * 8 + Div(Mod(jump, 33), 4);
            jp = jm;
        }
        var n = jy - jp;
        leapJ += Div(n, 33) * 8 + Div(Mod(n, 33) + 3, 4);
        if (Mod(jump, 33) == 4 && jump - n == 4) leapJ += 1;
        var leapG = Div(gy, 4) - Div((Div(gy, 100) + 1) * 3, 4) - 150;
        var march = 20 + leapJ - leapG;
        long leap = 0;
        if (!withoutLeap)
        {
            if (jump - n < 6) n = n - jump + Div(jump + 4, 33) * 33;
            leap = Mod(Mod(n + 1, 33) - 1, 4);
            if (leap == -1) leap = 4;
        }
        return (leap, gy, march);
    }

    private static long GregorianToJdn(long gy, long gm, long gd)
    {
        var d = Div((gy + Div(gm - 8, 6) + 100100) * 1461, 4)
                + Div(153 * Mod(gm + 9, 12) + 2, 5)
                + gd - 34840408;
        d = d - Div(Div(gy + 100100 + Div(gm - 8, 6), 100) * 3, 4) + 752;
        return d;
    }

    private static (long Gy, long Gm, long Gd) JdnToGregorian(long jdn)
    {
        var j = 4 * jdn + 139361631;
        j = j + Div(Div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
        var i = Div(Mod(j, 1461), 4) * 5 + 308;
        var gd = Div(Mod(i, 153), 5) + 1;
        var gm = Mod(Div(i, 153), 12) + 1;
        var gy = Div(j, 1461) - 100100 + Div(8 - gm, 6);
        return (gy, gm, gd);
    }

    private static (long Jy, long Jm, long Jd) JdnToJalali(long jdn)
    {
        var gy = JdnToGregorian(jdn).Gy;
        var jy = gy - 621;
        var r = JalCal(jy);
        var jdn1f = GregorianToJdn(gy, 3, r.March);
        var k = jdn - jdn1f;
        if (k >= 0)
        {
            if (k <= 185)
                return (jy, 1 + Div(k, 31), Mod(k, 31) + 1);
            k -= 186;
        }
        else
        {
            jy -= 1;
            k += 179;
            if (r.Leap == 1) k += 1;
        }
        return (jy, 7 + Div(k, 30), Mod(k, 30) + 1);
    }
}

/// <summary>One shard file as read from or written to disk.</summary>
public sealed class ShardDocument
{
    public required string Collection { get; init; }
    public required int Year { get; init; }
    public required int SchemaVersion { get; init; }
    public required IReadOnlyList<JsonElement> Records { get; init; }
    public string CreatedAt { get; init; } = string.Empty;
    public string UpdatedAt { get; init; } = string.Empty;

    private static readonly JsonWriterOptions WriterOptions = new()
    {
        Indented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    public byte[] Serialize()
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, WriterOptions))
        {
            writer.WriteStartObject();
            writer.WriteString("format", ShardLayout.ShardFormat);
            writer.WriteNumber("version", ShardLayout.ShardVersion);
            writer.WriteNumber("schemaVersion", SchemaVersion);
            writer.WriteString("collection", Collection);
            writer.WriteNumber("year", Year);
            writer.WriteNumber("count", Records.Count);
            writer.WriteStartArray("records");
            foreach (var record in Records) record.WriteTo(writer);
            writer.WriteEndArray();
            writer.WriteString("createdAt", CreatedAt);
            writer.WriteString("updatedAt", UpdatedAt);
            writer.WriteEndObject();
        }
        return buffer.ToArray();
    }
}

/// <summary>Outcome of reading one shard file: records plus a stable issue code.</summary>
public sealed record ShardReadResult(
    bool Ok,
    string? Error,
    string Collection,
    int Year,
    IReadOnlyList<JsonElement> Records)
{
    public static ShardReadResult Failure(string error) =>
        new(false, error, string.Empty, 0, Array.Empty<JsonElement>());
}

public static class ShardFileReader
{
    /// <summary>
    /// Reads one shard file and enforces the header contract: the declared
    /// <c>count</c> must equal the array length, the collection and year must be
    /// the ones the manifest named, and a newer format or schema is refused
    /// instead of being silently downgraded.
    /// </summary>
    public static ShardReadResult Read(byte[] bytes, string expectedCollection, int expectedYear, int supportedSchemaVersion)
    {
        JsonElement root;
        try
        {
            using var document = JsonDocument.Parse(bytes, DataShapeValidator.ParseOptions);
            root = document.RootElement.Clone();
        }
        catch (JsonException) { return ShardReadResult.Failure("shard-damaged"); }

        if (root.ValueKind != JsonValueKind.Object) return ShardReadResult.Failure("shard-damaged");
        if (!TryGetString(root, "format", out var format) || format != ShardLayout.ShardFormat)
            return ShardReadResult.Failure("shard-damaged");
        if (!TryGetInt(root, "version", out var version)) return ShardReadResult.Failure("shard-damaged");
        if (version > ShardLayout.ShardVersion) return ShardReadResult.Failure("shard-format-newer");
        if (!TryGetInt(root, "schemaVersion", out var schema)) return ShardReadResult.Failure("shard-damaged");
        if (schema > supportedSchemaVersion) return ShardReadResult.Failure("shard-schema-newer");
        if (!TryGetString(root, "collection", out var collection) || collection != expectedCollection)
            return ShardReadResult.Failure("shard-collection-invalid");
        if (!TryGetInt(root, "year", out var year) || year != expectedYear)
            return ShardReadResult.Failure("shard-key-drift");
        if (!root.TryGetProperty("records", out var records) || records.ValueKind != JsonValueKind.Array)
            return ShardReadResult.Failure("shard-damaged");
        if (!TryGetInt(root, "count", out var count) || count != records.GetArrayLength())
            return ShardReadResult.Failure("shard-damaged");

        var list = new List<JsonElement>(records.GetArrayLength());
        foreach (var record in records.EnumerateArray())
        {
            if (record.ValueKind != JsonValueKind.Object) return ShardReadResult.Failure("shard-damaged");
            if (!TryGetString(record, "id", out var id) || string.IsNullOrWhiteSpace(id))
                return ShardReadResult.Failure("shard-damaged");
            list.Add(record.Clone());
        }
        return new ShardReadResult(true, null, collection, year, list);
    }

    private static bool TryGetString(JsonElement element, string name, out string value)
    {
        value = string.Empty;
        if (!element.TryGetProperty(name, out var property) || property.ValueKind != JsonValueKind.String)
            return false;
        value = property.GetString() ?? string.Empty;
        return true;
    }

    private static bool TryGetInt(JsonElement element, string name, out int value)
    {
        value = 0;
        return element.TryGetProperty(name, out var property) &&
               property.ValueKind == JsonValueKind.Number &&
               property.TryGetInt32(out value);
    }
}

/// <summary>One file entry of the shard manifest.</summary>
public sealed record ShardFileEntry(
    string Id,
    string Collection,
    int Year,
    string Path,
    long Bytes,
    string Sha256,
    int Records);

/// <summary>The manifest embedded in the core document as the <c>shards</c> section.</summary>
public sealed class ShardManifest
{
    public required int Generation { get; init; }
    public required IReadOnlyList<ShardFileEntry> Files { get; init; }

    /// <summary>
    /// Parses the <c>shards</c> property.  Returns false with a null error when
    /// the property is absent or declares the inline layout (a document written
    /// before sharding); returns false with an error for a manifest this build
    /// cannot trust.
    /// </summary>
    public static bool TryParse(JsonElement document, out ShardManifest? manifest, out string? error)
    {
        manifest = null;
        error = null;
        if (!document.TryGetProperty("shards", out var shards)) return false;
        if (shards.ValueKind != JsonValueKind.Object)
        {
            error = "shard-manifest-invalid";
            return false;
        }
        if (shards.TryGetProperty("layout", out var layout) &&
            layout.ValueKind == JsonValueKind.String &&
            layout.GetString() == ShardLayout.LayoutInline)
            return false;

        if (!TryGetString(shards, "format", out var format) || format != ShardLayout.Format)
        {
            error = "shard-manifest-invalid";
            return false;
        }
        if (!TryGetInt(shards, "version", out var version) || version > ShardLayout.Version)
        {
            error = "shard-manifest-newer";
            return false;
        }
        if (!TryGetInt(shards, "generation", out var generation) || generation < 1)
        {
            error = "shard-manifest-invalid";
            return false;
        }
        if (!shards.TryGetProperty("files", out var files) || files.ValueKind != JsonValueKind.Array)
        {
            error = "shard-manifest-invalid";
            return false;
        }

        var entries = new List<ShardFileEntry>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var file in files.EnumerateArray())
        {
            if (file.ValueKind != JsonValueKind.Object) { error = "shard-manifest-invalid"; return false; }
            if (!TryGetString(file, "id", out var id) ||
                !TryGetString(file, "collection", out var collection) ||
                !TryGetInt(file, "year", out var year) ||
                !TryGetString(file, "path", out var path) ||
                !TryGetInt64(file, "bytes", out var bytes) ||
                !TryGetString(file, "sha256", out var sha256) ||
                !TryGetInt(file, "records", out var records))
            {
                error = "shard-manifest-invalid";
                return false;
            }
            if (!ShardLayout.IsValidCollection(collection) || !seen.Add(id))
            {
                error = "shard-manifest-invalid";
                return false;
            }
            entries.Add(new ShardFileEntry(id, collection, year, path, bytes, sha256, records));
        }
        manifest = new ShardManifest { Generation = generation, Files = entries };
        return true;
    }

    /// <summary>
    /// Writes the manifest into a <see cref="Utf8JsonWriter"/>.  Files are sorted
    /// by collection (events first) and then by year, so the same logical set
    /// always produces the same bytes.
    /// </summary>
    public void WriteTo(Utf8JsonWriter writer)
    {
        writer.WriteStartObject();
        writer.WriteString("format", ShardLayout.Format);
        writer.WriteNumber("version", ShardLayout.Version);
        writer.WriteString("layout", ShardLayout.LayoutYear);
        writer.WriteNumber("generation", Generation);
        writer.WriteStartObject("collections");
        writer.WriteString("events", "jalali-year-of-start-date");
        writer.WriteString("trades", "jalali-year-of-trade-date");
        writer.WriteEndObject();
        writer.WriteStartArray("files");
        foreach (var file in Sorted())
        {
            writer.WriteStartObject();
            writer.WriteString("id", file.Id);
            writer.WriteString("collection", file.Collection);
            writer.WriteNumber("year", file.Year);
            writer.WriteString("path", file.Path);
            writer.WriteNumber("bytes", file.Bytes);
            writer.WriteString("sha256", file.Sha256);
            writer.WriteNumber("records", file.Records);
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
        writer.WriteEndObject();
    }

    public IReadOnlyList<ShardFileEntry> Sorted() =>
        Files
            .OrderBy(file => ShardLayout.CollectionIndex(file.Collection))
            .ThenBy(file => file.Year)
            .ToList();

    private static bool TryGetString(JsonElement element, string name, out string value)
    {
        value = string.Empty;
        if (!element.TryGetProperty(name, out var property) || property.ValueKind != JsonValueKind.String)
            return false;
        value = property.GetString() ?? string.Empty;
        return true;
    }

    private static bool TryGetInt(JsonElement element, string name, out int value)
    {
        value = 0;
        return element.TryGetProperty(name, out var property) &&
               property.ValueKind == JsonValueKind.Number &&
               property.TryGetInt32(out value);
    }

    private static bool TryGetInt64(JsonElement element, string name, out long value)
    {
        value = 0;
        return element.TryGetProperty(name, out var property) &&
               property.ValueKind == JsonValueKind.Number &&
               property.TryGetInt64(out value);
    }
}
