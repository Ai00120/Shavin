# Theme identity reference captures

84 Chromium screenshots: six existing preference IDs × Persian/English × seven surfaces. These are 2× device-scale images; they show the web UI with a mocked host, not native Windows WPF/WebView2 rendering. The dock is captured in its 148×72 CSS-pixel native box; the popup at 400×650; full month at 1180×820; settings at 1180×1100. The picker is a separate element crop so all six miniature compositions are visible. The seeded records are intentionally Persian in both locales; interface labels and direction follow the selected locale. The reference date and clock are fixed at 2026-12-26 16:15 UTC so reruns do not change screenshots merely because time passed.

| Theme | Locale | Dock | Popup | Popup selection | Full month | Settings top | Appearance group | Theme picker |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ember Dusk (`dark`) | Persian | [PNG](dock-fa-dark.png) | [PNG](popup-fa-dark.png) | [PNG](popup-states-fa-dark.png) | [PNG](full-month-fa-dark.png) | [PNG](settings-fa-dark.png) | [PNG](settings-appearance-fa-dark.png) | [PNG](settings-themes-fa-dark.png) |
| Ember Dusk (`dark`) | English | [PNG](dock-en-dark.png) | [PNG](popup-en-dark.png) | [PNG](popup-states-en-dark.png) | [PNG](full-month-en-dark.png) | [PNG](settings-en-dark.png) | [PNG](settings-appearance-en-dark.png) | [PNG](settings-themes-en-dark.png) |
| Warm Paper (`light`) | Persian | [PNG](dock-fa-light.png) | [PNG](popup-fa-light.png) | [PNG](popup-states-fa-light.png) | [PNG](full-month-fa-light.png) | [PNG](settings-fa-light.png) | [PNG](settings-appearance-fa-light.png) | [PNG](settings-themes-fa-light.png) |
| Warm Paper (`light`) | English | [PNG](dock-en-light.png) | [PNG](popup-en-light.png) | [PNG](popup-states-en-light.png) | [PNG](full-month-en-light.png) | [PNG](settings-en-light.png) | [PNG](settings-appearance-en-light.png) | [PNG](settings-themes-en-light.png) |
| High Contrast (`high-contrast`) | Persian | [PNG](dock-fa-high-contrast.png) | [PNG](popup-fa-high-contrast.png) | [PNG](popup-states-fa-high-contrast.png) | [PNG](full-month-fa-high-contrast.png) | [PNG](settings-fa-high-contrast.png) | [PNG](settings-appearance-fa-high-contrast.png) | [PNG](settings-themes-fa-high-contrast.png) |
| High Contrast (`high-contrast`) | English | [PNG](dock-en-high-contrast.png) | [PNG](popup-en-high-contrast.png) | [PNG](popup-states-en-high-contrast.png) | [PNG](full-month-en-high-contrast.png) | [PNG](settings-en-high-contrast.png) | [PNG](settings-appearance-en-high-contrast.png) | [PNG](settings-themes-en-high-contrast.png) |
| Obsidian (`obsidian`) | Persian | [PNG](dock-fa-obsidian.png) | [PNG](popup-fa-obsidian.png) | [PNG](popup-states-fa-obsidian.png) | [PNG](full-month-fa-obsidian.png) | [PNG](settings-fa-obsidian.png) | [PNG](settings-appearance-fa-obsidian.png) | [PNG](settings-themes-fa-obsidian.png) |
| Obsidian (`obsidian`) | English | [PNG](dock-en-obsidian.png) | [PNG](popup-en-obsidian.png) | [PNG](popup-states-en-obsidian.png) | [PNG](full-month-en-obsidian.png) | [PNG](settings-en-obsidian.png) | [PNG](settings-appearance-en-obsidian.png) | [PNG](settings-themes-en-obsidian.png) |
| Midnight (`midnight`) | Persian | [PNG](dock-fa-midnight.png) | [PNG](popup-fa-midnight.png) | [PNG](popup-states-fa-midnight.png) | [PNG](full-month-fa-midnight.png) | [PNG](settings-fa-midnight.png) | [PNG](settings-appearance-fa-midnight.png) | [PNG](settings-themes-fa-midnight.png) |
| Midnight (`midnight`) | English | [PNG](dock-en-midnight.png) | [PNG](popup-en-midnight.png) | [PNG](popup-states-en-midnight.png) | [PNG](full-month-en-midnight.png) | [PNG](settings-en-midnight.png) | [PNG](settings-appearance-en-midnight.png) | [PNG](settings-themes-en-midnight.png) |
| Nordic (`nordic`) | Persian | [PNG](dock-fa-nordic.png) | [PNG](popup-fa-nordic.png) | [PNG](popup-states-fa-nordic.png) | [PNG](full-month-fa-nordic.png) | [PNG](settings-fa-nordic.png) | [PNG](settings-appearance-fa-nordic.png) | [PNG](settings-themes-fa-nordic.png) |
| Nordic (`nordic`) | English | [PNG](dock-en-nordic.png) | [PNG](popup-en-nordic.png) | [PNG](popup-states-en-nordic.png) | [PNG](full-month-en-nordic.png) | [PNG](settings-en-nordic.png) | [PNG](settings-appearance-en-nordic.png) | [PNG](settings-themes-en-nordic.png) |

To regenerate this exact matrix from the repository root:

```bash
node scripts/ui-screenshots.mjs --core-only
```

`--core-only` defaults to `docs/screenshots/ui-polish/theme-identities/` so it never overwrites historical captures. An explicit `--out` still overrides that directory. Omit `--core-only` to include the additional historical dock-edge, dock-size and focus references in `docs/screenshots/ui-polish/`.
