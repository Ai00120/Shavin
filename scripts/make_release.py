#!/usr/bin/env python3
"""Assembles the master ZIP with source, installer, portable, docs and history."""
import shutil
import zipfile
from pathlib import Path

from product_version import product_version

ROOT = Path(__file__).resolve().parent.parent
VERSION = product_version()
NAME = f"ShavinCalendar-{VERSION}"
DIST = ROOT / "dist"
STAGE = DIST / NAME
MASTER = DIST / f"{NAME}-Master.zip"

if STAGE.exists():
    shutil.rmtree(STAGE)
STAGE.mkdir(parents=True)

# Source and build material.
ignore = shutil.ignore_patterns("bin", "obj", "node_modules", ".git", "__pycache__", "*.pyc", ".vs")
for item in ["src", "tests-js", "installer", "scripts", "docs", ".github"]:
    source = ROOT / item
    if source.exists():
        shutil.copytree(source, STAGE / "Source" / item, dirs_exist_ok=True, ignore=ignore)
for name in ["package.json", "package-lock.json", ".gitignore", "README_FA.md", "SHA256SUMS.txt", "RELEASE_MANIFEST.json", "ShavinCalendar.sln"]:
    source = ROOT / name
    if source.exists():
        target = STAGE / "Source" / name if name not in ("SHA256SUMS.txt", "RELEASE_MANIFEST.json") else STAGE / name
        shutil.copy2(source, target)

# Top-level documentation for the master package.
shutil.copytree(ROOT / "docs", STAGE / "docs", dirs_exist_ok=True, ignore=ignore)
for name in ["README_FA.md", "RELEASE_NOTES_FA.md"]:
    if (ROOT / "docs" / name).exists():
        shutil.copy2(ROOT / "docs" / name, STAGE / name)
if (ROOT / "docs" / "RELEASE_MANIFEST.json").exists():
    shutil.copy2(ROOT / "docs" / "RELEASE_MANIFEST.json", STAGE / "RELEASE_MANIFEST.json")

# Release metadata, licences, tests and installer notes.
for item in ["VERSION.txt", "LICENSES", "Tests", "Installer"]:
    source = ROOT / item
    if source.is_dir():
        shutil.copytree(source, STAGE / item, dirs_exist_ok=True, ignore=ignore)
    elif source.exists():
        shutil.copy2(source, STAGE / item)

# Deliverables.
(STAGE / "Setup").mkdir(exist_ok=True)
setup = ROOT / "artifacts" / "installer" / f"{NAME}-Setup.exe"
if setup.exists():
    shutil.copy2(setup, STAGE / "Setup" / setup.name)
    shutil.copy2(setup, DIST / setup.name)
(STAGE / "Portable").mkdir(exist_ok=True)
portable = ROOT / "artifacts" / "ShavinCalendar-Portable-win-x64.zip"
if portable.exists():
    shutil.copy2(portable, STAGE / "Portable" / portable.name)
    shutil.copy2(portable, DIST / portable.name)

# Preserve the original handoff and prior-version notes.
if (ROOT / "handoff").exists():
    shutil.copytree(ROOT / "handoff", STAGE / "handoff", dirs_exist_ok=True)

if MASTER.exists():
    MASTER.unlink()
with zipfile.ZipFile(MASTER, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(STAGE.rglob("*")):
        if path.is_file():
            archive.write(path, path.relative_to(DIST).as_posix())
shutil.rmtree(STAGE)
print(MASTER)
