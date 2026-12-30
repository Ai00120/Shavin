# SHV-13 — installer documentation payload evidence

Date: 2026-12-30
Branch base: `main` at `5e70bbe0837c68d18b883f449c0683142b8c1e53`
Change: replace `File /r "..\docs\*.*"` with an explicit user-document allowlist in
`installer/ShavinCalendar.nsi`.

## What is measured

Two NSIS builds from the same configuration differ only in how documentation is
selected:

- **before**: recursive `File /r "${DOCS_DIR}\*.*"` over the repository `docs/`.
- **after**: the eight explicit `File "${DOCS_DIR}\<name>"` entries.

Everything else is identical: same script, same stub `ShavinCalendar.exe`
payload, same `LICENSES/`, same product version, same solid LZMA settings.
Compiler: NSIS 3.11 (`makensis 3.11-1`) on Linux, a cross-compile only.

## Results

| Measurement | Before (recursive) | After (allowlist) |
|---|---:|---:|
| `docs/` bytes placed in the payload | 62,316,033 | 74,614 |
| `docs/` files placed in the payload | 424 | 8 |
| Produced Setup.exe bytes | 60,105,863 | 2,075,245 |

The Setup delta in this configuration is 58,030,618 bytes (about 96.5% smaller).
It measures the effect of the documentation selection only; it is **not** the
final size of a Windows installer with the real self-contained publish tree, and
no total product-size reduction is claimed.

## Installed allowlist

`README_FA.md`, `INSTALL_FA.md`, `INSTALLATION_TROUBLESHOOTING_FA.md`,
`USER_GUIDE_FA.md`, `PRIVACY_FA.md`, `THIRD_PARTY_NOTICES_FA.md`,
`RELEASE_NOTES_FA.md`, `KNOWN_LIMITATIONS_FA.md`; plus `LICENSES/` and
`VERSION.txt`.

Excluded from the install payload but kept in the repository and release
artifacts: `docs/screenshots` (59 MB), `docs/evidence`, `docs/history`,
`handoff/`, generated visual references and engineering audits.

## Automated checks

`node --test tests-js/installer-contract.test.js` passed 16/16 on this host with
`makensis` available. The NSIS compile test also proves that adding a 2 MB
`docs/screenshots/reference.png` does not grow the installer and that a missing
required document fails the compile.

## NOT RUN

- Windows NSIS compile (`INSTALLER-COMPILED-WINDOWS`): no Windows runner was used
  for this change; the Linux cross-compile above is the only compile evidence.
- Windows Setup execution, upgrade, repair, rollback and uninstall
  (`INSTALLER-EXECUTED`, `UPGRADE-TESTED`, `REPAIR-TESTED`, `UNINSTALL-TESTED`):
  not run.
- Real WPF/WebView2 installed-payload inspection: not run.
