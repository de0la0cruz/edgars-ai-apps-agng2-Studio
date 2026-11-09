"""hold-lift — exact 'lift holds: <id>'. Same-beat HOLDS.json + receipt."""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
HOME = Path(__file__).resolve().parents[2]
LIFT_DIR = HOME / "state" / "spine" / "lifts"
_LIFT = re.compile(r"lift\s+holds?\s*:\s*(\S+)", re.I)


def _iso() -> str:
    return datetime.now(ET).isoformat(timespec="seconds")


def hold_lift(*, word: str = "", hold_id: str = "", act: bool = False) -> dict[str, Any]:
    import sys

    measure = str(HOME / "lib" / "measure")
    if measure not in sys.path:
        sys.path.insert(0, measure)
    from holds import hold_is_effective, load_holds_registry, lookup_hold, write_holds_md  # type: ignore

    text = (word or "").strip()
    hid = (hold_id or "").strip()
    m = _LIFT.search(text)
    if m and not hid:
        hid = m.group(1)
    if not hid:
        return {
            "schema": "gbotar0.hold-lift/1.0",
            "ok": False,
            "green": False,
            "look": True,
            "acted": False,
            "stop_reason": "NAME_THE_HOLD",
            "sentence": "need exact 'lift holds: <id>' with id ∈ HOLDS.json",
        }
    registry = load_holds_registry()
    row = lookup_hold(hid, registry)
    if not row:
        return {
            "schema": "gbotar0.hold-lift/1.0",
            "ok": False,
            "green": False,
            "look": True,
            "acted": False,
            "stop_reason": "UNKNOWN_HOLD",
            "sentence": f"id {hid} not in HOLDS.json",
        }
    if not act:
        return {
            "schema": "gbotar0.hold-lift/1.0",
            "ok": True,
            "look": True,
            "acted": False,
            "green": False,
            "hold": row.get("id"),
            "effective": hold_is_effective(row),
            "sentence": f"LOOK lift {row.get('id')} — pass --act with the same word",
        }
    if not hold_is_effective(row):
        return {
            "schema": "gbotar0.hold-lift/1.0",
            "ok": True,
            "acted": False,
            "green": False,
            "hold": row.get("id"),
            "sentence": f"{row.get('id')} already not-binding",
        }
    for h in registry.get("holds") or []:
        if h is row or h.get("id") == row.get("id"):
            h["status"] = "lifted"
            h["effective"] = False
            h["lifted_at"] = _iso()
            h["lift_word"] = text or f"lift holds: {hid}"
            break
    registry["refreshed"] = _iso()
    dest = HOME / "state/HOLDS.json"
    dest.write_text(json.dumps(registry, indent=2) + "\n", encoding="utf-8")
    write_holds_md(registry)
    LIFT_DIR.mkdir(parents=True, exist_ok=True)
    receipt = {
        "schema": "gbotar0.hold-lift/1.0",
        "ok": True,
        "acted": True,
        "green": False,
        "hold": row.get("id"),
        "word": text or f"lift holds: {hid}",
        "at": _iso(),
        "sot": str(dest),
        "same_beat": True,
    }
    rec_path = LIFT_DIR / f"{row.get('id')}.{_iso().replace(':', '').replace('-', '')}.json"
    rec_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    receipt["path"] = str(rec_path)
    receipt["sentence"] = f"LIFTED {row.get('id')} · HOLDS.json + receipt same beat"
    return receipt


__all__ = ["hold_lift"]
