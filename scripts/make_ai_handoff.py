#!/usr/bin/env python3
"""Builds a small, source-only handoff ZIP for the next AI audit."""
import hashlib
import json
import shutil
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from product_version import product_version

ROOT = Path(__file__).resolve().parent.parent
VERSION = product_version()
MAJOR_LABEL = f"{VERSION.split('.', 1)[0]}.0"
STAGE_ROOT = ROOT / "artifacts" / "ai-handoff"
STAGE = STAGE_ROOT / f"ShavinCalendar-{MAJOR_LABEL}-AI-Handoff-Light"
OUT = ROOT / "dist" / f"ShavinCalendar-{MAJOR_LABEL}-AI-Handoff-Light.zip"

IGNORE = shutil.ignore_patterns(
    "bin", "obj", "node_modules", ".git", "__pycache__", "*.pyc",
    ".vs", "*.user", "*.suo", "*.trx", "test-results", ".playwright",
)


def copy_tree(relative: str, *, ignore=IGNORE) -> None:
    source = ROOT / relative
    if not source.exists():
        return
    target = STAGE / relative
    if source.is_dir():
        shutil.copytree(source, target, dirs_exist_ok=True, ignore=ignore)
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)


if STAGE.exists():
    shutil.rmtree(STAGE)
STAGE.mkdir(parents=True)

# Current documentation, evidence, screenshots and preserved history.
copy_tree("docs")
copy_tree("handoff")

# Source and tests, excluding build outputs.
copy_tree("src")
copy_tree("tests-js")
copy_tree("Tests")
copy_tree("scripts")
copy_tree(".github")
copy_tree("LICENSES")

# Installer source only; the WebView2 bootstrapper is a binary and stays in Master.
installer = ROOT / "installer"
if installer.exists():
    (STAGE / "installer").mkdir(parents=True, exist_ok=True)
    for item in installer.iterdir():
        if item.is_file() and item.suffix.lower() not in {".exe", ".dll"}:
            shutil.copy2(item, STAGE / "installer" / item.name)

for name in ["package.json", "package-lock.json", ".gitignore", "README_FA.md", "VERSION.txt"]:
    source = ROOT / name
    if source.exists():
        shutil.copy2(source, STAGE / name)

# The package-level reading guide.
shutil.copy2(
    ROOT / "docs" / "AI_HANDOFF_PACKAGE_README_FA.md",
    STAGE / "README_AI_HANDOFF_FA.md",
)

files = sorted(
    path.relative_to(STAGE).as_posix()
    for path in STAGE.rglob("*")
    if path.is_file()
)
manifest = {
    "product": "Shavin Calendar",
    "version": VERSION,
    "kind": "ai-audit-handoff-source-only",
    "createdAtUtc": datetime.now(timezone.utc).isoformat(),
    "included": [
        "docs (current docs, evidence, screenshots, history)",
        "handoff (MASTER_PROMPT and original project documents)",
        "src (source, no bin/obj)",
        "tests-js, Tests, scripts, .github, LICENSES",
        "installer source (.nsi only)",
        "package.json, package-lock.json, README_FA.md, VERSION.txt",
    ],
    "excluded": [
        "dist/ (Setup, Portable, Master)",
        "artifacts/ (publish/build outputs)",
        "node_modules/",
        "bin/ and obj/",
        ".git/",
        "installer/MicrosoftEdgeWebView2Setup.exe",
        "user data and secrets",
    ],
    "fileCount": len(files),
    "files": files,
}
(STAGE / "MANIFEST_AI_HANDOFF.json").write_text(
    json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
    encoding="utf-8",
)

if OUT.exists():
    OUT.unlink()
with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(STAGE.rglob("*")):
        if path.is_file():
            archive.write(path, path.relative_to(STAGE).as_posix())

digest = hashlib.sha256(OUT.read_bytes()).hexdigest()
print(json.dumps({
    "ok": True,
    "path": str(OUT.relative_to(ROOT)),
    "bytes": OUT.stat().st_size,
    "sha256": digest,
    "files": len(files),
}, ensure_ascii=False, indent=2))
