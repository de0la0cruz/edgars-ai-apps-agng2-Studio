"""Compensating-ritual smell. Glance only. Never progress."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .delivery import RECEIPTS

KIND = "COMPENSATING_RITUAL"


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def smell(*, reason: str, verb: str | None = None, **extra: Any) -> dict[str, Any]:
    RECEIPTS.mkdir(parents=True, exist_ok=True)
    stamp = _now()
    rec = {
        "schema": "gbotar0.smell/1.0",
        "kind": KIND,
        "at": stamp,
        "verb": verb,
        "reason": reason,
        **extra,
    }
    path = RECEIPTS / f"SMELL.{stamp}.json"
    path.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    rec["path"] = str(path)
    return rec


def detect_ritual(text: str | None) -> bool:
    raw = (text or "").lower()
    return any(tok in raw for tok in ("pbcopy", "pbpaste", "clipboard", "bare dev send", "dev send"))
