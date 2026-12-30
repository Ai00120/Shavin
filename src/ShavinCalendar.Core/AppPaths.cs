namespace ShavinCalendar.Core;

/// <summary>Central, machine-independent path policy for user data and logs.</summary>
public static class AppPaths
{
    public const string ProductFolderName = "ShavinCalendar";
    public const string DataFileName = "ShavinCalendar.data.json";
    public const string LogFileName = "ShavinCalendar.log";

    /// <summary>
    /// Canonical document size: UTF-8 bytes of the serialised document, which is
    /// what is written to the primary file and to backups.  Mirrored by
    /// <c>MAX_CANONICAL_BYTES</c> in Web/js/core/storage.js.
    /// </summary>
    public const long MaxDataBytes = 5 * 1024 * 1024;

    /// <summary>
    /// Legacy JSON input (import file or a pre-existing document) may be
    /// pretty-printed and \uXXXX-escaped, which expands one non-ASCII code unit
    /// to six ASCII bytes.  Mirrored by <c>MAX_JSON_IMPORT_BYTES</c>.
    /// </summary>
    public const long MaxJsonImportBytes = 4 * MaxDataBytes;

    /// <summary>iCalendar input is plain text and documented at the canonical cap.</summary>
    public const long MaxIcsImportBytes = MaxDataBytes;

    /// <summary>
    /// Export file cap: the canonical document plus the export envelope and one
    /// extra indentation level.  Mirrored by <c>MAX_EXPORT_BYTES</c>.
    /// </summary>
    public const long MaxExportBytes = MaxDataBytes + 512 * 1024;

    /// <summary>
    /// Emergency journal cap (SHV-03).  The journal exists to rescue a document
    /// that the normal save path refuses, so it keeps the larger legacy import
    /// bound instead of the 5 MB save cap.  Mirrored by
    /// <c>EMERGENCY_MAX_BYTES</c> in Web/js/core/storage.js.
    /// </summary>
    public const long MaxEmergencyBytes = MaxJsonImportBytes;

    /// <summary>
    /// Per-shard cap (SHV-07, ADR-016).  The 5 MiB per-file cap is not raised:
    /// every shard file is bounded by the same limit as the core document.
    /// Mirrored by <c>SHARD_MAX_BYTES</c> in Web/js/core/storage.js.
    /// </summary>
    public const long MaxShardBytes = MaxDataBytes;

    /// <summary>
    /// Aggregate budget for the core document plus every referenced shard
    /// (SHV-07, ADR-016).  It is derived from the import bound because the
    /// <c>save</c> bridge envelope still carries one logical document.
    /// Mirrored by <c>STORAGE_TOTAL_MAX_BYTES</c>.
    /// </summary>
    public const long StorageTotalMaxBytes = MaxJsonImportBytes;

    /// <summary>Folder that holds every generation of shard files.</summary>
    public const string ShardsFolderName = "shards";

    public static string ShardsFolder => Path.Combine(RootPath, ShardsFolderName);

    public static string RootPath =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), ProductFolderName);

    public static string DataPath => Path.Combine(RootPath, DataFileName);
    public static string BackupPath => DataPath + ".bak";
    public static string LogPath => Path.Combine(RootPath, LogFileName);

    /// <summary>
    /// Emergency journal (SHV-03): the complete dirty document that could not be
    /// written to the primary file.  It sits beside the document so it never
    /// changes the primary file's bytes, its schema version or its backups, and
    /// it is deleted only after a confirmed recovery has been saved.
    /// </summary>
    public static string EmergencyPath => Path.Combine(RootPath, "ShavinCalendar.emergency.json");

    /// <summary>
    /// Derived reminder delivery plan (P5-04).  It sits beside the document
    /// instead of inside it: it is recomputed by the UI, so it never needs a
    /// schema version and a damaged copy is simply "no plan".
    /// </summary>
    public static string ReminderPlanPath => Path.Combine(RootPath, "reminders.plan.json");

    /// <summary>
    /// Managed backup set (P8-03).  Each verified backup is one file plus its
    /// metadata sidecar and, when the document references attachments, its own
    /// attachment copies.  The folder sits beside the document, never inside the
    /// installation directory.
    /// </summary>
    public static string BackupsFolder => Path.Combine(RootPath, "Backups");

    /// <summary>
    /// The single switch of the optional encrypted backup (P8-05, ADR-015).
    /// It sits beside the document so the document itself keeps its bytes and
    /// its schema version, and it never contains a passphrase.
    /// </summary>
    public static string BackupEncryptionSettingsPath =>
        Path.Combine(RootPath, BackupEncryptionPolicy.SettingsFileName);

    public static string WebView2Folder => Path.Combine(RootPath, "WebView2");

    /// <summary>
    /// Managed attachment store (ADR-009).  Files live outside the document, so
    /// the 5 MB document cap never depends on how many attachments exist.
    /// </summary>
    public static string AttachmentsFolder => Path.Combine(RootPath, "attachments");

    public static void EnsureRoot() => Directory.CreateDirectory(RootPath);

    public static string BackupName(DateTimeOffset timestamp) =>
        $"{DataFileName}.{timestamp:yyyyMMdd-HHmmss}.bak";

    public static string QuarantineName(DateTimeOffset timestamp) =>
        $"{DataFileName}.corrupt-{timestamp:yyyyMMdd-HHmmss-fff}";
}
