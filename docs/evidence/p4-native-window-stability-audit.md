# P4 — Native Windows window stability audit

Status: **code audit + one isolated fix. Windows runtime: NOT RUN.**

## Scope reviewed

`MainWindow.xaml(.cs)`, `MonitorMap.cs`, `WindowEffects.cs`,
`Core/WindowInteraction.cs`, `Core/DockGeometry.cs`, `Core/DockSnap.cs`,
`Core/WindowFrameHitTest.cs`, `Core/WindowSurface.cs`,
`Core/WindowPresentation.cs`, `Core/WindowPlacementText.cs`,
`Core/DockPosition.cs`, `scripts/windows/Invoke-WindowScenarios.ps1`,
`docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` §۳-د-۱.

PR #100 (SHV-15) is preserved: refusal is decided by `WindowDragPolicy.Plan`
before any `WindowState` mutation, and that ordering is not changed here.

## Findings

Code was read, not executed. "Read" below means the code path was inspected against the brief; it does not mean a test or a Windows run proved it.

| # | Area | Finding | Status |
|---|------|---------|--------|
| 1 | Title-bar click on maximized Full | An accepted gesture that never moves restores the window (`Normal`) and re-maximizes it. Both assignments ran through the user-transition branch of `OnWindowStateChanged`, so each was logged as `Source=native`, persisted a transient Normal box, and could trip `Window state is repeating`. | **Changed** (`RestoreForDrag` / `ReMaximizeAfterDrag`). Not compiled, not run. |
| 2 | Restore from maximized during drag | Windows restores a maximized window to its old restore-down position, so the pointer left the header. | **Changed.** `RestoreFromMaximizedForDrag` places the restored box first using the pure `WindowRestoreAnchor.Anchor` (same horizontal fraction and header offset, clamped to the work area). The drag loop then starts from that position. A click that never moves re-maximizes with the pre-drag restore box (`_dragRestorePlacement`). Core tests: `WindowRestoreAnchorTests`. Not compiled or run on Windows. |
| 3 | Restore box shrink | `WindowPresentationPlanner.Restore` shrinks an oversized restore box to fit the work area, and `SetMode` saves that box. After a DPI or resolution change the user's 1100×780 size can be lost. | Open. Needs a separate "preferred box" store; not changed to avoid a schema/persistence change without tests. |
| 4 | Mixed-DPI monitor metrics | `MonitorMap` uses `GetDpiForMonitor` only when the process is per-monitor aware (`app.manifest`: `PerMonitorV2`). | Read only. Core conversions have existing tests. |
| 5 | Dock / popup placement and snap | `DockGeometry.PlaceDock`/`PlacePopup`/`ResolvePopup` and `DockSnap.Snap` use the owning monitor's work area in DIPs. | Read only. Existing Core tests cover these. |
| 6 | Hit testing | `WindowFrameHitTest` gives the resize border priority over the caption; caption buttons and page islands are client areas. | Read only. Existing Core tests cover these. |
| 7 | Fullscreen persistence | Fullscreen is never written to the registry (`wp2`). | Read only. |
| 8 | Native vs JS pointer handling | `window-drag.js` excludes interactive controls; `TryNativeDrag` gates on `WindowDragPolicy.Plan`. | Read only. Not exercised against WebView2 input. |
| 9 | Animation / reduced motion / high contrast | `AnimateIn` skips the fade for reduced motion, high contrast and animations-off. | Read only. Not observed on Windows. |

### Not reviewed in depth

Taskbar and work-area change handling under live conditions, resolution changes, DPI change during an open popup, popup hover crossing under WebView2, stale DWM shadow/blur after a surface switch, and all rapid-interaction timing. These are listed as NOT VERIFIED, not as "no issue found".

### Brief items not completed

- Finding 3 (restore box shrink) is still open; it needs a separate preferred-box store.

- Deterministic tests for the new App-level behaviour. The change lives in `MainWindow.xaml.cs`, which only builds on Windows, so it cannot be unit-tested on the Linux host. No new Core tests were added because they could not be compiled or run here.
- Windows harness execution (`Invoke-WindowScenarios.ps1`) at 100/125/150/200% DPI, single-monitor, and mixed-DPI multi-monitor.
- The branch name `agent/P4-native-window-stability` was not used; the session branch `arena/649125ae-shavin` is fixed.

## Changed files

- `src/ShavinCalendar.App/MainWindow.xaml.cs` — title-bar restore and re-maximize run under the host-owned guard (`SetWindowStateForDrag`); the restored box is anchored to the pointer before the drag loop; `CompleteWindowDrag` marks the accepted move as Normal and notifies the page. The drag-refusal order (PR #100) is unchanged.
- `src/ShavinCalendar.Core/WindowRestoreAnchor.cs` (new) — pure anchor geometry.
- `src/ShavinCalendar.Core.Tests/WindowRestoreAnchorTests.cs` (new) — xUnit tests for the anchor.
- `tests-js/window-shell.test.js` — contract for the drag order was updated to the new helpers; ordering guarantees are kept. Added a contract for the anchor.

## Automated tests

- Not run in this environment: no .NET SDK is installed, and `api.nuget.org`,
  `dot.net` and `builds.dotnet.microsoft.com` are unreachable from the sandbox.
  The change was checked by reading only: every referenced member
  (`CaptureFullPlacement`, `SaveFullPlacement`, `NotifyWindowState`,
  `_settingWindowState`, `_fullPresentation`) already exists in the same class.
- Owner-side: `dotnet test src/ShavinCalendar.Core.Tests` (Core, unchanged),
  `dotnet build src/ShavinCalendar.App -c Release` (compiles the changed file).

## Windows validation — NOT RUN

Owner-side commands (Windows 10/11 x64, interactive session):

```
dotnet publish src\ShavinCalendar.App -c Release -r win-x64 --self-contained false -o artifacts\publish
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\Invoke-WindowScenarios.ps1 -AppPath artifacts\publish\ShavinCalendar.exe -DpiScales 100,125,150,200
node scripts\window-log-check.mjs "%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.log"
```

Repeat at 100%, 125%, 150% and 200% DPI; on a single monitor; and on a
mixed-DPI multi-monitor setup. Record each run in `docs/evidence/windows/`
per `README_FA.md`, and tick §۳-د-۱ rows 1–12 in
`docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`.

Specifically confirm for finding 1: a title click on a maximized Full window
with no movement logs `Source=host` for the restore and re-maximize, and does
not log `Window state is repeating`.

Still NOT RUN: every scenario in the harness, including the assisted ones
(caption drag, Win+Up/Down, Alt+Space, display/DPI change, mixed-DPI drag).
