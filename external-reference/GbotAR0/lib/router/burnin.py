"""Owner-gated closed-loop look. Mocks do not count. Absence is a fact."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .decision import decision, sentence_of

HOME = Path(__file__).resolve().parents[2]
RECEIPTS = HOME / "receipts"
PREFIX = "OWNER_DECISION_FACE_BURNIN."


def find_receipt() -> Path | None:
    if not RECEIPTS.is_dir():
        return None
    found = sorted(RECEIPTS.glob(f"{PREFIX}*.json"), reverse=True)
    return found[0] if found else None


def record(
    *,
    message_id: str,
    steps: list[dict[str, Any]],
    stamp: str | None = None,
    closed: bool = False,
    stop_reason: str | None = None,
) -> dict[str, Any]:
    """Write the live closed-loop receipt. Call only with real step shas."""
    from datetime import datetime, timezone
    import hashlib

    RECEIPTS.mkdir(parents=True, exist_ok=True)
    utc = stamp or datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    rec = {
        "schema": "gbotar0.burnin/1.0",
        "kind": "OWNER_DECISION_FACE_BURNIN",
        "message_id": message_id,
        "at": utc,
        "lane": "C0",
        "steps": steps,
        "closed": closed,
        "stop_reason": stop_reason,
        "law": "same id · no remint · RECEIVED ≠ DONE · Mini does not write the ER · unconfirmed TTY is STOP not write-inject",
    }
    path = RECEIPTS / f"{PREFIX}{utc}.v1.json"
    text = json.dumps(rec, indent=2) + "\n"
    path.write_text(text, encoding="utf-8")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    rec["path"] = str(path)
    rec["sha256"] = digest
    return rec


def burnin_look() -> dict[str, Any]:
    path = find_receipt()
    if not path:
        card = decision(
            identity=None,
            provenance="burnin",
            lifecycle="ABSENT",
            next_verb="STOP",
            stop_reason="BURNIN_ABSENT",
            law="No live closed loop. Dry-run ≠ proven. Do not invent a receipt.",
        )
        card["sentence"] = sentence_of(card)
        card["path"] = None
        card["sha256"] = None
        return card
    blob = path.read_bytes()
    import hashlib

    digest = hashlib.sha256(blob).hexdigest()
    try:
        data = json.loads(blob.decode("utf-8"))
    except json.JSONDecodeError:
        data = {}
    closed = bool(isinstance(data, dict) and data.get("closed"))
    card = decision(
        identity=str((data or {}).get("message_id") or path.name),
        provenance="burnin",
        lifecycle="RECORDED" if closed else "ATTEMPTED",
        next_verb="STOP",
        stop_reason="BURNIN_PRESENT" if closed else (data.get("stop_reason") or "BURNIN_OPEN"),
        path=str(path),
        sha256=digest,
        evidence=data if isinstance(data, dict) else {"raw": True},
    )
    card["sentence"] = sentence_of(card)
    return card


__all__ = ["burnin_look", "find_receipt", "record"]
