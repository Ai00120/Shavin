# UI polish screenshots

- [Theme identity reference captures](theme-identities/README.md): 84 Chromium frames across six themes, Persian and English, and seven surfaces. This dedicated directory is separate from historical captures so regeneration does not overwrite them.
- The PNGs directly in this directory are historical UI-polish, layout, checkbox and day-readability references. They are not part of the focused identity matrix.

To regenerate just the theme identities:

```bash
node scripts/ui-screenshots.mjs --core-only
```

The screenshots are web UI evidence with a mocked host; they are not native Windows WPF/WebView2 evidence.
