"""Concurrent 9-lane automation. Not a DM. One packet → nine coded TTYs.

Join on ExecutionReceipt. Bot speaks only stall | gate | green-claim | auth.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from . import HOME
from .delivery import BY_TARGET
from .execution import load_execution_receipt
from .instructions import VOCAL, assignment_for, load_standing, standing_sha
from .lane_send import lane_receipt, lane_send
from .proof import (
    delivery_typed,
    execution_bound,
    execution_in_flight,
    execution_proven,
    is_spool_delivery,
    landed_instruction,
    load_delivery,
)
from .panes import normalize_vocal

WAVE_CURRENT = HOME / "state/wave/CURRENT.json"
ROLLUP = HOME / "state/wave/LAST_FIRE.json"
PULSE = HOME / "state/wave/LAST_PULSE.json"
JOIN = HOME / "state/wave/LAST_JOIN.json"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _norm_lane(raw: str | None) -> str | None:
    return normalize_vocal(raw) or None


def _addressed_facet(lane: str) -> dict[str, Any]:
    """LOOK only. Never sets state=moving or in_flight."""
    try:
        from .incoming import scan_lane

        row = scan_lane(lane)
    except Exception:
        return {"n_fresh": 0, "issued_by": [], "kinds": [], "cards": [], "newest": None}
    return {
        "n_fresh": int(row.get("n_fresh") or 0),
        "issued_by": list(row.get("issued_by") or []),
        "kinds": list(row.get("kinds") or []),
        "cards": list(row.get("cards") or []),
        "newest": row.get("newest"),
        "sentence": None,
    }


def load_automation() -> dict[str, Any]:
    """Standing graph is SoT. OPEN Owner-wave overlays sector/note only."""
    standing = load_standing()
    rows = {str(a["lane"]).upper(): dict(a) for a in standing.get("assignments") or [] if a.get("lane")}
    if WAVE_CURRENT.is_file():
        try:
            cur = json.loads(WAVE_CURRENT.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            cur = {}
        if str(cur.get("status") or "").upper() == "OPEN":
            for a in cur.get("assignments") or []:
                if not isinstance(a, dict):
                    continue
                lid = _norm_lane(str(a.get("lane") or ""))
                if not lid or lid not in rows:
                    continue
                if a.get("note"):
                    rows[lid]["note"] = a.get("note")
                sectors = a.get("sectors") or []
                if sectors:
                    rows[lid]["sector"] = sectors[0]
            standing["current_wave"] = cur.get("id")
    standing["assignments"] = [rows[lid] for lid in VOCAL if lid in rows]
    standing["sha"] = standing_sha()
    return standing


def fire_wave(
    *,
    commit: bool = True,
    lanes: list[str] | None = None,
    send: Callable[..., dict[str, Any]] | None = None,
    only: list[str] | None = None,
) -> dict[str, Any]:
    """Inject one coded TTY per vocal lane. Never the same body twice."""
    auto = load_automation()
    want = [_norm_lane(x) for x in (only or lanes or list(VOCAL))]
    want = [x for x in want if x]
    results: list[dict[str, Any]] = []
    bodies: list[str] = []
    for row in auto.get("assignments") or []:
        lid = str(row.get("lane") or "")
        if lid not in want:
            continue
        rec = lane_send(
            str(row.get("card") or lid),
            commit=commit,
            lane=lid,
            send=send,
            wave_id=str(auto.get("id") or "STANDING"),
            depends=list(row.get("depends") or []),
            unlocks=list(row.get("unlocks") or []),
            sector=row.get("sector"),
            note=row.get("note"),
            do=row.get("do"),
        )
        tty = Path(rec.get("tty_path") or "")
        body = tty.read_text(encoding="utf-8") if tty.is_file() else ""
        bodies.append(body)
        rec["depends"] = list(row.get("depends") or [])
        rec["unlocks"] = list(row.get("unlocks") or [])
        results.append(rec)

    unique = len({b for b in bodies if b}) == len([b for b in bodies if b]) and len(bodies) == len(results)
    landed = [
        r
        for r in results
        if r.get("ok") and r.get("lifecycle") in {"INJECTED", "SPOOL_ONLY", "INBOX_DELIVERED"}
    ]
    blocked = [
        r
        for r in results
        if not r.get("ok")
        or r.get("lifecycle") not in {"INJECTED", "SPOOL_ONLY", "INBOX_DELIVERED", "READY_TO_INJECT"}
    ]
    rollup = {
        "schema": "gbotar0.lane_wave/1.0",
        "ok": bool(results) and unique and not blocked,
        "wave_id": auto.get("id"),
        "sha": auto.get("sha"),
        "at": _now_iso(),
        "commit": commit,
        "n": len(results),
        "landed_n": len(landed),
        "spooled_n": len(landed),
        "blocked_n": len(blocked),
        "unique_tty": unique,
        "law": "not a DM — per-lane coded TTY · concurrent · join on ExecutionReceipt",
        "note": "SPOOL_ONLY ≠ sent · landed_n counts inbox writes, not CLI prompts",
        "escalate": bool(blocked),
        "lanes": results,
    }
    if not unique:
        rollup["ok"] = False
        rollup["block_reason"] = "SAME_TEXT_BROADCAST"
        rollup["escalate"] = True
    ROLLUP.parent.mkdir(parents=True, exist_ok=True)
    ROLLUP.write_text(json.dumps(rollup, indent=2) + "\n", encoding="utf-8")
    rollup["path"] = str(ROLLUP)
    return rollup


def _latest_for(lane: str) -> dict[str, Any]:
    rec = lane_receipt(lane)
    if rec.get("found"):
        return rec
    safe = "".join(c if c.isalnum() or c in "._-" else "_" for c in lane)
    for key in (lane, f"M-{lane}", safe):
        p = BY_TARGET / f"{key}.latest.json"
        if p.is_file():
            try:
                return json.loads(p.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                continue
    return {}


def classify_lane(lane: str, assignment: dict[str, Any] | None = None) -> dict[str, Any]:
    """stall | moving | waiting | gate | green-claim | auth | unsent | spooled | typed."""
    delivery = _latest_for(lane)
    mid = delivery.get("message_id")
    full = load_delivery(str(mid) if mid else None) or delivery
    exe = load_execution_receipt(mid) if mid else None
    lc_d = str(full.get("lifecycle") or delivery.get("lifecycle") or "")
    lc_e = str((exe or {}).get("lifecycle") or "")
    spool = is_spool_delivery(full)
    stale = bool(exe and lc_e == "TERMINAL_PASS" and not execution_bound(exe, mid))
    card = landed_instruction(full) or (assignment or {}).get("card")
    state = "unsent"
    if not delivery.get("found") and not delivery.get("message_id"):
        state = "unsent"
    elif not exe and not delivery_typed(full, mid):
        state = "reconcile"
    elif lc_e == "TERMINAL_FAIL":
        state = "stall"
    elif lc_e == "BLOCKED":
        state = "gate" if "gate" in str((exe or {}).get("note") or "").lower() else "stall"
    elif lc_e == "TERMINAL_PASS" and stale:
        state = "stall"
    elif lc_e == "TERMINAL_PASS":
        state = "green-claim"
    elif lc_e == "WAITING":
        state = "waiting"
    elif lc_e == "EXECUTING" or (lc_e == "RECEIVED" and execution_proven(exe)):
        state = "moving"
    elif spool:
        state = "spooled"
    elif delivery_typed(full, mid) and (
        lc_d in {"INJECTED", "OBSERVED", "SPOOL_ONLY", "INBOX_DELIVERED"}
        or lc_e == "RECEIVED"
        or not lc_e
    ):
        state = "write-due" if not exe else "typed"
    elif lc_d in {"INJECTED", "OBSERVED", "SPOOL_ONLY", "INBOX_DELIVERED"} or lc_e == "RECEIVED":
        state = "spooled"
    elif lc_d in {"READY_TO_INJECT", "PACKAGED"}:
        state = "unsent"
    escalate = state in {"stall", "gate", "green-claim", "auth", "spooled", "write-due", "reconcile"}
    return {
        "lane": lane,
        "state": state,
        "escalate": escalate,
        "message_id": mid,
        "card": card,
        "delivery": lc_d or delivery.get("delivery"),
        "execution": lc_e or None,
        "spool": spool,
        "stale": stale,
        "cli_confirmed": delivery_typed(full, mid),
        "in_flight": execution_in_flight(exe),
        "depends": list((assignment or {}).get("depends") or []),
        "unlocks": list((assignment or {}).get("unlocks") or []),
        "sector": (assignment or {}).get("sector"),
        "addressed": _addressed_facet(lane),
    }


def pulse_wave(
    *,
    repair: bool = False,
    type_spool: bool = False,
    send: Callable[..., dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Look 9 receipts. Speak only escalate class. Repair: re-send stalls. type_spool: tty-inject --act each spool."""
    auto = load_automation()
    rows = []
    repair_of: list[str] = []
    spool_of: list[str] = []
    assign_by: dict[str, dict[str, Any]] = {}
    do_type = bool(type_spool or repair)
    for row in auto.get("assignments") or []:
        lid = str(row.get("lane") or "")
        assign_by[lid] = row
        cls = classify_lane(lid, row)
        rows.append(cls)
        if repair and cls["state"] in {"stall", "unsent"} and not cls.get("spool"):
            repair_of.append(lid)
        if do_type and cls["state"] == "spooled":
            spool_of.append(lid)
    fired = None
    typed = None
    if repair and repair_of:
        fired = fire_wave(commit=True, only=repair_of, send=send)
    if repair and spool_of:
        from .tty_inject import fire_spool

        typed = fire_spool(spool_of, commit=True)
        rows = [classify_lane(str(r.get("lane") or ""), assign_by.get(str(r.get("lane") or ""))) for r in rows]
    escalate_rows = [r for r in rows if r.get("escalate")]
    out = {
        "schema": "gbotar0.lane_pulse/1.0",
        "ok": not escalate_rows,
        "at": _now_iso(),
        "n": len(rows),
        "escalate_n": len(escalate_rows),
        "escalate": bool(escalate_rows),
        "classes": {
            "stall": [r["lane"] for r in rows if r["state"] == "stall"],
            "gate": [r["lane"] for r in rows if r["state"] == "gate"],
            "green-claim": [r["lane"] for r in rows if r["state"] == "green-claim"],
            "auth": [r["lane"] for r in rows if r["state"] == "auth"],
            "moving": [r["lane"] for r in rows if r["state"] == "moving"],
            "waiting": [r["lane"] for r in rows if r["state"] == "waiting"],
            "spooled": [r["lane"] for r in rows if r["state"] == "spooled"],
            "write-due": [r["lane"] for r in rows if r["state"] == "write-due"],
            "typed": [r["lane"] for r in rows if r["state"] == "typed"],
            "unsent": [r["lane"] for r in rows if r["state"] == "unsent"],
            "addressed": [
                r["lane"]
                for r in rows
                if ((r.get("addressed") or {}).get("n_fresh") or 0) > 0
            ],
        },
        "lanes": rows,
        "repair": repair_of,
        "repair_spool": spool_of,
        "fire": fired,
        "tty_inject": typed,
        "note": "INJECTED ≠ DONE · spool delivers · tty-inject types · speak stall|gate|green-claim|auth|spooled",
    }
    PULSE.parent.mkdir(parents=True, exist_ok=True)
    PULSE.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    out["path"] = str(PULSE)
    return out


