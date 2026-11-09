"""Named sequences. → means inspect the preceding result, then continue or stop.

Not routines. Not a shell pipe. Not an unconditional batch.
"""
from __future__ import annotations

from typing import Any

# arity: couple=2 triad=3 tetrad=4 pentad=5
SEQUENCES: dict[str, dict[str, Any]] = {
    "orient": {
        "kind": "triad",
        "arity": 3,
        "chain": "measure_tree → cp_status → lane_pulse",
        "when": "Returning to the system. Everyday look.",
        "stop": "moving — do not add lane_wave because you checked",
        "never": ["lane_wave", "approve_gate", "lane_send"],
        "act": False,
    },
    "recover": {
        "kind": "pentad",
        "arity": 5,
        "chain": "measure_tree → cp_status → lane_receipt → lane_join → cp_status",
        "when": "Work looks finished; critical path has not advanced.",
        "stop": "one-child cp=true + named predicate is Owner",
        "continue_join_only_if": "ExecutionReceipt TERMINAL_PASS",
        "never": ["lane_wave", "delivery-alone-as-done"],
        "act": False,
    },
    "repair": {
        "kind": "tetrad",
        "arity": 4,
        "chain": "measure_tree → cp_status → lane_receipt → lane_pulse",
        "when": "One broken handoff. Not nine renewed assignments.",
        "branch": {
            "delivery_failed": "lane_send for the existing verified card and intended lane",
            "spooled": "tty_inject the same message_id — do not lane_send again",
            "typed_er_absent": "write_inject the same message_id — Mini does not write the file",
            "delivered_running": "Stop",
            "execution_passed_join_pending": "lane_join",
            "gate": "approve_gate — wait for Owner",
            "unknown": "Stop and reconcile; do not resend",
        },
        "after_resend": "lane_send → lane_receipt (when fresh evidence exists; no tight poll)",
        "never": ["lane_wave", "tight-poll", "invent TTY"],
        "act": "exact authorized next; auto when whitelist predicate holds",
    },
    "gate-check": {
        "kind": "tetrad",
        "arity": 4,
        "chain": "measure_tree → cp_status → lane_receipt → approve_gate",
        "when": "A gate blocks the exact work order.",
        "stop": "Owner yes/no for that wo_id and gate — not a later gate, not other bytes",
        "after_applied": "wf_status → lane_pulse → lane_receipt",
        "never": ["generic-yes", "lane_wave"],
        "act": False,
    },
    "attest": {
        "kind": "triad",
        "arity": 3,
        "chain": "triad_status → triad_fire → triad_status",
        "when": "Attestation due. Independent of implementation.",
        "stop": "GREEN | in-flight (pulse) | expired (fire due) | land-fail",
        "never": [
            "lane_wave",
            "report holdout as in-flight",
            "treat Mini GREEN as product GREEN",
            "re-attest current without --force",
        ],
        "act": "triad_fire remaining holdout when --act and Mini GREEN is expired and pulse is idle",
    },
    "dispatch": {
        "kind": "pentad",
        "arity": 5,
        "chain": "measure_tree → cp_status → lane_receipt → lane_send → lane_receipt",
        "when": "One existing card, lane, or predicate needs attention.",
        "prove_before_send": [
            "exact target",
            "current card and work identity",
            "satisfied dependencies and required permission",
            "no already-running, completed, or ambiguous duplicate",
        ],
        "never": ["lane_wave", "invent TTY", "invent message"],
        "act": "lane_send when --act or whitelist auto-act; receipt_gap.next must be lane_send",
    },
    "slack": {
        "kind": "triad",
        "arity": 3,
        "chain": "measure_tree → cp_status → list_ready",
        "when": "Retired from the face catalog. list_ready is the side look. ready ≠ spine.",
        "stop": "inspection only — ready ≠ CP",
        "never": ["lane_send", "lane_wave", "ready-as-queue"],
        "act": False,
        "retired": True,
        "face": False,
    },
    "gap": {
        "kind": "triad",
        "arity": 3,
        "chain": "state_delta → receipt_gap → successor_preview",
        "when": "Strongest new look. Read-only. After absence or before any act.",
        "stop": "NO_OWNER_ACTION or one exact decision",
        "never": ["approve_gate", "lane_send", "lane_wave", "automatic dispatch"],
        "act": False,
    },
    "complete": {
        "kind": "triad",
        "arity": 3,
        "chain": "lane_receipt → lane_join → cp_status",
        "when": "Verified completion compact vocabulary.",
        "stop": "Owner marks one child",
        "never": ["lane_wave", "delivery-alone"],
        "act": False,
    },
    "ir-tty": {
        "kind": "tetrad",
        "arity": 4,
        "chain": "stamp → route_send_file → tty_inject → land",
        "when": "New IR file exists. Type that id. Do not follow standing spool.",
        "stop": "land.next_verb or NAME_AN_ID",
        "never": [
            "standing-spool",
            "re-type old W1 card",
            "invent card",
            "second live bind",
            "GREEN",
            "ninth routine",
        ],
        "act": "tty-inject the named IR only, then land. Other sequences still never treat --act as tty-inject.",
    },
    "spine-verify": {
        "kind": "triad",
        "arity": 3,
        "chain": "pin → land → receipt_gap",
        "when": "Lane claimed DONE. Verify RESULT/DONE + land IR. Gate4Pred look.",
        "stop": "MATCH/miss + land.next_verb. Do not invent the next end.",
        "never": ["invent next end", "GREEN", "Delivery chase as Gate4 advance"],
        "act": False,
        "topology": "Gate4Pred",
    },
    "lane-close": {
        "kind": "triad",
        "arity": 3,
        "chain": "land → pin evidence → complete",
        "when": "ER RECEIVED + evidence MATCH. Thin on complete. This card STOP.",
        "stop": "this card STOP. RECEIVED ≠ product DONE. every-end coupling may name next.",
        "never": ["product DONE", "ninth routine", "invent GREEN"],
        "act": False,
        "topology": "Gate4Pred",
    },
    "write-chase": {
        "kind": "couple",
        "arity": 2,
        "chain": "write_inject → land",
        "when": "INJECTED, ER ABSENT. Delivery WRITE. Same id. No tight-resend.",
        "stop": "WRITE typed or WRITE not due",
        "never": ["new card", "tight-resend", "Mini write ER", "fifth injector"],
        "act": "write-inject only when land.next_verb says so",
        "topology": "Delivery",
    },
    "front-run": {
        "kind": "tetrad",
        "arity": 4,
        "chain": "clock look → named lean watches → exact receipt → one notification",
        "when": "Post-inject: one local receipt-only tick for registered watch IDs.",
        "stop": "Unchanged is silent. No land/pane/SSH/repair/dispatch. Named next is data only.",
        "never": ["fifth injector", "auto-tty-inject", "GREEN"],
        "act": "notification cursor only; use lean front-run --clock-stop after a clock STOP",
        "topology": "Delivery",
    },
    "box-mirror-day": {
        "kind": "pentad",
        "arity": 5,
        "chain": "close_receipt → update_ship → dayclose_pack → CopyToBox|tailscale-scp → box_apply",
        "when": "Close of day. Land today's Mini GbotAR0 updates on the box mirror.",
        "stop": "DAYCLOSE_PULL_RECEIPT on box (via=copytobox|tailscale-scp). COPYTOBOX≠DONE until then; SCP clears owed hop.",
        "never": ["skip hop", "box second writer", "invent GREEN", "ninth routine"],
        "act": "Mini pack via scripts/daycycle/box-mirror-day-close.sh; Face CopyToBox or scripts/hop/dayclose-pull-via-ssh.sh; box apply",
        "topology": "Logistics",
        "sop": "docs/operations/DAYCLOSE_BOX_MIRROR.SOP.v1.md",
        "ownerWord": "t2040u",
        "hopFallback": "t2046u",
    },
    "mini-hop": {
        "kind": "triad",
        "arity": 3,
        "chain": "tailscale_status → mini_ping → hop_mode",
        "when": "CopyToBox / Mini local-exec CU_FLAPS. Resolve logistics hop mode.",
        "stop": "mode=copytobox|tailscale-scp|blocked — never invent GREEN",
        "never": ["second writer", "100.x in public MCP", "invent GREEN", "SSH-up as inject ALLOW"],
        "act": "refresh state/minilink/HOP.json only (WRITE_HOP); no invent GREEN",
        "topology": "Logistics",
        "sop": "docs/operations/TAILSCALE_BOX_MINI_HOP.SOP.v1.md",
        "ownerWord": "t2046u",
    },
    "owner-admit-fan": {
        "kind": "tetrad",
        "arity": 4,
        "chain": "pin_stamp → mint_or_bind_ir → inject_clean → land",
        "when": "Owner word admit on disk. Land stamp → bind IR mid → inject → chase ER.",
        "stop": "land.next_verb or NAME_AN_ID / stamp miss — LANDED_ON_MINI≠DONE · INJECTED≠DONE",
        "never": [
            "standing-spool",
            "retype same mid different body",
            "auto-fire without key",
            "invent GREEN",
            "may-act HOLD as block on Owner JSON land",
        ],
        "act": "only when --key=named mid AND stamp sha MATCH; Face-supervised",
        "topology": "Gate4Pred",
        "sop": "docs/operations/OWNER_ADMIT_FAN.SOP.v1.md",
        "ownerWord": "t2046u",
    },
    "ir-clean": {
        "kind": "tetrad",
        "arity": 4,
        "chain": "archive_bad → mint_successor → bind_tty_path → inject",
        "when": "Wrong body bound to mid, or _latest overwrite, or route/instance TERMINAL_FAIL.",
        "stop": "successor mid inject + land — never retype same mid",
        "never": ["retype same mid", "standing-spool", "unattended auto-inject", "invent GREEN"],
        "act": "Face-supervised only; prefer document gates + scripts/inject/README.md",
        "topology": "Delivery",
        "sop": "docs/operations/OWNER_ADMIT_FAN.SOP.v1.md",
        "ownerWord": "t2046u",
    },
    "spine-advance": {
        "kind": "tetrad",
        "arity": 4,
        "chain": "stamp-on-disk → ir-tty → land",
        "when": "After verify PASS. Calls ir-tty. Does not replace it.",
        "stop": "without explicit execute/proceed/admit + named IR",
        "never": ["fire without verify", "fifth injector", "GREEN"],
        "act": "explicit Owner word + named IR; ir-tty is the type door",
        "topology": "Gate4Pred",
    },
}

