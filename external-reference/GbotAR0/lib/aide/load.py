"""Create-once: which Face loaded which aide sha. Not GREEN. Not an actuator."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HOME = Path(__file__).resolve().parents[2]
AIDE = HOME / "aide"
STATE = HOME / "state" / "aide"
FACES = frozenset({"Relay", "REGEX", "L1", "Owner"})


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def inventory() -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    if not AIDE.is_dir():
        return rows
    for path in sorted(AIDE.iterdir()):
        if path.is_file() and not path.name.startswith("."):
            rows.append({"name": path.name, "sha256": _sha(path)})
    return rows


def digest_of(files: list[dict[str, str]]) -> str:
    h = hashlib.sha256()
    for row in files:
        h.update(row["name"].encode("utf-8"))
        h.update(b"\0")
        h.update(row["sha256"].encode("ascii"))
        h.update(b"\n")
    return h.hexdigest()


def prove_load(face: str = "Relay", *, slim: bool = True) -> dict[str, Any]:
    """Write or reuse a create-once load receipt. Same face+digest → reuse."""
    who = (face or "Relay").strip()
    if who not in FACES:
        who = "Relay"
    files = inventory()
    digest = digest_of(files) if files else hashlib.sha256(b"").hexdigest()
    STATE.mkdir(parents=True, exist_ok=True)
    dest = STATE / f"LOADED.{who}.{digest[:12]}.v1.json"
    reused = dest.is_file()
    if reused:
        rec = json.loads(dest.read_text(encoding="utf-8"))
        rec["reused"] = True
        rec["path"] = str(dest)
    else:
        rec = {
            "schema": "gbotar0.aide-load-receipt/1.0",
            "green": False,
            "actuator": False,
            "createOnce": True,
            "face": who,
            "aideDigest": digest,
            "files": files,
            "reused": False,
            "path": str(dest),
            "loadedAt": _now(),
            "slim": bool(slim),
            "speakSet": "SPEAK_SET.v1.json",
        }
        dest.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    pointer = {
        "schema": "gbotar0.aide-load-pointer/1.0",
        "green": False,
        "face": who,
        "aideDigest": digest,
        "receipt": dest.name,
        "reused": reused,
        "at": rec.get("loadedAt"),
    }
    (STATE / "LATEST.json").write_text(json.dumps(pointer, indent=2) + "\n", encoding="utf-8")
    return rec
