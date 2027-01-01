# P3 — Shavin UI Performance and Interaction Responsiveness Audit

Branch: `agent/P3-ui-performance` (base: `main` @ `cbd774b`).
Scope: focused performance audit of the JS UI — eliminate the measurable causes of
UI lag, sudden jumps, delayed button responses and unnecessary rendering. No
animations were added; the work removes work.

## 1. Identified root causes

The architecture already had two pieces of performance work to build on:

- **ADR-018 / `chunked.js` / `chunked-work.js`** — long synchronous jobs (ICS
  import, search index, reports, review) are sliced into the page's time budget
  between `requestIdleCallback`/`setTimeout(0)` turns. Preserved unchanged.
- **P8-06 / PERF-01 / `render-plan.js`** — a repaint renders exactly the active
  surface (dock/popup/full) instead of all three. Preserved unchanged.

The remaining causes of UI lag, found by reading the rendering and resize
coordination paths, were:

1. **Repeated full-stage DOM replacement.** `renderFull()` called
   `replace(stage, content)` on *every* repaint, rebuilding the entire calendar
   stage — a 42-button month grid, a 168-button year view, the day timeline, the
   agenda, etc. — even when the view, the selection and the document were
   unchanged. The 15 s clock tick, the 1 s focus heartbeat, a document save and
   the 60 s reminder poll all call `refresh()`, so a grid that was already
   correct was thrown away and rebuilt repeatedly.
2. **Repeated full-panel DOM replacement.** `renderDayPanel()` rebuilt the
   holiday, event and task lists on every full repaint, and
   `renderCompanionPanel()` rebuilt the zone clocks and trading-session states
   on every 15 s clock tick regardless of whether the displayed minute changed.
3. **Duplicate derived-calculation.** `beginVisibleRange()` rebuilt the whole
   occurrence index on every repaint of the same surface, even though the range
   and the document were unchanged.
4. **Forced synchronous layout in the dock.** `fitDockLines()` ran a
   read-write-read shrink loop (`scrollWidth`/`clientWidth` read, `fontSize`
   write) on every dock repaint, forcing a layout and a style recalculation per
   half-pixel step.

These are the "repeated unnecessary DOM replacement", "excessive full-surface
rendering", "duplicate refresh calls", "forced synchronous layout" and
"unnecessary work on hidden/active surfaces" causes in the brief.

## 2. Implemented fixes

All fixes preserve the ADR-018 chunking approach, introduce no Web Worker, relax
no CSP, and keep computation results byte-for-byte identical (the gates only
decide *whether* to rebuild a tree that would be identical anyway).

- **New pure module `js/ui/render-cache.js`.** The single decision of whether a
  tree must be rebuilt. A *signature* is a stable string over exactly the state
  that feeds a tree's DOM. `stageSignature`, `panelSignature`,
  `popupSummarySignature` and `companionSignature` are pure (no DOM, no clock),
  and `createRenderGate()` keeps the last signature per surface. No imports.
- **`renderFull()` gates the stage rebuild.** `replace(stage, content)` and the
  view dispatch now run only when `stageSignature(this)` changes. The chrome
  (tabs, labels, day panel, companion panel, status) still paints on every
  repaint, so nothing visible goes stale. An observability counter
  (`__stageRebuilds`) counts actual rebuilds for the perf harness.
- **`renderDayPanel()` gates the three list rebuilds** on `panelSignature`.
  The title, the note field and the (cheap) filter sync still run every repaint.
- **`renderCompanionPanel()` gates the rebuild** on the wall minute plus the
  configured zones/sessions, so the 15 s tick rebuilds at most once per minute.
- **`renderPopupSummaryOnly()` gates the summary + event list** on
  `popupSummarySignature`; the note field and save state still paint every call.
- **`beginVisibleRange()` reuses the occurrence index** when the range and the
  document are unchanged (`invalidate()` already nulls it on any data change, so
  a non-null index is always current).
- **`fitDockLines()` caches the fitted font sizes** keyed by the two lines and
  the appearance tokens that size the box (dock size, text size, density,
  theme). A cache hit restores the sizes directly and skips the forced-layout
  shrink loop entirely.

The signature is conservative: it captures the view, selection, anchor date,
document version (bumped by `invalidate()` on every data and preference change),
the search state, every preference that changes a tree's DOM, and the
now-and-next minute (only for that view). The theme is a CSS variable swap and
is intentionally not in the stage signature.

## 3. Baseline measurements

Environment of this run: Node v22.22.3, Linux x64, 2 cores. **Chromium is not
available in this sandbox** (the browser CDN is outside the network allowlist),
so the browser portion of `scripts/perf-profile.mjs` is **NOT RUN** here. The
storage hot path (Node, no DOM) was measured and is unchanged by this work:

| document | validate | serialize | parse |
| --- | --- | --- | --- |
| 500 events (0.54 MB) | 1.67 ms | 5.2 ms | 13.37 ms |
| 2000 events (~2 MB) | 4.77 ms | 14.86 ms | 43.06 ms |
| 5000 events (~5 MB cap) | 12.79 ms | 37.74 ms | 113.39 ms |

