"""Inspect a command result. Return the deliverable class. LOOK only."""
from __future__ import annotations

from typing import Any

SPEAKABLE = ("stall", "gate", "green-claim", "auth", "holdout", "expired", "land-fail", "spooled", "write-due")


def classify(command: str, result: Any, *, dirty: bool | None = None) -> dict[str, Any]:
    """Map one command's result to a speak/stop class."""
    name = (command or "").strip().lower().replace("_", "-")
    data = result if isinstance(result, dict) else {"raw": result}
    roll = data.get("rollup") if isinstance(data.get("rollup"), dict) else data

    classes = roll.get("classes") if isinstance(roll.get("classes"), dict) else {}
    pulse = _pulse_class(classes)

    triad_state = _triad_class(roll)
    wave_state = _wave_class(roll, dirty=dirty)
    gap_next = str(roll.get("next") or "")
    escalate = bool(roll.get("escalate"))

    state = "look-complete"
    detail = ""
    if name in {"triad-fire", "triad-status", "attest"}:
        state, detail = triad_state
    elif name in {"lane-wave", "lane-wave-force"}:
        state, detail = wave_state
    elif name in {"lane-pulse", "lane-pulse-repair"}:
        state, detail = pulse
    elif name == "lane-join":
        ready = roll.get("ready_successors") or []
        state, detail = ("green-claim", f"ready={ready}") if ready else ("look-complete", "no unlocked child")
    elif name == "lane-send":
        if roll.get("ok") is False or roll.get("blocked"):
            state, detail = "land-fail", str(roll.get("block_reason") or "send blocked")
        elif roll.get("cli_confirmed") or roll.get("typed"):
            state, detail = "look-complete", str(roll.get("message_id") or "typed; wait ExecutionReceipt")
        elif roll.get("spool") or str(roll.get("lifecycle") or "") in {
            "INJECTED",
            "SPOOL_ONLY",
            "INBOX_DELIVERED",
        }:
            state, detail = "spooled", str(roll.get("message_id") or "sent-to-inbox ≠ on-TTY")
        else:
            state, detail = "look-complete", "INJECTED ≠ DONE"
    elif name in {"tty-inject", "tty_inject"}:
        if roll.get("cli_confirmed"):
            mid = str(roll.get("message_id") or "")
            exe = None
            if mid:
                try:
                    from router.execution import load_execution_receipt

                    exe = load_execution_receipt(mid)
                except Exception:
                    exe = None
            if exe:
                state, detail = "look-complete", mid or "typed; ExecutionReceipt present"
            else:
                state, detail = "write-due", mid or "typed; WRITE inject RUN"
        elif roll.get("spool") or roll.get("ok") is False:
            state, detail = "spooled", str(roll.get("reason") or roll.get("message_id") or "TTY not confirmed")
        else:
            state, detail = "look-complete", "typed ≠ done"
    elif name in {"write-inject", "write_inject"}:
        if roll.get("er_present"):
            state, detail = "look-complete", str(roll.get("message_id") or "ExecutionReceipt present")
        elif roll.get("write_typed") or roll.get("already_typed"):
            state, detail = "look-complete", str(roll.get("message_id") or "WRITE typed; wait ER file")
        elif roll.get("ok") is False or roll.get("lifecycle") == "BLOCKED":
            state, detail = "write-due", str(roll.get("reason") or roll.get("message_id") or "WRITE blocked")
        else:
            state, detail = "write-due", str(roll.get("message_id") or "WRITE due")
    elif name == "lane-receipt":
        lc = str(roll.get("lifecycle") or "")
        if roll.get("cli_confirmed") or roll.get("tty_typed"):
            state, detail = "look-complete", str(roll.get("message_id") or "typed; wait ExecutionReceipt")
        elif roll.get("spool") or (
            lc in {"INJECTED", "SPOOL_ONLY", "INBOX_DELIVERED"} and not roll.get("cli_confirmed")
        ):
            state, detail = "spooled", str(roll.get("message_id") or "sent-to-inbox ≠ on-TTY")
        else:
            state, detail = "look-complete", "receipt ≠ TERMINAL_PASS"
    elif name == "git-porcelain" or name == "git porcelain":
        is_dirty = dirty if dirty is not None else bool(data.get("dirty") or roll.get("dirty"))
        state, detail = ("dirty", "wave packaged only") if is_dirty else ("look-complete", "clean hop")
    elif name in {"wf-drain", "wf drain"}:
        state, detail = ("stall", "escalate") if escalate else ("moving", "escalate=false")
    elif name in {"wf-cp", "wf cp", "cp-status", "cp_status"}:
        row = roll.get("row") or roll.get("cp_row") or {}
        if isinstance(row, dict) and str(row.get("state") or "").lower() in {"gated", "gate"}:
            state, detail = "gate", str(row.get("wo_id") or row.get("id") or "")
        else:
            state, detail = "look-complete", "one spine row"
    elif name in {"incoming", "inboxes"}:
        addressed = classes.get("addressed") or (roll.get("scan") or {}).get("addressed_lanes")
        n = 0
        if isinstance(addressed, list):
            n = len(addressed)
        elif isinstance(roll.get("scan"), dict):
            n = int((roll.get("scan") or {}).get("n_fresh") or 0)
        state, detail = "look-complete", f"incoming ≠ actuator · addressed={n}"
    elif name in {"pin"}:
        if roll.get("match") is True or str(roll.get("lifecycle") or "") == "MATCH":
            state, detail = "look-complete", "MATCH ≠ act"
        else:
            state, detail = "look-complete", str(roll.get("stop_reason") or roll.get("sentence") or "miss")
    elif name in {"land"}:
        nxt = str(roll.get("next_verb") or "")
        if nxt == "write-inject":
            state, detail = "write-due", str(roll.get("identity") or "WRITE due")
        elif nxt == "tty-inject":
            state, detail = "spooled", str(roll.get("identity") or "sent-to-inbox ≠ on-TTY")
        else:
            state, detail = "look-complete", str(roll.get("stop_reason") or "RECEIVED ≠ DONE")
    elif name in {"capp0-send", "capp0_send", "capp0 send"}:
        life = str(roll.get("lifecycle") or roll.get("status") or "")
        if life == "COMPOSER_STAGED":
            state, detail = "look-complete", "COMPOSER_STAGED · not SIGNED"
        else:
            state, detail = "look-complete", "PASTE_LANDED ≠ SIGNED"
    elif name in {"receipt-gap", "receipt_gap"}:
        proofs = roll.get("proofs") if isinstance(roll.get("proofs"), dict) else {}
        delivery_p = proofs.get("delivery") if isinstance(proofs.get("delivery"), dict) else {}
        exe_p = proofs.get("execution") if isinstance(proofs.get("execution"), dict) else {}
        if gap_next in {"approve_gate", "lane_send", "lane_join", "triad_status", "tty_inject", "write_inject"}:
            mapped = {
                "approve_gate": "gate",
                "lane_send": "stall",
                "lane_join": "green-claim",
                "triad_status": "holdout",
                "tty_inject": "spooled",
                "write_inject": "write-due",
            }
            state, detail = mapped[gap_next], gap_next
        elif delivery_p.get("cli_confirmed") and not exe_p.get("in_flight") and not exe_p.get("ok"):
            state, detail = "write-due", str(roll.get("reason") or "typed; WRITE inject RUN")
        elif delivery_p.get("spool") and not exe_p.get("in_flight") and not exe_p.get("ok"):
            state, detail = "spooled", str(roll.get("reason") or "spooled ≠ CLI")
        else:
            state, detail = "look-complete", str(roll.get("reason") or gap_next or "NO_OWNER_ACTION")
        addr = (roll.get("identity") or {}).get("addressed") if isinstance(roll.get("identity"), dict) else {}
        if isinstance(addr, dict) and addr.get("n_fresh"):
            detail = f"{detail} · addressed {addr.get('n_fresh')} from {','.join(addr.get('issued_by') or [])}"
    elif pulse[0] != "look-complete":
        state, detail = pulse
    elif triad_state[0] not in {"look-complete"} and "green" in roll:
        state, detail = triad_state

    return {
        "ok": True,
        "command": name,
        "state": state,
        "detail": detail,
        "speakable": state in SPEAKABLE,
        "silence": state in {"moving", "green", "land-rollup", "look-complete", "skipped"},
        "dirty": dirty,
        "gap_next": gap_next or None,
        "classes": classes,
        "green": bool(roll.get("green")),
        "holdout": roll.get("holdout"),
        "blocked_n": roll.get("blocked_n"),
        "landed_n": roll.get("landed_n"),
        "escalate": escalate,
        "note": "INJECTED ≠ DONE · Mini GREEN ≠ product GREEN",
    }


