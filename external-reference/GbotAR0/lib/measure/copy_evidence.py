"""Read pinned, peer-measured CopyToBox evidence. Export is not remote delivery.

This is same-UID local receipt custody, not a remote signature or apply receipt.
The Mini verifies the pinned archive itself; box installs do not import Mini state.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath


def _json(path: Path, limit: int = 65536):
    if path.is_symlink() or path.resolve() != path.absolute() or not path.is_file():
        raise ValueError("COPY_EVIDENCE_NOT_REGULAR")
    if path.stat().st_size > limit:
        raise ValueError("COPY_EVIDENCE_OVERSIZE")
    raw = path.read_bytes()
    return json.loads(raw), hashlib.sha256(raw).hexdigest()


def read_copy_evidence(home: Path, *, now: datetime | None = None) -> dict:
    """Fail closed; never turn a missing timestamp or bare ok flag into freshness."""
    try:
        pointer, _ = _json(home / "state/minilink/COPY_EVIDENCE.v1.json")
        digest = pointer["sha256"]
        if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise ValueError("COPY_EVIDENCE_DIGEST_INVALID")
        path = home / "state/minilink/copy-evidence" / (digest + ".json")
        receipt, actual = _json(path)
        if actual != digest:
            raise ValueError("COPY_EVIDENCE_DIGEST_MISMATCH")
        export, _ = _json(home / "state/mirror/EXPORT_RECEIPT.json")
        source, dest, expected = receipt["source"], receipt["destination"], receipt["expected"]
        if (receipt.get("schema") != "agng.gbotar0.copy_receipt.v1"
                or receipt.get("status") != "COPY_VERIFIED" or receipt.get("missList") != []
                or receipt.get("tool", {}).get("name") != "CopyToBox"
                or receipt.get("tool", {}).get("ok") is not True
                or receipt.get("shaMatch") is not True or receipt.get("bytesMatch") is not True
                or source.get("preCopyVerified") is not True):
            raise ValueError("COPY_EVIDENCE_UNCONFIRMED")
        if source.get("host") != "Edgars-Mac-mini" or dest.get("host") != "gbotar0-box":
            raise ValueError("COPY_EVIDENCE_HOST_MISMATCH")
        destination = PurePosixPath(dest["path"])
        if (not destination.is_absolute() or ".." in destination.parts
                or destination.parent != PurePosixPath("/workspace/mirrors")):
            raise ValueError("COPY_EVIDENCE_DESTINATION_INVALID")
        if (source["path"] != export["tarball"]
                or not source["sha256"] == dest["sha256"] == expected["sha256"] == export["export_sha"]
                or type(source["bytes"]) is not int or source["bytes"] <= 0
                or type(dest["bytes"]) is not int or type(expected["bytes"]) is not int
                or not source["bytes"] == dest["bytes"] == expected["bytes"]):
            raise ValueError("COPY_EVIDENCE_EXPORT_MISMATCH")
        archive = Path(source["path"])
        if (archive.is_symlink() or archive.resolve() != archive.absolute() or not archive.is_file()
                or archive.stat().st_size != source["bytes"] or source["bytes"] > 32 * 1024 * 1024):
            raise ValueError("COPY_EVIDENCE_ARCHIVE_MISMATCH")
        if hashlib.sha256(archive.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError("COPY_EVIDENCE_ARCHIVE_MISMATCH")
        at = datetime.fromisoformat(receipt["measuredAtUtc"].replace("Z", "+00:00"))
        clock = now or datetime.now(timezone.utc)
        if at.tzinfo is None or clock.tzinfo is None or not 0 <= (clock - at).total_seconds() <= 7200:
            raise ValueError("COPY_EVIDENCE_TIME_INVALID_OR_STALE")
        return {"ok": True, "at": receipt["measuredAtUtc"], "path": str(path),
                "sha256": actual, "basis": "PEER_MEASURED_COPY_RECEIPT_LOCAL_HASH_VERIFIED",
                "applied": False, "missList": []}
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        return {"ok": False, "at": None, "missList": [str(exc)]}
