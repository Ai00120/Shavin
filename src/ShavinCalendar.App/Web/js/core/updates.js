// Manual, offline update policy (ADR-017).  The application performs no
// network request at runtime: Settings → About only shows this fixed release
// page and asks the host to open it in the system browser.  The address is a
// compiled constant, never a preference and never a document value.
//
// This module mirrors `ReleaseInfo.cs`; tests-js/updates.test.js compares both
// declarations, so change them together.  It is pure: no DOM, no network, no
// storage.
export const RELEASES_URL = 'https://github.com/Ai00120/Shavin/releases';
export const RELEASES_HOST = 'github.com';

// The build is unsigned (developer-preview-unsigned), so the published SHA-256
// is the only integrity check and `certutil` ships with Windows.
export const VERIFY_COMMAND_HINT = 'certutil -hashfile <file> SHA256';

// The same rule the host applies before it opens the shell: absolute https on
// the fixed host, default port, no credentials, query or fragment.
export function isCanonicalReleasesUrl(value) {
  if (typeof value !== 'string' || value !== RELEASES_URL) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && url.hostname === RELEASES_HOST
      && url.port === ''
      && url.username === ''
      && url.password === ''
      && url.search === ''
      && url.hash === '';
  } catch {
    return false;
  }
}

// The host reports the executable's build timestamp as ISO 8601.  The panel
// shows the UTC date only: it is a build fact, not a calendar day, so it is
// never shifted into the reference zone.
export function formatBuildDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
}
