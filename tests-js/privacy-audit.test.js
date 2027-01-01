// P8-04 — privacy, threat-model and log audit (DAT-01, DAT-09, SEC-01..03,
// HOL-01, ADR-004, ADR-009).
//
// This is the static half of the audit: it reads the real host, the real web
// modules, the real CSP and the real holiday datasets, so a new network call, a
// new unsafe DOM sink, a weakened WebView2 guard or a user-content log line
// fails here instead of failing silently at Windows runtime.  The negative
// runtime cases (malicious JSON/ICS/attachment) are exercised below with the
// real parsers; the Windows-only WebView2 policy checks stay NOT RUN on Linux.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseDataJson, serializeData, createDefaultData, validateData, importDocument } from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { parseICS, serializeICS } from '../src/ShavinCalendar.App/Web/js/core/ics.js';
import { normalizeAttachment, isBlockedAttachmentName } from '../src/ShavinCalendar.App/Web/js/core/attachments.js';

const ROOT = path.resolve(import.meta.dirname, '..');
// Normalized line endings: a Windows checkout is CRLF and the line-based
// patterns in this file must match the same source on every platform.
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r\n/g, '\n');
const readJson = (relative) => JSON.parse(read(relative));

const WEB = 'src/ShavinCalendar.App/Web';
const HOST_WINDOW = 'src/ShavinCalendar.App/MainWindow.xaml.cs';
const HOST_APP_FILES = [
  'src/ShavinCalendar.App/App.xaml.cs',
  'src/ShavinCalendar.App/AppLog.cs',
  'src/ShavinCalendar.App/DiagnosticsService.cs',
  'src/ShavinCalendar.App/GlobalHotkeyService.cs',
  'src/ShavinCalendar.App/MainWindow.xaml.cs',
  'src/ShavinCalendar.App/MonitorMap.cs',
  'src/ShavinCalendar.App/NotificationProbe.cs',
  'src/ShavinCalendar.App/ReminderTaskService.cs',
  'src/ShavinCalendar.App/StartupRegistration.cs',
  'src/ShavinCalendar.App/WindowEffects.cs'
];

function webModules(dir = `${WEB}/js`) {
  const files = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...webModules(relative));
    else if (entry.name.endsWith('.js')) files.push(relative);
  }
  return files;
}

const CSP = (() => {
  const html = read(`${WEB}/index.html`);
  const match = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(match, 'index.html must declare a Content-Security-Policy');
  const directives = new Map();
  for (const part of match[1].split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) directives.set(name, values.join(' '));
  }
  return { html, raw: match[1], directives };
})();