(`docs/evidence/perf-p3-storage-baseline.json`; the data/serialize/parse path is
untouched, so there is no before/after change to claim there.)

The existing browser baseline for the prior PERF-01 work is in
`docs/evidence/perf-baseline.json` / `perf-after.json`. This audit targets the
refresh path those profiles did not gate.

## 4. Before/after results (deterministic, no DOM)

`scripts/perf-gate.mjs` (`npm run benchmark:gate`) measures the repaint-gate
*policy* deterministically: the "before" policy rebuilds the stage tree on every
refresh; the "after" policy rebuilds only when `stageSignature` changes. The
stage tree is a representative 42-button month grid. This is a policy-level
measurement (it measures the work the gate eliminates), not a Chromium render
measurement.

Workload: 32 refresh triggers — 12 no-op ticks, a save, more no-ops, a
selection change, more no-ops, a month navigation, more no-ops.

| metric | before | after | reduction |
| --- | --- | --- | --- |
| stage rebuilds | 32 | 4 | **−87.5 %** |
| nodes built | 5408 | 676 | **−87.5 %** |
| median policy time | 0.12–0.16 ms | 0.09–0.11 ms | ~27–40 % |
| gate overhead | — | ~1.7 ms per 1000 refreshes (~1.7 µs/refresh) | negligible |

The 4 rebuilds are exactly the triggers that change the stage: warm-up, save
(version bump), selection, navigation. The 28 clock ticks / heartbeats /
reminder polls that change nothing rebuild zero times.

Raw evidence: `docs/evidence/perf-gate.json`.

**Acceptance criteria status** (this environment):

- Normal interactive actions respond within 100 ms @ p95 — the gate removes
  full-grid rebuilds from the refresh path; the browser-side p95 measurement is
  **NOT RUN** (no Chromium) and must be confirmed in CI.
- No long main-thread task over 50 ms during ordinary interactions — the gate
  removes the repeated full-grid construction; browser measurement **NOT RUN**.
- Pointer-driven visual updates avoid unnecessary work between frames — the
  resize path already coalesces through `createResizeCoalescer` (unchanged,
  verified by test); the gate removes per-refresh grid work.
- No repeated full-page rendering for a local control update — **holds**, proven
  by the deterministic simulation in `tests-js/render-cache.test.js`.
- No unexpected layout shift during routine transitions — the dock fit is now
  cached; surface entrances animate opacity/transform only (unchanged).
- No uncaught JavaScript errors — unit suite green; browser suite **NOT RUN**.
- No regressions in autosave or data integrity — the data/serialize/parse path
  is untouched; the note autosave debounce is unchanged.

## 5. Test results

Node unit suite (`node --test tests-js/*.test.js`): **1481 tests, 1479 pass,
2 skipped, 0 fail** (baseline was 1456; +25 new tests, all pass).
`npm run check` (syntax): **173 files passed**.

New tests:

- `tests-js/render-cache.test.js` (11 tests) — the signatures are stable for
  equal state and change for every captured input; they ignore state that does
  not feed the DOM; the now-next view is time-relative; the gate rebuilds only
  on a change and resets force a rebuild; a deterministic simulation proves a
  no-op refresh rebuilds no surface (the "no repeated full-page rendering"
  rule); the signature is independent of the event count (large-data safe);
  the signature cost is far below one grid build.
- `tests-js/ui-performance.test.js` (14 tests) — source contracts: `renderFull`
  gates the stage rebuild; `renderDayPanel` gates the lists; `renderCompanionPanel`
  gates on the minute; `renderPopupSummaryOnly` gates; `fitDockLines` caches and
  skips the loop on a hit; `beginVisibleRange` reuses the index; the repaint
  resize handler is the one coalesced listener; a view change animates once and
  an ordinary refresh never replays it; the dock click suppresses a synthetic
  drag click; surface motion respects reduced motion and animates opacity/
  transform only; the surface-switch timer is bounded; note typing autosaves
  through the debounce and never rebuilds the stage.

Chromium browser suites: **NOT RUN** in this environment (Chromium binary
unavailable). The existing `tests-js/browser/perf-profile.mjs` asserts renderFull
*call* counts and the 42-cell grid; both are preserved by the gate (the method
still runs, the grid persists across gated refreshes), so it is expected to
pass in CI. Windows WebView2 performance: **NOT RUN** — Chromium headless
results are not proof of native Windows performance.

## 6. Remaining limitations

- The browser-side before/after (render counts, p95 latency, long-task budget)
  is **NOT RUN** here; it must be measured in CI with Chromium. The deterministic
  policy benchmark and the unit suite are the runnable evidence in this sandbox.
- The gate is a *policy* gate: it skips a rebuild when the signature is
  unchanged. A change that alters a tree's DOM without changing the captured
  signature would not rebuild; the signature was built conservatively (version
  bumps on every data/preference change) to make that unreachable in practice.
- `fitDockLines` caching keys on the appearance tokens; a font-metric change
  that alters the capsule width without a token change is not covered (no such
  path exists today).
- The occurrence-index reuse is bounded by the visible range; switching surfaces
  rebuilds it for the new range, as before.
- Windows WebView2 and the user's target hardware are not measured here.
