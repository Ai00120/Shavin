#!/usr/bin/env python3
"""Reads the Authenticode verification record for the packaging scripts.

The Windows signing step (`scripts/windows/Invoke-AuthenticodeSigning.ps1`)
writes `artifacts/signing/signature-verification.json` from `signtool verify`.
This module is the only place the Python packaging scripts learn whether the
build is signed, and it re-hashes every recorded file, so a record written for
other bytes can never label a new build as signed.

The rules mirror `src/ShavinCalendar.App/Web/js/core/signing.js`; a Node test
(`tests-js/signing.test.js`) runs both against the same fixtures and fails when
they drift, so change them together.

Usage (for tests and for a manual check):
    python3 scripts/release_signing.py --print [--evidence <path>]
                                       [--base developer-preview]
"""
import hashlib
import json
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

EVIDENCE_FORMAT = "shavin-signature-verification"
EVIDENCE_VERSION = 1
EVIDENCE_PATH = ROOT / "artifacts" / "signing" / "signature-verification.json"
DIGEST_ALGORITHM = "SHA256"

# Same policy list as REQUIRED_SIGNED_ARTIFACTS in the JS core.
REQUIRED_ROLES = ("app", "app-assembly", "core-assembly", "setup")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_evidence(path: Path = EVIDENCE_PATH):
    """The record, or None when the file is absent or unreadable."""
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return None


def is_hex_sha256(value) -> bool:
    if not isinstance(value, str) or len(value) != 64:
        return False
    return all(character in "0123456789abcdef" for character in value.lower())


def _record_is_valid(record) -> bool:
    if not isinstance(record, dict):
        return False
    if record.get("format") != EVIDENCE_FORMAT or record.get("version") != EVIDENCE_VERSION:
        return False
    if not isinstance(record.get("name"), str) or not record["name"].strip():
        return False
    if not isinstance(record.get("path"), str) or not record["path"].strip():
        return False
    if record.get("role") not in REQUIRED_ROLES:
        return False
    if not is_hex_sha256(record.get("sha256")):
        return False
    if str(record.get("digestAlgorithm", "")).upper() != DIGEST_ALGORITHM:
        return False
    if record.get("status") != "valid":
        return False
    signer = record.get("signer")
    if not isinstance(signer, dict) or not str(signer.get("subject", "")).strip():
        return False
    thumbprint = str(signer.get("thumbprintSha256", "")).replace(":", "").replace(" ", "").lower()
    if not is_hex_sha256(thumbprint):
        return False
    timestamp = record.get("timestamp")
    if not isinstance(timestamp, dict) or timestamp.get("status") != "valid":
        return False
    return _is_iso_timestamp(timestamp.get("time"))


def _is_iso_timestamp(value) -> bool:
    if not isinstance(value, str) or not value.strip():
        return False
    try:
        datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return False
    return True


def measure_artifacts(evidence, root: Path = ROOT):
    """SHA-256 of every recorded path, or None when the file is not in the tree."""
    records = evidence.get("artifacts") if isinstance(evidence, dict) else None
    measured = {}
    for record in records if isinstance(records, list) else []:
        relative = record.get("path") if isinstance(record, dict) else None
        if not isinstance(relative, str) or not relative.strip():
            continue
        relative = relative.strip()
        candidate = (root / relative).resolve()
        inside = str(candidate).startswith(str(Path(root).resolve()))
        measured[relative] = sha256_file(candidate) if inside and candidate.is_file() else None
    return measured


def evaluate(evidence, measured) -> dict:
    records = evidence.get("artifacts") if isinstance(evidence, dict) else None
    evaluated = []
    for record in records if isinstance(records, list) else []:
        if not isinstance(record, dict):
            continue
        recorded = record.get("sha256")
        actual = measured.get(record.get("path"))
        valid = _record_is_valid(record) and actual is not None and actual == str(recorded).lower()
        evaluated.append({
            "role": record.get("role"),
            "name": record.get("name"),
            "path": record.get("path"),
            "status": record.get("status"),
            "verified": valid,
            "sha256": actual,
            "signer": record.get("signer") if isinstance(record.get("signer"), dict) else None,
            "timestamp": record.get("timestamp") if isinstance(record.get("timestamp"), dict) else None,
        })
    verified = all(
        any(item["role"] == role and item["verified"] for item in evaluated)
        for role in REQUIRED_ROLES
    ) and bool(evaluated)
    return {"verified": verified, "artifacts": evaluated}


def signature_labels(base_status: str, verified: bool) -> dict:
    """Mirror of signingStatusLabel/status suffix in js/core/signing.js."""
    base = (base_status or "").strip()
    if base.endswith("-unsigned"):
        base = base[: -len("-unsigned")]
    base = base or "developer-preview"
    return {"signed": verified, "status": base if verified else f"{base}-unsigned"}


def manifest_block(evaluation: dict):
    """The `signature` object written into the release manifest."""
    if not evaluation.get("verified"):
        return {
            "signed": False,
            "verified": False,
            "scheme": "Authenticode",
            "digestAlgorithm": DIGEST_ALGORITHM,
            "artifacts": [],
        }
    first = next(item for item in evaluation["artifacts"] if item["verified"] and item["signer"])
    signer = first["signer"] or {}
    timestamp = first["timestamp"] or {}
    return {
        "signed": True,
        "verified": True,
        "scheme": "Authenticode",
        "digestAlgorithm": DIGEST_ALGORITHM,
        "timestampAuthority": timestamp.get("authority"),
        "verifiedAt": timestamp.get("time"),
        "certificate": {
            "subject": signer.get("subject"),
            "issuer": signer.get("issuer"),
            "thumbprintSha256": signer.get("thumbprintSha256"),
            "notAfter": signer.get("notAfter"),
        },
        "artifacts": [
            {"role": item["role"], "name": item["name"], "sha256": item.get("sha256")}
            for item in evaluation["artifacts"]
            if item["verified"]
        ],
    }


def signature_state(evidence_path: Path = EVIDENCE_PATH, base_status: str = "developer-preview", root: Path = ROOT):
    """Everything the packaging scripts need, derived from the record on disk."""
    evidence = read_evidence(evidence_path)
    measured = measure_artifacts(evidence, root)
    evaluation = evaluate(evidence, measured)
    labels = signature_labels(base_status, evaluation["verified"])
    return {
        "present": evidence is not None,
        "verified": evaluation["verified"],
        "signed": labels["signed"],
        "status": labels["status"],
        "signature": manifest_block(evaluation),
    }


def main(argv) -> int:
    evidence_path = EVIDENCE_PATH
    base_status = "developer-preview"
    print_only = "--print" in argv
    for index, argument in enumerate(argv):
        if argument == "--evidence" and index + 1 < len(argv):
            evidence_path = Path(argv[index + 1])
        elif argument == "--base" and index + 1 < len(argv):
            base_status = argv[index + 1]
    state = signature_state(evidence_path, base_status)
    if print_only:
        print(json.dumps({"present": state["present"], "verified": state["verified"], "status": state["status"]}))
        return 0
    print(json.dumps(state, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
