# AGENTS.md — Shavin Calendar

## Product
Shavin Calendar 4.12.0-preview.1: Windows desktop calendar (WPF + WebView2 + JS UI),
Jalali/Hijri/Gregorian, Persian-first UX, dock/popup/full modes.

## Build
```bash
export DOTNET_ROOT=/workspace/dotnet PATH=/workspace/dotnet:$PATH
dotnet restore ShavinCalendar.sln
bash scripts/test-all.sh
bash scripts/build-windows.sh
python3 scripts/make_manifest.py
python3 scripts/make_release.py
python3 scripts/make_manifest.py --final
```

## CI tiers
- Three workflow files own CI: `.github/workflows/pr-validation.yml`,
  `.github/workflows/nightly-validation.yml` and
  `.github/workflows/release-windows.yml`. This section is a static reading of
  those YAML files (line numbers are 1-based in the cited file); no workflow run
  has been observed from this checkout, so it maps declarations and is never run
  evidence.
- PR (`.github/workflows/pr-validation.yml`) runs once per head commit
  (`types: [opened, synchronize]`, lines 3-12), one concurrency group per PR
  number with `cancel-in-progress: true` (17-19), `permissions: contents: read`
  (14-15). `ready_for_review`/`reopened` are not triggers on purpose, because a
  second run for an unchanged commit makes the group cancel one of the two and
  GitHub keeps the cancelled `build` check on that commit. Re-run the current
  run of a commit, never a superseded one. Three jobs:
  - `build` (`windows-latest`, 15 min, 22-27) is the required status check and
    keeps that name for branch protection: restore the solution once (50),
    build the app `-c Release --no-restore` (53), `dotnet test` the Core test
    project `--no-restore` with the TRX in `artifacts/dotnet-tests` (56), an
    explicit `New-Item -ItemType Directory -Force artifacts` step (62-64, so the
    JS suite never depends on `dotnet test` having created the gitignored folder
    first), `node --test tests-js/*.test.js` (66-67), then `npm run check` (69).
    `check` is `scripts/check-syntax.mjs`, which discovers every `*.js`/`*.mjs`
    under `src/ShavinCalendar.App/Web/js`, `scripts/` and `tests-js/browser` and
    runs `node --check` on each, failing with the offending path, so a new
    module is covered without editing a list. It records the runner environment
    in `artifacts/ci/windows-environment.txt` (72-90), writes a `Validation
    scope` step summary that names every check it does **not** run (92-125,
    including the conditional Umm al-Qura hijri test at 112-118), and uploads
    `artifacts/dotnet-tests/**` plus `artifacts/ci/**` as
    `pr-windows-test-evidence` with `if: always()` (127-136). No step uses
    `continue-on-error`, so a build or test failure fails the required check.
    This job has no npm ci, no Chromium, no publish, no NSIS and no installer
    execution.
  - `browser-shards` (`ubuntu-24.04`, 15 min, 138-147) is a
    `strategy.matrix.shard: [1, 2, 3, 4]` with `fail-fast: false`: each shard
    runs `npm ci` (159-160), `npx playwright install --with-deps chromium`
    (170-171) and `node scripts/run-browser-suites.mjs --shard-index N
    --shard-count 4 --json artifacts/browser-suites/shard-N.json` (173-178),
    then uploads that file as `pr-browser-suite-shard-N` with `if: always()`
    (180-187). The image is pinned to `ubuntu-24.04` rather than
    `ubuntu-latest` (142); the workflow comment there explains the sharding,
    not the pin, so the pin's reason is not recorded in the checkout and a
    Playwright/26.04 support gap is only a plausible cause, NOT a verified one
    (`playwright` is `^1.56.1` in `package.json:78`).
  - `browser` (`ubuntu-24.04`, 5 min, 189-196, `needs: [browser-shards]`,
    `if: always()`) runs no test: it fails unless the matrix result is `success`
    (198-212), which keeps the former single `browser` check context available
    to branch protection.
- `artifacts/` is gitignored, so a fresh checkout does not contain it, and
  `tests-js/signing.test.js` stages the published bytes its signature records
  describe there (the collector only re-hashes a recorded path that resolves
  inside the checkout). The suite therefore creates that parent itself
  (`stagedWorkDir` → `mkdirSync(..., { recursive: true })`) and removes every
  temporary child in `finally`, and both Windows tiers create the folder
  explicitly before `node --test`; nothing may rely on `dotnet test
  --results-directory artifacts/dotnet-tests` having run first. `rm -rf
  artifacts && node --test tests-js/*.test.js` is the check, and it leaves no
  tracked file behind.
- `push` to main runs nothing: PR validation is `pull_request` only (3-12), the
  nightly workflow is `schedule`/`workflow_dispatch`/`workflow_call` (3-7) and
  the release workflow is `v*` tags or manual (3-11).
- Heavy tier (`.github/workflows/nightly-validation.yml`, cron `0 2 * * *` on
  line 5, plus `workflow_dispatch` and `workflow_call`, 6-7), four jobs:
  - `full-validation` (`windows-latest`, 60 min, 13-16) re-runs the Windows PR
    set: install NSIS with Chocolatey and fail when `makensis` is not on `PATH`
    (33-46), so `tests-js/installer-contract.test.js` performs its real
    **compile** on Windows instead of skipping — a compile check only, the Setup
    file is never executed, upgraded, repaired or uninstalled there; restore
    (56), build (59), .NET tests (62), `npm ci` (65), the same explicit
    `artifacts` folder step (70-72), `node --test tests-js/*.test.js` (74-75),
    `npm run check` (77-78), the runner record (80-101), a
    `Validation scope` summary that states the Chromium suites are not WebView2
    and that runtime, installer execution and signing are NOT RUN (103-135), and
    the upload of `artifacts/dotnet-tests/**` plus `artifacts/ci/**` as
    `full-validation-windows-evidence` with `if: always()` (137-145). It does
    not run the browser suites.
  - `installer-lifecycle` (`windows-latest`, 30 min, 148-155) publishes
    win-x64 (181-186), builds the Setup (188-203), runs
    `installer/tests/Invoke-InstallerSmoke.ps1` in a disposable directory
    (205-213), prints the report and the evidence levels (215-249) and uploads
    `artifacts/installer-lifecycle/**` as `installer-lifecycle-report`
    (251-259). File-transaction evidence only: it never launches the app.
  - `browser-shards` (261-270) and `browser` (312-317) are the same four-shard
    Chromium matrix as PR, with the `nightly-browser-suite-shard-N` artifacts
    (303-309) and the same aggregate gate (319-334).
  - The process that executes a shard owns the static server on
    `127.0.0.1:8099` (`scripts/run-browser-suites.mjs`, `HOST`/`PORT` at 23-25,
    `listen` at 144), discovers every `tests-js/browser/*.mjs`, keeps going
    after a failure, prints a pass/fail table and exits non-zero on any failure
    (same file, 224-292).
- Packaging tier (`.github/workflows/release-windows.yml`, tags `v*` or manual,
  3-11, concurrency group per ref without cancel, 16-18, `contents: read`,
  13-15). Two jobs:
  - `validate` (21-24) calls the heavy tier with
    `uses: ./.github/workflows/nightly-validation.yml`, so a release tag also
    runs `installer-lifecycle` and the browser matrix.
  - `package` (`windows-latest`, 60 min, needs `validate`, 26-30) is the only
    job that can read a certificate: it runs in the protected `release-signing`
    environment (38) and reads exactly the two secrets `AUTHENTICODE_PFX_BASE64`
    and `AUTHENTICODE_PFX_PASSWORD` (40-41); with neither it writes an unsigned
    record and the build stays a developer preview (89-100). It restores the
    win-x64 graph (66-67), publishes self-contained (69-74), installs NSIS (76),
    builds the installer (79-87), signs and verifies (89-100), builds the
    portable ZIP (102) and the manifest (106), runs
    `node scripts/release-gate.mjs --strict` (111), writes a `Packaging scope`
    summary (120-159) and uploads the installer, portable ZIP, publish tree,
    `artifacts/signing/signature-verification.json`, `docs/evidence/`,
    `docs/screenshots/`, `SHA256SUMS.txt` and `docs/RELEASE_MANIFEST.json` as
    `ShavinCalendar-<ref_name>-windows` (161-174). PR validation and the nightly
    workflow read no secret at all.

- The document schema (P8-02 / DAT-02, DAT-04, DAT-09, ADR-014) is at
  `SCHEMA_VERSION` **5** in `js/core/storage.js`: v4 is the section contract
  (`inbox`/`trades`/`focus` are explicit sections and `meta.schemaMigrations` is
  the append-only ledger
  `{ key, from, to, at, backup, unknownTopLevelKeys, unknownRecordKeys }`) and
  v5 is ADR-016's annual-sharding bump (storage-growth bullet at the end of this
  file), which migrated no record: v4→v5 is a version bump only and a fixed
  point. `migrateV3ToV4`/`migrateV4ToV5` in `storage.js` are pure and a fixed
  point (a second run changes no byte), `upgradeData` chains v2→v3→v4→v5 one
  step at a time, an unknown top-level key is carried through verbatim with its
  name reported (values are never copied into the report), an unsupported RRULE
  part is re-emitted, and a damaged record is quarantined in `meta.invalid*`
  with its raw form. The first write after a migration goes out with
  `reason=migration` so the host creates the verified `pre-migration` backup
  before replacing the file; `hasPendingMigrationBackup`/
  `confirmMigrationBackup` drive that state and are idempotent. A document newer
  than `SCHEMA_VERSION` stays read-only and gets no ledger entry.
  Guarded by `tests-js/schema-migration.test.js`, `tests-js/fixtures/schema/`,
  `tests-js/storage-sharding.test.js` and the Core `DataFileStore`/
  `DataShapeValidator` tests; docs live in `docs/DATA_SCHEMA_FA.md`,
  `docs/MIGRATION_GUIDE_FA.md`, `docs/STORAGE_GROWTH_FA.md` and ADR-014/ADR-016.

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
- `VERSION.txt` is the only product-version authority (SHV-12):
  `npm run version:sync` derives `Web/js/core/version.generated.js` (re-exported
  as `APP_VERSION` by `storage.js` and used for the document, exports, profiles
  and the full-surface brand fallback in `index.html`), `Directory.Build.props`
  (WPF/Core `Version`/`AssemblyVersion`/`FileVersion`/`InformationalVersion`),
  `installer/version.nsh` (`APP_VERSION`/`APP_FILE_VERSION`, consumed by
  `ShavinCalendar.nsi`), `package.json`/`package-lock.json`, `docs/SBOM.json`
  and `docs/RELEASE_MANIFEST.json`; `scripts/product_version.py` is the reader
  for the packaging scripts and the Windows harness. `npm run version:check`
  and `tests-js/version-contract.test.js` fail on any drift, `build-windows.sh`
  syncs first, and `test-all.sh` validates. Keep `SCHEMA_VERSION` independent:
  a product version bump is not a data migration.
- Preserve `docs/history/` and `handoff/` verbatim.
- Data lives in `%LOCALAPPDATA%\ShavinCalendar`; max data 5 MB; atomic writes
  with `.bak` rotation and corrupt-primary quarantine.
- Size caps are canonical UTF-8 bytes and are mirrored in `AppPaths.cs` and
  `storage.js` (5 MB document, 20 MB raw JSON import, 5 MB `.ics`, 5.5 MB
  export); a Node test compares both declarations, so change them together.
- Never log event/note content; diagnostics are sanitized.
- Dock is a compact **edge island** (UI-08), not a square orb: `MainWindow.xaml.cs`
  owns the native capsule window (126×66 / 148×72 / 164×80 DIP for
  small/medium/large) and `style.css` owns the painted island
  (118×58 / 140×64 / 156×72 px), so the native window is 8 DIP larger in both
  directions and keeps a 4 DIP transparent frame for the shadow. The island is
  `--card` + `--island-sheen`/`--island-line`/`--island-shadow` per theme with a
  full pill radius, a `.dock-mark` Shavin coin drawn from `#icon-dock-mark`, and
  one accent `.dock-indicator` dot that grows on hover/focus; a user accent
  recolours the mark and indicator only, never the surface. Clock > day > month
  is the hierarchy (`--dock-clock` 15/17/19 px), the event badge rides the mark
  coin at the inline end (so it never covers the clock), and hover only warms
  the ring and deepens the shadow: the capsule never translates or scales, so
  its painted surface and the native hit-test rectangle stay fixed. The UI
  posts the `dockSize` bridge action after load and on change; the native
  region is a pill (`WindowSurface.Plan`, radius = window
  height) and the host clamps the capsule with `DockGeometry.PlaceDock` inside
  the work area, 12 DIP from the corner when no position is stored;
  `tests-js/dock-readability.test.js` keeps both declarations and the capsule
  contract in sync, so change them together. Docs live in
  `docs/EDGE_ISLAND_DOCK_FA.md` and `docs/DOCK_READABILITY_FA.md`.
- Appearance is one additive preference group (P7-01, ADR-011): `accent`
  (`#rrggbb`, or `''` for the theme's own accent; the legacy `#5b8cff` default
  also means "theme"), `fontFamily` (`auto|vazirmatn|segoe|tahoma`), `textSize`
  (`small|medium|large`), `density` (`comfortable|compact`), `popupSize`
  (`small|medium|large`) and `windowOpacity` (60–100 percent). `js/core/appearance.js`
  is pure and owns the validators, the theme accent/background tables, the
  contrast floor (`ACCENT_CONTRAST_MIN` 4.5 with a bounded adjustment and a theme
  fallback) and the CSS variable map; high contrast always owns its accent and a
  fully opaque window, and the stored choice returns with the theme. Every
  `font-size` in `style.css` reads an `--fs-*` token
  (`calc(<n>px * var(--font-scale))`) except the dock, which keeps its own
  `--dock-*` scale (DCK-01); density only scales list/card spacing. `MainWindow`
  owns `PopupWidth/HeightSmall|Medium|Large` (mirrored in `POPUP_SIZES`) and
  `ApplyWindowOpacity` clamps 0.6–1 while `AnimateIn` fades to the stored value,
  and an open modal holds the window at 1 until it closes. Each key has one
  settings control and its own reset (`data-reset-setting`).
  Guarded by `tests-js/appearance.test.js` and `tests-js/browser/appearance.mjs`;
  docs live in `docs/APPEARANCE_FA.md`.
- The shipped palettes are glass identities (GGLASS-01): dark "Night Glass"
  (`--bg` `#0c1424`, electric-blue accent `#5c9dff`) and light "Day Glass"
  (`--bg` `#eef3fb`, royal electric accent `#2050d8`), both painted on
  translucent `--glass`/`--card` surfaces with a stronger `--blur`; the accent
  washes (`--accent-soft`, `--today-a`/`--today-b`) keep the `#3b82f6`
  electric-blue hue family. High contrast keeps its black/yellow palette so no
  glass surface falls back to a themed colour. Obsidian, Midnight and Nordic
  own their graphite, navy and cool-ivory identities (Midnight's accent is
  `#6ea8ff`). `style.css` owns one token block per theme
  (`--accent-line`, `--accent-glow`, `--today-a`/`--today-b`, `--on-accent`,
  `--on-red`, `--card`, `--field`, `--scrim`, `--gold-line`, `--red-line`, …)
  and components read tokens only, so a theme is one block rather than a sweep
  of per-component overrides. `--card` is the layered surface used by panels,
  lists and metric cards, `--field` is every input/textarea, and the derived
  accent shades are part of `ACCENT_VARIABLES`, so a user accent also recolours
  borders, the today fill, the glow and the focus ring. Today is a filled,
  ringed cell and the selected day is a separate outline, so both read at once.
  `scripts/contrast-audit.mjs` (`npm run audit:contrast`) composites every
  translucent surface over its `--bg` and checks 444 text/control pairs (74 per
  theme, six themes) at 4.5:1, including the four `--outside*` day tokens on
  every effective surface (the dark family keeps a 5:1 floor) and the selected
  tab/theme-option text on its own fill;
  `node scripts/ui-screenshots.mjs --core-only`
  writes the 84 Dock, Popup, Full month and Settings identity reference shots
  in `docs/screenshots/ui-polish/theme-identities/`, separate from historical
  captures. Guarded by the existing appearance and a11y tests; docs live in
  `docs/APPEARANCE_FA.md`.
- Theme switching is one short, paint-only transition (UI polish): `app.js`
  adds `theme-switching` to `<html>`, forces one style flush so the browser has
  a "before" colour, swaps `<body data-theme>`, then removes the class after
  180 ms (+60 ms) so normal interactions and scrolling are never slowed. Only
  colour/background/border/fill/stroke properties are listed; no layout
  property animates. The stored `reducedMotion`, `prefers-reduced-motion` and
  high contrast (either side of the swap) skip the class entirely, and a rapid
  sequence replaces the pending timer instead of leaving a class behind. The
  popup, full view and dialog get an opacity + small translate entrance under
  200 ms; a hidden surface is `display:none`, the dock never animates on first
  paint, and exit stays immediate so an invisible layer never takes the next
  click. Guarded by `tests-js/theme-motion.test.js` and
  `tests-js/browser/theme-motion.mjs`.
- Settings controls compose from the live value (`state.prefs`) instead of the
  snapshot taken when the dialog opened, so two toggles in one session keep both
  changes (secondary calendars, holiday categories). The reference zone
  (`preferences.timeZoneId`) owns the dock/popup/full clocks, `todayISO` and
  every "today" default, and `refresh()` recomputes it so an immediate or
  previewed change moves "today" with the clock. `notificationsEnabled` gates
  only the OS toast; the in-app reminder card and the durable plan stay enabled.
  Guarded by `tests-js/settings-behavior.test.js` and
  `tests-js/browser/settings-behavior.mjs`.
- Profiles and presets (P7-02) are additive preference keys: `preferences.profiles`
  (saved looks, max 20) and `preferences.activeProfileId`, so the change is
  additive within schema v4 (no migration). `js/core/profiles.js` is pure,
  imports only `appearance.js` (never `storage.js`) and owns the allow-list
  (`theme`, `accent`, `fontFamily`, `textSize`, `density`, `popupSize`,
  `windowOpacity`, `dockSize`, `weekNumbers`): language, time zone,
  accessibility (`reducedMotion`), pointer/timing (`hover*`, `dockSnapDistance`)
  and every user-authored list stay out, so a profile can never carry a record
  or a machine setting. `switchProfile`/`applyProfile` return a new preferences
  object, the UI writes it through `updatePrefs` only, and an unknown or deleted
  id falls back to `preset-personal` with `fellBack: true` while the stored id is
  not rewritten; a damaged entry is dropped by `normalizeProfileList`. The
  `preset-` id range is reserved, imports are untrusted (format/version/size
  checked, only allow-listed keys applied, the rest reported as `ignored`) and
  always get a fresh local id, and a settings reset keeps the saved list.
  Guarded by `tests-js/profiles.test.js` and `tests-js/browser/profiles.mjs`;
  docs live in `docs/PROFILES_FA.md`.
