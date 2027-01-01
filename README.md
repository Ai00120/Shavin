# Shavin Calendar 4.12

**تقویم شاوین ۴.۱۲** — a Persian-first Windows desktop calendar with Jalali, Hijri and Gregorian calendars.

> **Status:** `4.12.0-preview.1` — Developer Preview, unsigned. This repository contains source, tests, installer sources and documentation. Release binaries are built separately and are not committed here.

![Shavin Calendar — month view](docs/screenshots/01-full-month-fa-dark.png)

---

## What is this?

Shavin Calendar is a local-first Windows desktop calendar built with **WPF + WebView2** for the host shell and **JavaScript** for the UI and calendar engine. It combines:

- **Jalali/Persian**, **Hijri/Qamari** and **Gregorian** calendars.
- **Dock**, **Popup** and **Full** surfaces for quick access and full calendar management.
- Events, tasks, daily notes, recurrence, reminders, search and holidays.
- iCalendar (`.ics`) import/export and JSON backup/restore.
- Persian-first RTL UI with English support, Vazirmatn font and dark/light/high-contrast themes.
- Local data only: `%LOCALAPPDATA%\ShavinCalendar` — no calendar account or server required.

---

## Repository layout

| Path | Contents |
|---|---|
| `src/ShavinCalendar.App` | WPF host, WebView2 bridge, window modes, tray and startup |
| `src/ShavinCalendar.Core` | Data store, validators, logging, iCalendar and holiday services |
| `src/ShavinCalendar.App/Web` | HTML/CSS/JavaScript UI, assets and bundled holiday data |
| `tests-js` | Node unit tests, Chromium integration tests and host-bridge mock |
| `installer` | NSIS installer source and WebView2 bootstrapper |
| `scripts` | Test, build, release, manifest and handoff scripts |
| `docs` | Persian documentation, test evidence, screenshots and history |
| `handoff` | Original MASTER_PROMPT and handoff documents |
| `Tests` | Reference fixtures and test notes |
| `LICENSES` | Font and third-party notices |

---

## Build and test

### Prerequisites

- .NET SDK 10
- Node.js 20+ (Node 24 used in the build environment)
- NSIS (`makensis`) for the Windows installer
- Windows is required to *run* WPF/WebView2 and the installer; Linux can cross-build the Windows output.

### Tests

```bash
npm ci
npx playwright install chromium
bash scripts/test-all.sh
```

