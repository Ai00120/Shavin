// ADR-017 — manual, offline update policy.
//
// The application performs no network request at runtime.  The only update path
// is Settings → About, where one button asks the host to open the fixed release
// page in the system browser.  These checks keep the compiled address, the JS
// mirror, the bridge hand-off and the host code on one policy, and they fail if
// a background check, a configurable URL or an automatic download appears.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  RELEASES_URL, RELEASES_HOST, VERIFY_COMMAND_HINT, formatBuildDate, isCanonicalReleasesUrl
} from '../src/ShavinCalendar.App/Web/js/core/updates.js';

const ROOT = path.resolve(import.meta.dirname, '..');
// A Windows checkout uses CRLF, so every source is read with normalized line
// endings; the patterns below are line-based and must not depend on the
// platform that runs them.
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r\n/g, '\n');

const RELEASE_INFO = 'src/ShavinCalendar.Core/ReleaseInfo.cs';
const HOST_WINDOW = 'src/ShavinCalendar.App/MainWindow.xaml.cs';
const VALIDATOR = 'src/ShavinCalendar.Core/BridgeMessageValidator.cs';
const BRIDGE_JS = 'src/ShavinCalendar.App/Web/js/ui/bridge.js';
const SETTINGS_JS = 'src/ShavinCalendar.App/Web/js/ui/settings.js';
const STORAGE_JS = 'src/ShavinCalendar.App/Web/js/core/storage.js';

const coreConstant = (name) => {
  const match = read(RELEASE_INFO).match(new RegExp(`public const string ${name} = "([^"]*)";`));
  assert.ok(match, `ReleaseInfo.cs must declare ${name}`);
  return match[1];
};

test('ADR-017: the JS mirror and the compiled Core constants are the same policy', () => {
  assert.equal(RELEASES_URL, coreConstant('ReleasesUrl'));
  assert.equal(RELEASES_HOST, coreConstant('ReleasesHost'));
  assert.equal(VERIFY_COMMAND_HINT, coreConstant('VerifyCommandHint'));
  assert.equal(VERIFY_COMMAND_HINT, 'certutil -hashfile <file> SHA256');
});

test('ADR-017: the release address is fixed https on one host with no query or token', () => {
  assert.match(RELEASES_URL, /^https:\/\//);
  assert.ok(RELEASES_URL.endsWith('/releases'), RELEASES_URL);
  const url = new URL(RELEASES_URL);
  assert.equal(url.hostname, RELEASES_HOST);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.port, '');
  assert.equal(url.username, '');
  assert.equal(url.password, '');
  assert.equal(url.search, '');
  assert.equal(url.hash, '');
  assert.ok(isCanonicalReleasesUrl(RELEASES_URL));

  for (const candidate of [
    'http://github.com/Ai00120/Shavin/releases',
    'https://github.com.evil.example/Ai00120/Shavin/releases',
    'https://github.com@evil.example/Ai00120/Shavin/releases',
    'https://github.com/Ai00120/Shavin/releases?token=abc',
    'https://github.com/Ai00120/Shavin/releases#frag',
    'https://github.com/Ai00120/Shavin/releases/',
    'file:///C:/Windows/System32/calc.exe',
    '',
    null,
    undefined,
    42
  ]) {
    assert.equal(isCanonicalReleasesUrl(candidate), false, String(candidate));
  }
});

test('ADR-017: the build date is shown as a UTC date and never invented', () => {
  assert.equal(formatBuildDate('2026-12-31T22:15:04.0000000Z'), '2026-12-31');
  assert.equal(formatBuildDate('2026-12-31T23:30:00+03:30'), '2026-12-31');
  for (const value of ['', 'not a date', null, undefined, 20261231]) {
    assert.equal(formatBuildDate(value), '', String(value));
  }
});