- Settings preview and scoped reset (P7-03) are a temporary layer, not a second
  store: `js/core/preview.js` is pure and holds a `snapshot` plus a `draft` of
  the stored preferences, `get prefs()` returns the draft only while a session
  is open, `updatePrefs` then patches the draft and never calls `scheduleSave`,
  and `commitSettingsPreview` is the single persist point (it also defers the
  host-owned startup entry and hotkey registration to Apply).
  `cancelSettingsPreview` only drops the draft — the document was never touched,
  so Cancel returns the exact prior object; closing the dialog (×, Escape,
  outside click) cancels, while a re-render keeps the session. `Escape` cancels
  and `Enter` applies; `openModal` gives Escape to the topmost dialog only.
  `APPEARANCE_RESET_KEYS` in `appearance.js` is the confirmed scoped reset
  (`accent`, `fontFamily`, `textSize`, `density`, `dockSize`, `popupSize`,
  `windowOpacity`) and never reaches language, time zone, theme, week numbers,
  pointer timing or a user list; reset all keeps its own confirmation.
  Additive within schema v4 (no migration). Guarded by
  `tests-js/settings-preview.test.js` and
  `tests-js/browser/settings-preview.mjs`; docs live in
  `docs/SETTINGS_PREVIEW_FA.md`.
- The settings dialog is a sectioned surface, not one long column
  (SETTINGS-NAV-01): `SETTINGS_SECTIONS` and `SETTINGS_ROWS` in
  `js/ui/settings.js` are the one table — every one of the 51 rendered rows
  carries a stable id (`appearance.accent`, `storage.capacity`, …) and belongs
  to exactly one of the 13 sections (`general`, `calendar`, `dock`, `dockIdle`,
  `appearance`, `profiles`, `clocks`, `holidays`, `reminders`, `automation`,
  `storage`, `backup`, `about`), so the navigation, the search index and the
  painted panels cannot drift apart. The appearance preference group is split
  across `appearance` and `dock` for reading only: `APPEARANCE_RESET_KEYS` and
  reset-all keep their exact key lists. Each section is one `role="tabpanel"`
  (`#<id>Section`) and the list is one `role="tablist"` with a roving tabindex,
  Arrow/Home/End keys and `aria-selected`; the open dialog focuses the
  navigation — the active tab, or the collapsed select, because a hidden tab
  cannot take focus — so one Tab reaches the section's first control. Above
  720px the list is a side column (logical properties place it inline-start,
  so RTL puts it on the right), below that it collapses to `#settingsNavSelect`
  with no horizontal scroll. `#settingsSearch` filters live through the pure
  `js/core/settings-search.js` (`buildSettingsIndex`/`searchSettings`, reusing
  `normalizeSearchText` so Persian digits and ZWNJ match), Enter jumps to the
  first result's row, Escape clears only the field, and a section-name match
  reaches its rows. The dialog shell is fixed and `#settingsPanels` is the only
  scroll container, so moving between sections never commits or cancels the
  preview draft, Escape/× still cancel and Enter/Apply still persist once
  (P7-03 is untouched). `openSettings(state, sectionId)` is the public entry:
  the save-failure banner opens `storage` and the Trash page's
  `#trashStorageSettings` opens the same section. Guarded by
  `tests-js/settings-sections.test.js`, `tests-js/settings-search.test.js` and
  `tests-js/browser/settings-nav.mjs` (click and keyboard navigation, search
  reach, draft preservation, Escape writes nothing, Apply persists once, the
  400×650 collapse and the ≤3 Tab stops), with the existing settings suites
  unchanged; docs live in `docs/SETTINGS_PREVIEW_FA.md`.
- Settings labels are one visible name per control, not two: the `checkRow`
  helper in `settings.js` wraps the input in the only label and passes an
  optional short hint, and `formRow` skips its row label when the wrapper
  already carries text (a bare checkbox wrapper still gets the row label). The
  hint is linked through `aria-describedby`, every new hint exists in `fa` and
  `en`, and the control ids and live-value handlers are unchanged. Guarded by
  `tests-js/settings-cleanup.test.js` and
  `tests-js/browser/settings-labels.mjs`.
- Overlay exits work on the first click: `.modal-backdrop` is
  `pointer-events:none` and `.modal-card` restores `pointer-events:auto`, so
  the full "back to dock" and the popup close controls (`[data-overlay-exit]`)
  stay hittable while a dialog is open. `openModal` owns every outside press:
  a press on an exit control closes the dialog and lets that control's click
  run (one click leaves the surface), any other outside press closes the dialog
  and the following click is swallowed so a covered control never runs, and the
  one-click guard is installed before the dialog handler and cleared by the
  next press or key. A replaced dialog removes its old listeners. Escape and
  the dialog's × close only the dialog. Guarded by
  `tests-js/settings-cleanup.test.js` and
  `tests-js/browser/settings-close.mjs` (including repeated cycles).
- Accessibility and RTL/LTR (P7-04, A11Y-01, LOC-01) are a shared pattern,
  not per-screen patches: `js/core/a11y.js` is pure and owns the accname
  fallback order, WCAG thresholds and contrast maths; `formRow` in
  `js/ui/dom.js` gives every input/select/textarea a real `for` label and every
  composite block a `role="group"` + `aria-labelledby`; `openModal` names the
  dialog from its heading, moves focus into it, traps Tab and returns focus to
  the opener; the global key handler ignores keys while a dialog is open, so
  Escape only closes the top dialog. The five primary view tabs are one Tab
  stop with `role="tab"`/`aria-selected` and arrow/Home/End keys that respect
  RTL/LTR, and the twin button that opens the seven supporting pages is the
  second (ADR-019).
  `syncStaticLabels()` gives the static markup an English accessible name in
  English mode, and label separators follow the locale. Contrast tokens
  (`--faint`, `--gold`, `--red`, `--green`, `--on-green`, `--purple`,
  `--orange`, `--focus`) are checked in all three themes; weekend/holiday
  meaning is also carried by an underline and a `◆` mark, not colour alone.
  `prefers-reduced-motion` and the stored `reducedMotion` both cancel
  transitions, animations and hover transforms, and `forced-colors` keeps a
  system-colour focus ring. The dock clock is 15/17/19 px (small/medium/
  large), paints at full opacity on the island surface and keeps normal
  tracking, so its `--text` clears the 4.5:1 floor in every theme (dark 6.54:1,
  light 6.92:1, high contrast 14.73:1 measured as the worst of clock/day/month).
  The capsule is sized for the widest Persian 12-hour reading (`۱۱:۵۹ ب.ظ`)
  without a horizontal scale, because the afternoon suffix `ب.ظ` is wider than
  the morning `ق.ظ` and medium is the tightest size, and
  `tests-js/browser/dock-readability.mjs` measures that widest reading and the
  composited contrast at every size, in both locales and both numbering systems
  (`arabext`/`latn`), so the check does not depend on the hour it runs at. No
  schema change and no locale-driven data write. Guarded by
  `tests-js/a11y.test.js`, `tests-js/browser/accessibility.mjs` and the
  existing browser suite; docs live in `docs/ACCESSIBILITY_FA.md`. NVDA/
  Narrator and Windows high contrast are still NOT RUN.
- Dock idle dimming (SHV-11) is an independent visibility preference, not a
  second `windowOpacity`: `dockIdleDimEnabled` (default `false`),
  `dockIdleDelayMs` (3000–120000, default 15000) and `dockIdleOpacity` (30–95,
  default 55) are additive keys inside schema v5 (no migration), normalised per
  key in `storage.js`/`appearance.js` and mirrored in
  `src/ShavinCalendar.Core/DockIdleDimming.cs` (`MinDelayMs`…`OpacityFloor`),
  which `tests-js/dock-idle-dim.test.js` compares, so change them together. The
  effective opacity is `windowOpacity × dockIdleOpacity` with the readable floor
  `OpacityFloor` 0.35; the stored `windowOpacity` is only read, never rewritten,
  and the native box, region and hit-test never change, so a dimmed dock is
  still clickable. `DockIdleSession` is the pure state machine
  (`Idle → Waiting → Dimmed`, a fresh token per `Arm()`, `Reset()` reports
  whether an opacity restore is needed) and `DockIdleDimming.CanDim` is the gate
  (enabled, dock mode, pointer away, no overlay/dialog, not active, not high
  contrast, not dragging, not dormant); the host supplies the facts, one
  `DispatcherTimer` (never a fast poll, one `SafetyPollMs` sample once dimmed)
  and a real `GetCursorPos` check, because the page's `pointerleave` can be lost
  across the native/WebView boundary and an unreadable sample counts as "over
  the dock". Any pointer arrival, activation, click, mode change, overlay,
  theme/DPI/display change and resume restores full opacity immediately; the
  180 ms fade is skipped by `reducedMotion`/`AnimationsReduced`, high contrast
  and forced colours keep the dock fully opaque, the timer is disposed in
  `Closed`, and a stale token can never dim. The settings row is one
  `checkRow` switch plus delay/opacity selects and a live `#dockIdlePreview`
  miniature (`dockIdlePreviewOpacity`, same floor, `pointer-events:none`), all
  three keys are in `APPEARANCE_RESET_KEYS` and none is in
  `PROFILE_PREFERENCE_RULES`. Guarded by `tests-js/dock-idle-dim.test.js`,
  `tests-js/browser/dock-idle-dim.mjs` and the Core `DockIdleDimmingTests`; docs
  live in `docs/DOCK_IDLE_DIMMING_FA.md` and `docs/APPEARANCE_FA.md`. Real
  WPF/WebView2 dimming is NOT RUN on Windows.
- Dock hover-open is a pure state machine (`ui/dock-hover.js`) gated to dock
  mode, no open modal, and `hoverOpenEnabled`; `hoverOpenDelayMs` is 100–2000 ms
  (default 300). Hover posts `mode` with `activate:false` so the popup never
  takes focus; a click stays immediate and `SetMode` calls `Activate()` only
  when asked. Guarded by `tests-js/dock-hover.test.js` and
  `tests-js/browser/dock-hover.mjs`.
- The dock hint is painted by the page, never by a native `title` balloon
  (SHV-08): a Chromium `title` is an OS-level balloon pinned to the position it
  opened at, so it could stay detached when the host moved or resized the one
  native window. `#dockBtn` keeps its `aria-label`, role and keyboard
  activation but no `title`, and `js/core/dock-tooltip.js` is pure:
  `placeDockTooltip` prefers below, flips above when the bottom would clip and
  clamps inside the visible viewport (a narrower viewport shrinks the bubble
  instead of overflowing), reporting `placement: 'inside'` when the viewport is
  the dock capsule itself; `createDockTooltipLifecycle` is
  `hidden → pending → visible` with a per-enter session id, so a timer that
  survives a mode change, resize, drag or leave can never reopen it;
  `dockTooltipGate` allows the hint only in dock mode without a modal, surface
  switch or drag, offers the hover hint only while `hoverOpenEnabled` is off
  (hover-open is the stronger affordance on the same control) and lets keyboard
  focus show it immediately. `app.js` hides it on `pointerleave`, `blur`,
  `Escape`, any mode change away from dock, every window resize and every
  `window-state` message, and `style.css` paints it from theme tokens with
  `pointer-events:none`, a `forced-colors` `Canvas`/`CanvasText` rule and no
  animation. The calendar surface (day cells, event chips, all-day cells, timed
  blocks, column heads, mini-days and the capacity meter) carries no `title` at
  all: its information lives in the accessible name, so a moving native window
  cannot leave a balloon behind (P2-5). `title` attributes elsewhere are out of
  scope and untouched. Guarded by `tests-js/dock-tooltip.test.js`,
  `tests-js/browser/dock-tooltip.mjs` (which fails with the native-title
  implementation) and `tests-js/calendar-geometry.test.js`; docs live in
  `docs/DOCK_TOOLTIP_FA.md`. Real WPF/WebView2 rendering stays NOT RUN.
