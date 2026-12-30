# Storage growth decision — evidence record (SHV-06)

Date: 2026-12-30
Scope: documentation and documentation-contract test only. No runtime storage
behaviour changed.

## What was decided

ADR-016 (in `docs/ARCHITECTURE_FA.md`) selects **annual sharding of `events` and
`trades`** over (A) a larger/compressed monolithic document and (C) SQLite. The
full contract is `docs/STORAGE_GROWTH_FA.md`: Jalali year key from each record's
own ISO date, manifest in the core document, immutable generation folders, the
core document as the single commit point, set-based backups, a 20 MiB aggregate
budget on top of the unchanged 5 MiB per-file cap, and `schemaVersion: 5` so a v4
build opens a sharded document read-only instead of empty.

## Measured trigger (this repository, canonical UTF-8 bytes)

Produced with `measureDocumentBytes`, `createDefaultData` and `normalizeEvent`
(the same functions the app uses):

| Record | Approximate canonical bytes | Records at the 5 MiB cap |
|---|---|---|
| One-hour event with Persian title/description | 980 | ~5,300 |
| Draft trade plan | 300 | ~17,000 |
| Empty document | 3,662 | — |

So the cap is a real multi-year ceiling for a heavy user, which is why the
decision is taken before the implementation.

## Automated evidence actually run in this environment (Linux)

| Command | Result |
|---|---|
| `node --test tests-js/storage-growth-adr.test.js` | 11 tests, 11 pass, 0 fail |
| `node --test tests-js/*.test.js` | 1185 tests, 1184 pass, 1 skipped, 0 fail |
| `npm run check` | `Syntax check passed for 143 files.` |

The new guard proves, executably:

- the documented Jalali year keys are what `isoToJalali` produces
  (`2026-03-20 → 1404`, `2026-03-21 → 1405`, `2027-03-20 → 1405`,
  `2027-03-21 → 1406`, leap Esfand 30 in 1403);
- the documented shard path pattern and examples match a real path builder;
- the capacity meter keeps its 70/85/95 % thresholds and an over-budget set is
  never clamped;
- the 5 MiB per-file cap, `schemaVersion: 4`, `DataFileStore` and `AppPaths`
  contain **no** shard code, so this PR cannot have changed runtime storage;
- the planned 20 MiB aggregate equals `MAX_JSON_IMPORT_BYTES` and still fits the
  21 MiB bridge envelope;
- every document touched by the decision states that it is not implemented yet.

## NOT RUN (with reasons)

- `dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj` —
  **no .NET SDK is installed in this environment** (`dotnet` is not on `PATH` and
  no SDK directory exists). This PR adds no C# code; the Core suite is unchanged.
- `npm run test:browser:all` — **Playwright/Chromium and `node_modules` are not
  installed** here. This PR changes no HTML, CSS or JS runtime file, so no
  browser surface changed.
- Real Windows/WPF/WebView2 behaviour (multi-file writes, antivirus locks, a
  synced data folder, power loss) — **NOT RUN**; it must be validated per
  `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md` when SHV-07 implements the layout.

Chromium and Linux evidence is never Windows runtime evidence.