Latest full automated validation, before the documentation-only commits (CI run [`51610324962`](https://github.com/Ai00120/Shavin/actions/runs/51610324962), head `4bee065`, PR #75, 2026-12-24):

| Suite | Command | Result |
|---|---|---|
| JavaScript unit tests | `node --test tests-js/*.test.js` | 1057 tests: 1056 passed, 1 skipped, 0 failed |
| .NET Core tests | `dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj` | 434 passed, 0 failed |
| Chromium browser suites | `node scripts/run-browser-suites.mjs` | 58 / 58 suites passed |
| JavaScript syntax check | `npm run check` | 133 files checked |

The `build` job ran on `windows-latest` and the `browser` job ran on `ubuntu-24.04`. These numbers are a snapshot of one commit: CI on `main` is authoritative, and counts change when tests are added. The `build` job uploads `artifacts/dotnet-tests/dotnet-tests.trx` and `artifacts/ci/windows-environment.txt` as `pr-windows-test-evidence` and writes a `Validation scope` summary. Passing them does **not** validate the WPF/WebView2 runtime or the Windows installer, and nightly only **compiles** the NSIS installer (verified by dispatched run [`51608188714`](https://github.com/Ai00120/Shavin/actions/runs/51608188714): NSIS 3.13, JS 1057/1057, 0 skips); installer execution, upgrade, repair, uninstall and signing are still NOT RUN. See [Important status and limitations](#important-status-and-limitations) and [`docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`](docs/WINDOWS_VALIDATION_CHECKLIST_FA.md).

### Windows build

```bash
export DOTNET_ROOT=/workspace/dotnet
export PATH=/workspace/dotnet:$PATH
bash scripts/build-windows.sh
```

The build produces self-contained Windows x64 output under `artifacts/` and the NSIS installer under `artifacts/installer/`. These directories are intentionally ignored by Git.

### Release packaging

```bash
python3 scripts/make_release.py
python3 scripts/make_manifest.py --final
```

Release binaries (`Setup.exe`, `Portable.zip`, `Master.zip`) are not stored in this repository. Keep them in a release asset store or CI artifact storage.

---

## Documentation

Start here:

- [`docs/README_FA.md`](docs/README_FA.md) — full Persian product and package guide
- [`docs/INSTALL_FA.md`](docs/INSTALL_FA.md) — installation, upgrade and uninstall
- [`docs/USER_GUIDE_FA.md`](docs/USER_GUIDE_FA.md) — user guide
- [`docs/ARCHITECTURE_FA.md`](docs/ARCHITECTURE_FA.md) — architecture
- [`docs/STORAGE_GROWTH_FA.md`](docs/STORAGE_GROWTH_FA.md) — storage growth contract and annual sharding decision (ADR-016)
- [`docs/DAILY_STORAGE_FA.md`](docs/DAILY_STORAGE_FA.md) — user-selectable daily note and attachment storage
- [`docs/DEVELOPER_GUIDE_FA.md`](docs/DEVELOPER_GUIDE_FA.md) — developer build guide
- [`docs/FEATURE_MATRIX_FA.md`](docs/FEATURE_MATRIX_FA.md) — implemented vs missing features
- [`docs/KNOWN_LIMITATIONS_FA.md`](docs/KNOWN_LIMITATIONS_FA.md) — known limitations
- [`docs/TEST_REPORT_FA.md`](docs/TEST_REPORT_FA.md) — test report and evidence
- [`docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`](docs/WINDOWS_VALIDATION_CHECKLIST_FA.md) — Windows validation checklist
- [`docs/AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md`](docs/AI_AUDIT_AND_IMPROVEMENT_BRIEF_FA.md) — field report, UX gap analysis and improvement roadmap

The original product prompt is preserved at:

- [`handoff/ShavinCalendar_4.0_AI_Handoff_Package/01_MASTER_PROMPT/MASTER_PROMPT_SHAVIN_CALENDAR_4_0_FA.md`](handoff/ShavinCalendar_4.0_AI_Handoff_Package/01_MASTER_PROMPT/MASTER_PROMPT_SHAVIN_CALENDAR_4_0_FA.md)

---

## Important status and limitations

- **Windows runtime validation is not complete in this build environment.** The app and installer were cross-built on Linux. A user has reported a successful Windows installation, but the team has not independently validated WPF/WebView2, DPI, multi-monitor, tray, Startup or the installer with full logs.
- The installer is **not Authenticode-signed**; SmartScreen may warn.
- Hijri dates are observational and may differ by 1–2 days.
- The bundled Iran holiday data is an **unofficial compilation**; redistribution licensing is not confirmed.
- iCalendar support is a documented subset; custom `VTIMEZONE` definitions are not fully parsed.
- Native Windows Toast/Snooze, cloud sync, print/PDF and drag-and-drop are not implemented.

See [`docs/KNOWN_LIMITATIONS_FA.md`](docs/KNOWN_LIMITATIONS_FA.md) for the complete list.

---

## Security and privacy

- Calendar data stays local in `%LOCALAPPDATA%\ShavinCalendar`.
- The Web UI is restricted by CSP and a local WebView2 virtual host.
- Diagnostic logs are sanitized and do not include event titles, notes or calendar content.
- Backups are not encrypted at rest.

See [`docs/PRIVACY_SECURITY_FA.md`](docs/PRIVACY_SECURITY_FA.md) for details.

---

## License and third-party notices

Project code belongs to the Shavin Calendar project. The bundled Vazirmatn font is licensed under the SIL Open Font License 1.1; Microsoft Edge WebView2 and its bootstrapper are subject to Microsoft terms. See [`docs/THIRD_PARTY_NOTICES_FA.md`](docs/THIRD_PARTY_NOTICES_FA.md) and [`LICENSES/`](LICENSES/).
