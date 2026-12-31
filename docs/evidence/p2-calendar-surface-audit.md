# P2 audit — calendar surface (density, geometry, scroll, balloons)

Date: 2026-12-31
Scope: `Web/js/core/day-timeline.js`, `Web/js/ui/views.js`, `Web/js/ui/app.js`,
`Web/js/ui/capacity.js`, `Web/style.css`, two test files, one metrics script and
the docs that described the old behaviour. No schema change, no migration, no new
document key, no new preference, no new runtime dependency.

Phase A of the audit closed five findings: P2-1 (day/week opens on the clock),
P2-2 (multi-day continuation in the month grid), P2-3 (short events no longer
cover each other), P2-5 (no native `title` balloon on the calendar surface) and
P2-6 (compact popup cell density).

## 1. How the numbers were taken

`scripts/calendar-surface-metrics.mjs` (`npm run metrics:surface`) drives one
Chromium page, seeds two adjacent 15-minute values, two concurrent 1-hour values
and one three-day value, and prints one JSON object. The baseline column was
produced by running **the same script** against `HEAD` with the working changes
stashed, so before and after are measured, not quoted:

```bash
python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
npm run metrics:surface
```

Chromium only. WPF/WebView2 rendering, native scrolling and the moving native
window are **NOT RUN**.

## 2. Before / after

| Metric | Before (`HEAD`) | After |
| --- | --- | --- |
| `scrollTop` of `.time-grid` when the day view opens on today | `0` (content 1056 px, view 447 px) | `609` = the scroll maximum for a 22:12 clock (the browser clamps; the current hour is inside the viewport) |
| Painted cover area of two adjacent 15-minute values, week view | `1210 px²` (11 px × 110 px) | `0 px²` (14 px each, side by side) |
| Same, day view | `0 px²` | `0 px²` |
| A 1-hour value (control) | `44 px` | `44 px` (the floor never inflates a real duration) |
| Visible encodings in the busiest popup cell | `3` (`◆` at 8 px, day, Gregorian) | `2` (day 13 px, Gregorian 10 px) |
| Smallest visible font in a popup cell | `8 px` | `10 px` |
| `title` attributes inside `#calendarStage` | `42` | `0` |
| Month chips of a three-day value | 3 chips, the full title painted 3 times, no continuation cue | 3 chips, title painted once, both open edges, accessible name carries «ادامه از روز قبل/بعد» |
| Initial requests / JS bytes | 77 / 1 338 347 | 77 / 1 347 193 (unchanged; that is P2-7) |
| Tab stops until the day panel | 60 | 60 (that is P2-4) |

## 3. Corrections to the audit's own numbers

Both are measurement details, not wrong findings; the underlying defects were
real and are fixed.

1. **"6 encodings in a 400×650 popup cell"** could not be reproduced. The popup
   hides `.day-events` and `.day-count` (CSS), so chips and the `+n` pill are not
   visible text. Measured visible encodings before the change: **3**
   (`◆` at 8 px, the day number, the Gregorian number). The defect the audit
   names — density and text under 10 px — was real.
2. **"11 px overlap of two 15-minute events"** is the **week** view. The day view
   already placed them side by side before the change (`0 px²` cover); it only
   painted them 11 px tall. The fix covers both surfaces with one rule.

## 4. Two defects the new tests caught (recorded on purpose)

- `occurrenceMinutes` first returned `{ startMinute, endMinute }` while
  `layoutTimedBlocks` reads `{ start, end }`. Every week block painted at
  `top: 0`. The assertion "a 1-hour value is 44 px" failed and found it.
- Suppressing the event dot when a chip exists was applied to both grids, but
  the popup hides the chips, so a popup day with events had **no** event cue.
  `renderMonth(state, { compact: true })` now keeps the dot where the chip is
  not painted; `calendar-surface.mjs` asserts one dot per popup day with events.

## 5. Guards

- `tests-js/calendar-geometry.test.js` — height floor vs real duration, painted
  column layout, `paintedEndMinute`, `timelineScrollTop`, `occurrenceSpan`
  (including a damaged record whose end precedes its start), and no `title` in
  the calendar surface of `views.js`.
- `tests-js/calendar-geometry.test.js` also asserts the capacity invariant: a
  15-minute value reserves 15 minutes (`reservedMinutes`), so the painted floor
  never becomes a duration.
- `tests-js/browser/calendar-surface.mjs` — Chromium: the current hour mark sits
  at the top of the viewport (≤120 px) when the scroll is not clamped and stays
  visible when it is; refresh/resize/selection keep the scroll; a non-today day
  opens at `0`; the adjacent pair is never covered; an hour is 44 px; the
  three-day value paints one title, and its three chips measure a flat corner
  and a dashed edge on the open side in Persian/RTL and in English/LTR (the
  physical side swaps, the logical one does not); the popup keeps its presence
  dot with ≤3 encodings and no text under 10 px; every clickable node in the
  calendar surface keeps an accessible name; and `#calendarStage` has no
  `title`.
