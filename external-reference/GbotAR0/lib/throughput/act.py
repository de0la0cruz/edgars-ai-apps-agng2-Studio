"""Audit silence. Every throughput fire writes LAST_ACT."""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = HOME / "state" / "throughput"
LAST = STATE / "LAST_ACT.json"


def _now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def record_act(
    *,
    who: str = "mac",
    sequence: str,
    what: str,
    why: str,
    gap_next: str | None,
    identity: dict[str, Any] | None = None,
    dirty: bool = False,
    hold_check: dict[str, Any] | None = None,
    auto: bool = True,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    rec = {
        "schema": "gbotar0.throughput.last_act/1.0",
        "at": _now(),
        "who": who,
        "sequence": sequence,
        "what": what,
        "why": why,
        "gap_next": gap_next,
        "identity": identity or {},
        "dirty": dirty,
        "hold_check": hold_check or {},
        "auto": auto,
        "cp": False,
        "note": "parallel slack ≠ CP advance. face silent.",
    }
    if extra:
        rec.update(extra)
    STATE.mkdir(parents=True, exist_ok=True)
    LAST.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    return rec


def load_last() -> dict[str, Any]:
    if not LAST.is_file():
        return {}
    try:
        return json.loads(LAST.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
