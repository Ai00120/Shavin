# SHV-15 — Native drag and maximize transition stability

Date: 2026-12-30
Branch: `agent/SHV-15-native-drag-stability`
Branch base: `main` at `e2546c6` (merge of PR #99 / SHV-14)
Scope: `src/ShavinCalendar.App/MainWindow.xaml.cs`, the new
`src/ShavinCalendar.Core/WindowInteraction.cs`, the Core tests, two JS contract
tests, one log checker, one Windows harness and the drag/window documentation.
No schema change, no migration, no new document key, no new preference.

**Verdict: the reported user-machine sequence is NOT REPRODUCED in this
environment.** No speculative rewrite of the window state machine was made. One
ordering defect was found by reading the code, is shown by a deterministic test
that fails before the change, and is fixed in the smallest way the prompt allows.
Everything that needs a real WPF window is **NOT RUN** and has a harness plus a
manual checklist below.

## 1. What was reported

Two log/symptom claims from the user's machine:

1. `Native window drag was refused. Code=0000` appears in the log.
2. The window moves between Normal and Maximized quickly, apparently on its own.

The old host could produce both from one gesture, and a code read shows why.
`TryNativeDrag` used to do this:

```csharp
var wasMaximized = !_fullscreen && WindowState == WindowState.Maximized;
if (wasMaximized) WindowState = WindowState.Normal;   // mutate first
var moved = RunDragLoop();                            // refuse later
...
if (!moved && wasMaximized && ...) WindowState = WindowState.Maximized;
```

`RunDragLoop` is where the refusal is decided (`GetCursorPos`,
`IsLeftButtonDown`, `GetWindowRect`). A press whose button was already released
when the bridge message arrived therefore reached the loop **after** the window
had been restored: the log got `Code=0000` *and* a `maximized → normal → maximized`
pair, and `SaveFullPlacement` persisted the restored box as the user's windowed
placement. That is the reported signature, produced without any Windows-specific
API behaviour beyond "the gesture ended before the message did".

## 2. What changed

- `src/ShavinCalendar.Core/WindowInteraction.cs` is new and pure:
  - `WindowDragFacts` / `WindowDragPolicy.Plan` decide a drag before anything is
    mutated, in a fixed order: `fullscreen` → `already-dragging` →
    `cursor-unavailable` → `button-released` → `window-unavailable`. The accepted
    plan carries `RestoreFromMaximized`, so only an accepted drag can restore and
    re-maximize.
  - `WindowDiagnostics` builds one bounded line (≤ 240 chars) per event:
    refusal (`Code=0000; Reason=…; Mode=…; Presentation=…; Box=…`), completion,
    cancellation, refusal burst and transition (`Source=native|host; From=…;
    To=…; Minimized=…; Repeats=n; Mode=…; Presentation=…; Box=…`). Non-finite
    geometry is written as `nan`. The module has no reference to the document, so
    it cannot log content.
  - `WindowTransitionTracker` counts alternating Normal/Maximized pairs inside a
    2000 ms window and reports a repeat once from four transitions; a transition
    in the same direction, or a pause longer than the window, starts a new count.
  - `WindowEventCounter` applies the same idea to bursts of refusals (5 in 10 s).
- `MainWindow.xaml.cs`:
  - `TryNativeDrag` reads the facts, asks the policy, reports a refusal and
    returns before any `WindowState` assignment; the restore and the re-maximize
    are gated by `plan.RestoreFromMaximized` instead of a mid-drag read.
  - `RunDragLoop` reports the same bounded refusal for its own failure points and
    logs one completion/cancellation line.
  - `OnWindowStateChanged` records every real transition **before** the
    host-owned `_settingWindowState` early return, so a transition the host asked
    for (`Source=host`) and one Windows performed (`Source=native`) are separated.
  - Placement, Snap, dock geometry, the edge-island UI and the restore semantics
    are untouched outside this path.

## 3. Reproduction matrix

`A` = automated (a Win32 command or synthesized pointer input through the
harness), `M` = assisted (the harness prints the gesture and waits for the
operator), `R` = reviewed by reading the code and by the pure tests.
`Verdict` is what this change can state, in this environment.

| # | Scenario | Drive | Expectation | Verdict here |
|---|---|---|---|---|
| 1 | Full window (Normal) dragged by its caption | M | one `Native window drag completed. Moved=True`, no refusal for the same gesture | NOT RUN (needs WPF) |
| 2 | Maximized window dragged down from the caption | M | `maximized→normal` once, then the move; no extra pair | NOT RUN (needs WPF) |
| 3 | Header pressed and released on a maximized window | M | a refusal is allowed, but never with a Normal/Maximized round trip | Defect identified and fixed by R; runtime NOT RUN |
| 4 | `Win+Up` / `Win+Down`, repeated quickly three times | M | one transition line per change, one `Window state is repeating.` warning | NOT RUN (needs WM_SYSCOMMAND handling on a real window) |
| 5 | `Alt+Space` → Maximize / Restore | M | the same two transitions, `Source=native` | NOT RUN |
| 6 | Minimize, then restore from the taskbar | A (WM_SYSCOMMAND) | `Minimized=True` transition, then the same presentation restored | NOT RUN (harness exists, not executed) |
| 7 | Dock → Popup → Full → Dock, 20 cycles | A + M | no refusal burst, no repeat warning, saved placement returned | NOT RUN |
| 8 | Two monitors with mixed DPI | M | no repeat warning; reported `Box` matches the owning monitor | NOT RUN |
| 9 | Display scale change / monitor unplugged while Full is open | M | one re-placement, no repeat warning, dock and popup keep their boxes | NOT RUN |
| 10 | Work-area change (taskbar moved, auto-hide toggled) | M | window stays inside the work area, no stuck drag | NOT RUN |
| 11 | Island pressed and released without moving | A (synthesized pointer) | either the popup opens or one `Reason=button-released` refusal; no presentation change either way | NOT RUN (harness exists, not executed) |
| 12 | `Escape` in the middle of a drag | A + M | start box restored, one `Native window drag was cancelled`, nothing persisted | NOT RUN |

Rows 3, 4 and 11 are the reported signature; only row 3 has a defect that can be
decided without a Windows window, and it is the one fixed here.

## 4. What runs in this environment (automated evidence)

| Layer | What it proves |
|---|---|
| `WindowInteractionTests` (25 cases) | The refusal order, the refusal never restoring, an accepted drag restoring exactly once, deterministic plans, four-digit codes, line bounds and content-freeness, `nan` geometry, the alternation counter (including same-direction and pause cases), the refusal burst counter and its bounded line. |
| `tests-js/window-shell.test.js` | The host decides with `WindowDragPolicy.Plan` **before** any presentation assignment, gates both assignments on `plan.RestoreFromMaximized`, records transitions before the host-owned guard, and uses the Core diagnostics. The previous assertion that required the mid-drag `wasMaximized` read was replaced, because that signature was the defect. |
| `tests-js/dock-drag.test.js` | The host no longer writes the bare `Code=0000` literal; the refusal is the bounded Core line. |
| `tests-js/window-diagnostics.test.js` | The checker names the reported log shape (`presentation-changed-on-refused-drag`, `oscillation`) and accepts the covered log; the limits match the Core constants. |
| `ShavinCalendar.App` compile (Linux, `EnableWindowsTargeting`) | The changed host file compiles. This is a compile check, not a run. |

## 5. What is NOT RUN, and why

- Any real WPF/WebView2 window: this build host is Linux. The app project
  compiles (`EnableWindowsTargeting`) but no window is created, no `WM_NCHITTEST`
  is answered and no `DwmFlush` runs.
- The Windows harness `scripts/windows/Invoke-WindowScenarios.ps1`: written,
  reviewed, **not executed** here.
- A real display/DPI change, a monitor unplug and a taskbar move: they need a
  Windows interactive session with hardware.
- No screenshot or video evidence exists for this change. `docs/evidence/windows/`
  still contains no record, so `NATIVE-DRAG-MANUAL` in
  `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` stays `NOT RUN`.

## 6. Manual evidence checklist for the repository owner

Preconditions: Windows 10 1809+ or Windows 11 x64, WebView2 Evergreen installed,
an interactive desktop session (input synthesis needs one), the published build
under test.

```powershell
# 1. Build/publish on Windows, then run the harness against the published exe.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\Invoke-WindowScenarios.ps1 `
    -AppPath artifacts\publish\ShavinCalendar.exe `
    -DpiScales 100,150 `
    -EvidencePath "$env:TEMP\shavin-window-evidence.json"

# 2. Or judge an existing log directly.
node scripts\window-log-check.mjs "$env:LOCALAPPDATA\ShavinCalendar\ShavinCalendar.log"
```

The harness runs four automated scenarios (native maximize/restore, minimize/
restore, fast island press, real island drag) and six assisted ones (Full caption
drag, maximized header press-and-release, `Win+Up`/`Win+Down` oscillation,
`Alt+Space`, display/DPI change, multi-monitor mixed DPI). Every scenario is
judged on the log window it produced:

- `node scripts/window-log-check.mjs` exits 0: no `oscillation`, and no
  `presentation-changed-on-refused-drag`.
- Automated scenarios also require their own line (`Window state changed`,
  `Minimized=True`, `Native window drag completed`).

For each row of section 3 that the harness reports as NOT RUN, do it by hand and
record:

1. OS caption + build (`winver`), architecture, WebView2 version, DPI scale(s).
2. The exact gesture and its timing (for row 4: three quick repetitions,
   ~200 ms apart).
3. The log window: the `Window state changed` lines, any
   `Native window drag was refused` line with its `Code`/`Reason`, and whether
   `Window state is repeating.` appeared.
4. The placement after a restart (`HKCU\Software\ShavinCalendar` →
   `FullWindowPlacement` / `DockPosition`), to prove a refused gesture did not
   persist a box for a window that never moved.
5. Save the record as `docs/evidence/windows/<date>-runtime.json` with the fields
   required by `docs/evidence/windows/README_FA.md` and keep the raw log next to
   it.

A row only becomes `PASS` when that record exists. A Chromium run, a CI run or a
cross-build is not evidence for any row here.

## 7. Known limitations of this change

- The refusal keeps the documented `Code=0000` for a released button, so an
  existing log reader still matches; the new `Reason=` field is what
  distinguishes the five refusal causes.
- The repeat detector reports once per episode; it does not stop an oscillation
  Windows itself performs, it only makes it countable and attributable.
- A transition is recorded from `WindowStateChanged`, so a transition that
  Windows performs without raising that event on this WPF version still needs
  the runtime evidence above.
- The harness asserts on log lines, not on pixels; a visual regression outside
  the transition (for example the dock residue) belongs to the existing UI-08 and
  VISUAL-QA-01 rows.
