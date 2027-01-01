using ShavinCalendar.Core;
using Xunit;

namespace ShavinCalendar.Core.Tests;

public sealed class ReleaseInfoTests
{
    [Fact]
    public void The_release_address_is_a_fixed_https_page()
    {
        Assert.StartsWith("https://", ReleaseInfo.ReleasesUrl, StringComparison.Ordinal);
        Assert.Equal(ReleaseInfo.ReleasesUrl, ReleaseInfo.ReleasesUrl.Trim());
        Assert.EndsWith("/releases", ReleaseInfo.ReleasesUrl, StringComparison.Ordinal);
        Assert.True(ReleaseInfo.IsSafeReleaseUrl(ReleaseInfo.ReleasesUrl));
        Assert.True(ReleaseInfo.IsCanonicalReleasesUrl(ReleaseInfo.ReleasesUrl));
    }

    [Fact]
    public void The_release_address_has_a_fixed_host_and_no_query_or_token()
    {
        var uri = new Uri(ReleaseInfo.ReleasesUrl);
        Assert.Equal(ReleaseInfo.ReleasesHost, uri.Host);
        Assert.Equal(Uri.UriSchemeHttps, uri.Scheme);
        Assert.Equal(443, uri.Port);
        Assert.Empty(uri.Query);
        Assert.Empty(uri.Fragment);
        Assert.Empty(uri.UserInfo);
        // The path is the project's own release page, not a configurable route.
        Assert.Equal("/Ai00120/Shavin/releases", uri.AbsolutePath);
    }

    [Theory]
    [InlineData("http://github.com/Ai00120/Shavin/releases")]
    [InlineData("https://github.com.evil.example/Ai00120/Shavin/releases")]
    [InlineData("https://evil.example/Ai00120/Shavin/releases")]
    [InlineData("https://github.com@evil.example/Ai00120/Shavin/releases")]
    [InlineData("https://github.com/Ai00120/Shavin/releases?token=abc")]
    [InlineData("https://github.com/Ai00120/Shavin/releases#frag")]
    [InlineData("https://github.com:8443/Ai00120/Shavin/releases")]
    [InlineData("HTTPS://github.com/Ai00120/Shavin/releases")]
    [InlineData("file:///C:/Windows/System32/calc.exe")]
    [InlineData("javascript:alert(1)")]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(null)]
    public void No_other_address_is_ever_accepted(string? candidate)
    {
        Assert.False(ReleaseInfo.IsSafeReleaseUrl(candidate));
        Assert.False(ReleaseInfo.IsCanonicalReleasesUrl(candidate));
    }

    [Fact]
    public void Only_the_exact_constant_is_opened()
    {
        // A same-host, same-path variant is still not the compiled address, so
        // the host refuses it instead of opening whatever the caller sent.
        Assert.True(ReleaseInfo.IsSafeReleaseUrl("https://github.com/Ai00120/Shavin/releases/"));
        Assert.False(ReleaseInfo.IsCanonicalReleasesUrl("https://github.com/Ai00120/Shavin/releases/"));
        Assert.False(ReleaseInfo.IsCanonicalReleasesUrl("https://github.com/Ai00120/Shavin"));
    }

    [Fact]
    public void The_verification_hint_uses_a_tool_that_ships_with_windows()
    {
        Assert.Equal("certutil -hashfile <file> SHA256", ReleaseInfo.VerifyCommandHint);
        Assert.Contains("certutil", ReleaseInfo.VerifyCommandHint);
        Assert.Contains("SHA256", ReleaseInfo.VerifyCommandHint);
        Assert.DoesNotContain("powershell", ReleaseInfo.VerifyCommandHint, StringComparison.OrdinalIgnoreCase);
    }
}