- Dock drag is the UI gesture in `ui/dock-drag.js`: a primary press on the island
  takes pointer capture and stays a click until it travels 5 px, then posts one
  `drag` with a `dragId`; the click window and the hover block are set at drag
  start (a native move can swallow the `pointerup`) and refreshed when the
  gesture ends, hover stays blocked until a fresh approach, and a boundary
  event or a move with no button pressed ends a gesture whose `pointerup` never
  arrived. Window-level `pointermove`/`pointerup`/`pointercancel` listeners keep
  the gesture alive if capture is lost, `lostpointercapture` only cancels a
  gesture that is really dragging (a tap still clicks), and `pointerleave`
  clears the hover block after the gesture. The host no longer calls
  `DragMove()`: a press that starts in WebView2 can leave WPF's drag state
  stale, so `RunDragLoop` follows the global cursor on a `DispatcherFrame`
  (`GetCursorPos` + `DockDragFollow.Follow` + `SetWindowPos`, device pixels,
  Escape cancels) and then reports `dockDragEnded(dragId, accepted)` so the UI
  releases a tracker whose `pointerup` was swallowed; a stale reply is ignored.
  `DockSnap.cs` snaps only after the move, with an 8 DIP work-area margin; a
  refused move (the button was already up) is logged as `0000` and skips snap
  and save, an in-progress move neither persists an intermediate position nor
  gets re-placed by a display change or a `Deactivated`, and the window region
  is re-applied from a real layout pass for every mode (a dock→popup switch
  used to keep the dock's region). `GetDockMonitor` measures overlap with each
  candidate monitor's scale, not the window's stale scale during a DPI change.
  The persisted `dockSnapDistance` preference is 0–64 px (default 24, `0`
  disables snapping) and is sent with the `dockSnap` action. `DockPosition`
  validates the registry coordinates (finite numbers, invariant text) and a DPI
  change re-clamps them. The browser build has no host, so `ui/panel-drag.js`
  (pure) moves the dock box itself with the same policy: free move, snap at
  drop, drag-away-to-undock, nearest/largest-overlap monitor and a resize
  clamp. Guarded by `tests-js/dock-drag.test.js`, `tests-js/panel-drag.test.js`,
  `tests-js/browser/dock-drag.mjs`, `tests-js/browser/panel-drag.mjs` and the
  Core `DockDragFollowTests`/`DockSnapTests`; real WPF/WebView2 movement is
  still NOT RUN on Windows.
- Native drag refusal and maximize transitions are decided before the window is
  touched and are logged once (SHV-15): `WindowDragPolicy.Plan(WindowDragFacts)`
  in `src/ShavinCalendar.Core/WindowInteraction.cs` is the single decider with a
  fixed refusal order (`fullscreen` → `already-dragging` →
  `cursor-unavailable` → `button-released` → `window-unavailable`) and the
  accepted plan carries `RestoreFromMaximized`, so `TryNativeDrag` reports a
  refusal and returns before any `WindowState` assignment — the old code
  restored a maximized window and only then discovered the gesture was over,
  which logs `Code=0000` **and** a `maximized → normal → maximized` pair for a
  window that never moved. `WindowDiagnostics` builds one bounded line
  (`MaxLineLength` 240, non-finite geometry as `nan`, no document reference) for
  refusal/completion/cancellation and for every transition
  (`Source=native|host; From=…; To=…; Minimized=…; Repeats=n; Mode=…;
  Presentation=…; Box=…`), recorded in `OnWindowStateChanged` **before** the
  host-owned `_settingWindowState` guard so a host transition and one Windows
  performed are separated. `WindowTransitionTracker` counts alternating
  Normal/Maximized pairs in a 2000 ms window and warns once from 4 transitions
  (`Window state is repeating.`); `WindowEventCounter` does the same for refusal
  bursts (5 in 10 s). `scripts/window-log-check.mjs` applies the same rules to a
  real log (`oscillation`, `presentation-changed-on-refused-drag`) and
  `scripts/windows/Invoke-WindowScenarios.ps1` is the Windows harness for the
  reproduction matrix (native maximize/restore, minimize/restore, fast island
  press, island drag, plus assisted Full caption drag, maximized header press,
  `Win+Up`/`Win+Down`, `Alt+Space`, display/DPI change and multi-monitor mixed
  DPI). The reported user-machine sequence is **NOT REPRODUCED** here; the
  ordering defect was found by reading the code and is fixed without touching
  placement, Snap, dock geometry, the edge-island UI or the restore semantics.
  Guarded by the Core `WindowInteractionTests`, `tests-js/window-diagnostics.test.js`,
  `tests-js/fixtures/window-log/`, the updated
  `tests-js/window-shell.test.js`/`tests-js/dock-drag.test.js` and section ۳-د-۱
  of `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` (runtime `NOT RUN`); docs live in
  `docs/evidence/shv-15-native-drag-reproduction.md`,
  `docs/DOCK_DRAG_FA.md` and `docs/WINDOW_EXPERIENCE_FA.md`.
- Dock→Popup dismiss is a second pure machine (`ui/popup-dismiss.js`): a
  hover-opened popup arms a crossing budget of
  `max(hoverCloseDelayMs, DOCK_HOVER_CROSSING_MIN_MS)` as the fallback, and the
  Windows host then supersedes it by sampling the real cursor. The dock and the
  popup are two boxes of one native window, so the desktop gap between them
  delivers no page event; while a popup opened by `dock → popup` with
  `activate:false, source:'hover'` is open, `MainWindow` polls `GetCursorPos`
  every 100 ms, classifies it with the pure `HoverCrossing.Classify` in Core
  against the real dock and popup rectangles (`dock`/`crossing`/`popup`/
  `outside`), and posts `window.ShavinHost.hoverPointerRegion(region, seq)`;
  the UI cancels on `dock`/`crossing`/`popup` and arms the user's
  `hoverCloseDelayMs` (200–3000 ms, default 800) only on `outside`, while an
  older `seq` is ignored so a sample queued before a close cannot arm the next
  session. Entering the panel (`pointerenter`, `pointermove` or `pointerdown`,
  since the window can move under a stationary pointer) also cancels it, and
  `pointerleave` never arms a second deadline while the host is tracking. A
  `temp` pin (this session) or persisted `popupPinSticky` pin suspends the
  close. An open modal, a native file dialog, the platform context menu or a
  focused text field also suspend the close and the host keeps the last region
  instead of sampling; Escape blurs a text field before it dismisses,
  outside-click is host `Deactivated` (skipped while pinned, reported through
  `uiState.popupPinned`), and a hover close requires a fresh island approach
  before hover can reopen (R-08). Tracking stops on any non-popup mode, a
  native drag, minimize and window close, and the browser build (no host) keeps
  the layout budget. Guarded by `tests-js/popup-dismiss.test.js`,
  `tests-js/browser/popup-dismiss.mjs`, `tests-js/browser/host-bridge.mjs` and
  the Core `HoverCrossingTests`; docs live in `docs/DOCK_POPUP_DISMISS_FA.md`.
  Real WPF/WebView2 pointer behaviour is still NOT RUN on Windows.
- Event edits must only rewrite what the editor shows: build the payload with
  `buildEventEditPayload` from `model.js` so duration, every reminder, RRULE
  details (`byMonth`/`byMonthDay`/`wkst`/`unsupported` raw parts), `exdates`,
  `rdates` and `overrides` come from the stored event. An event whose end is not
  after its start is refused instead of stored as a silent zero-minute value:
  `eventEndBeforeStart` (pure, in `model.js`) compares dates for an all-day
  value and the wall time on the same date for a timed one, so an overnight
  `23:00 → 01:00` is still valid, `validateEvent` reports
  `event-end-before-start`, and the editor refuses the save with the localized
  `eventEndBeforeStart` message before it closes. `normalizeEvent` still clamps
  such a legacy record to `0` so an older file loads and is never blocked by
  `upgradeData`; only the save path reports it. No schema change and no document
  content in any log. Guarded by `tests-js/event-edit.test.js` and
  `tests-js/browser/edit-preservation.mjs`.
- Exit paths flush pending debounced saves: the host posts
  `prepareForShutdown`, the UI runs one idempotent `flushForShutdown` (note
  debounce replayed, document debounce cancelled, save only when dirty) and
  answers `shutdownComplete`. The host waits 8 s (5 s inside a `DispatcherFrame`
  for Windows `SessionEnding`) and prompts or logs on failure. Window close still
  only returns to the dock. Guarded by `tests-js/shutdown-flush.test.js` and
  `tests-js/browser/shutdown-flush.mjs`.
- Storage capacity visibility and the emergency journal (SHV-03) are one
  storage-safety layer, not a new document shape: `MAX_CANONICAL_BYTES` stays
  5 MB and `schemaVersion` stays 5 (no migration). `js/core/storage-health.js` is
  pure and owns the 70/85/95 % thresholds, the `X MB / 5 MB (%)` reading, the
  save-failure episode reducer (`nextSaveFailure`, one announcement per episode),
  the emergency envelope (`format`/`version`/`schemaVersion`/`createdAt`/`data`)
  and the recovery decision (`valid` **and** newer than the primary). The meter
  reuses `measureDocumentBytes` on a 900 ms debounce and after a successful
  save, never per keystroke; it is shown in Settings (`#storageCapacity`) and as
  a compact line beside the save state in the popup and full surfaces, and the
  85/95 % states carry their action in the text, `title` and `aria-label`.
  `persist()` treats a `ok: false` answer, a rejected promise and a local
  serialization failure as failures: `_dirty` stays set and one persistent
  body-level banner (`#storageFailureBanner`, roomy surfaces only) offers an
  export of the unsaved in-memory document (bounded by the emergency cap and
  posted with `unsaved: true`), a verified backup of the last saved file (never
  labelled as containing unsaved changes) and the Storage settings. The
  emergency journal is the separate `saveEmergency`/`emergencyState`/
  `recoverEmergency`/`discardEmergency` bridge contract, stored beside the
  primary at `AppPaths.EmergencyPath` through `EmergencyDocumentStore` (never
  through `DataFileStore`, so `.bak`, timestamped and migration backups are
  untouched): structural validation, a `.tmp` write, a SHA-256 read-back and an
  atomic move; a corrupt journal is quarantined to `*.invalid-<timestamp>`
  before a new write. Its bound is the documented `EMERGENCY_MAX_BYTES`
  (20 MB, mirrored in `AppPaths.MaxEmergencyBytes` and asserted by
  `tests-js/size-limits.test.js`) because reusing the 5 MB save cap would reject
  the exact over-cap document this path rescues; `BridgeMessageValidator`'s
  message cap is derived from it. One journal write per failure episode and one
  on a failed final shutdown flush, with codes and byte counts only in the log.
  At startup a valid journal newer than the primary offers Recover/Discard; a
  recovery creates and verifies a `pre-recovery` safety backup first, saves the
  recovered document through the one normal path and deletes the journal only
  after that save succeeds. Guarded by `tests-js/storage-health.test.js`,
  `tests-js/browser/storage-safety.mjs`, the Core `EmergencyDocumentStoreTests`
  and the updated `tests-js/shutdown-flush.test.js`; docs live in
  `docs/DATA_AND_BACKUP_FA.md`. Windows runtime behaviour (real disk-full,
  read-only data folder, restart recovery) is still NOT RUN.
- Companion clocks and trading sessions are additive preference keys
  (`companionZones`, `tradingSessions`), not a schema change: `normalizePreferences`
  validates each entry, canonicalises Windows zone ids to IANA through
  `resolveTimeZoneId`, caps the lists (8 zones / 12 sessions) and keeps empty
  lists as a valid user choice. The day dashboard recomputes wall clocks and
  session state from `Intl` on every render; no offset is stored, and an
  overnight session resolves its end on the next local date. Guarded by
  `tests-js/companion-clocks.test.js`, `tests-js/companion-preferences.test.js`
  and `tests-js/browser/companion-clocks.mjs`.
- A trading session is a schedule, not market data (P6-01 / CAL-07, TRD-01): the
  existing `tradingSessions` entry gains an optional `exceptions` list of
  non-trading ISO dates (capped at `SESSION_EXCEPTIONS_MAX` 60, validated and
  deduplicated, omitted when empty so older sessions keep their exact shape),
  and an exception closes the window that *starts* on that local date, including
  its after-midnight part. `js/core/trading-sessions.js` is pure and projects
  each enabled session from its own IANA zone onto the reference-zone day
  (`projectSessionBands`), clipping at midnight into `continuesBefore`/
  `continuesAfter` bands; `buildDayTimeline` accepts the optional `sessions`
  input and returns `sessionBands`, while `views.js` draws them as a
  non-interactive overlay under the events plus one "sessions today" chip per
  session. DST keeps the wall clock, so a 09:30–16:00 window keeps its 390 real
  minutes and an overnight window is 7/9 hours on a transition night. No price,
  signal or recommendation field exists anywhere (ADR-010), and the page never
  writes. Guarded by `tests-js/trading-sessions.test.js`,
  `tests-js/companion-preferences.test.js` and
  `tests-js/browser/trading-sessions.mjs`; docs live in
  `docs/TRADING_SESSIONS_FA.md`.
- Reversible deletion (SHV-04) is a state change, not a removal: an event, task
  or trade plan keeps its record with an optional `deletedAt` ISO marker
  (absent = active), so schema v4 is unchanged, no migration runs, and a
  document written before it loads with every record active. `js/core/record-lifecycle.js`
  is pure and owns `UNDO_WINDOW_MS` (15 s), `normalizeDeletedAt`,
  `isRecordDeleted`, `activeRecords`, `markRecordDeleted` (idempotent copy) and
  `restoreRecord`; `model.js` re-exports them and `isTaskOpen` returns false for
  a deleted task, so review, Now & Next and reminders inherit the rule.
  `expandOccurrences` returns no occurrence for a deleted event, search never
  indexes one, and reports, trade report, activity, footer counts and the
  dependency graph filter through the same predicate (a trashed dependency is
  reported as `trashed`, never `missing`, and `detachTaskDependencies` is not
  called). The Inbox keeps its own `state: 'deleted'` machine and only gains the
  shared Undo toast; a conversion revert soft-deletes instead of splicing. Each
  delete route shows one accessible Undo button
  (`showToast(message, kind, { label, onSelect, timeout })`) for 15 s: a plain
  notice waits in the existing bounded queue instead of replacing it, a queued
  action is never evicted, and an action whose window closed while queued is
  dropped. No attachment is removed and the full-document export and backups
  keep soft-deleted records. Trash management is SHV-05. Guarded by
  `tests-js/soft-delete.test.js`, `tests-js/browser/soft-delete.mjs`, the
  updated `tests-js/inbox-convert.test.js`/`tests-js/overlay-fit.test.js` and
  the Core `DataFileStoreTests` round trip; docs live in `docs/SOFT_DELETE.md`.
  Windows runtime behaviour is NOT RUN.
- Trash management (SHV-05) is a derived view, not a store: `js/core/trash.js` is
  pure and owns `buildTrashModel`, `planTrashRestore`, `planTrashPurge`,
  `planTrashRetention`, `attachmentReferences`/`referenceIntegrity`,
  `TRASH_RETENTION_DAYS` (30) and the kind label keys. The view is the
  `#trashSection` at the top of the History page (not a new tab, not a Settings
  page), and Settings shows the same count/bytes beside the storage meter with
  the retention switch. `schemaVersion` stays 5 and no migration runs; the only
  new key is the additive `preferences.trashRetentionEnabled` (default `true`,
  normalised per key). A restore drops only the deletion marker and keeps the
  stored id, the recurrence rule with `overrides`/`exdates`/`rdates`, task
  `dependsOn`/`waitingReason`/`dueHistory`, trade `links`/`postTrade`, the Inbox
  `convertedTo` trace (a converted capture returns as `converted`, never a second
  draft) and every attachment reference; `restoreInboxItem` in `inbox.js` is the
  Inbox path. A purge removes only a trashed record, and it frees a stored file
  only when every reference in the document is gone: `attachmentReferences`
  counts active and trashed references per `att_` id, an unknown top-level key,
  a damaged section/record or an unresolvable attachment id makes the scan
  incomplete and then **no file is deleted** (the file is reported as an orphan
  candidate). The document is written first and only a successful save asks the
  host for `purgeAttachments`; the host re-reads the persisted document, scans
  every string for the id and keeps anything still referenced (all of it when the
  document cannot be read), and `AttachmentStore.PurgeUnreferenced` validates the
  id, skips a staging `*.tmp` and reports a refused delete instead of dropping
  it. One item needs one confirmation, emptying the Trash needs two, and
  cancelling either writes nothing. The 30-day cleanup runs once at startup
  (`runTrashRetention`), is idempotent, takes `now` as a parameter so tests move
  the clock, writes through the normal validated save and logs counts only.
  Export/import and backups keep deleted records by default (there is no
  "exclude Trash" switch). Guarded by `tests-js/trash.test.js`,
  `tests-js/browser/trash.mjs`, the Core `AttachmentPurgeTests` and
  `tests-js/bridge-contract.test.js`; docs live in `docs/TRASH.md` and
  `docs/TRASH_FA.md`. Real Windows file deletion, a read-only data folder and a
  restart mid-cleanup are still NOT RUN.

- Damaged settings never block startup: `normalizePreferences` in `storage.js`
  validates and defaults every preference key on its own, unknown keys are kept,
  and a broken `preferences` block is not a document error (neither
  `DataShapeValidator` nor the bridge payload gate rejects it). Only key names
  are reported in `meta.preferenceIssues`. A document whose `schemaVersion` is
  newer than `SCHEMA_VERSION` opens read-only (`meta.readOnlyReason`) and is
  never written back. Guarded by `tests-js/preferences-recovery.test.js`,
  `tests-js/browser/preferences-recovery.mjs` and the Core tests.
- The quick menu is the context surface of both calendar surfaces
  (`ui/quick-menu.js`): the popup and the full month grid share one `renderMonth`
  handler, so a right-click on a day calls `state.openQuickMenu(event, iso)` in
  either surface and only an unavailable menu (the dock, or a missing
  `#quickMenu`) falls back to the direct "add event" shortcut. `Shift+F10`/the
  Menu key opens the same menu for the selected day. `quickMenuItems` lists only
  destinations that exist: the event and task editors, search and settings on
  both surfaces, plus the popup pin toggle and close in the popup only
  (`surface: 'full'` returns four entries). The menu is a `body` child with a
  clamped fixed box (`z-index` 60, above the full surface chrome) because
  `.popup` clips its overflow, it keeps `_contextMenuOpen` set while open, and
  `Escape`/`Tab` return focus to the selected day of the surface that owns the
  menu through `quickMenuFocusSelector()` (`.month-view .day.selected` in full,
  `#popupGrid .day.selected` in the popup); the element that had focus when the
  menu opened is only the fallback, because a replaced popup cell stays
  connected while another surface is shown. A press outside closes it without
  moving focus. The popup chrome keeps the platform menu, and the
  full-surface double-click still opens the event editor directly. Guarded by
  `tests-js/quick-menu.test.js` and `tests-js/browser/quick-menu.mjs`; real
  WPF/WebView2 pointer behaviour is NOT RUN.
- The wheel pages the mini-calendar one month per gesture (40 px threshold,
  150 ms cooldown in `createWheelMonthStepper`) and only when the event target is
  inside `#popupGrid`; text fields, `[data-wheel-scroll]` areas and `Ctrl`+wheel
  keep their native behaviour, so a new scrollable popup block needs the
  attribute. `navigateMonth` always steps one month whatever the full-surface
  view mode is.
- Dock/popup placement is canonical in device pixels: `Screen.WorkingArea` and
  `GetWindowRect` are device pixels, `MainWindow` keeps `_dockLeftPx`/`_dockTopPx`
  and derives DIPs with the destination monitor's scale (`MonitorMap`, which
  uses `GetDpiForMonitor` only when the process is per-monitor DPI aware).
  `DockGeometry` in Core owns monitor selection (largest overlap, else nearest),
  the clamp and the dock/popup/full boxes, all inside the work area of the
  monitor that owns the dock. The position is persisted as one atomic
  `DockPosition` registry value (`px1|<left>|<top>`); the legacy `DockLeft`/
  `DockTop` DIP pair is read for migration and never written again. A
  user-dragged popup keeps its own atomic `PopupPosition` value in the same
  canonical form: `DockGeometry.ResolvePopup` restores it inside the monitor
  that owns the saved box (nearest when that display is gone) and falls back to
  the dock-relative `PlacePopup` when the value is absent or invalid. Every
  popup open, including the hover preview, uses the saved box; the hover
  transition itself (`activate:false`, `source` and pointer tracking) is
  unchanged. Display changes, taskbar moves (`SystemParameters.WorkArea`) and
  resume all funnel through one re-clamp. Guarded by the Core
  `DockGeometryTests`/`PopupPositionTests`,
  `tests-js/dock-drag.test.js` and `tests-js/popup-position.test.js`; docs live
  in `docs/DOCK_MULTI_MONITOR_FA.md`.
- The "Now & Next" page (`viewMode = 'nownext'`, tab `data-view="nownext"`,
  popup ⏱ `#popupNowNext`) is read-only: `selectNowNext` in
  `js/core/now-next.js` takes occurrences, tasks, `now` and the reference zone
  and returns `currentEvents`, `nextEvent`, `nextTask` plus a reason code per
  item. Policy: a running event is `start <= now < end` (overnight events stay
  current after midnight in their own TZID), all-day values use date-only days
  in the reference zone, cancelled events and `done` tasks never appear, and
  only dated open tasks are candidates (overdue first, then priority, then
  deadline; a date-only task is due at 23:59 local). Items open the existing
  editors and nothing in the page writes. Guarded by `tests-js/now-next.test.js`
  and `tests-js/browser/now-next.mjs`; docs live in `docs/NOW_NEXT_FA.md`.
- The day view is a 24-hour timeline (`js/core/day-timeline.js`,
  `viewMode = 'day'`): `buildDayTimeline` returns the overlap columns
  (`layoutColumns`), the free gaps (`freeGaps`, the exact complement of the
  timed events, no invented buffer), the timed-task markers and the hour marks.
  A concurrent event keeps its own column, all-day values stay in their own row
  above the axis, and a timed task is a marker with `durationKnown: false`
  ("duration unknown") that never shrinks a gap because the model stores no
  task duration. Positions are minutes from the day's start instant in the
  reference zone, so `dayMinutes` is 1380/1500 on a DST day and `hourMarks`
  reports the missing (`exists: false`) or repeated (`ambiguous: true`) hour.
  `PX_PER_HOUR` mirrors `--hour-h` in `style.css`, so change them together.
  Guarded by `tests-js/day-timeline.test.js` and
  `tests-js/browser/day-timeline.mjs`; docs live in `docs/DAY_TIMELINE_FA.md`.
- Timed blocks are drawn from their real duration and floored only in height
  (P2-3): `eventBox(startMinute, endMinute)` returns the real `top` and a
  `height` raised to `MIN_EVENT_HEIGHT_PX` (14) only when the value is shorter
  than the floor, and `layoutTimedBlocks(intervals)` lays the columns out from
  those painted spans while `concurrent` still counts a real time overlap, so
  two adjacent 15-minute values sit side by side (10:00 and 10:15 in the week
  view used to cover each other by 11 px) and neither is labelled
  `overlapping` unless the times really overlap. `MIN_EVENT_HEIGHT_MINUTES`
  carries the same floor on a minutes axis for `buildDayTimeline`, which
  reports `paintedEndMinute` beside the untouched `startMinute`/`endMinute`
  (the free gaps stay the exact complement of the real intervals), and
  `occurrenceDuration` in `app.js` returns the real length instead of rounding
  to 30 minutes. The floor is a click target, never a duration: the record, the
  capacity metric and every label keep the stored minutes, so a 15-minute value
  reserves 15 minutes of `buildDayCapacity` (`reservedMinutes`).
- A day or week timeline opens on the clock and stays where the reader put it
  (P2-1): `timelineScrollTop(minuteOfDay)` is
  `max(0, minute/60 × PX_PER_HOUR − TIMELINE_SCROLL_LEAD_PX(80))`,
  `setView` calls `scrollTimelineToNow()` only on a real view change and only
  when `selectedISO` is today and the timeline is visible, so a refresh, a
  resize, a save and a selection never move it, and `paintActiveSurface()`
  captures and restores the timeline scroll across a repaint because a
  re-render would otherwise jump back to midnight. The browser clamps the
  offset at the end of the day, so a late hour shows the clock instead of
  scrolling past it.
- A multi-day value reads as one event in the month grid (P2-2): `eventChip`
  takes the cell's own `iso` and `occurrenceSpan` gives it
  `continues-before`/`continues-after`, the chip opens the inline edge that
  continues (`border-start-*-radius:0` plus a dashed edge) and paints the title
  once, on the starting chip, while every chip's accessible name carries the
  full title plus `continuesFromPreviousDay`/`continuesToNextDay`. A continuous
  `grid-column: span n` bar was rejected without implementing it: the grid is
  one button per day, so a spanning bar needs a second positioned layer over
  the cells, which the 42-cell layout, the RTL mirroring, the roving selection
  and the pointer targets all key on — a layout risk the audit explicitly
  allows to be avoided. Guarded, with the popup density below, by
  `tests-js/calendar-geometry.test.js` and
  `tests-js/browser/calendar-surface.mjs` (a three-day value paints one title
  and two open edges). Real WPF/WebView2 rendering is NOT RUN.
- The compact popup cell keeps one number and one secondary date (P2-6): the
  renderer paints no event dot when it already paints an event chip, and the
  compact popup grid paints no chip at all (`renderMonth(state,
  { compact: true })`), so there the dot stays the only event cue; the popup
  hides the 8px `.day-mark` glyph and states a holiday with a dotted underline
  on the number plus the day's accessible name, and the secondary Gregorian
  number is `--fs-10` in both grids (the popup used 9px), so no visible text in
  a compact cell is under 10px and a cell carries at most three encodings. The
  cell size, the 42-cell grid and the day/week headers are unchanged.
