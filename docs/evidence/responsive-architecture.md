# Responsive layout and DPI architecture — validation record

Date: 2026-12-26

Environment: Linux sandbox, Chromium through Playwright; no Windows runtime.

## Implementation scope

- Windows DPI awareness is declared in `src/ShavinCalendar.App/app.manifest` as
  `PerMonitorV2` with `PerMonitor` fallback and the documented legacy `true/pm`
  setting. The existing `MonitorMap` detector retains the `DPI_AWARENESS`
  per-monitor value `2`, which is how both V1 and V2 are reported; it does not
  confuse the V2 context handle `-4` with an enum value `4`. Device-pixel
  coordinate conversions are unchanged.
- Viewport/container layout uses fluid Grid/Flexbox tracks, `minmax()`,
  `clamp()`, container queries, and separate spacing tokens. The Full surface
  and popup do not use a whole-surface `transform: scale()` or
  `devicePixelRatio` multiplication.
- User typography remains owned by the existing `--font-scale` tokens. The
  popup now has a dedicated `.popup-content` scroll region; its header and
  footer remain fixed. Narrow Full layouts scroll the combined calendar and
  day-panel region, while short two-column layouts scroll the calendar stage.
- Existing popup boxes (360×600, 400×650, 460×720), data, preferences,
  calendar calculations, business logic, and host-bridge actions are unchanged.

## Chromium evidence actually executed

The following commands passed in this environment:

```bash
node tests-js/browser/responsive-layout.mjs
node tests-js/browser/layout-polish.mjs
node tests-js/browser/day-readability.mjs
node tests-js/browser/responsive-architecture.mjs
```

Final validation in this workspace:

- `npm test`: 1,107 passed, 1 skipped, 0 failed (1,108 tests total).
- `npm run check`: syntax passed for 137 files; the manifest, project and XAML
  files also parsed as XML.
- `scripts/run-browser-suites.mjs`: all 61 Chromium suites passed (61/61).
- The targeted responsive/appearance/readability/Windows-documentation static
  tests passed 48/48.

`responsive-architecture.mjs` measured:

- Full surfaces at 1920×1080, 1600×900, 1366×768, 1280×720, 1024×768,
  960×700, and 800×600.
- Snap/short and extra-narrow areas at 984×528, 895×469, 720×600, and 600×600.
- Small, medium, and large text; comfortable and compact density; Persian RTL
  and English LTR; dark, light, and high-contrast themes; and Chromium
  forced-colors emulation.
- Existing popup sizes and short/narrow popups, including 360×456 and
  320×480, with note/footer reachability and no horizontal document overflow.
- Narrow settings dialogs and the reachability of calendar rows, sidebar
  content, tabs, popup notes, and footer actions.
- Chromium `deviceScaleFactor` simulation at 1, 1.25, 1.5, 1.75, and 2. CSS
  surface widths, stage widths, and typography remained independent of the
  simulated device-pixel ratio.

Representative screenshots are in `evidence/screenshots/` with the prefix
`responsive-architecture-`. These are Chromium captures, not Windows WPF or
WebView2 evidence.

## Windows-only validation — NOT RUN

No real Windows WPF/WebView2 execution evidence exists for this change. The
native .NET build is also **NOT RUN** because this Linux sandbox has no
`dotnet` executable. The following scenarios must remain **NOT RUN** until
they are executed and recorded on Windows:

| Scenario | Result |
|---|---|
| WPF/WebView2 at Windows DPI 100% | NOT RUN |
| WPF/WebView2 at Windows DPI 125% | NOT RUN |
| WPF/WebView2 at Windows DPI 150% | NOT RUN |
| WPF/WebView2 at Windows DPI 175% | NOT RUN |
| WPF/WebView2 at Windows DPI 200% | NOT RUN |
| Mixed-DPI monitors and live monitor-to-monitor movement | NOT RUN |
| Native window geometry, Snap, Fullscreen, and popup region at each DPI | NOT RUN |
| Real Windows High Contrast and WebView2 scrollbar rendering | NOT RUN |

The manifest change is a source-level implementation, not proof of native
runtime compatibility. The existing awareness recognizer is retained because
V1 and V2 both report the per-monitor `DPI_AWARENESS` value. The Windows
checklist keeps `DPI-MULTI-MONITOR` and `WEBVIEW2-RUNTIME` as NOT RUN.
