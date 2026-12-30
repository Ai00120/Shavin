#!/usr/bin/env python3
"""Writes the release manifest and SHA-256 inventory."""
import hashlib
import json
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from product_version import product_version
from release_signing import EVIDENCE_PATH, signature_state

ROOT = Path(__file__).resolve().parent.parent
VERSION = product_version()


def version_status() -> str:
    """The release label the owner declared in VERSION.txt (Status line)."""
    try:
        for line in (ROOT / "VERSION.txt").read_text(encoding="utf-8").splitlines():
            name, _, value = line.partition(":")
            if name.strip().lower() == "status":
                return value.strip()
    except OSError:
        pass
    return "developer-preview-unsigned"


# The signature is read from the `signtool verify` record, never asserted here:
# `signed` is true only when every required artifact has a verified signature on
# the bytes in this build.  `-unsigned` is added or removed from the declared
# label from that same result (SHV-17, docs/SIGNING_FA.md).
SIGNATURE = signature_state(EVIDENCE_PATH, version_status(), ROOT)
STATUS = SIGNATURE["status"]
SIGNED = SIGNATURE["signed"]
SETUP = ROOT / "artifacts" / "installer" / f"ShavinCalendar-{VERSION}-Setup.exe"
PORTABLE = ROOT / "artifacts" / "ShavinCalendar-Portable-win-x64.zip"
MASTER = ROOT / "dist" / f"ShavinCalendar-{VERSION}-Master.zip"
DOCS = ROOT / "docs"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def file_info(path: Path):
    if not path.exists():
        return None
    return {
        "name": path.name,
        "bytes": path.stat().st_size,
        "sha256": sha256(path),
        "modifiedUtc": datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).isoformat(),
    }


def dotnet_version():
    try:
        return subprocess.check_output(["dotnet", "--version"], text=True).strip()
    except Exception:
        return None


def node_version():
    try:
        return subprocess.check_output(["node", "--version"], text=True).strip()
    except Exception:
        return None


manifest = {
    "product": "Shavin Calendar",
    "version": VERSION,
    "status": STATUS,
    "releaseLabel": VERSION,
    "signed": SIGNED,
    "signature": SIGNATURE["signature"],
    "builtAtUtc": datetime.now(timezone.utc).isoformat(),
    "buildHost": {
        "os": platform.platform(),
        "machine": platform.machine(),
        "dotnetSdk": dotnet_version(),
        "node": node_version(),
        "crossCompiled": True,
        "windowsRuntimeExecuted": False,
        "windowsInstallerExecuted": False,
    },
    "prerequisites": {
        "os": "Windows 10 1809+ / Windows 11 x64",
        "webView2": "Microsoft Edge WebView2 Evergreen Runtime",
        "dotnetSdkRequiredOnTarget": False,
        "administratorRequired": False,
    },
    "artifacts": {
        "setup": file_info(SETUP),
        "portable": file_info(PORTABLE),
        "master": file_info(MASTER) if "--final" in sys.argv else None,
    },
    "testSummary": {
        "source": "CI on the built commit (GitHub Actions run and docs/evidence/suites.json); per-suite counts are not embedded here",
        "windowsRuntime": "not executed in this environment",
        "windowsInstaller": "not executed in this environment",
        "note": "This manifest is generated from artifacts and cannot attest a test run; read the CI run for the same commit instead of this file.",
    },
    "documents": sorted(path.name for path in DOCS.glob("*.md")),
    "limitations": [
        "WPF/WebView2 runtime not executed on Windows in the build environment",
        "NSIS installer not executed on Windows in the build environment",
        "No Authenticode signature (no certificate configured for this build)" if not SIGNED else
        "Authenticode signature verified by signtool on every required artifact",
        "Hijri dates are observational and may differ by 1-2 days",
        "iCalendar support is a documented subset",
        "Reminders use tray balloon notifications while the app is running; OS-level scheduling and snooze actions are not implemented",
        "Installer upgrade/repair/rollback is a staged rename transaction, but it has not been executed on Windows yet",
        "Holiday dataset for Iran is an unofficial compilation with no confirmed redistribution licence",
    ],
}

(DOCS / "RELEASE_MANIFEST.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

lines = []
flat_lines = []
for label, path, published in (
    ("Setup", SETUP, f"Setup/{SETUP.name}"),
    ("Portable", PORTABLE, f"Portable/{PORTABLE.name}"),
):
    if path.exists():
        digest = sha256(path)
        lines.append(f"{digest}  {published}")
        flat_lines.append(f"{digest}  {path.name}")
if "--final" in sys.argv and MASTER.exists():
    digest = sha256(MASTER)
    lines.append(f"{digest}  {MASTER.name}")
    flat_lines.append(f"{digest}  {MASTER.name}")
(ROOT / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
(ROOT / "dist").mkdir(exist_ok=True)
(ROOT / "dist" / "RELEASE_MANIFEST.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
(ROOT / "dist" / "SHA256SUMS.txt").write_text("\n".join(flat_lines) + "\n", encoding="utf-8")
print(json.dumps(manifest, ensure_ascii=False, indent=2))
