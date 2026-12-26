# Theme identity audit — 2026-12-26

This is Chromium evidence on Linux with a mocked host, not native Windows evidence. The audited branch is `arena/4c383543-shavin`; PR [#80](https://github.com/Ai00120/Shavin/pull/80) is open against `main`.

## Scope and persistent reference frames

- The six existing preference IDs are preserved: `dark` (Ember Dusk), `light` (Warm Paper), `high-contrast`, `obsidian`, `midnight` and `nordic`.
- [Screenshot index](../screenshots/ui-polish/theme-identities/README.md): 84 PNGs under `docs/screenshots/ui-polish/theme-identities/`: six themes × Persian/English × Dock, Popup, Popup selection, Full month, Settings top, Appearance group and isolated theme picker.
- Reference surface names: `dock`, `popup`, `popup-states`, `full-month`, `settings`, `settings-appearance`, `settings-themes`.
- The historical screenshots directly under `docs/screenshots/ui-polish/` remain separate. The former `docs/screenshots/theme-identities/README.md` redirects to the canonical index.
- `node scripts/ui-screenshots.mjs --core-only` regenerates the canonical matrix. The reference clock is fixed at `2026-12-26T16:15:00Z`; the script waits for theme transitions and the panel fade to settle. A separate `dark/en` run matched all seven canonical frames byte-for-byte.
- Visually inspected Chromium frames: English High Contrast Full month and English Ember Dusk picker. The six-theme computed suite checks the picker, fields, calendar, dock and dialog in both directions; it does not replace a native Windows review.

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
