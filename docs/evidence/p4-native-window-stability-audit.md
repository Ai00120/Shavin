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

| # | Area | Finding | Status |
|---|------|---------|--------|
| 1 | Title-bar click on maximized Full | An accepted gesture that never moves restores the window (`Normal`) and then re-maximizes it. Both assignments ran through the user-transition branch of `OnWindowStateChanged`, so each was logged as `Source=native`, persisted a transient Normal box, and could trip `Window state is repeating`. | **Fixed** (`RestoreForDrag` / `ReMaximizeAfterDrag`) |
| 2 | Restore from maximized during drag | The restore is still applied before the move loop starts, so the window jumps to its restore-down box before the pointer travels. Moving it without that jump requires proportional re-anchoring of the box to the cursor, which cannot be validated without Windows. | Open — needs Windows validation |
| 3 | Restore box shrink | `WindowPresentationPlanner.Restore` shrinks an oversized restore box to fit the current work area, and `SetMode` persists that shrunken box. After a DPI or resolution change the user's 1100×780 size can be lost permanently. | Open — needs a design decision (store the user's box separately from the applied fit) |
| 4 | Mixed-DPI monitor metrics | `MonitorMap` reads each monitor's DPI with `GetDpiForMonitor` only when the process is per-monitor aware (`app.manifest`: `PerMonitorV2`). The conversions are covered by `DockGeometry` tests in Core. | Reviewed, no change |
| 5 | Dock / popup placement and snap | `DockGeometry.PlaceDock`/`PlacePopup`/`ResolvePopup` and `DockSnap.Snap` all use the owning monitor's work area in DIPs. Existing Core tests cover these. | Reviewed, no change |
| 6 | Hit testing | `WindowFrameHitTest` gives the resize border priority over the caption; caption buttons and page islands are client areas. Existing tests cover these. | Reviewed, no change |
| 7 | Fullscreen persistence | Fullscreen is never written to the registry (`wp2`). | Reviewed, no change |

## Changed native files

- `src/ShavinCalendar.App/MainWindow.xaml.cs` — `TryNativeDrag` now calls
  `RestoreForDrag` / `ReMaximizeAfterDrag` instead of assigning `WindowState`
  directly. The drag-refusal order (PR #100) is unchanged.

## Automated tests

- Not run in this environment: no .NET SDK is installed and the NuGet feed is
  not on the allowed host list. The change is a small, local refactor of
  existing assignments.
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
