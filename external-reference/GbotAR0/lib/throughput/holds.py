"""HOLD intersect + G1 never-auto. Packet law, not a comment."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
HOLDS_PATH = HOME / "state" / "HOLDS.json"
NEVER_AUTO_LANES = frozenset({"G1"})
FORBIDDEN = re.compile(r"GENERATE|remint|LIVE|Path-1|path1|lift.?HOLD", re.I)


def load_holds() -> list[dict[str, Any]]:
    if not HOLDS_PATH.is_file():
        return []
    try:
        data = json.loads(HOLDS_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    return list(data.get("holds") or [])


def binding_holds_for(sector: str | None) -> list[str]:
    if not sector:
        return []
    out = []
    for row in load_holds():
        if row.get("status") != "binding" or not row.get("effective"):
            continue
        applies = [str(x) for x in (row.get("applies_to") or [])]
        if sector in applies:
            out.append(str(row.get("id") or row.get("text") or "hold"))
    return out


def hold_blocks(*, lane: str | None, card: str | None, sector: str | None) -> dict[str, Any]:
    """Machine check. G1 never. Binding+effective HOLD on sector. Name smell."""
    lid = (lane or "").strip().upper()
    name = " ".join(x for x in (card or "", sector or "") if x)
    reasons = []
    if lid in NEVER_AUTO_LANES:
        reasons.append("G1 never-auto — S13 / Gate 4 / Path-1")
    reasons.extend(f"HOLD {h} binds {sector}" for h in binding_holds_for(sector))
    if FORBIDDEN.search(name or ""):
        reasons.append(f"name smell {name}")
    return {"blocked": bool(reasons), "reasons": reasons, "lane": lid, "sector": sector}
