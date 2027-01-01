# ADR-017 — no-network evidence for the manual, offline update policy

Date: 2027-01-01
Change: Settings → About gains one «بررسی به‌روزرسانی» control that asks the host
to open the fixed release page in the system browser (ADR-017,
`src/ShavinCalendar.Core/ReleaseInfo.cs`, `Web/js/core/updates.js`).

## What is measured

A full boot of the web UI, then the whole About interaction, with **every**
request recorded:

1. `index.html` load to `networkidle` (the app's own boot),
2. `ShavinBridge.mode('full')` and the settings dialog,
3. the `about` settings section (version, build date, architecture, data path,
   the manual-update sentence, the address, the SHA-256 instruction),
4. a click on `[data-check-updates]`,
5. a 600 ms settle, then `performance.getEntriesByType('resource')`.

Environment: Chromium 141 headless shell (Playwright 1.56.1), Linux, app served
by `python3 -m http.server 8099` from `src/ShavinCalendar.App/Web`, mock host
answering `appInfo`/`dataPath`/`openReleasesPage`. This is the browser build with
a mock bridge, not WPF/WebView2.

## Results

| Measurement | Value |
|---|---:|
| Recorded requests (boot + settings + About + click) | 81 |
| Requests outside `http://127.0.0.1:8099` | **0** |
| `performance` resource-timing entries | 80 |
| Requests triggered by the «بررسی به‌روزرسانی» click | 0 (one bridge message, no request) |
| Boot with every foreign request refused at the router | 1138 ms, no console or page error |

Every recorded URL is on the app origin (`index.html`, `style.css`,
`js/main.js`, the bundled `assets/*.woff2` fonts, the local `data/holidays/*.json`
datasets). No request carries a query string, a token or a foreign host.

The same condition is guarded automatically:

- `tests-js/browser/updates.mjs` — asserts zero foreign requests in host mode, in
  browser mode, and with every foreign request aborted at the router from the
  first byte (the "no internet" scenario, which also bounds the boot at 5 s and
  measured 1.1 s), plus exactly one `openReleasesPage` bridge message with no
  address field and no page navigation;
- `tests-js/privacy-audit.test.js` — CSP keeps `connect-src 'self'` and
  `worker-src 'none'`, no module may use `XMLHttpRequest`/`sendBeacon`/
  `new WebSocket`/`new EventSource`/`navigator.onLine`, the single local holiday
  `fetch` is the only fetch site, and the exact allow-list of absolute URLs is
  compared (a new `http(s)://` string anywhere fails);
- `tests-js/updates.test.js` — no `HttpClient`/`WebClient`/download/`msiexec`, no
  `CheckForUpdates`/`UpdateTimer`, and no preference or document key that could
  hold an update address.

Reproduce:

```bash
python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
node tests-js/browser/updates.mjs
node --test tests-js/updates.test.js tests-js/privacy-audit.test.js
```

## What is NOT measured here

- **Real Windows / WebView2 Performance recording.** The host serves the same
  files from the WebView2 virtual host (`https://shavin.local`) instead of an HTTP
  server, so its request list cannot be compared one-to-one with this capture.
  A DevTools/Performance capture on Windows is **NOT RUN**.
- **The default browser actually opening.** The host call
  (`Process.Start(new ProcessStartInfo(ReleaseInfo.ReleasesUrl) { UseShellExecute = true })`)
  is compile-checked and static-tested, but no Windows run exists: **NOT RUN**.
- **A manual `Setup.exe` install and a real `certutil` comparison** of a
  published artifact: **NOT RUN** (no signed artifact of this build exists in the
  checkout).
- The previous audit's claim of "77 local sources" was a source count from the
  static analysis; this capture counts 81 requests because fonts and the two
  holiday datasets are fetched individually at runtime. Both statements are
  consistent: everything is local.