test('ADR-017: the bridge hand-off carries no address', () => {
  const bridge = read(BRIDGE_JS);
  assert.match(bridge, /async openReleasesPage\(\) \{\n\s+return HOST \? request\('openReleasesPage', \{\}, 15000\) : \{ ok: false, unsupported: true \};/,
    'the UI asks for the page without sending a URL');
  assert.match(bridge, /async appInfo\(\) \{/, 'the About panel reads the build identity from the host');
  assert.doesNotMatch(bridge, /request\('openReleasesPage', \{[^}]*url/, 'no URL field may reach the host');

  const validator = read(VALIDATOR);
  assert.match(validator, /"openReleasesPage", "appInfo",/, 'both actions are allow-listed');
});

test('ADR-017: only the host opens the browser, and only the compiled constant', () => {
  const window = read(HOST_WINDOW);
  // Doc comments may name the constant; only the handler may use it.
  const code = window.split('\n').filter((line) => !line.trimStart().startsWith('///')).join('\n');
  const sites = [...code.matchAll(/ReleaseInfo\.ReleasesUrl/g)];
  assert.equal(sites.length, 2, 'the address appears only inside the one handler');
  assert.match(window, /if \(!ReleaseInfo\.IsCanonicalReleasesUrl\(ReleaseInfo\.ReleasesUrl\)\)/,
    'the address is re-checked before it is opened');
  assert.match(window, /Process\.Start\(new ProcessStartInfo\(ReleaseInfo\.ReleasesUrl\) \{ UseShellExecute = true \}\)/,
    'the shell opens the page, not WebView2');
  // No navigation, no WebView2 call and no content in the log.
  const handler = window.slice(window.indexOf('HandleOpenReleasesPageAsync(string? requestId)'));
  const body = handler.slice(0, handler.indexOf('private static object BuildAppInfoPayload'));
  assert.doesNotMatch(body, /WebView|CoreWebView2|Navigate|Source\s*=/, 'the page is never loaded inside the app');
  assert.doesNotMatch(body, /AppLog\.\w+\(\$?"[^"]*https?:\/\//, 'the log carries a code, not the URL');
  assert.match(body, /error = "open-failed"/);
});

test('ADR-017: nothing checks, downloads or installs by itself', () => {
  const window = read(HOST_WINDOW);
  // No startup check, no timer and no retry around the update path.
  assert.doesNotMatch(window, /CheckForUpdates|UpdateCheck|CheckOnStartup|UpdateTimer/i);
  for (const file of [HOST_WINDOW, BRIDGE_JS, SETTINGS_JS, 'src/ShavinCalendar.App/Web/js/core/updates.js']) {
    const source = read(file);
    assert.doesNotMatch(source, /WebClient|HttpClient|DownloadFile|DownloadString|msiexec/i,
      `${file} must not download or install anything`);
  }

  // The address is a constant, never a preference or a document value.
  const storage = read(STORAGE_JS);
  assert.doesNotMatch(storage, /releasesUrl|releaseUrl|updateUrl|checkForUpdates/i,
    'no preference or document key may hold the release address');
  const settings = read(SETTINGS_JS);
  assert.doesNotMatch(settings, /prefs\.(?:releasesUrl|updateUrl|autoUpdate|checkForUpdates)/,
    'the About panel reads no stored update setting');
});

test('ADR-017: the About panel offers the button only where a host exists', () => {
  const settings = read(SETTINGS_JS);
  assert.match(settings, /bridge\.isHost\s*\n?\s*\?/, 'the button is gated on a real host');
  assert.match(settings, /await bridge\.openReleasesPage\(\)/, 'the button asks the host to open the page');
  assert.match(settings, /showToast\(result\?\.ok \? t\('updateOpened'\) : t\('updateOpenFailed'\)/,
    'the answer is reported, not assumed');
  // The address and the verification command are rendered as text, so the
  // browser build (no host) can still show them and the reader can copy them.
  assert.match(settings, /RELEASES_URL/, 'the panel shows the fixed address');
  assert.match(settings, /VERIFY_COMMAND_HINT/, 'the panel shows the certutil instruction');
});
