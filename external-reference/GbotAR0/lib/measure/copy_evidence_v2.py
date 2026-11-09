"""v2: accept measured existing destination bytes, not PULL or a claimed copy.

Same-UID peer receipt trust, not remote signature, install proof or authority.
The v1 reader is preserved. No network, writes, dispatch or admission occurs here.
"""
from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from copy_evidence import _json, read_copy_evidence as read_v1


def read_copy_evidence(home: Path, *, now: datetime | None = None) -> dict:
    try:
        pointer, _ = _json(home / "state/minilink/COPY_EVIDENCE.v1.json")
        sha = pointer["sha256"]
        if not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha):
            raise ValueError("COPY_EVIDENCE_DIGEST_INVALID")
        path = home / "state/minilink/copy-evidence" / (sha + ".json")
        receipt, actual = _json(path)
        if actual != sha:
            raise ValueError("COPY_EVIDENCE_DIGEST_MISMATCH")
        if receipt.get("status") != "COPY_VERIFIED_EXISTING":
            return read_v1(home, now=now)
        source, dest, expected, tool = (receipt[k] for k in ("source", "destination", "expected", "tool"))
        if (receipt.get("schema") != "agng.gbotar0.copy_receipt.v1"
                or receipt.get("missList") != [] or receipt.get("shaMatch") is not True
                or receipt.get("bytesMatch") is not True or source.get("preCopyVerified") is not True
                or tool.get("name") != "CopyToBox" or tool.get("ok") is not False
                or tool.get("invokedThisTurn") is not False
                or dest.get("existedBefore") is not True
                or dest.get("action") != "ALREADY_PRESENT_NO_COPY"):
            raise ValueError("EXISTING_COPY_READBACK_REQUIRED")
        if source.get("host") != "Edgars-Mac-mini" or dest.get("host") != "gbotar0-box":
            raise ValueError("COPY_EVIDENCE_HOST_MISMATCH")
        destination = PurePosixPath(dest["path"])
        if (not destination.is_absolute() or ".." in destination.parts
                or str(destination) != dest["path"]
                or destination.parent != PurePosixPath("/workspace/mirrors")):
            raise ValueError("COPY_EVIDENCE_DESTINATION_INVALID")
        export, _ = _json(home / "state/mirror/EXPORT_RECEIPT.json")
        if (not isinstance(source["sha256"], str)
                or not re.fullmatch(r"[0-9a-f]{64}", source["sha256"])
                or source["path"] != export["tarball"]
                or not source["sha256"] == dest["sha256"] == expected["sha256"] == export["export_sha"]
                or any(type(x.get("bytes")) is not int for x in (source, dest, expected))
                or not 0 < source["bytes"] == dest["bytes"] == expected["bytes"] <= 32 * 1024 * 1024):
            raise ValueError("COPY_EVIDENCE_EXPORT_MISMATCH")
        archive = Path(source["path"])
        if (not archive.is_absolute() or archive.is_symlink()
                or archive.resolve() != archive.absolute() or not archive.is_file()
                or archive.stat().st_size != source["bytes"]
                or hashlib.sha256(archive.read_bytes()).hexdigest() != source["sha256"]):
            raise ValueError("COPY_EVIDENCE_ARCHIVE_MISMATCH")
        at = datetime.fromisoformat(receipt["measuredAtUtc"].replace("Z", "+00:00"))
        clock = now or datetime.now(timezone.utc)
        if at.tzinfo is None or clock.tzinfo is None or not 0 <= (clock - at).total_seconds() <= 7200:
            raise ValueError("COPY_EVIDENCE_TIME_INVALID_OR_STALE")
        # priorProof/PULL and exportPin prose are not consulted as proof.
        return {"ok": True, "at": receipt["measuredAtUtc"], "path": str(path), "sha256": actual,
                "basis": "PEER_MEASURED_EXISTING_DESTINATION_LOCAL_HASH_VERIFIED",
                "readerVersion": "2.0.0", "copyInvoked": False, "existingBytesReconciled": True,
                "applied": False, "missList": []}
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        return {"ok": False, "at": None, "missList": [str(exc)]}
