namespace ShavinCalendar.Core;

/// <summary>
/// The manual, offline update policy (ADR-017).  The application performs no
/// network request of its own: the only update path is the user pressing
/// "Check for updates" in Settings → About, which asks the shell to open this
/// release page in the default browser.  The address is a compiled constant,
/// never a preference and never a document value, so no stored data can point
/// the shell at another host.
/// </summary>
public static class ReleaseInfo
{
    /// <summary>
    /// The published release page.  Mirrored by <c>RELEASES_URL</c> in
    /// <c>Web/js/core/updates.js</c> (the browser build shows the same address
    /// as selectable text), and a Node test compares both declarations.
    /// </summary>
    public const string ReleasesUrl = "https://github.com/Ai00120/Shavin/releases";

    /// <summary>The only host the release page may live on.</summary>
    public const string ReleasesHost = "github.com";

    /// <summary>
    /// What the About panel tells the user to run.  The build is unsigned
    /// (developer-preview-unsigned), so the published SHA-256 is the only
    /// integrity check available and <c>certutil</c> ships with Windows.
    /// </summary>
    public const string VerifyCommandHint = "certutil -hashfile <file> SHA256";

    /// <summary>
    /// The defensive check the host runs immediately before it opens the
    /// browser: the address must be exactly the compiled constant and it must
    /// itself be a safe https address.
    /// </summary>
    public static bool IsCanonicalReleasesUrl(string? url) =>
        string.Equals(url, ReleasesUrl, StringComparison.Ordinal) && IsSafeReleaseUrl(url);

    /// <summary>
    /// A release address is safe when it is absolute https on the fixed host,
    /// on the default port, with no credentials, query or fragment, so a
    /// hand-off to the shell cannot carry a token, a redirect parameter or a
    /// different origin.
    /// </summary>
    public static bool IsSafeReleaseUrl(string? url)
    {
        if (string.IsNullOrWhiteSpace(url)) return false;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return false;
        return uri.Scheme == Uri.UriSchemeHttps
            && uri.Host.Equals(ReleasesHost, StringComparison.OrdinalIgnoreCase)
            && uri.Port == 443
            && string.IsNullOrEmpty(uri.UserInfo)
            && string.IsNullOrEmpty(uri.Query)
            && string.IsNullOrEmpty(uri.Fragment)
            && string.Equals(uri.AbsoluteUri, url, StringComparison.Ordinal);
    }
}
