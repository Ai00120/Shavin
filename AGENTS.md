# AGENTS.md — Shavin Calendar

## Product
Shavin Calendar 4.0.0-preview.1: Windows desktop calendar (WPF + WebView2 + JS UI),
Jalali/Hijri/Gregorian, Persian-first UX, dock/popup/full modes.

## Build
```bash
export DOTNET_ROOT=/workspace/dotnet PATH=/workspace/dotnet:$PATH
bash scripts/test-all.sh
bash scripts/build-windows.sh
python3 scripts/make_manifest.py
python3 scripts/make_release.py
python3 scripts/make_manifest.py --final
```

## Layout
- `src/ShavinCalendar.App` — WPF host, WebView2 bridge, window modes.
- `src/ShavinCalendar.Core` — data store, validators, logging, ICS/holidays.
- `src/ShavinCalendar.App/Web` — HTML/CSS/JS UI and assets.
- `tests-js` — Node unit, Chromium integration, host-bridge mock.
- `installer` — NSIS + WebView2 bootstrapper.
- `docs` — Persian docs, evidence, screenshots, history.
- `dist` — final Master/Setup/Portable + SHA256SUMS.

## Constraints
- Linux build host: WPF/WebView2/installer execution is Windows-only; never claim
  Windows runtime validation without screenshots/logs from real Windows.
- Version is developer preview; no Authenticode signing certificate.
- Preserve `docs/history/` and `handoff/` verbatim.
- Data lives in `%LOCALAPPDATA%\ShavinCalendar`; max data 5 MB; atomic writes
  with `.bak` rotation and corrupt-primary quarantine.
- Never log event/note content; diagnostics are sanitized.
