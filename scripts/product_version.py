"""Single reader for the authoritative product version (VERSION.txt).

The packaging scripts import this module instead of keeping their own version
literal, so a version bump is one edit plus `npm run version:sync` (SHV-12).
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION_FILE = ROOT / "VERSION.txt"

_VERSION_LINE = re.compile(r"^Version:[ \t]*(\S+)[ \t]*\r?$", re.MULTILINE)
_SEMVER = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$")


def parse_product_version(text):
    match = _VERSION_LINE.search(text)
    if not match:
        raise ValueError('VERSION.txt must declare "Version: <semver>"')
    version = match.group(1)
    if not _SEMVER.match(version):
        raise ValueError(f"VERSION.txt declares an invalid version: {version}")
    return version


def product_version(root=ROOT):
    root = Path(root)
    version_file = root / VERSION_FILE.name
    return parse_product_version(version_file.read_text(encoding="utf-8"))


def file_version(version=None):
    """Numeric quadruple for MSBuild/NSIS metadata (never the prerelease tag)."""
    version = version or product_version()
    parts = [int(part) for part in version.split("-", 1)[0].split(".")]
    while len(parts) < 4:
        parts.append(0)
    if len(parts) > 4:
        raise ValueError(f"too many numeric parts in {version}")
    return ".".join(str(part) for part in parts)