def _pulse_class(classes: dict[str, Any]) -> tuple[str, str]:
    for key in ("gate", "stall", "spooled", "write-due", "green-claim", "auth"):
        val = classes.get(key)
        if val:
            detail = ",".join(val) if isinstance(val, list) else str(val)
            addr = classes.get("addressed")
            if addr:
                extra = ",".join(addr) if isinstance(addr, list) else str(addr)
                detail = f"{detail} · addressed {extra}"
            return key, detail
    if classes.get("moving"):
        return "moving", ",".join(classes["moving"]) if isinstance(classes["moving"], list) else "moving"
    return "look-complete", ""


def _triad_motion(roll: dict[str, Any]) -> bool:
    """in-flight only when pulse/lanes prove it. Missing field is not flight."""
    if roll.get("in_flight") is True:
        return True
    moving = roll.get("moving") or roll.get("in_flight_lanes")
    return bool(moving)


def _triad_class(roll: dict[str, Any]) -> tuple[str, str]:
    if roll.get("skipped"):
        return "skipped", str(roll.get("reason") or "inactive")
    if roll.get("blocked_n"):
        return "land-fail", f"blocked_n={roll.get('blocked_n')}"
    if roll.get("green"):
        return "green", "Mini GREEN ≠ product GREEN"
    if _triad_motion(roll):
        lanes = roll.get("moving") or roll.get("in_flight_lanes") or "moving"
        detail = ",".join(lanes) if isinstance(lanes, list) else str(lanes)
        return "moving", detail
    hold = roll.get("holdout")
    if hold or str(roll.get("green_state") or "").lower() in {"expired", "absent"}:
        return "expired", str(hold or roll.get("green_state") or "expired")
    state = str(roll.get("state") or "").lower()
    if state == "green":
        return "green", "Mini GREEN ≠ product GREEN"
    if state == "land-fail":
        return state, state
    if state in {"holdout", "not_green", "not-green"}:
        return "expired", state
    return "look-complete", ""


def _wave_class(roll: dict[str, Any], *, dirty: bool | None) -> tuple[str, str]:
    if roll.get("blocked_n"):
        return "land-fail", f"blocked_n={roll.get('blocked_n')}"
    if dirty:
        return "dirty", "packaged only. do not --unpark"
    if roll.get("landed_n") or roll.get("unique_tty"):
        return "land-rollup", f"landed_n={roll.get('landed_n')}"
    return "look-complete", ""
