# Theme identity audit — 2026-12-26

This is Chromium evidence on Linux with a mocked host, not native Windows evidence. The audited branch is `arena/4c383543-shavin`; PR [#80](https://github.com/Ai00120/Shavin/pull/80) is open against `main`.

## Scope and persistent reference frames

- The six existing preference IDs are preserved: `dark` (Ember Dusk), `light` (Warm Paper), `high-contrast`, `obsidian`, `midnight` and `nordic`.
- [Screenshot index](../screenshots/ui-polish/theme-identities/README.md): 84 PNGs under `docs/screenshots/ui-polish/theme-identities/`: six themes × Persian/English × Dock, Popup, Popup selection, Full month, Settings top, Appearance group and isolated theme picker.
- Reference surface names: `dock`, `popup`, `popup-states`, `full-month`, `settings`, `settings-appearance`, `settings-themes`.
- The historical screenshots directly under `docs/screenshots/ui-polish/` remain separate. The former `docs/screenshots/theme-identities/README.md` redirects to the canonical index.
- `node scripts/ui-screenshots.mjs --core-only` regenerates the canonical matrix. The reference clock is fixed at `2026-12-26T16:15:00Z`; the script waits for theme transitions and the panel fade to settle. A separate `dark/en` run matched all seven canonical frames byte-for-byte.
- Visually inspected Chromium frames: English High Contrast Full month, English Ember Dusk picker, plus (in the final visual acceptance pass) `dock-fa-dark`, `dock-en-nordic`, `popup-fa-dark`, `popup-en-light`, `full-month-fa-dark`, `full-month-fa-obsidian`, `full-month-en-midnight`, `full-month-en-nordic`, `settings-fa-dark`, `settings-appearance-fa-dark`, `settings-appearance-en-light`, `settings-themes-fa-obsidian`, `layout-popup-small-360x600` and `layout-full-960x700`. The six-theme computed suite checks the picker, fields, calendar, dock and dialog in both directions; it does not replace a native Windows review.

## Final visual acceptance fixes (Prompt 4)

Direct visual review of the persisted frames above surfaced six real defects, all fixed in source and guarded by `tests-js/visual-redesign.test.js` and the expanded `tests-js/browser/visual-redesign.mjs`:

| Surface | Defect observed in PNGs | Fix |
| --- | --- | --- |
| Full month grid (`full-month-*.png`) | A trailing `gap:0` in `.month-view .day` wiped out `column-gap:5px;row-gap:1px`, pushing the day number, Gregorian date and `+n` badge together. | Removed the stray `gap:0` rule. |
| Full month event chips (`full-month-*.png`) | `text-overflow:ellipsis` sat on the flex `.event-chip` parent and clipped mixed Persian/Latin titles without ellipsis (from the left in LTR). | Wrapped chip text in `<span class="chip-text">` with `overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:plaintext`. |
| Popup today marker (`popup-fa-dark.png`, `popup-en-light.png`) | `.popup .day .num` had `min-inline-size:0`, squishing single-digit today badges into narrow vertical ovals. | Restored `min-inline-size:1.45em;padding:0 .2em;flex:none`. |
| Selected-day panel & mixed bidi (`full-month-en-*.png`, `popup-en-light.png`) | `#panelKicker` stayed hardcoded in Persian (`روز انتخاب‌شده`) in English mode, and Persian notes/event titles in English UI shifted punctuation or ellipsis to the wrong side. | Added `panelKicker` to `syncStaticLabels()` and added `unicode-bidi:plaintext` to `.quick-note textarea`, `.note-editor textarea`, `.event-main strong` and `.quick-item .label`. |
| Settings appearance (`settings-appearance-*.png`) | `.appearance-segmented` used `flex:1 1 auto`, pushing its reset button across an empty gap away from the segmented buttons. | Changed `.appearance-segmented` to `flex:0 1 auto` so its reset button stays paired beside it. |
| Settings profiles (`settings-appearance-*.png`) | Built-in preset rows rendered the name and identical kind label side by side (`Personal Personal`, `شخصی شخصی`). | Suppressed `.profile-kind` when it matches the displayed profile name. |

The expanded `tests-js/browser/visual-redesign.mjs` also adds live computed WCAG contrast checks (`measureContrast`, composited over `--bg` at ≥4.5:1 for Dock clock/day/month, day-panel primary/secondary text, note editor and today badge), Popup small/medium/large (header/footer containment & overlap, weekday alignment, today-pill proportions, no horizontal content overflow), Full dimensions `1366×768`, `1100×712`, `984×528`, `895×469`, `960×700`, `720×600` (non-intersecting stage/panel, equal columns, weekday alignment, scroll behavior), text sizes `small`/`medium`/`large`, densities `comfortable`/`compact` (footer containment, no horizontal overflow, ≥30px popup day cells), control-height consistency (appearance controls and dialog action buttons), reset-button pairing, chip bidi/ellipsis, `#panelKicker` localization and profile-row duplication checks.

**Note on current environment:** in the Prompt 4 Linux sandbox (Node 22.22.3 only, no Playwright/Chromium binary, no `dotnet`, no `makensis`), the pre-existing PNGs were inspected visually and syntax/unit/contrast suites ran, but **re-running Chromium suites and regenerating the PNGs after these edits was NOT RUN** in that sandbox. Re-run `node scripts/ui-screenshots.mjs --core-only` and `npm run test:browser:all` in a Chromium-capable environment (or CI) to refresh the captured frames.

## Corrections found by the audit

| Area | Correction |
| --- | --- |
| Screenshot path | Moved the 84 images and index under `docs/screenshots/ui-polish/theme-identities/`; kept a redirect at the prior path and added a parent index. |
| Visible geometry | Brand mark, month navigation, week/day headers and event surfaces, checkbox corners and panel fade now use semantic theme tokens; the High Contrast brand is solid, without a white sheen or decorative shadow. |
| Settings fields | Profile, companion-zone and trading-session fields use the same field radius, border and elevation as the main settings fields across all six identities. |
| Forced colors | Component-level `outline:none` no longer suppresses the system focus ring; checked radio fill and dot use `Highlight`/`HighlightText`. Tested on actual capture-review radios as well as settings controls. |
| Reproducibility | The screenshot reference date is fixed and capture waits for fonts, theme changes and the scroll fade; historical captures are not overwritten by `--core-only`. |

## Validation

| Check | Result |
| --- | --- |
| `npm run check` | 138 files passed |
| `npm test` | 1,121 passed, 1 skipped (`makensis` unavailable on Linux), 0 failed |
| `npm run audit:contrast` | 294 pairs at or above 4.5:1 |
| `npm run test:browser:all` | 62/62 suites passed in Chromium (12m 6.3s) |
| `tests-js/browser/theme-identities.mjs` | 2,419 computed-style checks across six themes and two locales |
| `tests-js/browser/visual-redesign.mjs` | 2,436 checks across six themes and two locales |
| `tests-js/browser/capture-review.mjs` | Passed; includes real radio keyboard focus and checked system colors |
| Screenshot generation | 84 PNGs; the static test verifies PNG signatures and all 84 unique index links |

**NOT RUN:** native WPF/WebView2, Windows High Contrast, NVDA/Narrator, native DPI/Snap and installer execution. Chromium forced-colors emulation is not evidence of native Windows behavior. The historical report is [2026-12-25](visual-review-2026-12-25.md).