def join_wave() -> dict[str, Any]:
    """Fan-in: who has receipts, who is unlocked, who still blocks a successor."""
    auto = load_automation()
    pulse = pulse_wave(repair=False)
    by = {r["lane"]: r for r in pulse.get("lanes") or []}
    edges = []
    ready_successors = []
    blocked_successors = []
    for row in auto.get("assignments") or []:
        lid = str(row.get("lane") or "")
        deps = list(row.get("depends") or [])

        def _passed(d: str) -> bool:
            return by.get(d, {}).get("state") == "green-claim"

        dep_ok = all(_passed(d) for d in deps) if deps else True
        node = {
            "lane": lid,
            "depends": deps,
            "unlocks": list(row.get("unlocks") or []),
            "depends_met": dep_ok,
            "state": by.get(lid, {}).get("state"),
        }
        edges.append(node)
        if dep_ok and by.get(lid, {}).get("state") in {"unsent", "waiting", "moving"}:
            ready_successors.append(lid)
        if deps and not dep_ok:
            blocked_successors.append(lid)
    out = {
        "schema": "gbotar0.lane_join/1.0",
        "ok": True,
        "at": _now_iso(),
        "wave_id": auto.get("id"),
        "edges": edges,
        "ready_successors": ready_successors,
        "blocked_successors": blocked_successors,
        "escalate": bool(pulse.get("classes", {}).get("stall") or pulse.get("classes", {}).get("gate")),
        "note": "INJECTED ≠ DONE · mark one CP child only after a passed predecessor",
    }
    JOIN.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    out["path"] = str(JOIN)
    return out


__all__ = ["fire_wave", "join_wave", "load_automation", "pulse_wave"]
