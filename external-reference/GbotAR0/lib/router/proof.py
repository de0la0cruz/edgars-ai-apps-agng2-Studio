"""Honesty layer: spool ≠ CLI. DeliveryReceipt ≠ ExecutionReceipt.

`dev send` rc=0 writes `.agentastic/inbox/{pane}.md`. That is a spool.
It is not a Codex/CLI prompt. INJECTED ≠ DONE. SPOOL ≠ IN FLIGHT.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from .delivery import LAST_SEND, RECEIPTS, parse_card_identity
from .delivery_evidence import effective_delivery, typed_confirmed

DEFAULT_IN_FLIGHT_NOTE = "INJECTED ≠ DONE — execution in flight"
DEFAULT_CLOSED_NOTE = "INJECTED ≠ DONE closed"
DEFAULT_RECEIVED_NOTE = "RECEIVED is a write, not CLI proof — INJECTED ≠ DONE"
_INSTR_RE = re.compile(r"(?:^|\n)INSTRUCTION\s+([A-Z0-9_-]+)")
_INBOX_OK_RE = re.compile(r'"ok"\s*:\s*true', re.I)


def load_delivery(message_id: str | None) -> dict[str, Any] | None:
    """Full DeliveryReceipt by message_id. Compact lane_receipt is not enough."""
    if not message_id:
        return None
    safe = str(message_id).replace("/", "_")
    path = RECEIPTS / f"{safe}.delivery.json"
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None
    return effective_delivery(data) if isinstance(data, dict) else None


def landed_instruction(delivery: dict[str, Any] | None) -> str | None:
    """Card that was actually sent, not the standing assignment for the lane."""
    if not delivery:
        return None
    raw = delivery.get("instruction")
    if raw and str(raw).strip() and str(raw).upper() not in {"BUILD", "HANDOFF"}:
        # Prefer explicit TTY instruction below when present.
        pass
    blob = ""
    argv = delivery.get("argv") or []
    if argv:
        blob = str(argv[-1] if isinstance(argv, list) else argv)
    blob = blob or str(delivery.get("title") or "")
    m = _INSTR_RE.search(blob)
    if m:
        return m.group(1)
    ident = parse_card_identity(blob)
    if ident.get("lane") and str(delivery.get("instruction") or "").upper() in {"ATTEST", "MOVE"}:
        return str(delivery.get("instruction"))
    if raw:
        return str(raw)
    return None


def last_send_typed(message_id: str | None) -> bool:
    """True when LAST_SEND confirms the same card. Rebound must not hide this."""
    mid = (message_id or "").strip()
    if not mid or not LAST_SEND.is_file():
        return False
    try:
        last = json.loads(LAST_SEND.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    return isinstance(last, dict) and str(last.get("message_id") or "") == mid and typed_confirmed(last)


def delivery_typed(delivery: dict[str, Any] | None, message_id: str | None = None) -> bool:
    """Only an exact same-card confirmed receipt proves typing, not a loose flag."""
    rec = delivery if isinstance(delivery, dict) else {}
    mid = (message_id or rec.get("message_id") or "").strip() or None
    if mid and rec.get("message_id") and rec["message_id"] != mid:
        return False
    # Do not override explicit uncertain/failed evidence with a mutable pointer.
    return typed_confirmed(rec)


def is_spool_delivery(delivery: dict[str, Any] | None) -> bool:
    """True when the land is an inbox write / observed mtime, not a CLI prompt."""
    if not delivery:
        return False
    lc = str(delivery.get("lifecycle") or "")
    status = str(delivery.get("delivery") or "")
    if lc in {"BLOCKED", "TERMINAL_FAIL", "FAILED"} or status in {"FAILED", "BLOCKED"}:
        return False
    if delivery_typed(delivery, delivery.get("message_id") if delivery else None):
        return False
    if delivery.get("spool") is True or delivery.get("observed"):
        return True
    source = str(delivery.get("source") or "")
    if source in {"agentastic_pane", "pane_activity", "inject_log", "inject_log_activity"}:
        return True
    stdout = str(delivery.get("stdout") or "")
    if "inbox_path" in stdout and _INBOX_OK_RE.search(stdout):
        return True
    if lc in {"INJECTED", "SPOOL_ONLY", "INBOX_DELIVERED"}:
        return True
    return False


def execution_proven(exe: dict[str, Any] | None) -> bool:
    """Lane actually worked the TTY. Default RECEIVED note is not proof."""
    if not exe:
        return False
    lc = str(exe.get("lifecycle") or "")
    note = str(exe.get("note") or "").strip()
    has_evidence = bool(exe.get("evidence_path") or exe.get("evidence_sha"))
    if lc == "EXECUTING":
        return True
    if lc in {"WAITING", "TERMINAL_PASS", "TERMINAL_FAIL", "BLOCKED"}:
        return True
    if lc == "RECEIVED":
        default = note in {"", DEFAULT_IN_FLIGHT_NOTE, DEFAULT_RECEIVED_NOTE}
        return has_evidence and not default
    return False


def execution_in_flight(exe: dict[str, Any] | None) -> bool:
    """True only when a lane is working or honestly waiting on the TTY."""
    if not exe:
        return False
    lc = str(exe.get("lifecycle") or "")
    if lc in {"EXECUTING", "WAITING"}:
        return True
    if lc == "RECEIVED":
        return execution_proven(exe)
    return False


def execution_bound(exe: dict[str, Any] | None, message_id: str | None) -> bool:
    """TERMINAL_PASS on a different message_id is stale, not current work."""
    if not exe or not message_id:
        return False
    return str(exe.get("message_id") or "") == str(message_id)


__all__ = [
    "DEFAULT_CLOSED_NOTE",
    "DEFAULT_IN_FLIGHT_NOTE",
    "DEFAULT_RECEIVED_NOTE",
    "execution_bound",
    "execution_in_flight",
    "execution_proven",
    "delivery_typed",
    "is_spool_delivery",
    "landed_instruction",
    "last_send_typed",
    "load_delivery",
]
