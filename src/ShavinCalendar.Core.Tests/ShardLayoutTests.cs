using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

/// <summary>
/// SHV-07: the shard key and the physical path contract from ADR-016.  These are
/// pure, so they run on Linux and prove the key never depends on culture, the
/// machine clock or the time zone.
/// </summary>
public sealed class ShardLayoutTests
{
    [Theory]
    [InlineData("2026-03-20", 1404)] // last day of 1404
    [InlineData("2026-03-21", 1405)] // Nowruz 1405
    [InlineData("2027-03-20", 1405)] // last day of 1405
    [InlineData("2027-03-21", 1406)] // Nowruz 1406
    [InlineData("2025-03-20", 1403)] // 30 Esfand of a leap year
    public void The_key_is_the_jalali_year_of_the_wall_date(string iso, int expected)
    {
        Assert.True(ShardLayout.TryYearOfIso(iso, out var year));
        Assert.Equal(expected, year);
    }

    [Fact]
    public void One_jalali_year_spans_two_gregorian_years()
    {
        Assert.True(ShardLayout.TryYearOfIso("2026-12-30", out var december));
        Assert.True(ShardLayout.TryYearOfIso("2027-01-02", out var january));
        Assert.Equal(december, january);
        Assert.Equal(1405, december);
    }

    [Theory]
    [InlineData("1405/01/01")]
    [InlineData("2026-13-01")]
    [InlineData("2026-02-30")]
    [InlineData("nope")]
    [InlineData("")]
    [InlineData(null)]
    public void A_value_that_is_not_an_iso_wall_date_has_no_key(string? iso)
    {
        Assert.False(ShardLayout.TryYearOfIso(iso, out _));
    }

    [Fact]
    public void The_shard_path_is_generation_then_collection_then_zero_padded_year()
    {
        Assert.Equal("shards/g000007/events-1405.json", ShardLayout.RelativePath("events", 1405, 7));
        Assert.Equal("shards/g000001/trades-0950.json", ShardLayout.RelativePath("trades", 950, 1));
        Assert.Equal("events-1405", ShardLayout.ShardId("events", 1405));
        Assert.True(ShardLayout.IsSafeRelativePath("shards/g000007/events-1405.json"));
        Assert.True(ShardLayout.IsSafeRelativePath("shards/g000007/trades-1405.json"));
    }

    [Theory]
    [InlineData("../shards/g000001/events-1405.json")]
    [InlineData("shards/../../events-1405.json")]
    [InlineData("/shards/g000001/events-1405.json")]
    [InlineData("shards\\g000001\\events-1405.json")]
    [InlineData("C:/shards/g000001/events-1405.json")]
    [InlineData("shards/g000001/../events-1405.json")]
    [InlineData("shards/events-1405.json")]
    [InlineData("shards/g1/events-1405.json")]
    [InlineData("other/g000001/events-1405.json")]
    [InlineData("")]
    public void A_path_outside_the_shards_folder_is_refused(string path)
    {
        Assert.False(ShardLayout.IsSafeRelativePath(path));
    }

    [Fact]
    public void Only_events_and_trades_are_sharded()
    {
        Assert.True(ShardLayout.IsValidCollection("events"));
        Assert.True(ShardLayout.IsValidCollection("trades"));
        Assert.False(ShardLayout.IsValidCollection("tasks"));
        Assert.False(ShardLayout.IsValidCollection("notes"));
        Assert.False(ShardLayout.IsValidCollection(null));
    }

    [Fact]
    public void The_record_hash_ignores_the_volatile_updated_at_field()
    {
        using var a = System.Text.Json.JsonDocument.Parse(
            """{"id":"evt_1","title":"x","updatedAt":"2026-01-01T00:00:00Z"}""");
        using var b = System.Text.Json.JsonDocument.Parse(
            """{"id":"evt_1","title":"x","updatedAt":"2026-12-31T23:59:59Z"}""");
        using var c = System.Text.Json.JsonDocument.Parse(
            """{"id":"evt_1","title":"y","updatedAt":"2026-01-01T00:00:00Z"}""");

        Assert.Equal(ShardLayout.RecordHash(a.RootElement), ShardLayout.RecordHash(b.RootElement));
        Assert.NotEqual(ShardLayout.RecordHash(a.RootElement), ShardLayout.RecordHash(c.RootElement));
    }

    [Fact]
    public void The_caps_are_mirrored_in_the_path_policy()
    {
        Assert.Equal(AppPaths.MaxDataBytes, ShardLayout.MaxShardBytes);
        Assert.Equal(AppPaths.MaxJsonImportBytes, ShardLayout.TotalMaxBytes);
        Assert.Equal(5 * 1024 * 1024, ShardLayout.MaxShardBytes);
        Assert.Equal(20 * 1024 * 1024, ShardLayout.TotalMaxBytes);
    }
}
