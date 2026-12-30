#!/usr/bin/env python3
"""Builds a portable ZIP from the published self-contained output."""
import hashlib
import json
import shutil
import zipfile
from pathlib import Path

from product_version import product_version
from release_signing import signature_state

ROOT = Path(__file__).resolve().parent.parent
PUBLISH = ROOT / "artifacts" / "publish" / "win-x64"
STAGE_ROOT = ROOT / "artifacts" / "portable"
STAGE = STAGE_ROOT / "ShavinCalendar-Portable-win-x64"
OUT = ROOT / "artifacts" / "ShavinCalendar-Portable-win-x64.zip"
VERSION = product_version()
# The readme must not call a signed build unsigned (SHV-17).
SIGNATURE = signature_state()
SIGNING_NOTE = (
    "این نسخه امضای Authenticode دارد و با signtool verify تأیید شده است."
    if SIGNATURE["verified"]
    else "این نسخه امضای Authenticode ندارد و Preview است."
)

if not (PUBLISH / "ShavinCalendar.exe").exists():
    raise SystemExit("Run scripts/build-windows.sh first: published EXE is missing.")

if STAGE.exists():
    shutil.rmtree(STAGE)
STAGE.mkdir(parents=True)
shutil.copytree(PUBLISH, STAGE, dirs_exist_ok=True)
shutil.copytree(ROOT / "docs", STAGE / "docs", dirs_exist_ok=True)
shutil.copy2(ROOT / "docs" / "README_FA.md", STAGE / "README_FA.md")
for item in ["VERSION.txt", "LICENSES", "Tests"]:
    source = ROOT / item
    if source.is_dir():
        shutil.copytree(source, STAGE / item, dirs_exist_ok=True)
    elif source.exists():
        shutil.copy2(source, STAGE / item)

readme = f"""تقویم شاوین {VERSION} — نسخه Portable
================================================

1. این پوشه را در یک مسیر قابل نوشتن استخراج کنید.
2. ShavinCalendar.exe را اجرا کنید.
3. Microsoft Edge WebView2 Evergreen Runtime باید نصب باشد.
4. داده‌ها در %LOCALAPPDATA%\\ShavinCalendar ذخیره می‌شوند (نه کنار EXE).
5. برای انتقال داده از تنظیمات -> خروجی داده یا پشتیبان JSON استفاده کنید.
6. {SIGNING_NOTE}

راهنمای کامل: docs/README_FA.md
چک‌لیست ویندوز: docs/WINDOWS_VALIDATION_CHECKLIST_FA.md
"""
(STAGE / "PORTABLE_README_FA.txt").write_text(readme, encoding="utf-8")

if OUT.exists():
    OUT.unlink()
with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(STAGE.rglob("*")):
        if path.is_file():
            archive.write(path, path.relative_to(STAGE_ROOT).as_posix())

digest = hashlib.sha256(OUT.read_bytes()).hexdigest()
print(json.dumps({"ok": True, "path": str(OUT.relative_to(ROOT)), "bytes": OUT.stat().st_size, "sha256": digest}, ensure_ascii=False, indent=2))