COMPACT = ("gap", "complete", "attest")
KINDS = ("command", "sequence", "routine", "coupling")


def _face() -> dict[str, dict[str, Any]]:
    return {
        k: v
        for k, v in SEQUENCES.items()
        if not v.get("retired") and v.get("face", True) is not False
    }


def show(name: str | None = None) -> dict[str, Any]:
    if not name:
        face = _face()
        return {
            "ok": True,
            "kind": "catalog",
            "schema": "gbotar0.sequences/1.1",
            "arrow": "inspect the preceding result before continuing",
            "sequences": {k: {"kind": v["kind"], "chain": v["chain"], "when": v["when"]} for k, v in face.items()},
            "retired": sorted(k for k, v in SEQUENCES.items() if v.get("retired")),
            "compact": list(COMPACT),
            "default": "gap",
            "distinguish": {
                "command": "one atomic tool",
                "sequence": "conditional composition (→ = inspect)",
                "routine": "named day-cycle fire (eight). Do not collapse sequences into routines.",
                "coupling": "ad hoc pair / triad / tetrad / pentad / …",
            },
        }
    key = name.strip().lower().replace("_", "-")
    aliases = {
        "orientation": "orient",
        "resume": "gap",
        "preview": "gap",
        "ir_tty": "ir-tty",
        "stamp-send": "ir-tty",
        "spine_verify": "spine-verify",
        "lane_close": "lane-close",
        "write_chase": "write-chase",
        "front_run": "front-run",
        "spine_advance": "spine-advance",
        "box_mirror_day": "box-mirror-day",
        "dayclose-mirror": "box-mirror-day",
        "dayclose_mirror": "box-mirror-day",
        "tailscale-hop": "mini-hop",
        "tailscale_hop": "mini-hop",
        "s13b-admit": "owner-admit-fan",
        "admit-fan": "owner-admit-fan",
        "admit_fan": "owner-admit-fan",
        "ir_clean": "ir-clean",
    }
    key = aliases.get(key, key)
    if key not in SEQUENCES:
        return {"ok": False, "block_reason": f"unknown sequence: {name}", "known": sorted(SEQUENCES)}
    rec = dict(SEQUENCES[key])
    rec["ok"] = True
    rec["name"] = key
    rec["arrow"] = "inspect the preceding result before continuing"
    return rec


__all__ = ["COMPACT", "KINDS", "SEQUENCES", "show"]
