"""LOOK tools: locate the exact missing proof. Do not dispatch.

receipt_gap → earliest missing delivery / execution / attestation / join
state_delta → changed facts between two checkpoints
successor_preview → unlocks without selecting a child
resume_check → reconcile last close-day with live work

Lane name is not identity. Return edges are not same-task cycles.
LOOK only. NO_OWNER_ACTION or one exact decision. Never auto-approve or wave.
"""
from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME
from .execution import load_execution_receipt
from .instructions import VOCAL, assignment_for, load_standing, standing_sha
from .lane_send import lane_receipt
from .proof import (
    delivery_typed,
    execution_in_flight,
    execution_proven,
    is_spool_delivery,
    landed_instruction,
    load_delivery,
)
from .incoming import load_newest_addressed
from .lane_wave import JOIN, PULSE, classify_lane, load_automation
from .panes import normalize_vocal
from .triad_fire import LAST as LAST_TRIAD
from .triad_fire import TRIAD

ARCHIVE = HOME / "daycycle" / "archive"
CHECKPOINT = HOME / "state" / "look" / "CHECKPOINT.json"
LATEST_MEASURE = HOME / "state" / "measure" / "LATEST.json"
MINI_ROOTS = frozenset(TRIAD)
PROOF_ORDER = ("delivery", "execution", "attestation", "join")


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _named_spine_next() -> str:
    try:
        from spine.cursor import named_next

        return named_next()
    except Exception:
        return "OWNER_DECISION:unnamed"