test('AC-2: no web module can open a network channel', () => {
  const modules = webModules();
  assert.ok(modules.length > 20, `expected the real module tree, found ${modules.length}`);

  for (const file of modules) {
    const source = read(file);
    for (const api of ['XMLHttpRequest', 'new WebSocket', 'new EventSource', 'sendBeacon', 'serviceWorker', 'new Worker(', 'new SharedWorker(']) {
      assert.ok(!source.includes(api), `${file} must not use ${api}`);
    }
    // Dynamic import of a remote module would be egress the CSP cannot see.
    for (const match of source.matchAll(/\bimport\s*\(\s*([^)]*)\)/g)) {
      assert.doesNotMatch(match[1], /['"`]https?:/, `${file} must not import a remote module`);
    }
  }

  // The only fetch is the bundled holiday dataset, addressed relative to the
  // local app origin and drawn from a hardcoded list.
  const fetchSites = modules.filter((file) => /\bfetch\s*\(/.test(read(file)));
  assert.deepEqual(fetchSites, [`${WEB}/js/ui/app.js`]);
  const app = read(`${WEB}/js/ui/app.js`);
  assert.equal([...app.matchAll(/\bfetch\s*\(/g)].length, 1, 'exactly one fetch call site');
  assert.match(app, /const files = \['data\/holidays\/ir\.json', 'data\/holidays\/un-observances\.json'\];/);
  assert.match(app, /await fetch\(file, \{ cache: 'no-store' \}\)/);
  assert.doesNotMatch(app, /fetch\(\s*['"`]https?:/, 'no fetch of an absolute remote URL');
  assert.doesNotMatch(app, /fetch\(\s*[^)]*\+\s*(?:item|event|record|attachment|url)/, 'no fetch built from record content');
});

test('AC-2/SEC-03: the CSP confines every resource class to the local origin', () => {
  const expected = {
    'default-src': "'self'",
    'script-src': "'self'",
    'style-src': "'self'",
    'img-src': "'self' data:",
    'font-src': "'self'",
    'connect-src': "'self'",
    'media-src': "'none'",
    'worker-src': "'none'",
    'manifest-src': "'none'",
    'object-src': "'none'",
    'base-uri': "'none'",
    'frame-src': "'none'",
    'form-action': "'none'"
  };
  for (const [directive, value] of Object.entries(expected)) {
    assert.equal(CSP.directives.get(directive), value, `CSP ${directive} must be "${value}"`);
  }
  assert.doesNotMatch(CSP.raw, /unsafe-inline|unsafe-eval|\*/, 'no wildcard or inline execution');
  // The document itself only references bundled files and has no inline script,
  // inline style or inline event handler that the CSP would have to allow.
  assert.doesNotMatch(CSP.html, /<script(?![^>]*\bsrc=)[^>]*>/, 'no inline <script>');
  assert.doesNotMatch(CSP.html, /\sstyle=/, 'no inline style attribute');
  assert.doesNotMatch(CSP.html, /\son[a-z]+\s*=/i, 'no inline event handler');
  for (const match of CSP.html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.doesNotMatch(match[1], /^(?:https?:)?\/\//, `index.html must not load ${match[1]} from a remote origin`);
  }
});

test('ADR-017: the app can never reach the network, and the update page is the one fixed address', () => {
  // The manual, offline update policy depends on this: no module may open a
  // channel, and no absolute address may appear outside the documented list.
  assert.equal(CSP.directives.get('connect-src'), "'self'", 'connect-src stays confined to the app origin');
  assert.equal(CSP.directives.get('worker-src'), "'none'", 'no worker may run');
  assert.equal(CSP.directives.get('form-action'), "'none'");
  assert.equal(CSP.directives.get('frame-src'), "'none'");

  const modules = webModules();
  for (const file of modules) {
    const source = read(file);
    for (const api of ['XMLHttpRequest', 'sendBeacon', 'new WebSocket', 'new EventSource', 'navigator.onLine']) {
      assert.ok(!source.includes(api), `${file} must not use ${api}`);
    }
  }

  // The one fetch call site is the bundled holiday loader: a hardcoded list of
  // relative paths, so a record, a preference or a document cannot redirect it.
  const fetchSites = modules.filter((file) => /\bfetch\s*\(/.test(read(file)));
  assert.deepEqual(fetchSites, [`${WEB}/js/ui/app.js`], 'the holiday loader is the only fetch site');
  const app = read(`${WEB}/js/ui/app.js`);
  assert.match(app, /const files = \['data\/holidays\/ir\.json', 'data\/holidays\/un-observances\.json'\];/);

  // Every absolute address in the shipped modules, with the reason it is not
  // egress.  A new URL anywhere else fails here.
  const documentedUrls = {
    // The XML namespace identifier of an SVG element is a name, not a location.
    [`${WEB}/js/ui/icons.js`]: ['http://www.w3.org/2000/svg'],
    // An input placeholder that shows the expected shape of a link the user
    // may type; it is never fetched.
    [`${WEB}/js/ui/attachments.js`]: ['https://'],
    // The dataset loader requires an https provenance URL and never visits it.
    [`${WEB}/js/core/holidays.js`]: ['https://'],
    // The release-signing policy mirror (SHV-17).  It is read by
    // scripts/release_signing.py and the packaging workflow, never by the app.
    [`${WEB}/js/core/signing.js`]: ['http://timestamp.digicert.com'],
    // ADR-017: the one address the host opens in the system browser.
    [`${WEB}/js/core/updates.js`]: ['https://github.com/Ai00120/Shavin/releases']
  };
  const found = {};
  for (const file of modules) {
    const urls = [...read(file).matchAll(/https?:\/\/[^\s'"`)]*/g)].map((match) => match[0]);
    if (urls.length) found[file] = [...new Set(urls)];
  }
  assert.deepEqual(found, documentedUrls, 'no absolute address outside the documented list');

  // The page never builds a request from a record, a preference or a document.
  for (const file of modules) {
    const source = read(file);
    assert.doesNotMatch(source, /\b(?:fetch|XMLHttpRequest)\s*\([^)]*\b(?:prefs|record|event|item|attachment|document)\./,
      `${file} must not build a request from stored content`);
  }
});

test('ADR-018: no Web Worker can run, and no module tries to start one', () => {
  // The decision is "slice the work, never leave the main thread".  The CSP is
  // the enforcement and the source scan is the proof that nothing even asks for
  // an exemption, so a later change cannot weaken one half silently.
  assert.equal(CSP.directives.get('worker-src'), "'none'", 'worker-src stays none');
  assert.equal(CSP.directives.get('connect-src'), "'self'", 'connect-src stays confined to the app origin');
  assert.doesNotMatch(CSP.raw, /blob:/, 'no directive may allow a blob: source');

  const forbidden = ['new Worker', 'importScripts', 'SharedArrayBuffer', 'navigator.serviceWorker'];
  for (const file of webModules()) {
    const source = read(file);
    for (const api of forbidden) {
      assert.ok(!source.includes(api), `${file} must not use ${api} (ADR-018)`);
    }
  }
  assert.doesNotMatch(CSP.html, /<script[^>]*type="?module"?[^>]*worker/i, 'no worker entry point in the page');
});

test('SEC-02: user text is never parsed as markup', () => {
  for (const file of webModules()) {
    const source = read(file);
    for (const sink of [/\.innerHTML\s*=/, /\.outerHTML\s*=/, /insertAdjacentHTML\s*\(/, /document\.write\s*\(/, /\beval\s*\(/, /new Function\s*\(/]) {
      assert.doesNotMatch(source, sink, `${file} must not use ${sink}`);
    }
  }
  const dom = read(`${WEB}/js/ui/dom.js`);
  assert.match(dom, /el\.textContent = String\(value\)/, 'the `text` attribute maps to textContent');
  assert.match(dom, /document\.createTextNode\(String\(child\)\)/, 'string children become text nodes');
  assert.match(dom, /el\.setAttribute\(key, String\(value\)\)/, 'other attributes are set as attributes');
});

test('SEC-01: the host trusts only the local origin and the message sender', () => {
  const window = read(HOST_WINDOW);
  assert.match(window, /if \(!IsTrustedWebSource\(e\.Source\)\)/, 'the sender URI is checked, not only the top-level Source');
  assert.match(window, /private bool IsTrustedWebSource\(string\? senderSource\)/);
  assert.match(window, /uri\.Scheme\.Equals\("https", StringComparison\.OrdinalIgnoreCase\)/);
  assert.match(window, /uri\.Host\.Equals\(WebHost, StringComparison\.OrdinalIgnoreCase\)/);
  assert.match(window, /BridgeMessageValidator\.Validate\(e\.WebMessageAsJson\)/, 'the envelope is validated');
});

test('SEC-03: navigation, download, permission, popup and egress are guarded', () => {
  const window = read(HOST_WINDOW);
  assert.match(window, /core\.NavigationStarting \+= OnNavigationStarting/);
  assert.match(window, /e\.Cancel = true;/, 'an off-origin navigation is cancelled');
  assert.match(window, /core\.NewWindowRequested \+= \(_, args\) => args\.Handled = true;/);
  assert.match(window, /core\.PermissionRequested \+= \(_, args\) => args\.State = CoreWebView2PermissionState\.Deny;/);
  assert.match(window, /core\.DownloadStarting \+= \(_, args\) => args\.Cancel = true;/);
  assert.match(window, /core\.AddWebResourceRequestedFilter\("\*", CoreWebView2WebResourceContext\.All\)/);
  assert.match(window, /core\.WebResourceRequested \+= OnWebResourceRequested/);
  assert.match(window, /CreateWebResourceResponse\(\s*null, 403, "Blocked"/, 'an off-host resource gets a 403');
  assert.match(window, /scheme is "http" or "https" or "ws" or "wss" or "ftp" or "file"/);
  assert.match(window, /settings\.AreDevToolsEnabled = false;/);
  assert.match(window, /settings\.IsPasswordAutosaveEnabled = false;/);
  assert.match(window, /settings\.AreDefaultScriptDialogsEnabled = false;/);
});

test('AC-1: no host log line can carry calendar content', () => {
  // Content-bearing field names that must never appear inside a log call.  The
  // host logs codes, counts, booleans and its own paths, not user records.
  const contentTokens = ['{title', '{body', '{content', '{rawText', '{description',
    '{location', '{nextAction', '{waitingReason', '{rationale', '{invalidation', '{setup'];

  for (const file of HOST_APP_FILES) {
    const source = read(file);
    for (const match of source.matchAll(/AppLog\.(?:Info|Warning|Error|Exception)\s*\(/g)) {
      const end = source.indexOf(');', match.index);
      const call = source.slice(match.index, end === -1 ? match.index + 600 : end + 2);
      for (const token of contentTokens) {
        assert.ok(!call.includes(token), `${file} logs ${token} in ${call.slice(0, 120)}`);
      }
    }
  }

  // The save reason is normalized to a bounded code before it is logged, and
  // the writer sanitizes every line (profile paths, newlines, length).
  const window = read(HOST_WINDOW);
  assert.match(window, /var reason = BridgeMessageValidator\.ReadSaveReason\(message\.Root\);/);
  assert.match(window, /AppLog\.Info\(\$"Data saved\. Reason=\{reason\}; Migration=\{migration\}; Layout=\{result\.Layout\}/);
  assert.match(read('src/ShavinCalendar.Core/LogWriter.cs'), /LogSanitizer\.Sanitize\(message\)/);

  // A support bundle says so explicitly and includes only sanitized logs.
  const diagnostics = read('src/ShavinCalendar.App/DiagnosticsService.cs');
  assert.match(diagnostics, /Calendar content: NOT INCLUDED/);
  assert.match(diagnostics, /LogSanitizer\.Sanitize\(File\.ReadAllText\(path\), 20000\)/);
});

test('DAT-09: the host never opens a stored attachment whose type is active content', () => {
  const window = read(HOST_WINDOW);
  assert.match(window, /_attachments\.ResolveStoredPath\(GetString\(message\.Root, "storedId"\), GetString\(message\.Root, "extension"\)\)/);
  assert.match(window, /if \(AttachmentPolicy\.IsBlockedExtension\(path\)\)/, 'the stored copy is re-checked before Process.Start');
  assert.match(window, /error = "unsafe-type"/);
  // The picker is the only entry point; the UI never receives a path.
  assert.match(window, /_attachments\.ImportAsync\(dialog\.FileName\)/);
  const store = read('src/ShavinCalendar.Core/AttachmentStore.cs');
  assert.match(store, /FileMode\.CreateNew/, 'the staged copy cannot overwrite an existing file');
  assert.match(store, /File\.Move\(temporaryPath, targetPath\)/, 'the commit never overwrites');
  assert.doesNotMatch(store, /public\s+\w+\s+Delete\w*\(/, 'the store exposes no delete');
});

test('AC-3: a hostile JSON document is refused before anything is written', () => {
  // A file whose core containers have the wrong type is refused at the import
  // boundary instead of being normalised into an empty calendar.
  for (const body of [
    '{"schemaVersion":4,"notes":{},"events":"nope"}',
    '{"schemaVersion":4,"notes":[],"events":[]}',
    '{"schemaVersion":4,"notes":{},"events":[],"tasks":{}}',
    '{"schemaVersion":4,"notes":{},"events":[],"inbox":{}}',
    '{"schemaVersion":4,"notes":{},"events":[],"trades":{}}',
    '{"schemaVersion":4,"notes":{},"events":[],"focus":[]}',
    '{"schemaVersion":"4","notes":{},"events":[]}',
    '[]'
  ]) {
    assert.throws(() => importDocument(body), /Calendar/i, body);
  }
  // A legacy v2 document (events keyed by id) is still a valid import.
  assert.equal(importDocument('{"version":2,"notes":{},"events":{}}').data.schemaVersion, 5);

  // A valid document keeps a hostile title as text, byte for byte, so the UI
  // renders it with textContent and the next save cannot strip or execute it.
  const payload = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const data = createDefaultData();
  data.events.push({
    id: 'evt_xss', title: payload, allDay: true,
    start: { date: '2026-12-17', time: null, tz: 'UTC' }, durationMinutes: 0
  });
  const roundTrip = parseDataJson(serializeData(data));
  assert.equal(roundTrip.events[0].title, payload);
  assert.doesNotThrow(() => validateData(roundTrip));
});

test('AC-3: a hostile iCalendar value stays a text value', () => {
  const hostile = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:evil-1',
    'DTSTART;VALUE=DATE:20261217',
    'SUMMARY:<img src=x onerror=alert(1)>',
    'DESCRIPTION:<script>alert(2)</script>\\nsecond line',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const parsed = parseICS(hostile, { now: '2026-12-17T10:00:00Z', timeZone: 'UTC' });
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].title, '<img src=x onerror=alert(1)>');
  assert.match(parsed.events[0].description, /<script>alert\(2\)<\/script>/);

  // A newline in a value must not become a second iCalendar property.
  const injected = parsed.events[0];
  injected.title = 'x\r\nATTENDEE:mailto:evil@example.com';
  const exported = serializeICS([injected]);
  assert.doesNotMatch(exported, /^ATTENDEE:mailto:evil@example\.com$/m, 'a value cannot inject a property line');
  const again = parseICS(exported, { now: '2026-12-17T10:00:00Z', timeZone: 'UTC' });
  // The embedded line break stays inside the value (iCalendar normalises CRLF
  // to LF); it never becomes an ATTENDEE property.
  assert.equal(again.events[0].title, injected.title.replace(/\r\n/g, '\n'), 'the text round-trips as one value');
});

test('AC-3: a hostile attachment reference never becomes a path', () => {
  for (const storedId of ['../../etc/passwd', '..\\..\\evil', 'att_0000/../../evil', 'C:\\Windows\\win.ini']) {
    assert.equal(normalizeAttachment({
      id: 'att_ref_1', type: 'file', name: 'x.txt', storedId,
      extension: '.txt', mime: 'text/plain', sizeBytes: 1, sha256: 'a'.repeat(64)
    }), null, storedId);
  }
  for (const name of ['page.html', 'drawing.svg', 'mail.mhtml', 'macro.docm']) {
    assert.equal(isBlockedAttachmentName(name), true, name);
  }
});

test('HOL-01: every bundled holiday dataset declares provenance and integrity', () => {
  const files = fs.readdirSync(path.join(ROOT, `${WEB}/data/holidays`)).filter((name) => name.endsWith('.json'));
  assert.ok(files.length >= 2);
  for (const name of files) {
    const dataset = readJson(`${WEB}/data/holidays/${name}`);
    for (const key of ['country', 'region', 'sourceUrl', 'license', 'licenseStatus', 'version', 'retrievedAt', 'effectiveYears', 'integrity']) {
      assert.ok(dataset[key] !== undefined && dataset[key] !== '', `${name} is missing ${key}`);
    }
    assert.match(dataset.sourceUrl, /^https:\/\//, `${name} cites an https source`);
    assert.match(dataset.integrity.algorithm, /^sha256$/);
    assert.match(dataset.integrity.value, /^[0-9a-f]{64}$/);
    // R-15: an unconfirmed licence is never presented as official data.  The
    // dataset states the licence status and says the licence was not confirmed
    // or reviewed; the UI turns that into partial/unofficial coverage.
    if (dataset.licenseStatus !== 'verified' && dataset.licenseStatus !== 'public-domain') {
      assert.equal(dataset.licenseStatus, 'unconfirmed', `${name} must state its licence status honestly`);
      assert.match(dataset.license, /no .*(licen[cs]e)|not .*(confirm|review)|unconfirmed/i,
        `${name} must state that the licence was not confirmed`);
    }
    assert.ok(!('official' in dataset) || dataset.licenseStatus === 'verified' || dataset.licenseStatus === 'public-domain' ||
      /unofficial/i.test(dataset.nameEn), `${name} must not claim an official list without a confirmed licence`);
  }
});
