using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// SHV-05: the one path that removes a stored attachment file.  These tests pin
/// the safety rules the Trash relies on — only a proven-unreferenced candidate
/// is deleted, a shared or referenced file is kept, an unknown id never reaches
/// the file system, and a document that cannot be scanned protects every file.
/// </summary>
public sealed class AttachmentPurgeTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "shavin-purge-" + Guid.NewGuid().ToString("N"));
    private readonly string _storeDir;
    private readonly AttachmentStore _store;

    public AttachmentPurgeTests()
    {
        Directory.CreateDirectory(_root);
        _storeDir = Path.Combine(_root, "attachments");
        Directory.CreateDirectory(_storeDir);
        _store = new AttachmentStore(_storeDir);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch { }
    }

    private static string NewId(char fill = 'a') => "att_" + new string(fill, 32);

    private string Put(string id, string extension = ".pdf", string content = "content")
    {
        var path = Path.Combine(_storeDir, id + extension);
        File.WriteAllText(path, content);
        return path;
    }

    private static HashSet<string> Referenced(params string[] ids) => new(ids, StringComparer.Ordinal);

    [Fact]
    public void An_unreferenced_candidate_is_deleted()
    {
        var id = NewId();
        var path = Put(id);

        var result = _store.PurgeUnreferenced(new[] { id }, Referenced());

        Assert.Equal(1, result.Deleted);
        Assert.Equal(0, result.Retained);
        Assert.Empty(result.Failed);
        Assert.False(File.Exists(path));
    }

    [Fact]
    public void A_referenced_candidate_is_kept_and_counted()
    {
        var id = NewId();
        var path = Put(id);

        var result = _store.PurgeUnreferenced(new[] { id }, Referenced(id));

        Assert.Equal(0, result.Deleted);
        Assert.Equal(1, result.Retained);
        Assert.True(File.Exists(path));
    }

    [Fact]
    public void A_file_that_is_not_a_candidate_is_never_touched()
    {
        var kept = Put(NewId('b'));
        var candidate = NewId('c');
        var candidatePath = Put(candidate);

        var result = _store.PurgeUnreferenced(new[] { candidate }, Referenced());

        Assert.Equal(1, result.Deleted);
        Assert.True(File.Exists(kept));
        Assert.False(File.Exists(candidatePath));
    }

    [Theory]
    [InlineData("")]
    [InlineData("../escape")]
    [InlineData("att_short")]
    [InlineData("att_ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ")]
    public void An_invalid_id_never_reaches_the_file_system(string id)
    {
        var result = _store.PurgeUnreferenced(new[] { id }, Referenced());
        Assert.Equal(0, result.Deleted);
        Assert.Equal(0, result.Retained);
        Assert.Empty(result.Failed);
    }

    [Fact]
    public void A_staging_file_is_not_treated_as_a_committed_attachment()
    {
        var id = NewId();
        var staging = Path.Combine(_storeDir, id + ".pdf.tmp");
        File.WriteAllText(staging, "partial");

        var result = _store.PurgeUnreferenced(new[] { id }, Referenced());

        Assert.Equal(0, result.Deleted);
        Assert.True(File.Exists(staging));
    }

    [Fact]
    public void A_missing_store_directory_is_not_an_error()
    {
        var store = new AttachmentStore(Path.Combine(_root, "absent"));
        var result = store.PurgeUnreferenced(new[] { NewId() }, Referenced());
        Assert.Equal(0, result.Deleted);
    }

    // ---- reference scan -----------------------------------------------------

    [Fact]
    public void The_scan_finds_every_id_in_any_string_value()
    {
        var active = NewId('a');
        var trashed = NewId('b');
        var nested = NewId('c');
        var document = $$"""
        {
          "schemaVersion": 4,
          "events": [{ "id": "evt_1", "attachments": [{ "storedId": "{{active}}", "extension": ".pdf" }] }],
          "tasks": [{ "id": "task_1", "deletedAt": "2026-01-01T00:00:00.000Z",
                      "attachments": [{ "storedId": "{{trashed}}" }] }],
          "vendorFutureKey": { "deep": ["{{nested}}"] }
        }
        """;

        var scan = AttachmentReferenceIndex.Scan(document);

        Assert.True(scan.Ok);
        Assert.Contains(active, scan.ReferencedStoredIds);
        Assert.Contains(trashed, scan.ReferencedStoredIds);
        Assert.Contains(nested, scan.ReferencedStoredIds);
    }

    [Fact]
    public void The_scan_reports_a_document_it_cannot_parse()
    {
        Assert.False(AttachmentReferenceIndex.Scan("").Ok);
        Assert.False(AttachmentReferenceIndex.Scan("not json").Ok);
        Assert.False(AttachmentReferenceIndex.Scan("{\"events\":").Ok);
    }

    [Fact]
    public void The_scan_ignores_a_string_that_is_not_a_store_id()
    {
        var scan = AttachmentReferenceIndex.Scan("{\"note\":\"att_nothex\"}");
        Assert.True(scan.Ok);
        Assert.Empty(scan.ReferencedStoredIds);
    }
}