def _read_json(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def _norm_lane(raw: str | None) -> str | None:
    return normalize_vocal(raw) or None


def measure_look() -> dict[str, Any]:
    """Last compound sample. Measure ≠ packet. LOOK only."""
    age_s = None
    if LATEST_MEASURE.is_file():
        age_s = int(time.time() - LATEST_MEASURE.stat().st_mtime)
    card: dict[str, Any] = {
        "ok": True,
        "look": True,
        "note": "last measure, not a fresh sample",
        "latest": str(LATEST_MEASURE) if LATEST_MEASURE.is_file() else None,
        "age_s": age_s,
        "stale": age_s is not None and age_s > 900,
    }
    data = _read_json(LATEST_MEASURE) or {}
    if data:
        card["generated"] = data.get("generated") or data.get("at")
        card["keys"] = sorted(list(data))[:24]
    return card


def cp_look() -> dict[str, Any]:
    """One critical-path row. Ready ≠ CP."""
    try:
        import sys

        wf = str(HOME / "lib" / "wf")
        if wf not in sys.path:
            sys.path.insert(0, wf)
        from kernel import status  # type: ignore

        st = status()
        return {
            "ok": True,
            "look": True,
            "cp": st.get("cp"),
            "row": st.get("cp_row"),
            "counts": st.get("counts") or {},
            "ready": st.get("ready") or [],
            "note": "ready ≠ critical path",
        }
    except Exception as exc:
        return {"ok": False, "look": True, "block_reason": str(exc), "cp": None, "row": None}


def iter_close_archives(archive: Path | None = None):
    """Dated close dirs only. Skip _staging and other _* scratch."""
    root = archive if archive is not None else ARCHIVE
    if not root.is_dir():
        return
    days = [p for p in root.iterdir() if p.is_dir() and not p.name.startswith("_")]
    for day in sorted(days, reverse=True):
        yield day


def last_close_receipt() -> dict[str, Any] | None:
    for day in iter_close_archives():
        rec = _read_json(day / "CLOSE_RECEIPT.json")
        if rec:
            rec["_path"] = str(day / "CLOSE_RECEIPT.json")
            return rec
    return None


def look_join(*, pulse: dict[str, Any] | None = None) -> dict[str, Any]:
    """Fan-in look. Same facts as lane_join, no write."""
    auto = load_automation()
    pulse = pulse if pulse is not None else (_read_json(PULSE) or {"lanes": []})
    by = {r["lane"]: r for r in (pulse.get("lanes") or []) if isinstance(r, dict) and r.get("lane")}
    edges = []
    ready_successors: list[str] = []
    blocked_successors: list[str] = []
    for row in auto.get("assignments") or []:
        lid = str(row.get("lane") or "")
        deps = list(row.get("depends") or [])
        dep_ok = all(by.get(d, {}).get("state") == "green-claim" for d in deps) if deps else True
        state = by.get(lid, {}).get("state")
        edges.append(
            {
                "lane": lid,
                "depends": deps,
                "unlocks": list(row.get("unlocks") or []),
                "depends_met": dep_ok,
                "state": state,
            }
        )
        if dep_ok and state in {"unsent", "waiting", "moving"}:
            ready_successors.append(lid)
        if deps and not dep_ok:
            blocked_successors.append(lid)
    return {
        "ok": True,
        "look": True,
        "wave_id": auto.get("id"),
        "edges": edges,
        "ready_successors": ready_successors,
        "blocked_successors": blocked_successors,
        "note": "LOOK only · mark one CP child is Owner",
    }


def _identity(
    *,
    lane: str | None,
    delivery: dict[str, Any],
    assignment: dict[str, Any] | None,
    cp: dict[str, Any] | None,
    incoming: dict[str, Any] | None = None,
) -> dict[str, Any]:
    mid = delivery.get("message_id")
    stamp = ""
    if isinstance(mid, str) and "." in mid:
        parts = mid.split(".")
        stamp = next((p for p in parts if len(p) >= 14 and p[0].isdigit()), "")
    row = cp.get("row") if isinstance(cp, dict) else None
    wo_id = None
    if isinstance(row, dict):
        wo_id = row.get("id")
    elif isinstance(cp, dict):
        wo_id = cp.get("cp")
    standing = (assignment or {}).get("card")
    landed = landed_instruction(delivery) or delivery.get("instruction")
    addressed = incoming if incoming is not None else (
        load_newest_addressed(lane) if lane else {"present": False, "n_fresh": 0}
    )
    card = landed or standing
    if (
        isinstance(addressed, dict)
        and addressed.get("message_id")
        and addressed.get("message_id") == mid
        and addressed.get("card")
    ):
        card = addressed.get("card")
    return {
        "lane": lane,
        "message_id": mid,
        "wave_id": (assignment or {}).get("wave_id") or delivery.get("wave_id") or "STANDING",
        "card": card,
        "standing_card": standing,
        "attempt": stamp or mid,
        "revision": standing_sha()[:12],
        "wo_id": wo_id,
        "addressed": addressed,
    }


def _delivery_proof(delivery: dict[str, Any]) -> dict[str, Any]:
    found = bool(delivery.get("found") or delivery.get("message_id"))
    lc = str(delivery.get("lifecycle") or "")
    status = str(delivery.get("delivery") or "")
    failed = lc in {"BLOCKED", "TERMINAL_FAIL", "FAILED"} or status in {"FAILED", "BLOCKED"}
    spool = is_spool_delivery(delivery)
    ok = found and not failed and (lc in {"INJECTED", "READY_TO_INJECT", "OBSERVED"} or status in {"OK", "PACKAGED"})
    return {
        "present": found,
        "ok": ok,
        "failed": failed,
        "spool": spool,
        "cli_confirmed": delivery_typed(delivery, delivery.get("message_id")),
        "tty_typed": delivery_typed(delivery, delivery.get("message_id")),
        "lifecycle": lc or None,
        "delivery": status or None,
    }


def _execution_proof(exe: dict[str, Any] | None) -> dict[str, Any]:
    if not exe:
        return {
            "present": False,
            "ok": False,
            "lifecycle": None,
            "in_flight": False,
            "proven": False,
            "gate": False,
        }
    lc = str(exe.get("lifecycle") or "")
    note = str(exe.get("note") or "").lower()
    gate = lc == "BLOCKED" and "gate" in note
    proven = execution_proven(exe)
    return {
        "present": True,
        "ok": lc == "TERMINAL_PASS",
        "failed": lc == "TERMINAL_FAIL",
        "lifecycle": lc,
        "in_flight": execution_in_flight(exe),
        "proven": proven,
        "gate": gate,
        "note": exe.get("note"),
    }


def _attestation_proof(lane: str | None, triad: dict[str, Any] | None) -> dict[str, Any]:
    if lane not in MINI_ROOTS:
        return {"required": False, "present": True, "ok": True, "note": "child — Mini triad not this item"}
    triad = triad or {}
    mini = (triad.get("mini") or {}) if isinstance(triad.get("mini"), dict) else {}
    mid = f"M-{lane}"
    row = mini.get(mid) if isinstance(mini.get(mid), dict) else {}
    current = bool(row.get("current"))
    green = bool(triad.get("green")) and current
    return {
        "required": True,
        "present": bool(row),
        "ok": green,
        "current": current,
        "holdout": mid in (triad.get("holdout") or []),
        "state": triad.get("state"),
        "note": "Mini-only GREEN · Mini GREEN ≠ product GREEN",
    }


def _join_proof(lane: str | None, join: dict[str, Any] | None, exe_ok: bool) -> dict[str, Any]:
    if not lane:
        return {"present": False, "ok": False, "pending": False}
    join = join or {}
    edges = [e for e in (join.get("edges") or []) if isinstance(e, dict)]
    self_edge = next((e for e in edges if e.get("lane") == lane), {})
    dependents = [e for e in edges if lane in (e.get("depends") or [])]
    if not exe_ok:
        return {
            "present": bool(self_edge),
            "ok": True,
            "pending": False,
            "state": self_edge.get("state"),
            "unlocks": list(self_edge.get("unlocks") or []),
            "dependents": [e.get("lane") for e in dependents],
            "note": "join not due until ExecutionReceipt TERMINAL_PASS",
        }
    if not dependents:
        return {
            "present": True,
            "ok": True,
            "pending": False,
            "state": self_edge.get("state"),
            "unlocks": list(self_edge.get("unlocks") or []),
            "dependents": [],
            "note": "no dependents — return edge or leaf",
        }
    unmet = [e.get("lane") for e in dependents if not e.get("depends_met")]
    return {
        "present": True,
        "ok": not unmet,
        "pending": bool(unmet),
        "state": self_edge.get("state"),
        "unlocks": list(self_edge.get("unlocks") or []),
        "dependents": [e.get("lane") for e in dependents],
        "unmet_dependents": unmet,
        "ready_successors": list(join.get("ready_successors") or []),
    }


def receipt_gap(
    key: str | None = None,
    *,
    delivery: dict[str, Any] | None = None,
    execution: dict[str, Any] | None = None,
    assignment: dict[str, Any] | None = None,
    triad: dict[str, Any] | None = None,
    join: dict[str, Any] | None = None,
    cp: dict[str, Any] | None = None,
    incoming: dict[str, Any] | None = None,
    worktree: Any = None,
) -> dict[str, Any]:
    """Earliest missing proof for one work item. Lane name is not enough."""
    delivery = delivery if delivery is not None else lane_receipt(key or "")
    mid = delivery.get("message_id")
    full = load_delivery(str(mid) if mid else None)
    if full:
        delivery = {**delivery, **full, "argv": full.get("argv") or delivery.get("argv")}
    lane = _norm_lane(str(delivery.get("lane") or delivery.get("to_lane") or key or ""))
    if assignment is None and lane:
        assignment = assignment_for(lane)
        if assignment:
            assignment = {**assignment, "wave_id": load_standing().get("id") or "STANDING"}
    mid = delivery.get("message_id")
    if execution is None:
        if key and str(key).startswith("IR."):
            execution = load_execution_receipt(str(key))
        if execution is None and mid:
            execution = load_execution_receipt(str(mid))
    if triad is None and lane in MINI_ROOTS:
        last = _read_json(LAST_TRIAD) or {}
        triad = {
            "green": last.get("green"),
            "state": last.get("state"),
            "holdout": last.get("holdout") or [],
            "mini": last.get("mini") if isinstance(last.get("mini"), dict) else {},
        }
    if join is None:
        join = look_join()
    if cp is None:
        cp = cp_look()

    if incoming is None and lane:
        incoming = load_newest_addressed(lane, worktree=worktree)
    ident = _identity(lane=lane, delivery=delivery, assignment=assignment, cp=cp, incoming=incoming)
    d = _delivery_proof(delivery)
    e = _execution_proof(execution)
    a = _attestation_proof(lane, triad)
    j = _join_proof(lane, join, e.get("ok", False))
    proofs = {"delivery": d, "execution": e, "attestation": a, "join": j}

    earliest: str | None = None
    nxt = "NO_OWNER_ACTION"
    reason = "all required proofs present"

    if not d["present"]:
        earliest, nxt, reason = "delivery", "lane_send" if ident.get("card") else "stop", "no DeliveryReceipt"
    elif d["failed"] and not e["present"]:
        earliest, nxt, reason = "delivery", "stop", "delivery failed or uncertain — reconcile; no automatic resend"
    elif not d.get("cli_confirmed") and not e["present"]:
        earliest, nxt, reason = "delivery", "stop", "unconfirmed TTY is STOP, not write-inject; router backlog, not lane ER debt"
    elif not e["present"]:
        earliest, nxt, reason = (
            "execution",
            (
                "write_inject"
                if d.get("cli_confirmed")
                else "tty_inject"
                if d.get("spool")
                else "write_inject"
            ),
            (
                "typed; ExecutionReceipt missing — write-inject RUN; Mini does not write the file"
                if d.get("cli_confirmed")
                else "spooled — type the same card (tty-inject); inbox write is not a prompt"
                if d.get("spool")
                else "delivered; ExecutionReceipt missing — write-inject RUN; Mini does not write the file"
            ),
        )
    elif e.get("in_flight"):
        earliest, nxt, reason = "execution", "stop", "execution in flight"
    elif e.get("present") and e.get("lifecycle") == "RECEIVED" and not e.get("proven"):
        earliest, nxt, reason = (
            "execution",
            "stop",
            (
                "typed; RECEIVED is not ExecutionReceipt — do not resend"
                if d.get("cli_confirmed")
                else "RECEIVED is a write, not CLI proof — do not treat as in flight; do not resend"
            ),
        )
    elif e.get("gate"):
        earliest, nxt, reason = "execution", "approve_gate", "gate blocks execution"
    elif e.get("failed"):
        earliest, nxt, reason = "execution", "lane_send" if ident.get("card") else "stop", "execution TERMINAL_FAIL"
    elif a.get("required") and not a.get("ok"):
        earliest, nxt, reason = "attestation", "triad_status", "Mini root proof missing or holdout"
    elif e.get("ok") and (j.get("pending") or not j.get("ok")):
        earliest, nxt, reason = "join", "lane_join", "execution passed; join pending"
    elif not lane:
        earliest, nxt, reason = "delivery", "stop", "identity unresolved — reconcile; do not resend"

    addr = ident.get("addressed") if isinstance(ident.get("addressed"), dict) else {}
    if addr.get("n_fresh"):
        issued = ",".join(addr.get("issued_by") or []) or "—"
        cards = ",".join(addr.get("cards") or []) or "—"
        reason = f"{reason} · addressed {addr.get('n_fresh')} from {issued}; cards {cards}"

    repair = None
    # Only consult land when this face is about to name a type/send.
    # Already-stopped looks must not walk ps. Land miss (NO_DELIVERY) is not an overlay.
    if mid and nxt in {"write_inject", "tty_inject", "lane_send"}:
        try:
            from .land import land

            close = land(str(mid))
        except Exception:
            close = None
        if isinstance(close, dict) and close.get("stop_reason") in {"PANE_UNKNOWN", "MCP_NOT_UP"}:
            earliest = "pane" if close["stop_reason"] == "PANE_UNKNOWN" else "mcp"
            nxt = "stop"
            reason = str(close.get("stop_reason"))
            repair = close.get("repair") or "gbotar0 mcp-pane-reload"

    return {
        "schema": "gbotar0.receipt_gap/1.0",
        "ok": True,
        "look": True,
        "identity": ident,
        "proofs": proofs,
        "earliest_gap": earliest,
        "next": nxt,
        "reason": reason,
        "repair": repair,
        "note": "INJECTED ≠ DONE · spool ≠ CLI · DeliveryReceipt ≠ ExecutionReceipt · lane ≠ identity",
        "at": _now_iso(),
    }


def live_snapshot(*, pulse: dict[str, Any] | None = None, triad: dict[str, Any] | None = None) -> dict[str, Any]:
    """Verified live facts. Does not write. Does not fire a wave."""
    auto = load_automation()
    lanes = []
    for row in auto.get("assignments") or []:
        lid = str(row.get("lane") or "")
        lanes.append(classify_lane(lid, row))
    classes: dict[str, list[str]] = {k: [] for k in ("stall", "gate", "green-claim", "auth", "moving", "waiting", "unsent", "spooled", "typed", "addressed")}
    for r in lanes:
        classes.setdefault(r["state"], []).append(r["lane"])
        if (r.get("addressed") or {}).get("n_fresh"):
            classes.setdefault("addressed", []).append(r["lane"])
    pulse = pulse or {"classes": classes, "lanes": lanes, "at": _now_iso()}
    measure = measure_look()
    cp = cp_look()
    join = look_join(pulse=pulse)
    close = last_close_receipt()
    triad = triad if triad is not None else (_read_json(LAST_TRIAD) or {})
    return {
        "at": _now_iso(),
        "cp": cp.get("cp"),
        "cp_state": (cp.get("row") or {}).get("state") if isinstance(cp.get("row"), dict) else None,
        "measure_generated": measure.get("generated"),
        "measure_age_s": measure.get("age_s"),
        "measure_stale": measure.get("stale"),
        "pulse_classes": pulse.get("classes") or classes,
        "join_ready": join.get("ready_successors") or [],
        "join_blocked": join.get("blocked_successors") or [],
        "triad_green": triad.get("green"),
        "triad_holdout": triad.get("holdout") or [],
        "close_date": (close or {}).get("date"),
        "wave_id": auto.get("id"),
    }


def _prior_checkpoint() -> dict[str, Any]:
    saved = _read_json(CHECKPOINT)
    if saved:
        return saved
    pulse = _read_json(PULSE) or {}
    join = _read_json(JOIN) or {}
    triad = _read_json(LAST_TRIAD) or {}
    close = last_close_receipt() or {}
    return {
        "source": "composed",
        "at": pulse.get("at") or close.get("closed_et") or None,
        "cp": None,
        "cp_state": None,
        "measure_generated": None,
        "pulse_classes": pulse.get("classes") or {},
        "join_ready": join.get("ready_successors") or [],
        "join_blocked": join.get("blocked_successors") or [],
        "triad_green": triad.get("green"),
        "triad_holdout": triad.get("holdout") or [],
        "close_date": close.get("date"),
    }


def write_checkpoint(snap: dict[str, Any] | None = None) -> dict[str, Any]:
    data = dict(snap or live_snapshot())
    data["source"] = "checkpoint"
    CHECKPOINT.parent.mkdir(parents=True, exist_ok=True)
    CHECKPOINT.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    data["path"] = str(CHECKPOINT)
    return data


def state_delta(
    *,
    prior: dict[str, Any] | None = None,
    live: dict[str, Any] | None = None,
    snapshot: bool = False,
) -> dict[str, Any]:
    """Compare two verified checkpoints. Changed facts, freshness, decision impact."""
    prior = prior if prior is not None else _prior_checkpoint()
    live = live if live is not None else live_snapshot()
    changed: list[dict[str, Any]] = []

    def _diff(field: str, impact: str) -> None:
        a, b = prior.get(field), live.get(field)
        if a != b:
            changed.append({"field": field, "was": a, "now": b, "impact": impact})

    _diff("cp", "gap — critical path moved")
    _diff("cp_state", "spine state changed")
    _diff("triad_green", "attestation state changed")
    _diff("close_date", "new close-day")

    was_cls = prior.get("pulse_classes") or {}
    now_cls = live.get("pulse_classes") or {}
    for cls in ("stall", "gate", "green-claim", "auth"):
        if set(was_cls.get(cls) or []) != set(now_cls.get(cls) or []):
            changed.append(
                {
                    "field": f"pulse.{cls}",
                    "was": was_cls.get(cls) or [],
                    "now": now_cls.get(cls) or [],
                    "impact": {"stall": "repair", "gate": "decide", "green-claim": "join", "auth": "auth"}[cls],
                }
            )
    if set(prior.get("join_ready") or []) != set(live.get("join_ready") or []):
        changed.append(
            {
                "field": "join_ready",
                "was": prior.get("join_ready") or [],
                "now": live.get("join_ready") or [],
                "impact": "join — successor unlocked; do not select yet",
            }
        )

    impacts = [c["impact"] for c in changed]
    if any(x.startswith("gap") for x in impacts):
        decision = "gap"
    elif any(x == "decide" for x in impacts):
        decision = "approve_gate"
    elif any(x == "repair" for x in impacts):
        decision = "receipt_gap"
    elif any(x.startswith("join") for x in impacts):
        decision = "lane_join"
    elif any("attestation" in x for x in impacts):
        decision = "triad_status"
    else:
        decision = "NO_OWNER_ACTION"

    out = {
        "schema": "gbotar0.state_delta/1.0",
        "ok": True,
        "look": True,
        "prior": {k: prior.get(k) for k in ("at", "source", "cp", "close_date", "triad_green")},
        "live": {k: live.get(k) for k in ("at", "cp", "cp_state", "measure_age_s", "triad_green", "close_date")},
        "changed": changed,
        "freshness": {
            "measure_age_s": live.get("measure_age_s"),
            "measure_stale": live.get("measure_stale"),
            "prior_at": prior.get("at"),
        },
        "decision_impact": decision,
        "next": decision,
        "note": "LOOK only · not an approval · not a dispatch",
        "at": _now_iso(),
    }
    if snapshot:
        out["checkpoint"] = write_checkpoint(live)
    return out


def successor_preview(
    key: str | None = None,
    *,
    pulse: dict[str, Any] | None = None,
    assignment: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Successor predicates, blockers, capacity, unlocks. Does not select a child."""
    auto = load_automation()
    rows = {str(a.get("lane") or ""): dict(a) for a in auto.get("assignments") or []}
    lane = _norm_lane(key) if key else None
    if assignment is None and lane:
        assignment = rows.get(lane)
    if assignment is None:
        # Prefer current green-claim / moving node with unlocks; else C0 start.
        pulse = pulse if pulse is not None else {
            "lanes": [classify_lane(lid, rows.get(lid)) for lid in VOCAL if lid in rows]
        }
        by = {r["lane"]: r for r in (pulse.get("lanes") or [])}
        for lid in VOCAL:
            if by.get(lid, {}).get("state") in {"green-claim", "moving"} and rows.get(lid, {}).get("unlocks"):
                lane = lid
                assignment = rows.get(lid)
                break
        if assignment is None:
            lane = "C0"
            assignment = rows.get("C0")
    pulse = pulse if pulse is not None else {
        "lanes": [classify_lane(lid, rows.get(lid)) for lid in VOCAL if lid in rows]
    }
    by = {r["lane"]: r for r in (pulse.get("lanes") or [])}
    unlocks = list((assignment or {}).get("unlocks") or [])
    successors = []
    return_edges = []
    for dest in unlocks:
        dest_row = rows.get(dest) or {}
        dest_state = by.get(dest, {}).get("state") or "unsent"
        blockers = [d for d in (dest_row.get("depends") or []) if by.get(d, {}).get("state") != "green-claim"]
        is_return = lane in (dest_row.get("unlocks") or [])
        edge = "return" if is_return else "unlock"
        capacity = (
            "done"
            if dest_state == "green-claim"
            else "in_flight"
            if dest_state in {"moving", "waiting"}
            else "spooled"
            if dest_state == "spooled"
            else "typed"
            if dest_state == "typed"
            else "blocked"
            if blockers
            else "idle"
        )
        item = {
            "lane": dest,
            "card": dest_row.get("card"),
            "edge": edge,
            "depends": list(dest_row.get("depends") or []),
            "blockers": blockers,
            "state": dest_state,
            "capacity": capacity,
            "unlock_effect": (
                f"{dest} files a return join to {lane} — distinct work, not a same-task cycle"
                if is_return
                else f"{dest} may start when blockers empty; does not become CP"
            ),
        }
        successors.append(item)
        if is_return:
            return_edges.append(dest)
    return {
        "schema": "gbotar0.successor_preview/1.0",
        "ok": True,
        "look": True,
        "does_not_select": True,
        "from": {
            "lane": lane,
            "card": (assignment or {}).get("card"),
            "state": by.get(lane or "", {}).get("state"),
            "unlocks": unlocks,
        },
        "successors": successors,
        "return_edges": return_edges,
        "silent": list(auto.get("silent") or []),
        "note": "C0→C1→C0 is a return path · not a same-task dependency cycle · Owner marks one child",
        "next": "NO_OWNER_ACTION",
        "named_next": _named_spine_next(),
        "at": _now_iso(),
    }


def resume_check(
    *,
    close: dict[str, Any] | None = None,
    live: dict[str, Any] | None = None,
    gap: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Reconcile last close-day with current work. Prevent duplicate work after absence."""
    close = close if close is not None else last_close_receipt()
    live = live if live is not None else live_snapshot()
    gap = gap if gap is not None else receipt_gap()
    flags: list[str] = []
    if not close:
        flags.append("no_close_receipt")
    if live.get("measure_stale"):
        flags.append("measure_stale")
    if live.get("close_date") and close and live.get("close_date") == close.get("date"):
        if (live.get("pulse_classes") or {}).get("moving"):
            flags.append("already_running")
        if (live.get("pulse_classes") or {}).get("spooled"):
            flags.append("spooled_unconfirmed")
        if (live.get("pulse_classes") or {}).get("typed"):
            flags.append("tty_typed")
        if (live.get("pulse_classes") or {}).get("addressed"):
            flags.append("addressed_unconfirmed")
        if (live.get("pulse_classes") or {}).get("green-claim"):
            flags.append("already_completed")
        if live.get("join_ready"):
            flags.append("already_joinable")
    if gap.get("earliest_gap") == "delivery" and gap.get("next") == "lane_send":
        flags.append("unsent_or_failed")
    if (live.get("triad_holdout") or []) and live.get("triad_green") is False:
        flags.append("triad_holdout")
    if live.get("cp") and close and close.get("date"):
        flags.append("bindings_unverified")

    nxt = "NO_OWNER_ACTION"
    if "measure_stale" in flags:
        nxt = "measure_tree"
    elif gap.get("next") in {"approve_gate", "lane_join", "triad_status"}:
        nxt = gap["next"]
    elif "already_joinable" in flags:
        nxt = "lane_join"
    elif "already_running" in flags:
        nxt = "NO_OWNER_ACTION"
    elif gap.get("next") == "lane_send" and "already_completed" not in flags:
        nxt = "stop"
    elif "no_close_receipt" in flags:
        nxt = "stop"

    return {
        "schema": "gbotar0.resume_check/1.0",
        "ok": True,
        "look": True,
        "close": {
            "date": (close or {}).get("date"),
            "closed_et": (close or {}).get("closed_et"),
            "triad_note": (close or {}).get("triad_note"),
            "first_verb": (close or {}).get("first_verb"),
            "cp": (close or {}).get("cp"),
            "pulse_classes": (close or {}).get("pulse_classes"),
            "holds_effective": (close or {}).get("holds_effective"),
            "open_asks_n": len((close or {}).get("open_asks") or []),
            "path": (close or {}).get("_path"),
        }
        if close
        else None,
        "live": {
            "cp": live.get("cp"),
            "pulse_classes": live.get("pulse_classes"),
            "join_ready": live.get("join_ready"),
            "triad_green": live.get("triad_green"),
        },
        "identity": (gap or {}).get("identity"),
        "flags": flags,
        "unknown_effects": [f for f in flags if f in {"bindings_unverified", "no_close_receipt"}],
        "next": nxt,
        "note": "do not re-wave work already delivered, running, or joined",
        "at": _now_iso(),
    }


__all__ = [
    "cp_look",
    "iter_close_archives",
    "last_close_receipt",
    "live_snapshot",
    "look_join",
    "measure_look",
    "receipt_gap",
    "resume_check",
    "state_delta",
    "successor_preview",
    "write_checkpoint",
]
