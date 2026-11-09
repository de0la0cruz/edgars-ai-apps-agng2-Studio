"""Capped slack dispatch after C0 TERMINAL_PASS. Never CP. Never G1."""
from __future__ import annotations

from typing import Any
import os
from pathlib import Path

from .act import record_act
from .holds import hold_blocks
from .predicate import evaluate
from .budget import autonomous_block

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))

WIP_CAP = 2
FIRST_WHITELIST = ("C1", "C2", "A1", "A3")


def dispatch_unlocked(*, cap: int = WIP_CAP, send=None) -> dict[str, Any]:
    """Auto-dispatch unsent unlocked children as cp=false slack. Max `cap`."""
    denied = autonomous_block(HOME)
    if denied:
        return {"ok": False, "fired": [], "reason": denied["reason"], "admission": denied, "wip": 0}
    from router.instructions import assignment_for
    from router.lane_send import lane_send
    from router.lane_wave import classify_lane, load_automation
    from router.look import receipt_gap

    auto = load_automation()
    rows = {str(a.get("lane") or ""): dict(a) for a in auto.get("assignments") or []}
    c0 = classify_lane("C0", rows.get("C0"))
    if c0.get("stale"):
        return {"ok": True, "fired": [], "reason": "C0 TERMINAL_PASS stale — not this card", "wip": 0}
    if c0.get("spool") or c0.get("state") == "spooled":
        return {"ok": True, "fired": [], "reason": "C0 spooled ≠ CLI — not TERMINAL_PASS", "wip": 0}
    if c0.get("state") == "typed" or (c0.get("cli_confirmed") and c0.get("state") != "green-claim"):
        return {"ok": True, "fired": [], "reason": "C0 typed ≠ TERMINAL_PASS", "wip": 0}
    if (c0.get("addressed") or {}).get("n_fresh") and c0.get("execution") != "TERMINAL_PASS" and c0.get("state") != "green-claim":
        return {"ok": True, "fired": [], "reason": "C0 addressed ≠ TERMINAL_PASS", "wip": 0}
    if c0.get("execution") != "TERMINAL_PASS" and c0.get("state") != "green-claim":
        return {"ok": True, "fired": [], "reason": "C0 not TERMINAL_PASS", "wip": 0}
    fired = []
    skipped = []
    for lid in FIRST_WHITELIST:
        if len(fired) >= cap:
            break
        row = rows.get(lid) or assignment_for(lid) or {}
        cls = classify_lane(lid, row)
        if cls.get("state") != "unsent":
            skipped.append({"lane": lid, "reason": f"state={cls.get('state')}"})
            continue
        blockers = [d for d in (row.get("depends") or []) if classify_lane(d, rows.get(d)).get("state") != "green-claim"]
        if blockers:
            skipped.append({"lane": lid, "reason": f"blocked by {blockers}"})
            continue
        holds = hold_blocks(lane=lid, card=str(row.get("card") or lid), sector=row.get("sector"))
        if holds.get("blocked"):
            skipped.append({"lane": lid, "reason": holds["reasons"]})
            continue
        gap = receipt_gap(lid)
        ident = dict(gap.get("identity") or {})
        ident["lane"] = lid
        ident["card"] = "MOVE"
        ident["wave_id"] = ident.get("wave_id") or "STANDING"
        gap = {**gap, "next": "lane_send", "identity": ident}
        pred = evaluate(gap, resend=False)
        if not pred.get("ok"):
            skipped.append({"lane": lid, "reason": pred.get("reasons")})
            continue
        fn = send or lane_send
        denied = autonomous_block(HOME)
        if denied:
            skipped.append({"lane": lid, "reason": denied["reason"]})
            break
        rec = fn("MOVE", commit=True, lane=lid)
        fired.append({"lane": lid, "card": "MOVE", "send": rec, "cp": False})
        record_act(
            sequence="parallel",
            what=f"MOVE --lane {lid}",
            why="C0 TERMINAL_PASS · unlocked unsent · slack",
            gap_next="lane_send",
            identity=ident,
            dirty=bool(pred.get("dirty")),
            hold_check=holds,
            extra={"wip": len(fired), "cp": False},
        )
    return {
        "ok": denied is None,
        "schema": "gbotar0.throughput.parallel/1.0",
        "admission": denied,
        "reason": denied["reason"] if denied else None,
        "cp": False,
        "fired": fired,
        "skipped": skipped,
        "wip": len(fired),
        "cap": cap,
        "note": "parallel slack ≠ CP advance. Owner marks one child.",
    }