- The day capacity metric (P3-05 / CAL-09, BUF-01) is the pure
  `buildDayCapacity` in `js/core/day-capacity.js` and the read-only panel
  `js/ui/capacity.js` above the day timeline: `available = base window − break`
  and `capacity = available − union of timed events inside the window − task
  estimates − buffer per commitment`. All-day values consume no clock time, an
  overlap is counted once, an unknown task estimate is never treated as zero
  (`estimated`, `unknownTaskCount`), and a negative result stays negative and is
  reported as overbooked instead of being clamped. The base is the additive
  `preferences.capacityParams` (`windowStart`/`windowEnd`/`breakMinutes`/
  `bufferMinutes`, default 08:00–18:00, 0, 0), normalised per key with no schema
  change. Guarded by `tests-js/day-capacity.test.js` and
  `tests-js/browser/day-capacity.mjs`; docs live in `docs/DAY_CAPACITY_FA.md`.
- The task lifecycle is additive within schema v4 (no migration, ADR-006):
  `status` (`todo`/`in_progress`/`done`/`cancelled`) with the explicit
  `TASK_STATUS_TRANSITIONS` table in `model.js`, `estimateMinutes`, `nextAction`
  and `links` (`event`/`note` references, never copies) live on the existing
  task, while `done` is only a derived mirror of `status === 'done'` for older
  readers and `completedAt` exists only for `done`. `normalizeTask` derives the
  status from a legacy `done` on load (idempotent, no schema bump and no forced
  migration); `validateData` refuses a stored task whose status, `done` and
  `completedAt` disagree. The day list and the editor offer only
  `allowedTaskTransitions`, the status/priority filters are session view state
  (never a preference), and a cancelled task is not open work for now-next, the
  day timeline or reminders. Guarded by `tests-js/task-lifecycle.test.js`,
  `tests-js/browser/task-lifecycle.mjs` and the Core validator/store tests; docs
  live in `docs/TASK_LIFECYCLE_FA.md`.
