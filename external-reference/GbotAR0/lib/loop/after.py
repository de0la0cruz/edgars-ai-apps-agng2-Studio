"""Every command has a follow table. Branch on the deliverable. Not a pipe."""
from __future__ import annotations

from typing import Any

from .classify import classify
from .speak import line as speak_line

# next.kind is command | sequence | routine. owner=True means Bot/MCP must stop.
# act=True means the next fire requires --act (or routine Mac entry).
# look=True means the next hop is read-only and may run autonomously.

FOLLOW: dict[str, dict[str, Any]] = {
    "measure": {
        "never": ["lane_wave", "approve_gate", "lane_send"],
        "default": {"name": "cp_status", "kind": "command", "look": True},
        "gate": {"name": "decide", "kind": "routine", "owner": True},
    },
    "summon": {
        "never": ["lane_wave"],
        "default": {"name": "play", "kind": "command", "look": True},
    },
    "play": {
        "never": ["lane_wave", "lane_send"],
        "default": {"name": "STOP", "reason": "jump ≠ act"},
    },
    "cp_status": {
        "never": ["lane_wave"],
        "default": {"name": "lane_pulse", "kind": "command", "look": True},
        "gate": {"name": "decide", "kind": "routine", "owner": True},
    },
    "wf_status": {
        "never": ["lane_wave", "ready-as-queue"],
        "default": {"name": "STOP", "reason": "ready ≠ CP"},
        "gate": {"name": "decide", "kind": "routine", "owner": True},
    },
    "wf_drain": {
        "never": ["--unpark", "lane_wave"],
        "moving": {"name": "STOP", "reason": "escalate=false · silence"},
        "spooled": {"name": "STOP", "reason": "spooled ≠ CLI — WF packet/unpark is not a prompt; do not drain again"},
        "stall": {"name": "pulse", "kind": "routine"},
        "gate": {"name": "decide", "kind": "routine", "owner": True},
        "default": {"name": "STOP", "reason": "silence if moving"},
    },
    "wf_approve": {
        "owner": True,
        "never": ["generic-yes", "lane_wave"],
        "default": {"name": "wf_drain", "kind": "command", "look": True},
        "after": {"name": "lane_pulse", "kwargs": {"repair": True}, "act": True},
    },
    "list_ready": {
        "never": ["lane_send", "lane_wave", "ready-as-queue"],
        "default": {"name": "STOP", "reason": "ready ≠ CP"},
    },
    "lane_pulse": {
        "never": ["lane_wave", "re-narrate"],
        "stall": {"name": "pulse", "kind": "routine"},
        "gate": {"name": "decide", "kind": "routine", "owner": True},
        "green-claim": {"name": "join", "kind": "routine", "owner": True},
        "spooled": {"name": "tty_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "write-due": {"name": "write_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "addressed": {"name": "STOP", "reason": "addressed ≠ in flight"},
        "auth": {"name": "STOP", "reason": "auth"},
        "moving": {"name": "STOP", "reason": "silence if moving"},
        "default": {"name": "STOP", "reason": "look complete"},
    },
    "lane_wave": {
        "never": ["same-text", "compose TTY"],
        "land-fail": {"name": "pulse", "kind": "routine"},
        "dirty": {"name": "STOP", "reason": "dirty → packaged only. do not --unpark"},
        "land-rollup": {"name": "STOP", "reason": "silence. pulse later. join when a successor unlocks"},
        "default": {"name": "STOP", "reason": "land-rollup"},
    },
    "lane_send": {
        "never": ["lane_wave", "invent TTY", "invent message"],
        "land-fail": {"name": "lane_receipt", "kind": "command", "look": True},
        "spooled": {"name": "tty_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "write-due": {"name": "write_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "default": {"name": "lane_receipt", "kind": "command", "look": True, "mandated": True},
        "note": "fresh evidence only. do not tight-poll. spool delivers · tty-inject types · write-inject RUN",
    },
    "lane_receipt": {
        "never": ["lane_wave", "delivery-alone-as-done", "tight-poll"],
        "stall": {"name": "lane_send", "kind": "command", "act": True},
        "spooled": {"name": "tty_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "write-due": {"name": "write_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "gate": {"name": "approve_gate", "kind": "command", "owner": True},
        "green-claim": {"name": "lane_join", "kind": "command", "look": True},
        "holdout": {"name": "triad_status", "kind": "command", "look": True},
        "default": {"name": "STOP", "reason": "receipt ≠ completion"},
    },
    "lane_join": {
        "never": ["lane_wave", "mark-child-yourself"],
        "default": {"name": "STOP", "reason": "Owner marks one child cp=true + named predicate"},
        "owner": True,
    },
    "triad_fire": {
        "never": [
            "lane_wave",
            "repeat-fire-while-in-flight",
            "re-attest current without --force",
            "Relay attest",
            "invent GREEN",
        ],
        "green": {"name": "STOP", "reason": "Mini GREEN ≠ product GREEN"},
        "moving": {"name": "STOP", "reason": "in-flight — pulse moving. do not triad-fire"},
        "expired": {"name": "triad_status", "kind": "command", "look": True, "mandated": True},
        "holdout": {"name": "triad_status", "kind": "command", "look": True, "mandated": True},
        "land-fail": {"name": "attest", "kind": "routine"},
        "skipped": {"name": "STOP", "reason": "skip, no escalate"},
        "default": {"name": "triad_status", "kind": "command", "look": True, "mandated": True},
    },
    "triad_status": {
        "never": ["lane_wave", "wait on Air", "treat Mini GREEN as product GREEN", "report holdout as in-flight"],
        "green": {"name": "STOP", "reason": "silence"},
        "moving": {"name": "STOP", "reason": "in-flight — pulse moving. do not triad-fire"},
        "expired": {"name": "triad_fire", "kind": "command", "act": True},
        "holdout": {"name": "triad_fire", "kind": "command", "act": True},
        "land-fail": {"name": "triad_fire", "kind": "command", "act": True},
        "default": {"name": "triad_fire", "kind": "command", "act": True},
    },
    "approve_gate": {
        "owner": True,
        "never": ["generic-yes", "lane_wave"],
        "default": {"name": "STOP", "reason": "Owner yes/no for that exact wo_id and gate"},
    },
    "receipt_gap": {
        "never": ["lane_wave", "automatic dispatch"],
        "stall": {"name": "lane_send", "kind": "command", "act": True},
        "spooled": {"name": "tty_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "write-due": {"name": "write_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "gate": {"name": "approve_gate", "kind": "command", "owner": True},
        "green-claim": {"name": "lane_join", "kind": "command", "look": True},
        "holdout": {"name": "triad_status", "kind": "command", "look": True},
        "default": {"name": "STOP", "reason": "NO_OWNER_ACTION or one exact decision"},
    },
    "state_delta": {
        "never": ["lane_wave", "lane_send"],
        "default": {"name": "receipt_gap", "kind": "command", "look": True, "mandated": True},
    },
    "successor_preview": {
        "never": ["lane_wave", "select-child"],
        "default": {"name": "STOP", "reason": "preview ≠ act"},
        "green-claim": {"name": "join", "kind": "routine", "owner": True},
    },
    "resume_check": {
        "never": ["lane_wave"],
        "default": {"name": "receipt_gap", "kind": "command", "look": True},
    },
    "incoming": {
        "never": ["lane_send", "lane_wave", "wf_inject", "--unpark"],
        "addressed": {"name": "STOP", "reason": "addressed ≠ in flight"},
        "default": {"name": "STOP", "reason": "look complete"},
    },
    "tty_inject": {
        "never": ["lane_wave", "tight-resend", "wf_inject", "--unpark", "invent card", "invent ER"],
        "spooled": {"name": "STOP", "reason": "still spool — TTY not confirmed; do not tight-resend"},
        "write-due": {"name": "write_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "default": {"name": "STOP", "reason": "typed; ExecutionReceipt present — do not resend"},
    },
    "write_inject": {
        "never": [
            "lane_wave",
            "tight-resend",
            "wf_inject",
            "--unpark",
            "invent card",
            "invent ER",
            "Mini write_execution_receipt",
        ],
        "write-due": {"name": "STOP", "reason": "WRITE typed or blocked this beat — do not tight-resend; lane runs RUN"},
        "default": {"name": "STOP", "reason": "WRITE typed — wait ER file; Mini does not write it"},
    },
    "inboxes": {
        "never": ["lane_send", "lane_wave", "wf_inject", "--unpark"],
        "addressed": {"name": "STOP", "reason": "addressed ≠ in flight"},
        "default": {"name": "STOP", "reason": "look complete"},
    },
    "git_porcelain": {
        "dirty": {"name": "CONTINUE", "reason": "dirty does not block triad-fire. wave packaged only"},
        "default": {"name": "CONTINUE", "reason": "clean hop"},
    },
    "update": {
        "never": ["paste lib/", "tarball in chat", "silence because Mini wrote"],
        "default": {"name": "STOP", "reason": "needs_ship → name update ship. box version lags → apply. match → silence"},
    },
    "update_ship": {
        "never": ["paste", "resume gbotar0-mini-mirror-pull"],
        "default": {"name": "STOP", "reason": "CopyToBox GbotAR0-shard.tgz then box update apply"},
    },
    "update_apply": {
        "never": ["second writer", "paste"],
        "default": {"name": "STOP", "reason": "verify gbotar0 version == card.version"},
    },
    "pin": {
        "never": ["MATCH as fire", "lane_wave", "invent GREEN"],
        "default": {"name": "STOP", "reason": "MATCH ≠ act"},
    },
    "land": {
        "never": ["start repair", "invent GREEN", "tight-resend"],
        "write-due": {"name": "write_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "spooled": {"name": "tty_inject", "kind": "command", "act": True, "auto": True, "mandated": True},
        "default": {"name": "STOP", "reason": "land closed · RECEIVED ≠ DONE"},
    },
    "capp0_send": {
        "never": ["PASTE_LANDED as SIGNED", "fifth injector", "Owner private key"],
        "default": {"name": "STOP", "reason": "PASTE_LANDED ≠ SIGNED"},
    },
    "chase": {
        "never": ["bot-mcp", "lane_wave", "triad_fire on holdout", "G1 auto"],
        "stall": {"name": "STOP", "reason": "stall once"},
        "default": {"name": "STOP", "reason": "Mac clock. face silent on throughput"},
    },
    "throughput": {
        "never": ["lane_wave", "mark-child", "approve_gate"],
        "default": {"name": "STOP", "reason": "auto exact next or STOP. parallel slack ≠ CP"},
    },
}

# Routine mid-flight: which later steps a state forbids.
ROUTINE_CUT: dict[str, dict[str, Any]] = {
    "morning": {
        "land-fail": {"if_command": "triad-fire", "skip": ["lane-wave"], "stop": "attest"},
        "dirty": {"if_command": "git porcelain", "wave_commit": False, "continue": True},
    },
    "attest": {
        "green": {"if_command": "triad-status", "skip": ["triad-fire"], "stop": "silence"},
        "moving": {"if_command": "triad-status after", "stop": "in-flight"},
        "expired": {"if_command": "triad-status after", "stop": "expired — not in-flight"},
        "holdout": {"if_command": "triad-status after", "stop": "expired — not in-flight"},
        "land-fail": {"stop": "re-rouse"},
    },
    "steer": {
        "stall": {"stop": "pulse"},
        "gate": {"stop": "decide"},
        "green-claim": {"stop": "join"},
        "spooled": {"stop": "tty-inject"},
        "write-due": {"stop": "write-inject"},
        "moving": {"stop": "silence"},
    },
    "decide": {"*": {"stop": "owner-yes-no"}},
    "wave": {
        "land-fail": {"stop": "pulse"},
        "land-rollup": {"stop": "silence"},
        "dirty": {"stop": "packaged only"},
    },
    "pulse": {
        "moving": {"stop": "silence"},
        "spooled": {"stop": "tty-inject"},
        "write-due": {"stop": "write-inject"},
        "stall": {"stop": "stall"},
        "gate": {"stop": "decide"},
        "green-claim": {"stop": "auth-or-join"},
        "auth": {"stop": "auth"},
    },
    "join": {"*": {"stop": "owner-mark"}},
    "close": {"*": {"stop": "owner-handoff"}},
}

ALIASES = {
    "measure_tree": "measure",
    "wf cp": "cp_status",
    "wf-cp": "cp_status",
    "wf drain": "wf_drain",
    "wf status": "wf_status",
    "wf approve": "wf_approve",
    "lane-pulse": "lane_pulse",
    "lane-pulse --repair": "lane_pulse",
    "lane-wave": "lane_wave",
    "lane-join": "lane_join",
    "lane-send": "lane_send",
    "lane-receipt": "lane_receipt",
    "triad-fire": "triad_fire",
    "triad-status": "triad_status",
    "triad status": "triad_status",
    "triad status after": "triad_status",
    "git porcelain": "git_porcelain",
    "receipt-gap": "receipt_gap",
    "incoming": "incoming",
    "inboxes": "inboxes",
    "tty-inject": "tty_inject",
    "ttyinject": "tty_inject",
    "write-inject": "write_inject",
    "writeinject": "write_inject",
    "write_inject": "write_inject",
    "state-delta": "state_delta",
    "successor-preview": "successor_preview",
    "resume-check": "resume_check",
    "update_card": "update",
    "update ship": "update_ship",
    "update apply": "update_apply",
    "update pull": "update_apply",
    "throughput chase": "chase",
    "pin": "pin",
    "land": "land",
    "capp0 send": "capp0_send",
    "capp0-send": "capp0_send",
    "capp0_send": "capp0_send",
}


def canon(name: str) -> str:
    raw = (name or "").strip().lower().replace("-", "_")
    spaced = (name or "").strip().lower()
    if spaced in ALIASES:
        return ALIASES[spaced]
    if raw in FOLLOW:
        return raw
    return ALIASES.get(raw.replace("_", "-"), raw)


def _reconcile_unchanged() -> bool:
    from pathlib import Path
    import json

    p = Path.home() / "Desktop" / "GbotAR0" / "state" / "reconcile" / "S13B.LATEST.json"
    if not p.is_file():
        return False
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    return bool(data.get("unchanged"))


def after(command: str, result: Any = None, *, dirty: bool | None = None, surface: str = "mac") -> dict[str, Any]:
    """Inspect the result. Return the authorized next, or STOP."""
    key = canon(command)
    judged = classify(command, result or {}, dirty=dirty)
    table = FOLLOW.get(key) or {}
    state = judged["state"]
    nxt = table.get(state) or table.get("default") or {"name": "STOP", "reason": "no follow table"}
    if nxt.get("name") == "CONTINUE":
        stop = False
    elif nxt.get("name") == "STOP":
        stop = True
    else:
        stop = False
    owner = bool(table.get("owner") or nxt.get("owner"))
    if surface == "mcp" and owner:
        stop = True
    auto = bool(nxt.get("auto") and nxt.get("act"))
    if surface == "mcp" and auto:
        stop = True
    mandated = bool(nxt.get("mandated") and not stop and (nxt.get("look") or (auto and surface == "mac")))
    act_needed = bool(nxt.get("act") and not auto)
    speak = speak_line(state, detail=str(judged.get("detail") or ""))
    if state in ("look-complete",) and _reconcile_unchanged():
        speak = ""
    return {
        "ok": True,
        "schema": "gbotar0.after/1.0",
        "command": key,
        "class": judged["state"],
        "detail": judged.get("detail"),
        "speak": speak,
        "silence": judged["silence"] and not speak,
        "next": nxt,
        "stop": stop or nxt.get("name") == "STOP",
        "owner": owner,
        "act_needed": act_needed,
        "auto": auto and surface == "mac",
        "look_follow": bool(nxt.get("look")),
        "mandated": mandated,
        "never": list(table.get("never") or []),
        "arrow": "inspect the preceding result before continuing",
        "note": table.get("note") or judged.get("note"),
        "classify": judged,
    }


def cut_routine(routine: str, command: str, judged_state: str) -> dict[str, Any]:
    """Mid-routine: whether later steps are forbidden by this deliverable."""
    table = ROUTINE_CUT.get(routine) or {}
    rec = table.get(judged_state) or table.get("*") or {}
    needed = rec.get("if_command")
    if needed and canon(needed) != canon(command) and needed != command:
        return {"cut": False}
    return {
        "cut": bool(rec),
        "skip": list(rec.get("skip") or []),
        "stop": rec.get("stop"),
        "continue": rec.get("continue", not rec.get("stop")),
        "wave_commit": rec.get("wave_commit"),
    }