- Task dependencies, waiting and the postpone counter are additive within
  schema v4 (no migration): `dependsOn` (task id references, max 12, never
  self), `waitingReason` (≤300 chars) and `dueHistory` (`{from,to,at}`, max 50,
  the real due-date moves) live on the existing task with no schema bump.
  `js/core/task-graph.js` owns the
  derived queries: `wouldCreateTaskDependencyCycle` refuses a cycle before the
  write, `findTaskDependencyCycles`/`validateTaskDependencyGraph` report a stored
  cycle, a dangling reference or a self edge (warnings in `validateData`, never a
  blocked startup), `taskWorkState` derives `blocked` (an open dependency) or
  `waiting` (the user's reason) and nothing stores that state, and since SHV-04
  a soft-deleted task keeps its edges: `taskWorkState` reports the target in
  `trashed` (not `missing`, not blocking) and `detachTaskDependencies` is a
  separate explicit repair, not part of `deleteTask`. `taskPostponeStats` counts
  only recorded moves where `to > from` (a first date or an earlier date is not a
  postpone; the count is never stored), and no path reschedules a task
  automatically. Guarded by `tests-js/task-graph.test.js` and
  `tests-js/browser/task-graph.mjs`; docs live in `docs/TASK_DEPENDENCIES_FA.md`.
- The inbox (`viewMode = 'inbox'`, tab `data-view="inbox"`) keeps raw captures
  in the shared document as an additive, optional `inbox` array: additive
  within schema v4 (no migration), and a document without the key loads with
  `[]`. Each item keeps a stable `inbox_<uuid>` id, `rawText`
  (1–2000 chars, never rewritten), `suggestedKind`, `kind` (`null` until the
  user confirms it, ADR-007), `state` (`draft → open → converted|deleted`),
  `createdAt`/`updatedAt`, `convertedTo` (a reference to the created record,
  never a copy, ADR-002) and `deletedAt` for the soft delete. Transitions live
  in `js/core/inbox.js`, a terminal item refuses further edits, damaged or
  surplus entries are quarantined in `meta.invalidInboxItems` (300-item cap)
  instead of blocking startup, and the composer buffer is the validated
  `preferences.inboxDraftText`. Guarded by `tests-js/inbox.test.js`,
  `tests-js/browser/inbox.mjs`, `tests-js/fixtures/inbox/` and the Core
  `DataShapeValidator` tests; docs live in `docs/INBOX_FA.md`.
- Inbox conversion (P4-05 / CAP-05) lives in the pure
  `js/core/inbox-convert.js`: `applyInboxConversion` builds the whole plan
  first, so a refused conversion writes nothing (atomicity), and the target id
  is derived from the source id (`evt_inbox_<uuid>` / `task_inbox_<uuid>`, the
  Jalali day key for a note), so a converted item can never produce a second
  record. An event or task still goes through the P4-04 confirmation dialog
  (`openCaptureReview` with `convert: true`, which hides the "to inbox"
  choice), a note is appended to that day's note as its own paragraph, the
  conversion confirms `kind` (ADR-007), and the raw text stays in the item with
  `convertedTo` as the only reference (ADR-002). `reopenInboxItem` in
  `inbox.js` backs the "undo conversion" action: an event/task is removed after
  an explicit confirm, a note loses only the block this conversion appended
  (`target-modified` refuses instead of rewriting). No schema change, no new
  record field. Guarded by `tests-js/inbox-convert.test.js` and
  `tests-js/browser/inbox-convert.mjs`; docs live in `docs/INBOX_CONVERT_FA.md`.
- Attachments (P4-06 / CAP-06 / DAT-09, ADR-009) are an additive, optional
  `attachments` array on events, tasks and inbox items: additive within schema
  v4 (no migration), and a document without the key loads with `[]`. The document
  keeps metadata only (`id`, `type`, `name`, `storedId`, `extension`, `mime`,
  `sizeBytes`, `sha256`, `url`, `addedAt`); a path is never stored, and the UI
  never sees or sends one. `AttachmentPolicy`/`AttachmentStore` in Core own the
  managed copy at `%LOCALAPPDATA%\ShavinCalendar\attachments`: the picker is the
  only entry point, the stored name is generated (`att_<32 hex><ext>`), the copy
  is temp-then-move (a failure leaves no partial file), the source is opened
  read-only so the user's file never changes, and there is no public delete or
  move method at all — removing an attachment drops the reference only. Caps are
  25 MB per file, 20 per record and 200 characters per display name, and the JS
  side mirrors them in `js/core/attachments.js`, so change both together. A
  missing or changed copy is reported (`attachmentStatus` → `missing`/`changed`)
  with a re-pick action instead of being hidden. `js/core/attachments.js` is pure
  (no DOM, network or storage); `ui/attachments.js` is the one section embedded in
  the event editor, the task editor and the inbox attachment dialog. The backup
  service still covers the JSON document only: attachment coverage in the global
  backup/restore is P8-03. Guarded by `tests-js/attachments.test.js`, the Core
  `AttachmentStoreTests` and `tests-js/browser/attachments.mjs`; docs live in
  `docs/ATTACHMENTS_FA.md`.
- The global quick-capture shortcut is host-owned (`GlobalHotkeyService.cs`
  around the pure `GlobalHotkeyController` in Core): the documented default is
  `Ctrl+Alt+S` (`HotkeyGesture.DefaultText`, mirrored in `js/core/hotkey.js`
  and kept in sync by `tests-js/hotkey.test.js`), a gesture is one key plus
  Ctrl/Alt/Win (`Shift` alone is typing), the same gesture is never registered
  twice (startup registration + the UI's `hotkey` sync is `Unchanged`), a
  changed gesture releases the old one first, and a conflict (Win32 1409) or a
  denied registration (5) is reported in the log, one tray balloon and the
  settings status line while the calendar keeps running. Registration is
  released on window close, so a relaunch starts clean. The shortcut opens the
  popup capture panel (tray "ثبت سریع", popup button or `quickCapture`) which
  writes only to the inbox through `captureInboxText`; the hotkey path may
  activate and focus the panel, hover-open still may not (R-08). Guarded by the
  Core `HotkeyGestureTests`/`GlobalHotkeyControllerTests`,
  `tests-js/hotkey.test.js` and `tests-js/browser/quick-capture.mjs`; docs live
  in `docs/HOTKEY_FA.md`.
- Single-instance shutdown is an ownership rule plus a lifecycle guard (SHV-01):
  `InstanceSignalPlan.ForExit` in Core decides that only the process owning
  `Local\ShavinCalendar.Instance.<SID>` may set the shared activate/quit/
  reminder-tick events, and only for a listener thread that is alive, so a
  second launch activates the primary while its own `OnExit` never sets the
  quit event. `ShutdownLifecycle`/`ActivationGuard` in Core keep a close request
  that only returns to the dock separate from `ShutdownInProgress` and the
  one-way `ExitCommitted`; `ActivateFromExternalLaunch` asks the guard before
  any `SetMode`/`Show`/`Activate`, logs
  `External activation ignored. Reason=...` and catches its own failures so a
  late message never reaches the dispatcher error dialog. Startup stays one
  HKCU Run value (`ShavinCalendar`) for both the installer and
  `StartupRegistration`; a legacy `Startup\Shavin Calendar.lnk` is removed only
  when `WScript.Shell` resolves its target to this install's
  `ShavinCalendar.exe` or the installer's own `ShavinCalendar` folder
  (`StartupShortcutPolicy`), otherwise it is kept. Guarded by the Core
  `InstanceSignalPlanTests`/`ActivationGuardTests`/`ShutdownLifecycleTests`/
  `StartupShortcutPolicyTests` and `tests-js/startup-single-instance.test.js`;
  docs live in `docs/SINGLE_INSTANCE_FA.md` and sections ۱۰/۱۰-ب of
  `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`. Real multi-instance, logoff and
  Run-key behaviour is still NOT RUN on Windows.
- The Persian natural date/time parser (`js/core/natural-time.js`) is pure and
  rule-based: `parsePersianText(text, { now, timeZone })` returns title, date,
  time and reminder **candidates** plus `extractions`, `issues`, `start` and the
  reference it used. It imports only `civil.js` and `timezone.js`, never writes,
  never builds an event/task and never touches DOM or network (ADR-004/ADR-007).
  Ambiguity is never resolved silently: a bare weekday yields an upcoming and a
  past candidate, `هفته بعد` a seven-day window, and an hour without a meridiem
  both 08:00 and 20:00, each with `value: null` and a reason code. Relative
  dates resolve in the reference zone, and date+time goes through
  `wallTimeToInstant`, so a DST gap is `status: 'nonexistent'` + `dst-gap` and
  an overlap keeps both `instantCandidates` + `dst-overlap`. Input is capped at
  the 2000-character inbox limit and rejected rather than truncated. Guarded by
  `tests-js/natural-time.test.js` and `tests-js/fixtures/natural-time/`; docs
  live in `docs/NATURAL_TIME_FA.md`.
- A parsed capture becomes a record only through the confirmation UI
  (`ui/capture-review.js` around the pure `core/capture-review.js`): the review
  shows title, kind, date, time, zone and reminder, every field is editable, and
  `buildCaptureReview` leaves an ambiguous date/time **empty** with its readings
  offered, so `validateCaptureReview` refuses to build a payload until the user
  chooses one (`date-unresolved`/`time-unresolved`) — "no specific time" is an
  explicit choice, not a silent default. `captureReviewEventInput`/
  `captureReviewTaskInput` re-validate and throw on an unconfirmed review, the
  dialog returns a decision and the caller performs the single write
  (`saveEvent`/`saveTask`), so no path creates a timed event without an explicit
  confirm. Cancel/Escape write nothing and leave the raw text in the capture
  field and in `preferences.inboxDraftText`; "inbox only" reuses
  `captureInboxText`, and a failed parse opens the review with `parse-failed`
  and empty fields instead of inventing values. Guarded by
  `tests-js/capture-review.test.js` and `tests-js/browser/capture-review.mjs`;
  docs live in `docs/CAPTURE_REVIEW_FA.md`.
- The history page (`viewMode = 'history'`, tab `data-view="history"`) is a
  derived query over the shared document, never a second store: `buildActivityMemory`
  in `js/core/activity.js` turns Events (via the shared `expandOccurrences`),
  Tasks, day Notes and Inbox captures into day buckets that carry only
  `source: { kind, id }`, so a row opens the record's own editor and nothing is
  written (ADR-002). Days are attributed to the record's own wall date (event
  occurrence, `dueDate`, or `createdAt` for an undated task, the Jalali note key)
  and to `createdAt` in the reference zone for a capture; the range is inclusive,
  capped at 366 days (refused, not truncated) and at 1500 newest entries
  (`totals.truncated`). The data boundary is explicit: `cancelled`,
  `occurrence-edited`, `occurrence-removed` (an `exdates` tombstone),
  `done`/`completed-late`, `deleted`/`converted`/`draft` and multi-day
  `continues`/`started-before` are markers, while a hard-deleted event/task/note
  leaves no tombstone in schema v4 and a note has no edit timestamp — both
  limitations are rendered on the page. `updatedAt` is not used as an edit
  signal because `normalizeEvent`/`normalizeTask` rewrite it on load. The
  diagnostic log is never history (SEC-02). Guarded by `tests-js/activity.test.js`
  and `tests-js/browser/activity.mjs`; docs live in `docs/ACTIVITY_MEMORY_FA.md`.
- `openConfirm` (`ui/dialogs.js`) settles its promise once: a button answers
  before `modal.close()` runs and `openModal`'s `onClose` only settles a dialog
  nobody answered, so cancel, Escape and outside-click still resolve `false`
  while a confirmed action is not discarded.
- Reminders are a list, not a single choice (P5-03 / REM-01, REM-02, R-07):
  `js/core/reminders.js` owns the list shape, the five user actions, the repeat
  stop policy and the quiet window and is pure (no clock, DOM, storage or
  network); `js/ui/reminder-editor.js` is the list editor used by the event and
  task editors, and `js/ui/reminder-actions.js` is the tray card that carries
  Done/Later/Snooze/Reschedule/Cancel. An action never rewrites the record: the
  runtime state lives in the additive `meta.reminderActions` map keyed by the
  same reminder instance key `meta.firedReminders` already uses, so the change
  is additive within schema v4 (no migration) and a fired history written by an
  older build still suppresses what it already showed. A token derived from
  delivery + action makes every action idempotent, `done`/`cancel`/`reschedule`
  close the instance for good, `repeats` is stored so a restart cannot reset the
  cap, and `snoozeUntil`/`nextFireAt` are stored so a restart in the middle of
  a snooze resumes it. `preferences.reminderRepeatPolicy` (`mode` `none|interval`,
  `intervalMinutes` 5–1440, `maxRepeats` 0–10, default single delivery) and
  `preferences.reminderQuietHours` (`enabled`, `start`, `end`, default
  22:00–07:00 off) are additive keys normalised per key; a reminder that lands
  in the quiet window is deferred to its end, never dropped. Tasks carry the
  same list and `reminderMinutes` is only a mirror of its first entry. Guarded by
  `tests-js/reminders.test.js` and `tests-js/browser/reminders.mjs`; docs live
  in `docs/REMINDER_POLICY_FA.md`.
- The durable reminder scheduler (P5-04 / REM-03, ADR-013) is a per-user Windows
  Task Scheduler task that runs the app with `--remind-tick`; the tick only wakes
  the app (or signals the running instance through
  `Local\ShavinCalendar.ReminderTick.<SID>`), and delivery stays in the UI so
  `meta.firedReminders`/`meta.reminderActions` remain the one dedupe ledger. The
  UI publishes its plan to `ReminderPlanStore` (`reminders.plan.json`, outside the
  document, so schema v4 is untouched) and `ReminderTick.Decide` wakes the app
  only when an instant is due; `js/core/reminder-plan.js` is pure and mirrors the
  host caps, so change both together. Resume, `SystemEvents.TimeChanged` and
  `SessionSwitch(SessionUnlock/SessionLogon)` all call `RunReminderTick`, the
  notification payload carries `kind`/`recordId` so a click opens the exact
  record, and `NotificationProbe` reports a disabled system notification state
  (`system-disabled`) instead of assuming delivery. A denied registration keeps
  the in-process 60 s scheduler and is reported in settings, the log and one tray
  balloon. The plan travels in the same root `data` envelope as `save`
  (`bridge.setReminderPlan` posts `{ data: plan }`), and `ReminderPlanRequest` in
  Core is the only accepted reader, so a root `plan` is rejected with
  `invalid-plan` instead of being silently accepted in a second shape (SHV-02).
  Guarded by `tests-js/reminder-plan.test.js`,
  `tests-js/reminder-scheduler-contract.test.js`,
  `tests-js/reminder-plan-envelope.test.js`,
  `tests-js/browser/reminder-scheduler.mjs`, the Core
  `ReminderSchedulerTests` and `ReminderPlanBridgeContractTests` (which feed the
  UI-captured message fixtures through the real validator); docs live in
  `docs/REMINDER_SCHEDULER_FA.md`.
  Windows runtime evidence (shutdown/login/sleep/time-zone/permission-off/
  offline) is still NOT RUN.
- Holiday data is a set of versioned, licensed dataset files under
  `src/ShavinCalendar.App/Web/data/holidays` and the only source of holidays:
  each declares `country` + `region` (`*` = national/global), `sourceUrl`,
  `license` + `licenseStatus`, `version`, `retrievedAt`, `effectiveYears` and a
  `sha256` digest of its own payload (every key except `integrity`), verified
  synchronously by `js/core/digest.js`. `official`/`religious`/`observances`
  stay separate categories; `licenseStatus` decides provenance, so only
  `verified`/`public-domain` gives `complete` coverage and `authoritative`
  entries while `unconfirmed`/`unknown` stays visible as `partial`/`unofficial`
  (R-15). A dataset that fails validation (missing field, bad entry, digest
  mismatch, unsupported algorithm) is excluded and reported as unavailable by
  `report()`/`coverage()`, and no holiday is invented when a file is missing.
  Updates are offline and all-or-nothing through `planDatasetUpdate` +
  `rollbackDatasetUpdate`, `preferences.holidayRegion` scopes regional
  datasets, and the settings surface shows source, licence, version, years,
  region and integrity per dataset. `scripts/holiday-digests.mjs` verifies (or
  rewrites with `--write`) the digests; guarded by `tests-js/holidays.test.js`,
  `tests-js/digest.test.js`, `tests-js/fixtures/holidays/` and
  `tests-js/browser/holidays.mjs`; docs live in `docs/HOLIDAY_DATA_SOURCES_FA.md`.
- Iran year coverage and provenance (SHV-14) are two separate declarations, not
  one: `effectiveYears` is an inclusive **range** of rule coverage and
  `verifiedYears` (optional, unique integers inside the range, empty allowed) is
  the subset actually checked against the cited source, so `coverage()` returns
  both `years` and `verifiedYears` plus `yearsVerified` (true only when every
  year of the range is listed) and a wide range never reads as a verification.
  `ir.json` `2026.2` declares `verifiedYears: []` because no Iranian primary
  source was reachable from the build sandbox and no redistribution licence was
  established, so `licenseStatus` stays `unconfirmed`, no 1404 record was copied
  or shifted in, and Settings shows "Source-verified years: none" plus the
  rule-derived note per dataset (`holidayVerifiedYears`,
  `holidayVerifiedYearsNone`, `holidayCoverageUnverifiedNote` in `fa`/`en`).
  The `holiday-licence` release gate reports `partial` with
  `no source-verified year: <id> (<from>–<to>)` for a declared range with no
  verified year, even when the licence is cleared, so `stable` stays unreachable.
  A lunar occasion that falls on the last day of its month uses
  `dayRule: "last"` instead of a `day` literal (`kind: "hijri"` only, `day` and
  `dayRule` together are a validation error), because "30 Safar" matched nothing
  in a 29-day Safar and dropped the Martyrdom of Imam Reza for all of 1404;
  `dayRule` matching uses `daysInHijriMonth` from the selected provider. Guarded
  by `tests-js/holiday-coverage.test.js`, `tests-js/holidays.test.js`,
  `tests-js/release-gate.test.js` and `tests-js/browser/holidays.mjs`; evidence
  in `docs/evidence/shv-14-iran-holiday-coverage.md`.
- The focus session (P5-05 / FOC-01, FOC-02) is the additive `focus` section of
  the shared document (additive within schema v4, no migration, a document
  without the key loads with `{ targetMinutes: 120, sessions: [], active: null }`)
  and the page `viewMode = 'focus'` (tab `data-view="focus"`, popup `#popupFocus`,
  digit shortcut `9`). `js/core/focus.js` is pure and takes `now` as a
  parameter: `elapsed = accumulatedMs + max(0, now − lastResumedAt)`, a pause
  never counts, pause/pause and resume/resume are idempotent, and a clock that
  moved backwards cannot subtract time. The UI's one clock seam is
  `focusNow()`, so tests drive whole sessions without waiting. Recovery policy
  (documented in `docs/FOCUS_MODE_FA.md`, previously undefined): the running
  session writes a 30 s heartbeat (`lastSeenAt`), a restart/import/restore
  brings it back **paused** at that heartbeat with `recovered: true`, a paused
  session stays paused, and a session idle past `FOCUS_RECOVERY_MAX_IDLE_MS`
  (12 h) is closed with `endReason: 'stale'` instead of resuming. The daily
  target is `focus.targetMinutes` (5–720, default 120) and counts the closed
  sessions of the reference-zone day plus the live session, never clamped below
  zero and never truncated above the target. History is capped at 500 sessions
  with `truncatedSessions` reported. Idea capture (`captureFocusIdea` →
  `createInboxEntry`) writes the same validated inbox item as the composer
  (`suggestedKind: 'idea'`, `kind` still `null` per ADR-007), clears the field
  and keeps the focus, never re-renders the page, never opens a modal and never
  touches `preferences.inboxDraftText`. DND is the additive
  `preferences.focusDndEnabled` (default `true`) and
  `shouldMuteNotification` mutes **only** the reminder delivery (in-app card +
  Windows notification) while a session is open; the reminder is deferred, not
  dropped, so `meta.firedReminders` is untouched and the same reminder is
  delivered after the session ends. Damaged sessions are quarantined in
  `meta.invalidFocusSessions`; a `focus` of the wrong type is a document error.
  Guarded by `tests-js/focus.test.js`, `tests-js/browser/focus.mjs` and the
  Core `DataShapeValidator` tests; docs live in `docs/FOCUS_MODE_FA.md`.
- The pre-trade plan (P6-02 / TRD-02) is the additive `trades` section of the
  shared document plus the additive `preferences.tradeTemplate` key, all of it
  additive within schema v4 (no migration); a document without the key loads
  with `[]` and the default template. `js/core/trade-journal.js` is pure: an entry
  holds the user's setup, entry rationale, invalidation, planned risk, a
  checklist snapshot and the plan decision, and `normalizeTradeEntry` rebuilds
  it from its declared keys only, so no `signal`/`recommendation`/`side` field
  can survive a load or an import (ADR-010). An incomplete draft is a valid
  saved record: the first edit creates it, the form binds to the newest draft
  after a reload, and only `approveTradePlan` refuses an incomplete plan (the
  `trade-plan-incomplete` error carries the missing fields and unticked required
  items) while `skipTradePlan` records an abandonment on purpose. Each entry
  snapshots `requiredFields` and each item's `required` flag, so editing the
  template only changes drafts; a decided entry is never rewritten. Caps are
  200 entries, 30 checklist items, 120-character setup and 2000-character text,
  a damaged entry is quarantined in `meta.invalidTradeEntries`, and the page is
  read-only on a read-only document. Guarded by
  `tests-js/trade-journal.test.js`, `tests-js/browser/trades.mjs` and the Core
  `DataShapeValidator` tests; docs live in `docs/TRADE_JOURNAL_FA.md`.
- The post-trade record (P6-03 / TRD-03) is the additive, optional `postTrade`
  object on the same approved entry (no new section, additive within schema v4,
  no migration, and an untouched outcome is omitted so an older record keeps its
  exact shape). `recordTradeOutcome` in `js/core/trade-journal.js` is the only
  writer: it refuses anything but `state: 'approved'` (`trade-not-approved`),
  accepts only `TRADE_POST_TRADE_KEYS`, and proves every pre-trade key
  (`setup`/`rationale`/`invalidation`/`plannedRisk`/`requiredFields`/`checklist`/
  `templateVersion`/`rules`/`state`/`date`/`sessionId`/`planDecidedAt`/`createdAt`)
  unchanged before it returns, so a completion can never drop the original
  checklist ticks. P/L is
  always stored with an explicit `pnl.unit` (`percent|amount|pip|r`); a negative
  value is a loss, a percentage is not capped, and an unusable figure is "not
  recorded" instead of a guess. The chart is `chartAttachmentId`, a reference to
  one `image` entry of the same `attachments` list (ADR-009 metadata only, no
  path), so a missing/changed copy is reported and can be re-picked while the
  managed local copy stays. `js/ui/trade-outcome.js` is the dialog (the plan is
  read-only there, `createAttachmentSection` gained `setValue` for the chart
  picker) and `tradeOutcomeStatus` feeds the row summary. Guarded by
  `tests-js/trade-journal.test.js`, `tests-js/browser/trade-outcome.mjs` and
  `tests-js/browser/trades.mjs`; docs live in `docs/TRADE_JOURNAL_FA.md`.
- Strategy rules and discipline review (P6-04 / TRD-04) are additive inside the
  same template and record: `preferences.tradeTemplate` gains `version` (starts
  at 1, bumped by the settings layer on every template edit) and `rules`
  (user-written `{ id, text }`, max 20, 300 characters each, default empty), and
  a new plan snapshots `templateVersion` plus a copy of the rule text. Editing
  the template never touches a decided plan, and `updateTradeEntry` ignores a
  `rules`/`templateVersion` patch, so only `applyTradeTemplate` can refresh a
  draft. After the trade `postTrade.ruleReview` records, per rule,
  `followed|violated|not-completed` and an optional 500-character reason;
  `evaluateTradeRules` is pure and returns `items` plus
  `followed/violated/notCompleted/unreviewed` counts, and an unrecorded rule is
  `unreviewed`, never assumed followed. A review of a rule the record does not
  keep is refused, a damaged snapshot is quarantined in
  `meta.invalidTradeEntries`, and a legacy record without the keys loads
  unchanged with an unknown (`null`) version. The UI is the rules editor in the
  template, a read-only snapshot on the plan, the per-rule review in the
  outcome dialog and a count on the row. No rule is suggested and nothing is
  scored or recommended (ADR-010). Guarded by
  `tests-js/trade-journal.test.js` and `tests-js/browser/strategy-rules.mjs`;
  docs live in `docs/STRATEGY_RULES_FA.md`.
- The behaviour and adherence report (P6-05 / TRD-05) is a derived query over
  the trade records, never a store: `js/core/trade-report.js` is pure (no DOM,
  network, storage or logging), writes nothing, adds no document key (schema v4
  is unchanged, no migration) and lives as the `#tradeReport` section at the top
  of the trades page. Every rate is
  `{ numerator, denominator, sampleSize, value, percent, state, unknown }`:
  adherence = full / approved trades with a recorded adherence, off-plan =
  none / the same denominator, rule adherence = followed / every recorded rule
  review, and a record with no recorded adherence or an unreviewed rule is
  `unknown` — never folded into either side. `state` is `ok` /
  `low-sample` (`TRADE_REPORT_LOW_SAMPLE` 5) / `no-data`, and `value` is `null`
  whenever the denominator is zero, so a period without a decided plan renders
  the explicit empty state instead of 0 %. Distributions use the decided plans
  (approved + skipped) as their denominator: weekday from the plan's own `date`
  and session from `sessionId` (an unknown id is labelled as missing, not
  hidden), because the record keeps no execution clock. Repeated patterns
  (`TRADE_REPORT_REPEAT_MIN` 2) cover rule violations, off-plan trades per
  session and weekdays with several plans; P/L is only counted per unit and
  never summed. The period (`all|30d|90d|365d`) is session view state, never a
  preference. Guarded by `tests-js/trade-report.test.js` and
  `tests-js/browser/trade-report.mjs`; docs live in `docs/TRADE_REPORT_FA.md`.
- The personal period report (P7-05 / RPT-01, CAL-08, TRD-05) is a derived
  query over the shared document, never a store: `js/core/reports.js` is pure
  (no DOM, network, storage or logging), writes nothing and adds no document key
  (schema v4 is unchanged, no migration). `buildPersonalReport({ period, anchorISO,
  now, timeZoneId, weekStartsOn, calendar, events, tasks, focus, trades })` returns
  one model with `range`, `groups`, `definitions`, `limitations` and 12 metrics
  (`events`, `eventMinutes`, `busyDays`, `tasksCompleted`, `taskCompletionRate`,
  `tasksOpen`, `tasksOverdue`, `focusSessions`, `focusMinutes`, `tradePlans`,
  `tradeApproved`, `tradeAdherence`). Every metric carries its own `labelKey`,
  `definitionKey`, `source`, `scope` (`period|current`), `unit`
  (`count|minutes|percent`), `range`, `sampleSize`, `state`
  (`ok|empty|low-sample|no-data`), `available`/`reason` and a bounded `drill`
  list of `{ kind, id }` references (max 200, `drillTotal`/`drillTruncated`
  reported). A source that was not supplied is `available: false` with
  `value: null` (never zero), an empty period is a real zero with `state:
  empty`, and a rate with a zero denominator is `value: null` with
  `state: no-data`; `REPORT_LOW_SAMPLE` is 5. `reportRange` builds the half-open
  range from `wallTimeToInstant`, so a DST day is 23/25 hours and a week is
  seven dates with the stored `firstDayOfWeek`; a month is the active
  `primaryCalendar` month. Trade rows are counted by plan date, adherence uses
  only approved trades with a recorded level (the rest stay `unknown`), and no
  forecast, signal, score or recommendation field exists (ADR-010). The page
  `viewMode = 'reports'` (tab `data-view="reports"`) renders one card per metric
  with its definition, source and sample size, a warning for an empty or
  small sample, and a drill panel that hands the stored record to its own
  editor; period, anchor and open panels are session view state, never a
  preference. Guarded by `tests-js/reports.test.js` and
  `tests-js/browser/reports.mjs`; docs live in `docs/REPORTS_FA.md`.
- The daily/weekly review (P5-06) is a derived query, not a store:
  `viewMode = 'review'` (tab `data-view="review"`) and the pure
  `js/core/review.js` turn the persisted tasks, notes and focus sessions into
  five sections (completed / overdue / waiting / notes / focus). `reviewRange`
  uses `wallTimeToInstant` and the reference zone, so a day is 23/24/25 hours
  and a week starts on `firstDayOfWeek`; completed items use the wall day of
  `completedAt`, overdue is `dueDate < today`, and waiting is the derived
  `blocked`/`waiting` state (current state, not the period). Every row carries
  only `source: { kind, id }` and opens the record's own editor (ADR-002), a
  section whose source was not supplied reports `available: false` instead of an
  empty list, and the page never writes. The only write is a move: the "move"
  button appears only on open tasks, `planTaskMove` returns the same task with a
  new `dueDate` and a `dueHistory` entry, and `moveReviewTask` re-reads the task
  and asks `openConfirm` first, so cancel/Escape writes nothing. The period and
  anchor are session view state, never preferences, and schema v4 is unchanged
  (no migration). Guarded by `tests-js/review.test.js` and
  `tests-js/browser/review.mjs`; docs live in `docs/REVIEW_FA.md`.
- Unified exact local search (P4-07 / CAP-07) is a derived index, not a store:
  `viewMode = 'search'` (tab `data-view="search"`, digit shortcut `0`) and the
  pure `js/core/search.js` cover events, tasks, daily notes, inbox captures and
  trades (`trades` exists, so every kind the document holds is covered). One
  `normalizeSearchText` serves both the index and the query: Arabic letter
  variants fold to Persian, harakat/tatweel/bidi marks drop, ZWNJ/ZWJ are word
  separators (so «نیم‌فاصله» matches «نیم فاصله»), Persian/Arabic-Indic digits
  map to Latin and Latin text is lower-cased. Matching is exact (every query
  token must appear, substrings only — no synonyms, no semantic layer; ADR-008
  keeps that for P4-08). The index is an in-memory `Map` keyed `kind:id`:
  `upsertSearchRecord` replaces a record and drops its entry when the record
  loses its last text, `removeSearchRecord` deletes it, and `buildSearchIndex`/
  `rebuildSearchIndex` reproduce it from the document after a restore, so no
  index data and no new field ever reaches the file (schema v4, no migration).
  Filters are the five kinds, a `from`/`to` date range and
  `relevance|date-desc|date-asc|title`; a record without a date is excluded from
  a date filter and counted (`excludedUndated`) instead of being given a date,
  results cap at `SEARCH_MAX_RESULTS` (500) with `total`/`truncated` reported,
  and each row carries `kind`, its own date and `source: { kind, id }` so
  `openSearchResult` hands the stored record to its own editor (ADR-002).
  `js/ui/search.js` renders text only through `textContent` and the core has no
  console/fetch/storage, so no record text can reach a log. The query, kinds,
  range and sort are session view state, never preferences. Guarded by
  `tests-js/search.test.js`, `tests-js/fixtures/search/` and
  `tests-js/browser/search.mjs`; docs live in `docs/SEARCH_FA.md`.
- Near-meaning search (P4-08 / CAP-08, ADR-008, R-14) was measured and **not**
  adopted: search stays exact and `js/core/search.js` is untouched. The spike is
  `scripts/semantic-search-benchmark.mjs` (never imported by `src/`, no
  dependency, no model file, no network — it imports only `node:fs`,
  `node:path`, `node:url` and the P4-07 core) plus the synthetic labelled corpus
  `tests-js/fixtures/semantic-search/corpus.json`. The gate is pre-registered in
  `SEMANTIC_GATE` (recall@5 ≥ 0.85 overall, ≥ 0.6 on paraphrase, memory ≤ 32 MB,
  serialised index ≤ 2048 KB, cold build ≤ 300 ms, warm p95 ≤ 100 ms, model file
  0 MB) and the measured run fails on accuracy (paraphrase recall@5 30 % vs a
  60 % gate) while memory (28.6 MB) and latency stay inside their caps, so the
  decision is `stop` on quality and the lexical fallback stays; the serialised
  index (3560 KB) only matters if the index were ever persisted, which this
  architecture never does. `tests-js/semantic-search.test.js` guards the four
  acceptance criteria (no network path, exact-vs-near-meaning difference,
  derived/rebuildable index that no app file imports, P4-07 regression) and
  fails if `docs/SEMANTIC_SEARCH_SPIKE_FA.md` drifts from the gate or the
  measured decision, so change both together. Re-run with
  `node --expose-gc scripts/semantic-search-benchmark.mjs`.
- The trade journal's calendar links and interchange (P6-06 / TRD-06) are
  additive: a trade entry may carry an optional `links` list of
  `{ kind: 'event'|'task'|'note', id }` references (max 8, 200-character ids,
  `updateTradeLinks` is the only writer and works on a decided record because a
  link is a reference, not plan content), the change is additive within schema v4
  (no migration) and a document without the key loads unchanged. A link whose
  target is gone is a `validateData` warning (`trade-link-missing:…`), never a
  blocked startup.
  `js/core/trade-interchange.js` is pure and owns the portable copy:
  `serializeTradeJournal` writes `{ format: 'shavin-trade-journal', version: 1,
  schemaVersion, appVersion, exportedAt, timeZone, count, trades }`,
  `parseTradeJournal` refuses a wrong format, a newer format version or a newer
  document schema whole and reports a damaged record in `rejected`, and
  `mergeTradeJournal` merges by the stable record id so a second import adds
  nothing and never rewrites a stored record. `serializeTradeJournalCsv` is a
  readable copy only (RFC 4180 quoting, metadata in `#` lines), never an import
  format. The 5 MB `TRADE_JOURNAL_MAX_BYTES` cap is reported with its limit.
  No brokerage sync, no scheduled backup: P8-03 still owns the whole-document
  backup/restore with attachments. Guarded by
  `tests-js/trade-interchange.test.js` and
  `tests-js/browser/trade-interchange.mjs`; docs live in
  `docs/TRADE_INTERCHANGE_FA.md`.
- iCalendar import/export is a documented subset with an explicit report, not a
  best-effort parser (P8-01 / ICAL-01, DAT-08, CAL-03, ADR-006): `js/core/ics.js`
  keeps the RFC 5545 shape, `resolveIcsTimeZone` maps an IANA id, a Windows id
  (`W. Europe Standard Time`) or a vendor-prefixed id
  (`/mozilla.org/20050126_1/Asia/Tehran`) and never guesses an unknown zone, and
  every property it cannot store (`ATTENDEE`, `SEQUENCE`, `CLASS`, `TRANSP`,
  `LAST-MODIFIED`, `X-…`, a non-DISPLAY `VALARM`, a `VALARM` `REPEAT`/`DURATION`
  or any other alarm property as `VALARM:<NAME>`, an after-start or absolute
  `TRIGGER`, `RECURRENCE-ID;RANGE`, an unknown `RRULE` part, a `VTODO`, a
  `VERSION` other than `2.0`) is reported in `unsupported`/
  `unsupportedComponents` and kept on the event as `unsupportedProperties`;
  calendar-level metadata (`X-WR-TIMEZONE`, `REFRESH-INTERVAL`, `SOURCE`, …) and
  a `METHOD` other than `PUBLISH` (`METHOD:CANCEL`/`REQUEST`/`REPLY`) are named
  in `unsupportedCalendar` and in `unsupported` but not stored, because the
  document has no field for them, and an unknown `RRULE` part is preserved and
  re-emitted while an unexpandable `FREQ` keeps the single occurrence instead of
  dropping the event. Export writes `EXDATE`/`RDATE`/`RECURRENCE-ID` as
  `;VALUE=DATE`, `;TZID=` or `Z` to match the value, derives `DTEND` from
  `durationMinutes` so a DST-crossing event keeps its length, emits the real
  `VTIMEZONE` onset in the offset before the change, and reports through
  `unsupportedExportProperties` (UI toast `icsExportUnsupported`) what it cannot
  write. Masters are collected before overrides, so a `RECURRENCE-ID` that
  appears first still attaches, and a malformed file imports nothing while the
  preview disables confirm. All-day values stay date-only end to end. Guarded by
  `tests-js/ics.test.js`, `tests-js/ics-roundtrip.test.js`,
  `tests-js/fixtures/ics/` and `tests-js/browser/ics-import.mjs`; docs live in
  `docs/ICALENDAR_COMPATIBILITY_FA.md`. No schema change (`schemaVersion` stays
  5, ADR-014/ADR-016).
- Scheduled backups, verified retention, backup health and restore safety
  (P8-03) live in Core. `BackupService` writes
  `%LOCALAPPDATA%\ShavinCalendar\Backups\<name>.bak` from a staged `.partial`
  file, reads the staged bytes back and compares SHA-256 with the source before
  the atomic rename, and keeps one `<name>.bak.meta.json` sidecar plus a
  `<name>.bak.attachments/` copy of every attachment the document references
  (`BackupDocumentReferences` reads only valid `att_…` ids; each copy is
  re-hashed after writing, and a missing/changed source is recorded, never
  guessed). `BackupScheduler` is a pure state machine: startup check, 24 h
  `BackupPolicy.ScheduleInterval`, 30 min `RetryInterval` after a failure, one
  operation at a time, and a corrupt newest backup makes a backup due; the host
  only drives it with a 15 min `DispatcherTimer`, so a relaunch inside the
  interval creates no backup and `RecoverIncomplete` removes leftover
  `.partial` files. `BackupRetentionPlanner` keeps everything inside 30 days
  plus the 10 newest verified backups, always keeps the newest verified one and
  any active recovery name, and deletes nothing at all when any managed backup
  is corrupt/incomplete or the newest is unverified; unmanaged timestamped
  `.bak` files from older builds are listed and restorable but never deleted.
  `PrepareRestoreAsync` validates the name (traversal), re-hashes the backup,
  checks the document shape and refuses a `schemaVersion` newer than
  `DataShapeValidator.CurrentSchemaVersion`, then creates and independently
  verifies a `pre-restore` safety backup before returning data — a failed safety
  backup refuses the restore, and nothing in the service writes the live
  document. `BackupRehearsal` proves create→verify→restore→compare on a
  temporary fixture (never user data). The settings surface shows the health
  snapshot (`js/core/backup-health.js` is pure, bridge action `backupHealth`,
  host push `backupHealthChanged`) through `textContent`. No schema change
  (`schemaVersion` stays 5). Guarded by `tests-js/backup-health.test.js`,
  `tests-js/browser/backup-health.mjs`, the Core `BackupServiceTests`,
  `BackupSchedulerTests`, `BackupRetentionTests` and `BackupHealthTests`; docs
  live in `docs/DATA_AND_BACKUP_FA.md`. Windows runtime validation (startup
  schedule, permission and read-only behaviour) is still NOT RUN.
- Optional encrypted backups (P8-05 / SEC-04, ADR-015) are additive and **off by
  default**: `BackupEncryptionService` only reads a verified plaintext backup and
  writes a separate `Backups/<name>.bak.enc` container plus its sidecar, so the
  live document, `schemaVersion` (5), the plaintext backup set and retention are
  untouched. `EncryptedBackupContainer` is the pure v1 format: 64-byte header
  (magic/version/KDF id/cipher id/iterations/salt/nonce/key check/plaintext
  length) used as GCM AAD, PBKDF2-HMAC-SHA256 at 600 000 iterations with a fresh
  16-byte salt, AES-256-GCM with a 12-byte nonce and a 16-byte tag. The
  passphrase is the only key and is never stored, logged or sent over the
  bridge; a lost passphrase loses only the containers because the plaintext
  backup stays the documented recovery path. `PlanEnable`/`EnableAsync` require
  an explicit `acknowledgeUnrecoverable`, `CreateAsync` refuses while the switch
  is off or the source is unverified, `RotateAsync` verifies the staged re-seal
  before the atomic replace and leaves the original byte-for-byte on a wrong old
  or an invalid new passphrase, and `ExportPlaintextAsync` is the only plaintext
  path (own acknowledgement, absolute target outside the data folder, never
  overwrites). `open` never applies the creation passphrase rule, so a future
  policy change cannot lock an old container. DPAPI is deliberately not used: it
  would bind a backup to one Windows user/machine and create the unrecoverable
  loss SEC-04 forbids. Nothing is encrypted automatically.
- The user-facing encrypted-backup workflow (BACKUP-UI-01) reuses that container
  and adds no format and no dependency: the settings data section keeps the
  plaintext "backup now"/"restore" actions unchanged and adds
  `[data-encrypted-backup-create]` / `[data-encrypted-backup-restore]`
  (`js/ui/backup-encryption.js` around the pure `js/core/backup-encryption.js`,
  bridge actions `createEncryptedBackup`/`restoreEncryptedBackup`). Create asks
  for the passphrase twice plus an explicit acknowledgement (the dialog states
  the three consequences that matter there: the passphrase is the only key, a
  lost passphrase means the file never opens, and the plaintext backup stays the
  recovery path), sends that acknowledgement to the host, which checks
  `PlanEnable` and then enables the switch, seals the
  newest **verified** plaintext backup (creating one first when none exists) and
  copies the container out with `ExportContainerAsync`: a verbatim ciphertext
  copy, absolute target outside the data/backup folders, never overwriting,
  read back and compared, partial file removed. Restore asks for the passphrase
  first, then `PrepareRestoreAsync(path, passphrase)` authenticates the container
  (structure before key derivation, key check, GCM over the whole payload),
  validates the document, refuses a newer schema and creates + verifies the
  `pre-restore` safety backup — and only then the UI shows the shared
  `openConfirm` and applies `replaceData`. The container holds the document only,
  so a container restore restores no attachment copy (the plaintext restore of
  the same backup still does). The passphrase is a bridge request field only: no
  `AppLog` line, preference, `localStorage`, sidecar or temporary file carries
  it, and the UI maps every host code to a localized message. `PassphraseProblem`
  is mirrored in `backup-encryption.js` (same 12–1024 rule, .NET whitespace and
  control sets), so change both together. Guarded by `BackupEncryptionTests`,
  `BackupEncryptionWorkflowTests`, `tests-js/backup-encryption.test.js` and
  `tests-js/browser/backup-encryption.mjs`; docs live in
  `docs/BACKUP_ENCRYPTION_FA.md`; Windows runtime validation (native dialogs,
  real `%LOCALAPPDATA%`) is NOT RUN.
- The privacy/threat-model audit (P8-04 / SEC-01…03, DAT-01, DAT-09, HOL-01,
  ADR-004, ADR-009) is documented in `docs/THREAT_MODEL_FA.md`. Four host-side
  guards are load-bearing and mirrored by static tests in
  `tests-js/privacy-audit.test.js`: a bridge message is accepted only when the
  sender document (`e.Source`) is `https://shavin.local`, `WebResourceRequested`
  answers 403 to any `http|https|ws|wss|ftp|file` request whose host is not the
  app host (`data:`/`blob:` stay allowed), the save `reason` is normalized to
  `change|migration` by `BridgeMessageValidator.ReadSaveReason` before it is
  logged, and `openAttachment` re-checks `AttachmentPolicy.IsBlockedExtension`
  on the stored copy. The attachment blocklist now also covers active content
  (`html`, `htm`, `xhtml`, `svg`, `mht`, `mhtml`, `swf`, `chm`, `hlp`), macro
  documents (`docm`, `xlsm`, `pptm`) and package/disk images (`msix`, `appx`,
  `iso`, `vhd`, `vhdx`) in both `AttachmentPolicy.cs` and `attachments.js`.
  `importDocument` validates the raw container types before `upgradeData`, so a
  file with `events: "nope"` is refused instead of becoming an empty calendar.
  The CSP drops `style-src 'unsafe-inline'` and adds `media-src`,
  `worker-src`, `manifest-src` `'none'`. Logs stay content-free: only codes,
  counts, booleans and app paths, sanitized by `LogSanitizer`. The Iran holiday
  dataset still carries `licenseStatus: unconfirmed` and renders as
  `partial`/`unofficial` (R-15); Windows WebView2 policy validation is still
  NOT RUN.
- Active-surface rendering (P8-06 / PERF-01, R-11) is the render contract:
  `js/ui/render-plan.js` is pure and returns which of the three trees (`dock`,
  `popup`, `full`) one repaint must build, `paintActiveSurface()` in `app.js`
  is the only painter that `refresh()` and `render()` use, and a surface is
  rendered when its mode becomes active. A hidden surface is never rebuilt, so
  the popup's month grid and the full surface's 900-day index no longer run in
  dock mode. The shared chrome (the body-level focus ring and the dock button's
  accessible name) lives in `syncDockChrome()` and is updated in every mode, so
  skipping a surface never skips it. No data, schema, preference or visual
  change. Measured before/after numbers, budgets and the remaining hotspot (the
  dock badge expands every recurring event, ~48 ms at the 5 MB cap) are in
  `docs/PERFORMANCE_FA.md` and `docs/evidence/perf-*.json`; re-run with
  `npm run benchmark:perf`. Guarded by `tests-js/render-plan.test.js`,
  `tests-js/browser/perf-profile.mjs` and the Core
  `Saving_a_large_document_stays_inside_the_documented_budget` theory (2 MB and
  5 MB through the real `DataFileStore`, 1 s ceiling).
  Windows WPF/WebView2 profiling is NOT RUN.

- Recurrence expansion only walks the requested window (PERF-01 follow-up): in
  `js/core/recurrence.js`, `candidateDates` takes an optional `rangeStartISO`
  and, for `DAILY`/`WEEKLY`, starts at the first step at or after it; the step
  index is still a multiple of `interval` from `DTSTART`, so the phase is
  unchanged. `expandOccurrences` passes it only when `rule.count == null`
  (a COUNT series must be counted from `DTSTART`); `UNTIL`, `EXDATE`,
  `RECURRENCE-ID` overrides and `RDATE` are untouched. `maxOccurrenceSpanDays`
  and `OCCURRENCE_LOOKBACK_DAYS` (370) are pure and exported, and
  `occurrencesInRange`/`eventsForDate` use that span instead of a fixed 370-day
  lookback, so a one-day query (the dock badge, a reminder poll) no longer
  expands a year of history it would discard. Non-recurring events are pushed
  regardless of `rangeStart`, so a long single event is still seen. Guarded by
  the differential "windowed == full-history" and lookback tests in
  `tests-js/recurrence.test.js` and the spanning-occurrence assertion in
  `tests-js/browser/perf-profile.mjs`; measured before/after is in
  `docs/PERFORMANCE_FA.md` and `docs/evidence/perf-expansion-*.json`.
  Windows WPF/WebView2 timing is still NOT RUN.
- Long synchronous work is sliced, never moved off the main thread (ADR-018):
  `worker-src 'none'` and `connect-src 'self'` stay as they are, and no
  `new Worker`, `importScripts`, `SharedArrayBuffer` or `navigator.serviceWorker`
  exists anywhere under `src/`. `js/core/task-budget.js` is pure and owns the
  documented numbers `CHUNK_BUDGET_MS` 8, `LONG_TASK_WARN_MS` 50 and
  `CHUNK_REVIEW_TARGET_MS` 200 (the review condition: work that slicing cannot
  finish under 200 ms reopens the worker decision) plus
  `planChunks`/`planChunkSizes`, which refuse an unusable estimate instead of
  guessing. `js/ui/chunked.js` runs a list or a generator between slices with an
  injectable clock/scheduler (the default hand-off is
  `requestIdleCallback(cb, { timeout: 4 })`, `setTimeout(cb, 0)` where the API is
  missing — a large idle timeout multiplies the wall time, see the doc), reports
  `processed/total/ratio/chunk/chunkMs/done/aborted`, honours an `AbortSignal`
  and exposes `maxChunkMs`/`longTask` on the run, so a slice above the floor is
  reported rather than hidden. The core stays pure and only publishes its steps —
  `searchIndexSources`/`buildSearchIndexFromSources`, `icsParseSteps`
  (`ICS_STEP_LINES` 400, `ICS_SCAN_WINDOW_CHARS` 64 KB unfold windows that never
  end on a fold), `prepareReport`/`finishReport` (`REPORT_EVENT_SLICE` 100 plus
  one step per metric group) and `prepareReview`/`finishReview` — and the
  synchronous entry points drain the same steps, so a sliced run and a
  synchronous run produce the same bytes. `js/ui/chunked-work.js` is the one
  orchestration layer, `App.derivedModel` returns `{ model, pending, progress }`
  and caches the finished model per document version and clock minute (max 8)
  while `invalidate()` aborts a run in flight, and `importICS` shows a progress
  dialog whose cancel writes nothing. Above `CHUNK_MIN_WORK_ITEMS` (1000 records)
  or `CHUNK_MIN_TEXT_BYTES` (64 KB) the sliced path runs; below it the previous
  synchronous call is untouched. The save, backup, migration and sharding path is
  deliberately NOT sliced, so write order, atomicity and `schemaVersion` are
  unchanged. `taskWorkState` now accepts the `taskIndex` map as well as the list,
  and the review builds it once (rebuilding it per row was quadratic: 2.9 s at
  5,000 tasks, 48 ms with one index). Guarded by `tests-js/task-budget.test.js`
  (the numbers against this file and `docs/PERFORMANCE_FA.md`),
  `tests-js/chunked.test.js`, `tests-js/chunked-parity.test.js` (5,000-record
  index, ICS read, report and review against the synchronous build),
  `tests-js/privacy-audit.test.js` and `tests-js/browser/chunked-import.mjs`
  (a 4.79 MiB / 15,000-event read paints ≥5 animation frames — measured 30,
  against 0 for the one-shot read — plus progress, a cancel that writes nothing,
  the small file staying synchronous and the review/report pending state); docs
  live in the
  "بودجه کار همگام" section of `docs/PERFORMANCE_FA.md` and ADR-018 of
  `docs/ARCHITECTURE_FA.md`. Measured on Linux/Chromium only — Windows
  WPF/WebView2 responsiveness is still NOT RUN.

- Responsive layout and overlay stacking (Phase 4 / UI-01…UI-04, SET-06) is the
  visual contract for the three window boxes: `.popup-head` sizes its action
  track from its five 31 DIP buttons (`32px minmax(0,1fr) auto`, never a fixed
  `104px` column that squeezed them to ~19px at 360 DIP), `.popup-foot` wraps
  instead of squeezing its primary button, `body.show-week-numbers .popup`
  repeats the eight-column month grid (48 cells) and `renderPopup()` emits the
  matching `#` weekday header, `.settings-grid` collapses to one column below
  720px (the popup is 360–460 DIP) and `.session-editor-grid` uses
  `auto-fit minmax(96px,1fr)`. Below 560px of height `.calendar-stage` and the
  popup content scroll (`overflow-y:auto`, `.month-view{flex:1 0 auto;
  min-height:min-content}`, `.popup-content`, popup day 30px, sticky
  `.popup-foot`) instead of being clipped by a parent that hides its overflow.
  The responsive architecture keeps Windows DPI in the manifest, layout in
  viewport/container queries and fluid Grid/Flexbox tracks, and user text in
  `--font-scale`; it never multiplies those layers with `devicePixelRatio` or
  a whole-surface scale transform. `.popup-content` owns popup scrolling so the
  header and footer do not cover the note. The stack is `.quick-menu` 60 < `.reminder-tray` 110 <
  `.modal-backdrop` 120 < `.toast` 130: a dialog covers the interactive
  reminder card (its focus trap cannot reach it) and the toast stays readable
  but is `pointer-events:none` so it never swallows a dialog click; in the popup
  the tray sits 64px from the bottom so the footer and the capture footer stay
  free, and it hides while the capture panel is open. `js/ui/overlay-fit.js` is
  pure and decides whether a body-level notice fits (`OVERLAY_MIN_WIDTH` 240,
  `OVERLAY_MIN_HEIGHT` 160): in dock mode (76–100 DIP) a toast or reminder card
  is queued (max 3, error > warning > success, newer wins at equal rank) and
  `flushDeferredOverlays()` shows it on the next non-dock mode or `resize`, so a
  reminder is still delivered (`meta.firedReminders`) and only its card waits.
  No data, schema or preference change. Guarded by
  `tests-js/overlay-fit.test.js`, `tests-js/responsive-layout.test.js`,
  `tests-js/browser/responsive-layout.mjs` and
  `tests-js/browser/responsive-architecture.mjs` (the six Full widths, the Snap
  and narrow boxes, every text size and density, RTL/LTR, forced colours and a
  `deviceScaleFactor` simulation); docs live in
  `docs/RESPONSIVE_LAYOUT_FA.md`. Chromium viewports mirror the DIP boxes
  (popup 360×600/400×650/460×720, full 1100×664/1100×712/1100×780, 984×528 at
  125 %, 895×469 at 150 %, maximized 1366×768, fullscreen 1920×1080); real
  WPF/WebView2 window states and system DPI are NOT RUN.

- Layout polish (popup and full) keeps the content above the fold without
  changing data or preferences: the popup day note is a compact two-line field
  (`44px`, grows with content to `132px`, then scrolls) whose header carries the
  label, the autosave state and the clear action on one row, so the month grid
  and event list take the leftover height at 360×600/400×650/460×720. The full
  toolbar is three flex groups (date navigation, create actions, calendar
  interchange) and `.view-tabs` holds only the five calendar tabs, so no spacer
  pushes the create group and nothing overflows at 960/1366/1920 widths; below
  720px the tabs and the toolbar wrap internally, and the seven supporting pages
  are in the twin button's menu (ADR-019) instead of the strip. The day panel body
  (`#dayPanelBody`) is the scroll container, ordered events → tasks → status and
  priority filters → note → companion clocks → trading sessions, with 70px
  minimum list heights and a bottom fade (`.day-panel-fade`, cleared at
  `at-end`) that only appears while more content remains. At 1366×768 the task
  filters and the note are inside the panel without scrolling. The note header
  (`.note-head`) is one stable one-line header (measured 19.2px, asserted at
  ≤22px) at the 257px panel width: the label
  and the save state keep their words (`white-space: nowrap`), and the byte
  meter — which already carries the full `X MB / 5 MB (%)` reading plus its
  85/95 % advice in `title` and `aria-label` — takes the remaining width and
  truncates, so the three items never land on two misaligned rows. Guarded by
  `tests-js/browser/layout-polish.mjs` (which measures the header height in
  every full-surface state, including the 1100px month panel) and
  `tests-js/browser/ui-polish.mjs` (the panel body order); screenshots live in
  `docs/screenshots/ui-polish/`; docs live in
  `docs/RESPONSIVE_LAYOUT_FA.md`. Real WPF/WebView2 window states and system
  DPI are still NOT RUN.

- Header and toolbar icons are one inline SVG set, not font glyphs or colour
  emoji: `index.html` declares every `#icon-<name>` symbol once in a 24×24
  sprite, `js/ui/icons.js` builds the `<svg><use>` pair (and lists the names),
  and `.icon` in `style.css` owns the shared 18px box, 1.8 stroke, `fill:none`
  and `currentColor`. The quick menu, event actions, reminder/settings/trade
  remove buttons and the review/report month navigation use the same set.
  `aria-pressed="true"` has a shared accent state, and the pin additionally
  fills its glyph when pinned. The painted header buttons stay 31 DIP (34 DIP
  elsewhere) but an invisible `::after` pad and the 7px header gap give every
  icon control a 36×36 pointer target without overlapping a neighbour; popup
  day cells reach 36px the same way, and `.segmented button`, `.month-label`
  and the popup note-clear action are 36px high. Icon-only controls keep a
  localized `title` and `aria-label` from `i18n.js` in both languages. No data,
  schema or preference change. Guarded by `tests-js/icons.test.js` and
  `tests-js/browser/icon-targets.mjs` (popup, full toolbar and settings header
  at 1280×800 and 960×700, both locales).

- Full-surface view navigation is five tabs plus one twin button (ADR-019),
  not a flat strip: `js/core/view-nav.js` is pure and is the one table —
  `PRIMARY_VIEWS` (`month`, `week`, `day`, `year`, `agenda`), `SECONDARY_GROUPS`
  (`today` → `nownext`/`inbox`/`focus`, `analysis` →
  `history`/`review`/`reports`/`trades`), `SEARCH_VIEW`, `ALL_VIEWS` and
  `VIEW_SHORTCUTS` (`1`…`9`, `0` = search, unchanged) — and `index.html`
  declares only the five tabs. `#viewMore` is a twin button in the first toolbar
  group (`.toolbar-nav`) that shows the **active view's** name and glyph and
  paints `aria-current` on a supporting page, so a page without a tab still says
  where the reader is; `#viewMenu` is a `body` child (`role="menu"`, two
  `role="group"`s with `aria-label`, `role="menuitemradio"` + `aria-checked`
  rows, each row printing its digit) clamped by the pure `placeViewMenu`, which
  prefers below, flips above and shrinks inside the viewport. The tab strip keeps
  its P7-04 contract (one Tab stop, roving tabindex, Arrow/Home/End mirrored by
  direction, `aria-selected`) and the menu is the second stop: Arrow/Home/End
  move, Escape and Tab close it and return focus to the button, an outside press
  closes it, and `#calendarStage` is labelled by the active tab or by
  `#viewMore` on a supporting page. Search has no tab and no menu row: the header
  control (`#fullSearch`), `0` and `Ctrl+F` open `viewMode = 'search'`, and
  Escape or the page's own `#searchBack` returns to the view it was opened from.
  `setView` accepts every id in `ALL_VIEWS`, `document.body.dataset.view`
  mirrors the page, and digits go through `viewForShortcut`, so no view and no
  shortcut was removed, nothing new is stored (no data, preference or schema
  change) and the global arrow keys are untouched. Every browser suite navigates
  with `openView(page, id)` from `tests-js/browser/support/open-view.mjs`, so no
  suite depends on tab markup. Guarded by `tests-js/view-nav.test.js` and
  `tests-js/browser/view-nav.mjs` (≤2 clicks per view, twin-button name and
  `aria-current`, menu keyboard and focus return, 400×650 with no sideways
  scroll and no clipped label, menu inside the viewport, the three search entries
  and the way back, direct `setView`, 5 tabs = 1 Tab stop + the button = 1), with
  `tests-js/browser/accessibility.mjs` and `layout-polish.mjs` updated; docs live
  in `docs/ARCHITECTURE_FA.md` (ADR-019). Real WPF/WebView2 navigation is NOT RUN.

- Calendar navigation chevrons follow the reading direction (SHV-09): every
  previous/next control in the Popup and Full surfaces — the popup month
  chevrons, the full month/week/day chevrons and the dynamically rendered
  review/report period chevrons — carries `data-calendar-nav="prev|next"`, and
  one scoped rule
  (`[dir="rtl"] [data-calendar-nav] .icon{transform:scaleX(-1)}`) mirrors only
  those icons, so RTL Previous points right and Next points left while LTR keeps
  its direction. The glyph symbol, `aria-label`, id and click handler are
  unchanged, and a disclosure, dropdown, task-link or decorative chevron without
  the marker is never flipped. No data, schema or preference change. Guarded by
  `tests-js/nav-chevrons.test.js` and `tests-js/browser/nav-chevrons.mjs`
  (popup and full month/week/day in fa and en, review/report, plus an unmarked
  decoy chevron). Real WPF/WebView2 rendering is NOT RUN.

- Calendar day readability (UI-06) is one token-based contract for the popup and
  the full month grid. The secondary Gregorian number is `--fs-9` at 500 weight
  beside the day number in the popup (the 34px cell keeps the date row on one
  line so the presence dots own the bottom edge) and `--fs-10` inside
  `.month-view`, never the old 7/8px caption, and it keeps `--muted` so it
  clears 4.5:1. An out-of-month day (`.day.outside`, `.mini-day.outside`) is
  de-emphasised by its text colour (`--outside`, `--outside-faint`, `--outside-red`,
  `--outside-gold`, one block per theme) instead of an opacity on the whole
  cell, because `opacity:.38`/`.25` also faded the number itself. Those four
  tokens are text, not decoration, so each one holds WCAG AA (4.5:1, and 5:1 in
  the dark family) against every effective cell surface — the light theme used
  to paint 3.39:1 and Nordic 3.22:1 — while the weekend hue, the holiday hue and
  their dotted underline/`◆` mark keep their meaning at 3:1 or better for the
  non-text marks. The state language is shared by both grids and by the week/day
  headers: today is a filled accent marker behind the number
  (`.day.today .num`, `.col-head.today .dnum`), the selected day is a 2px
  accent ring around the cell (`.day.selected`, `.col-head.selected`), and a
  day that is both keeps the fill and the ring; `renderWeek`/`renderDay` add the
  `selected` header class. `.day-mark` sits at the inline end so the marker
  never covers it, and forced colours keep the marker and the ring. No data,
  schema or preference change. Guarded by
  `tests-js/browser/day-readability.mjs`, which measures the computed sizes,
  the composited contrast and the 960x700 / 1366x768 / 1920x1080 layout in RTL
  and LTR; screenshots live in `docs/screenshots/ui-polish/`. Real
  WPF/WebView2 rendering is NOT RUN.
- Every selection ring is inset, never drawn outside the box that clips it
  (SHV-10). The week/day header sits flush against `.calendar-stage`, which
  carries `overflow:hidden` (and scrolls at a short height), so the old
  `outline-offset:1px` lost the top edge and, in the day view where the header is
  the whole width, both inline edges; `.week-head .col-head.selected,
  .day-head .col-head.selected` now uses `outline-offset:-2px`, the same
  geometry as `.day.selected`. The ring inside the border box means no padding
  and no `overflow` change anywhere (never on `.full` or `html,body`), and the
  header keeps the row height and the column tracks it shares with the all-day
  row. Selection is an `outline` while `:focus-visible` is the `--focus`
  box-shadow, so a focused selected header shows both. The active tab is
  untouched where it was already correct: `.tab.active` selects with the inset
  `--selection-ring` shadow (every theme's token starts with `inset`), and only
  the forced-colours system `outline` needed the same negative offset, because
  below 720px `.view-tabs` is a horizontal scroller with `overflow-y:hidden` and
  cut that ring top and bottom; system `Highlight` colours stay. Guarded by
  `tests-js/day-readability.test.js` (the inset contract without Chromium) and
  `tests-js/browser/selection-rings.mjs` (every clipping ancestor and the
  viewport, all six themes, RTL/LTR, 1366x768 / 1100x640 / 960x700 / 700x700 and
  forced colours, plus the unchanged row height and shared column tracks);
  screenshots live in `docs/screenshots/ui-polish/selection-rings-*.png` and the
  contract is described in `docs/RESPONSIVE_LAYOUT_FA.md`. Real WPF/WebView2
  rendering is NOT RUN.

- Visual acceptance (VISUAL-QA-01) has two layers and one evidence set.
  `tests-js/visual-redesign.test.js` is the fast layer: every theme block must
  redeclare the whole surface token set, Ember Dusk (`--bg` `#14100f`,
  `--accent` `#ff9e78`) and Warm Paper (`--bg` `#f7f1e8`, `--accent` `#ab3f24`)
  stay warm, high contrast stays neutral with `--accent` `#ffd400`, no component
  keeps a literal hex (the allowances are the label fallback
  `var(--on-accent,#fff)`, the six `body.web` ambient gradients and the theme
  picker's own preview swatches), the floating surfaces share the same
  theme-owned radius (24px in Ember Dusk) and the full surface stays square;
  all six theme blocks (Ember Dusk, Warm
  Paper, Obsidian, Midnight, Nordic, high contrast) must also declare the island
  depth tokens, so no capsule falls back to the dark surface.
  `tests-js/browser/visual-redesign.mjs` is the painted layer: in Persian RTL
  and English LTR across all six themes it measures the dock capsule
  in its native box (the painted island is exactly 118×58 / 140×64 / 156×72 px
  inside the 126×66 / 148×72 / 164×80 DIP window, so the 4 DIP transparent
  frame is on all four sides, ≥1.8:1 horizontal proportions, a full pill radius
  and never the old 33 %, mark and indicator inside the pill, no clipped
  clock/day/month line, a badge that stays inside the capsule and never reaches
  the clock — and that it is not centred as a floating desktop surface but
  follows the host's edge-anchored box), the
  popup (42 cells, equal columns and rows, weekday header over its column,
  header/footer buttons inside the surface and not overlapping, list above the
  footer, 44–132px note), the full surface (three toolbar groups that do not
  overlap, 42 cells with equal columns/rows and 54px minimum, day panel ≥260px,
  stage and panel never intersecting) and the settings dialog (label/control
  pairs that never overlap, 20px checkboxes, no sideways scroll), plus that
  today paints the theme accent and every surface actually changes between
  themes. `tests-js/browser/theme-identities.mjs` adds the computed-style layer
  (2,419 checks across the six identities and both locales) for the same token
  contract. Reference images come from `scripts/ui-screenshots.mjs`, which is
  locale-aware (`--locales fa,en`) and theme-complete (all six IDs by
  default) and `--core-only` writes 84 frames to
  `docs/screenshots/ui-polish/theme-identities/<surface>-<locale>-<theme>.png`
  for seven surfaces — settings is captured from the top of the dialog, on the
  appearance group and as an isolated picker, because one frame of a dialog
  taller than the screen reads as clipping — hiding the transient toast and
  answering every mock-host request so a "not available" notice never lands in
  a shot. `docs/evidence/visual-review-*.md` records the historical and
  six-theme reviews (result per criterion, accepted scroll affordances and
  what stays NOT RUN); the unit test fails without a review. Both layers are
  Chromium evidence only: the
  native rows live in section ۳-د of
  `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` and in the `VISUAL-REDESIGN` status
  row, which stays `NOT RUN` until a Windows record exists. Docs live in
  `docs/APPEARANCE_FA.md`.
- Installer upgrade/repair/rollback (P8-07 / REL-01, R-17) is one staged file
  transaction in `installer/ShavinCalendar.nsi`: the new build is extracted to
  `<InstallDir>.__stage`, verified, the installed tree is renamed to
  `<InstallDir>.__previous`, the staged tree is renamed into place, and the
  backup is deleted only after registration and verification. Every later
  failure — and `.onInit`/`.onInstFailed` after a killed run — restores the
  previous version and sets a distinct `SetErrorLevel`, so `/S` callers see the
  failure. `Setup.exe /repair` re-runs the same transaction;
  `Uninstall.exe /repair` (registered as `ModifyPath` with `NoRepair` 0)
  rebuilds shortcuts, the uninstall entry and `install.log` without touching
  files or data. User data and backups stay in `%LOCALAPPDATA%\ShavinCalendar`:
  no install path writes there, uninstall keeps it by default
  (`MB_DEFBUTTON2` + `/SD IDNO` + `IfSilent`), only an explicit "Yes" removes
  it, and `ShavinValidateInstallDir` refuses a directory that is (or contains)
  the data folder or is a drive/UNC root. A running instance is stopped with
  `--quit` and a 10 s wait before any `taskkill /F`, no desktop shortcut is
  created, every `MessageBox` carries `/SD`, and an upgrade keeps a startup
  entry the user had turned off. Guarded by `tests-js/installer-contract.test.js`
  (static contract plus a real `makensis` compile when available) and the
  Windows harness `installer/tests/Invoke-InstallerScenarios.ps1`; docs live in
  `docs/INSTALLER_LIFECYCLE_FA.md`. Windows execution is NOT RUN.
- The installer documentation payload is an explicit allowlist (SHV-13), never
  `File /r "..\docs\*.*"`: `ShavinCalendar.nsi` ships only `README_FA.md`,
  `INSTALL_FA.md`, `INSTALLATION_TROUBLESHOOTING_FA.md`, `USER_GUIDE_FA.md`,
  `PRIVACY_FA.md`, `THIRD_PARTY_NOTICES_FA.md`, `RELEASE_NOTES_FA.md` and
  `KNOWN_LIMITATIONS_FA.md` plus `LICENSES/` and `VERSION.txt`. Screenshots,
  `docs/evidence`, `docs/history`, `handoff/`, generated visual references and
  engineering audits stay in the repository and release artifacts, never in the
  installed tree. `DOCS_DIR`/`LICENSES_DIR` stay overridable so
  `tests-js/installer-contract.test.js` compiles against a throwaway docs tree,
  asserts the exact list, proves a 2 MB screenshot does not grow the Setup, and
  proves a missing required document fails the compile. The Linux comparison is
  in `docs/evidence/shv-13-installer-docs-payload.md`; it is not a Windows
  installer-size claim.
- Windows installer lifecycle smoke (SHV-16) executes what the compile tier only
  builds, but never at the cost of the real machine: the nightly
  `installer-lifecycle` job (`windows-latest`, 30 min) publishes the win-x64
  app, compiles the Setup and runs `installer/tests/Invoke-InstallerSmoke.ps1`,
  which installs into `RUNNER_TEMP\shavin-installer-smoke\install-<run-id>` and
  refuses to start when that path is not inside the work root, when the work
  root overlaps the default install directory or the data folder, or when the
  recorded `InstallLocation`/`InstallDir` is foreign. Six scenarios
  (`fresh-install`, `upgrade`, `repair-state`, `full-repair`, `rollback`,
  `uninstall`) each report `pass`/`fail`/`not-run`; a `fail` exits 1 and fails
  the job, an unavailable WebView2 runtime or a runner that does not block the
  directory rename reports `not-run` instead of inventing a result. Every delete
  goes through `Assert-SandboxPath`/`Assert-ShellOwnedPath`, the two HKCU keys
  are exported and re-imported, the product's Run value is removed and every
  other Run value is only compared, and the data folder plus the default install
  folder are hashed before and after (any change makes the report `fail`). The
  report (`report.json`, `report.txt`, sanitized `logs/`) is uploaded as
  `installer-lifecycle-report`. `js/core/release-gate.js` keeps six separate
  evidence levels (`EVIDENCE_LEVELS`: `nsis-compile`, `installer-lifecycle-ci`,
  `wpf-webview2-runtime`, `interactive-ui`, `manual-user-machine`, `signing`),
  so a green smoke test can never be read as WPF/WebView2, interactive UI,
  signing or manual evidence and the `windows-installer` gate still needs a
  user-machine record. Guarded by `tests-js/installer-lifecycle.test.js`
  (fixtures under `tests-js/fixtures/installer-lifecycle/`, plus the executable
  `isolation-probe.ps1` that loads the guard functions by AST when `pwsh`
  exists); docs live in `docs/INSTALLER_LIFECYCLE_FA.md` §۸-الف,
  `docs/RELEASE_QA_GATES_FA.md` §۲-۲ and `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`.
  The first Windows run is NOT RUN in this checkout.
- Release gates and the evidence package (P8-08 / REL-02, HOL-01, ADR-012) are a
  derived decision, not a typed label: `js/core/release-gate.js` is pure and
  evaluates ten gates (automated suites, Windows runtime / installer /
  accessibility / backup-restore / performance, artifact checksums, open P0/P1,
  signing, holiday licence) from records that have to exist, so a missing record
  is `not-run` and never `pass`. `scripts/release-gate.mjs` is the only collector
  (artifact bytes, `SHA256SUMS.txt`, `docs/RELEASE_MANIFEST.json`,
  `docs/evidence/windows/*.json`, holiday metadata, `docs/evidence/suites.json`,
  `artifacts/installer-lifecycle/report.json`) and writes
  `docs/evidence/release-gate.json`; `--markdown` renders the six evidence levels
  (SHV-16) for a `GITHUB_STEP_SUMMARY` and `--installer-lifecycle` moves the
  lifecycle report path. `stable` needs all ten gates,
  `release-candidate` needs the five `release` gates (so an unsigned build can be
  an RC), everything else stays `developer-preview`, and the `-unsigned` suffix
  follows the absence of a verified signature. The evaluated label is compared
  with `VERSION.txt` and the manifest, and `--strict` fails packaging when a
  declared artifact is missing or its SHA-256 disagrees. A Windows record must
  name `os`/`build`/`architecture`/`webView2`/`dpiScales`/`scenario`/`result`/
  `evidence`/`testedAt`/`commit`, cover every claimed Windows version, and point
  at a file that exists. Windows evidence is still NOT RUN, both holiday datasets
  are `unconfirmed`, there is no certificate, and the manifest's artifact hashes
  are historical (not re-verifiable in a source checkout). Guarded by
  `tests-js/release-gate.test.js` and `tests-js/windows-validation-docs.test.js`
  (Windows build/compile/runtime/installer/signing status matrix and workflow
  scope); docs live in `docs/RELEASE_QA_GATES_FA.md` and
  `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`.
- Release signing is derived from verification, never asserted (SHV-17, R-18):
  `js/core/signing.js` is pure and owns the policy (`REQUIRED_SIGNED_ARTIFACTS`
  for `ShavinCalendar.exe`, `ShavinCalendar.dll`, `ShavinCalendar.Core.dll` and
  the Setup; the portable/master ZIPs are covered transitively, `Uninstall.exe`
  stays a documented gap), the secret names (`AUTHENTICODE_PFX_BASE64`,
  `AUTHENTICODE_PFX_PASSWORD`), `TIMESTAMP_AUTHORITY` (`HTTP` RFC 3161, `/tr` +
  `/td SHA256`), `planSigning` (a preview run skips and never fails without a
  certificate, a run that requires signing fails closed),
  `validateSignatureRecord`/`evaluateSignatureEvidence` (a record is a signature
  only for the bytes it was verified against, with a signer identity and a
  timestamp) and `signingStatusLabel` (the `-unsigned` suffix follows
  verification only). `scripts/windows/Invoke-AuthenticodeSigning.ps1` is the
  only signer: it reads the two secrets from the environment, decodes the PFX to
  `$env:RUNNER_TEMP` under a random name, imports it to `Cert:\CurrentUser\My`
  and deletes the file again, signs by thumbprint with `signtool sign /fd SHA256
  /sha1 … /tr … /td SHA256`, verifies with `signtool verify /pa /all` plus
  `Get-AuthenticodeSignature`, writes
  `artifacts/signing/signature-verification.json` and removes the imported
  certificate in `finally`, so the passphrase never reaches a child process
  command line. The step runs only in the `package` job of
  `release-windows.yml`, inside the protected `release-signing` environment and
  after the validation tier, and before `make_portable.py`/`make_manifest.py`/
  `release-gate.mjs --strict`, so the published hashes describe the signed
  bytes; PR and nightly workflows read no secret at all. `release-gate.mjs`
  re-hashes every recorded path (`stale-evidence` is a `fail`, a missing record
  is `not-run`), and `--strict` fails closed when signing is required
  (`--require-signing`, `SHV_REQUIRE_SIGNING=1` or `Signing required: yes`).
  `scripts/release_signing.py` mirrors the same rules for `make_manifest.py`
  (derived `signed` + `signature` block), `make_portable.py` and the label
  suffix, and a Node test keeps both implementations on the same fixtures.
  Guarded by `tests-js/signing.test.js`, the updated
  `tests-js/release-gate.test.js` and the workflow-scope test in
  `tests-js/windows-validation-docs.test.js`; docs live in
  `docs/SIGNING_FA.md`. No certificate is committed, no secret is printed, real
  `signtool` execution and Windows SmartScreen are NOT RUN, and a preview build
  stays `developer-preview-unsigned`.
- Typography and control polish (UI-08) is one token system, not per-screen
  overrides: `--control-h` 36px (`--control-h-sm` 30), `--control-radius`/
  `-lg`/`-sm`, `--control-px`, `--label-weight`, `--heading-weight` and the
  `--leading-tight`/`-snug`/`-body`/`-relaxed` scale live in `:root`, and
  buttons, fields, selects, segmented and weekday controls, filter chips and
  dialog actions read them, so a dialog never mixes a 45px select with a 36px
  button or a 28px reset beside a 34px field. Labels are `--fs-12` at weight
  500, hints `--fs-11` with `--leading-body`, dialog headings `--fs-19` with
  their own track clear of the close control, and supporting metadata has a
  10px floor (the calendar cells keep their measured 8/9/10px contract). Body
  copy stays 14 and every text-entry control reads `--fs-13` through one
  `:where()` rule, so a new field needs no own size; only the dense capacity
  metric keeps its 10px field. A radio is the same 20px box as a checkbox with
  a filled dot instead of a tick, a field ends a hover on the strong line and
  a keyboard focus on the accent line with the focus ring on every surface,
  and date labels are tabular so a month change does not shift them.
  The form column modifier is `span-full` (`formRow(..., { full: true })` keeps
  its option name): `full` is the surface class, so `form-row full` used to
  inherit the surface gradient, border, padding and shadow inside every dialog
  and distorted the editors. A checkbox row spans the settings grid as one
  40px card, the zone picker is a two-row grid, the session editor's native
  fields get the shared themed chrome, the accent swatch fills its box, and the
  theme choices carry a 14px `aria-hidden` preview chip of their own `--bg` and
  `--accent` (static values that mirror the theme blocks, so change them
  together), while the compact tier (task filter, trade link select, weekday
  toggles, period chips) is exactly `--control-h-sm`. `index.html` declares
  `assets/app.ico` so a page load never requests a missing `/favicon.ico`.
  `.head-actions` carries the 3.5px icon hit pad as padding (the header used to
  report 3px of scrollable overflow) and `.companion-label` uses
  `unicode-bidi:plaintext` so an IANA id truncates at its own end in RTL. No
  data, schema or preference change; guarded by the existing a11y, settings,
  icon and layout suites and the browser shot sets.

- Checkbox visibility (UI-05) is one contract across settings, editors, focus
  and trades: `--check-size` (20px) is the only size, so no surface keeps a
  15/16px override (the time-zone and session toggles used to). The checked
  state is a solid `background-color:var(--accent)` with a visible
  `border-color:var(--check)`, never a gradient, and `--check` is a literal per
  theme (dark `#2a1108`, light `#fff8f4`, high contrast `#000000`) that keeps at
  least 3:1 against that fill. The tick is a 4×8px border rotated inside the
  box; unchecked stays translucent and quiet. Hover, `:focus-visible`, disabled
  and `:indeterminate` states exist, `.form-row` excludes checkbox/radio from
  its text-field padding, and the label-less row toggles are wrapped in a
  `.check-hit` label for a comfortable target. A checkbox setting row is a card
  that hugs its own content (`.settings-grid > .form-row > .check-row`,
  `.settings-section > .form-row > .check-row` and the
  `#holidayCategoryToggles` chips use `inline-size: fit-content` with a
  `max-inline-size: 100%` bound), so a short label never paints a full-width
  empty clickable strip across the settings dialog; the 20px box and every id
  and handler stay unchanged. Guarded by
  `tests-js/checkbox-visibility.test.js`,
  `tests-js/browser/checkbox-visibility.mjs` and the checkbox-card width check
  in `tests-js/browser/ui-polish.mjs`; before/after reference images
  live in `docs/screenshots/ui-polish/checkbox-*.png`.
- Interaction states are shared tokens, not per-surface patches (UI-07):
  `--surface-hover`/`--surface-pressed` carry the perceivable hover and press
  tint in every theme, `--scrollbar-track`/`--scrollbar-thumb`/
  `--scrollbar-thumb-hover` drive slim rounded scrollbars
  (`scrollbar-width:thin`/`scrollbar-color` plus `::-webkit-scrollbar`, with a
  scroll container lifting its thumb on hover), and `--focus` is re-declared
  in the light and high-contrast blocks so the ring follows the theme accent
  instead of the dark `:root` value. `:focus-visible` paints the accent ring
  with `!important` over a control's resting shadow, `button` chrome is reset
  so the emoji pin cannot leak a UA ring, and buttons, tabs, day cells and list
  rows share one `:active` scale/tint. `prefers-reduced-motion` and
  `body.reduced-motion` cancel every transition and animation on those
  controls; forced colours keep the system ring. No data, schema or preference
  change.
  Guarded by `tests-js/browser/ui-polish.mjs`; screenshots live in
  `docs/screenshots/ui-polish/`. Real WPF/WebView2 rendering is NOT RUN.
- Motion is one short, restrained contract (UI-08): `style.css` owns
  `--motion-fast` 110 ms, `--motion-base` 150 ms, `--motion-ease` (no
  overshoot) and `--motion-nudge` 2px; the shared interaction list and the
  dialog scrim read those tokens, the dock capsule never moves (hover warms
  the ring and deepens the shadow, so the island cannot shift under the
  pointer and its native hit-test rectangle stays put), every button
  presses to 0.98, a view change is one 140 ms opacity/3px entrance
  (`view-enter` on `.calendar-stage`/`.day-panel`, only on a real `setView`
  change) and the settings dialog adds a 110 ms scrim under the 160 ms card. No layout property animates. `prefers-reduced-motion`, the
  stored `reducedMotion` and `body[data-theme="high-contrast"]` cancel every
  transition/animation and hover/press transform; the host mirrors the rule in
  `AnimateIn` from `_reducedMotion` (bridge action `motion`), the OS
  `prefers-reduced-motion` query and `SystemParameters.ClientAreaAnimation`/
  `HighContrast`, and high contrast also makes the native surface opaque
  (`OpaqueSurface`, no acrylic). Guarded by `tests-js/motion.test.js` and
  `tests-js/browser/motion.mjs`; docs live in `docs/MOTION_FA.md`.
- The one native window changes box between surfaces, so the page must not paint
  the previous surface in the new box (the reported dock residue):
  `beginSurfaceSwitch` marks `<body class="surface-switching">` before any
  `mode`/`close` request and `#app` is `opacity:0!important` only (paint-only,
  still hit-testable) until the host confirms through the distinct `host-mode`
  event or `window-state`; a stale confirmation is ignored and a 400 ms bound
  covers a lost message. `closeToDock()` paints the dock and only then calls
  `bridge.close()`, so the popup is never shown in the capsule box. In the host,
  `SetMode` calls `WindowEffects.SuspendBackdrop` + `ClearWindowRegion` before
  `ApplyPlacement` only on a real mode change (a same-mode re-placement keeps
  its effect, so tray activation and display changes do not blink the blur);
  `WindowSurface.Plan` (pure, Core) owns the shape signature,
  the dock/popup radius and the DPI scale — the dock radius is the whole window
  height (a full pill), never a fraction of a square box, and `ApplyWindowRegion`
  passes the capsule height — and it re-applies
  the effect, `SetWindowPos(SWP_FRAMECHANGED)` and `DwmFlush` only when the
  shape changed. No overlay, no topmost change and no fixed delay. Guarded by
  the Core `WindowSurfaceTests`, `tests-js/motion.test.js` and
  `tests-js/browser/motion.mjs` (which also measures the computed hover/press
  transform and the capsule hit-test after reveal); real WPF/WebView2 composition
  is NOT RUN, and the manual scenarios live in
  `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` §3-د.
- The native shell owns one window whose mode changes, so a state request must
  always reach a visible window: `SetMode` restores a minimized window before
  its same-mode early return, `ApplyFullscreenBounds` refuses the off-screen
  minimized rectangle, a native maximize of a dock/popup is reverted to
  `Normal`, a DPI change re-places an open popup without activating it, the
  popup's native corner radius scales with the monitor DPI, and a full or
  fullscreen live resize skips the per-event `SetWindowRgn` call. The page
  normalizes host flags through `js/ui/window-state.js` so a stale fullscreen
  message cannot mark the dock or popup as fullscreen, and
  `js/ui/resize-coalescer.js` runs the resize layout reads once per animation
  frame. WebView2 uses `CoreWebView2ScrollbarStyle.FluentOverlay` with a
  default-style fallback, the root `color-scheme` follows the page theme, and
  high contrast is a solid black palette. Guarded by
  `tests-js/window-state.test.js`, `tests-js/window-shell.test.js`,
  `tests-js/browser/window-state.mjs` and
  `tests-js/browser/high-contrast.mjs`; screenshots live in
  `docs/screenshots/high-contrast/`. Windows WPF/WebView2 runtime validation is
  still NOT RUN.
- The Full surface is a real Windows window and the Dock and Popup stay tray
  surfaces (WIN-WINDOW-01): one shared window and one
  `WebView2CompositionControl` are kept, and the non-client behaviour comes from
  `WM_NCHITTEST` answered by the pure `WindowFrameHitTest` in Core plus the
  `WS_SYSMENU`/`WS_MINIMIZEBOX`/`WS_MAXIMIZEBOX` bits applied only in full mode
  (they draw nothing on a `WS_POPUP` window, and `AllowsTransparency`/`WindowStyle`
  are never toggled at runtime because WPF does not support that and the dock and
  the popup need them). The outer 8 DIP is a resize
  border, the page-reported `.full-head` strip is `HTCAPTION` (native move, Aero
  Snap, double-click maximize), the three window buttons are
  `HTMINBUTTON`/`HTMAXBUTTON`/`HTCLOSE` (the last is what makes the Windows 11
  Snap Layouts flyout appear) and are answered by the host, and the page controls
  inside the strip are reported as client islands so a search or quick-view click
  is never a window move (the three window buttons stay native, so the page's
  `:hover` tint does not apply to them; their state is painted from
  `windowStateChanged` and Tab + Enter still works). The hit test is measured from
  the real client origin (`GetClientRect` + `ClientToScreen`), not the window
  rect's corner, because a resizable borderless window can carry a thin frame.
  The page reports the geometry only
  (`js/ui/window-chrome.js`, bridge action `windowChrome`) on mode change,
  re-render and resize, and clears it off the full surface; the host drops a
  report that does not match the current client box (2 DIP) or whose strip is
  not a caption, so a stale box can never swallow the surface, and the page drag
  stays the fallback. A first full opening with no saved placement opens
  **maximized** inside the work area with the 1100x780 box as its restore-down
  size, the presentation is persisted atomically with the box
  (`WindowPlacementText` `wp2|left|top|w|h|normal|maximized`, `wp1` still read as
  normal, fullscreen never written), a native maximize/restore is persisted from
  `StateChanged`, and a native move/resize is captured on `WM_EXITSIZEMOVE`.
  `WM_GETMINMAXINFO` keeps the maximized window inside the work area so the
  taskbar stays usable, and genuine fullscreen stays a separate state
  (`windowStateChanged.presentation` = `normal|maximized|fullscreen`, mirrored on
  `body[data-presentation]`). Guarded by the Core
  `WindowPresentationTests`/`WindowFrameHitTestTests`,
  `tests-js/window-chrome.test.js`, `tests-js/window-shell.test.js`,
  `tests-js/window-state.test.js` and `tests-js/browser/window-state.mjs`; docs
  live in `docs/WINDOW_EXPERIENCE_FA.md` and section ۳-د of
  `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md`. Real WPF/WebView2 window states,
  Snap Layouts and the system menu are still NOT RUN on Windows.
- The recurrence set opens with DTSTART: `expandOccurrences` in
  `js/core/recurrence.js` emits the DTSTART date as occurrence #1 even when a
  BYDAY/BYMONTHDAY/BYMONTH filter does not match it (RFC 5545 3.8.5.3), so it
  consumes one COUNT slot, honours UNTIL, and an EXDATE on it removes the
  occurrence without refunding the slot while a RECURRENCE-ID override on it
  still applies. Candidates are sorted and deduplicated before COUNT/UNTIL are
  applied, and a WEEKLY week is sorted chronologically, so `BYDAY=FR,MO` means
  Friday then the following Monday, never the order the tokens were written.
  Guarded by `tests-js/recurrence.test.js` and `tests-js/browser/integration.mjs`.
- Storage growth is implemented as transactional annual sharding (SHV-06 decided
  it, SHV-07 built it; ADR-016): the 5 MiB single document was reached at
  roughly 5,000 events (~980 canonical bytes each) or ~17,000 trade plans
  (~300 bytes each), so `events` and `trades` are stored in Jalali-year shards
  (`shards/g<NNNNNN>/<collection>-<JYYYY>.json`, key = `isoToJalali` of the
  record's own `start.date`/`date`, master and its nested overrides together)
  with the manifest (`shards`, format `shavin-shards`, version 1) in the core
  document, immutable generation folders, and the core document as the single
  commit point. `ShardedDocumentStore` in Core is the one writer: it stages a
  new generation, writes only the partitions whose records changed, hashes each
  shard, and replaces the core file last; a crash before that replace leaves
  only unreferenced files, and `RecoverIncomplete`/`CollectGenerations` delete
  them. `LoadAsync` merges every shard into one logical document and strips the
  manifest before the page sees it; a missing/damaged/duplicate shard makes the
  set read-only (`shard-missing`, `shard-damaged`, `shard-duplicate-id`, …)
  instead of silently loading part of it. `schemaVersion` is 5 so a v4 build
  opens a sharded document read-only instead of empty; the page's `upgradeData`
  chains v4→v5 with `migrateV4ToV5`, a version bump only (no ledger entry, fixed
  point). The 5 MiB per-file cap is unchanged (`MaxShardBytes = MaxDataBytes`,
  `SHARD_MAX_BYTES`), the aggregate budget is 20 MiB
  (`AppPaths.StorageTotalMaxBytes`, `TOTAL_STORAGE_MAX_BYTES`) and is reported
  as separate core/shard/Trash/attachment buckets by the `storageUsage` bridge
  action (`js/core/storage-health.js` `storageUsageRows`/`formatBytes`). The save
  path is bounded by that aggregate budget (`MAX_LOGICAL_DOCUMENT_BYTES` checked
  by `assertSavableDocument`) while `serializeData` keeps the 5 MiB single-file
  cap for export and legacy local storage, and the compact popup/full meter
  keeps that per-file reading while Settings shows the aggregate buckets.
  `BackupService` copies and re-hashes every referenced shard into the backup
  set and restores the whole set or nothing. Attachment files and ids do not
  move. Contract in `docs/STORAGE_GROWTH_FA.md`, decision in ADR-016, guarded by
  `tests-js/storage-growth-adr.test.js`, `tests-js/storage-sharding.test.js` and
  the Core `ShardLayoutTests`/`ShardedDocumentStoreTests`/`ShardedBackupTests`.
  Real Windows/WPF/WebView2 sharding, disk-full and interrupted-migration
  evidence is still NOT RUN.
- Two P3 audit follow-ups are **documents only** and change no code, so neither
  is a behaviour contract yet: `docs/SCREENSHOT_STORAGE_PLAN_FA.md` compares Git
  LFS, an artifact-only image set and a reduced reference set for the ~60 MB
  `docs/screenshots` tree, and names the one test that would have to move with
  the images (`tests-js/visual-redesign.test.js` reads the exact 84 theme frames
  and their `README.md` index); `docs/VIEW_NAVIGATION_PROPOSAL_FA.md` proposes
  grouping the 13 view tabs into calendar/work/analysis and lists the shortcut,
  deep-link (`data-view` stays untouched) and browser-suite consequences. The
  screenshot plan is still a proposal; the view-navigation proposal was decided
  as ADR-019 (five tabs + the twin button's grouped menu, search without a tab),
  and its `data-view` ids and digit shortcuts are unchanged.
- Updates are manual and offline (ADR-017): the app performs no network request
  at runtime, so the only update path is Settings → About, where one button asks
  the host to open the release page in the default browser. The address is the
  compiled `ReleaseInfo.ReleasesUrl`/`ReleasesHost` in
  `src/ShavinCalendar.Core/ReleaseInfo.cs`, mirrored by `RELEASES_URL`/
  `VERIFY_COMMAND_HINT` in `js/core/updates.js` and compared by
  `tests-js/updates.test.js`; the bridge allow-list gains only
  `openReleasesPage` and `appInfo`, and `MainWindow` re-checks
  `ReleaseInfo.IsCanonicalReleasesUrl` before
  `Process.Start(new ProcessStartInfo(ReleaseInfo.ReleasesUrl) { UseShellExecute = true })`
  (code-only log, `open-failed` on failure, no WebView2 navigation). The About
  panel shows the installed version (`version.generated.js`), build date and
  architecture (`appInfo`, read from the executable itself) and the data path,
  plus the explicit "this app does not connect to the internet" sentence and the
  `certutil -hashfile <file> SHA256` guidance; the browser build has no button
  and shows the address as selectable text. No new preference key, no schema
  change, no release-gate gate, and no startup/timer/retry check — an automatic
  background check is an ADR change, not a setting.
  `tests-js/privacy-audit.test.js` keeps `connect-src 'self'`/`worker-src
  'none'`, the single local holiday `fetch`, and the documented absolute-URL
  allow-list (SVG xmlns, link placeholder, `sourceUrl` check, signing timestamp
  mirror, release page). Docs live in `docs/UPDATES_FA.md` and ADR-017 of
  `docs/ARCHITECTURE_FA.md`, and the measured no-foreign-request capture
  (81 requests, all on the app origin) is
  `docs/evidence/adr-017-network-free.md`; the default browser, a manual install
  and a real SHA-256 check are NOT RUN on Windows.
