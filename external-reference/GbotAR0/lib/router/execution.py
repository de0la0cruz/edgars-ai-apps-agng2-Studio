"""ExecutionReceipt contract — typed lifecycle after DeliveryReceipt.

INJECTED ≠ DONE. DeliveryReceipt ≠ ExecutionReceipt.
Schema: state/router/receipts/<message_id>.execution.json
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME

RECEIPTS = HOME / "state/router/receipts"
LIFECYCLES = frozenset(
    {
        "RECEIVED",
        "EXECUTING",
        "TERMINAL_PASS",
        "TERMINAL_FAIL",
        "BLOCKED",
        "WAITING",
    }
)
TERMINAL = frozenset({"TERMINAL_PASS", "TERMINAL_FAIL", "BLOCKED"})


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _safe_id(message_id: str) -> str:
    return re.sub(r"[^\w.-]+", "_", str(message_id))


def execution_path(message_id: str) -> Path:
    return RECEIPTS / f"{_safe_id(message_id)}.execution.json"


def write_execution_receipt(
    *,
    message_id: str,
    lane: str,
    lifecycle: str,
    at: str | None = None,
    evidence_path: str | None = None,
    evidence_sha: str | None = None,
    note: str | None = None,
    pane: str | None = None,
    delivery_path: str | None = None,
) -> dict[str, Any]:
    """Mint/overwrite typed ExecutionReceipt. Roots/children call this (or CJ points here)."""
    lc = str(lifecycle or "").upper()
    if lc not in LIFECYCLES:
        raise ValueError(f"lifecycle must be one of {sorted(LIFECYCLES)}; got {lifecycle!r}")
    RECEIPTS.mkdir(parents=True, exist_ok=True)
    path = execution_path(message_id)
    payload = {
        "schema": "gbotar0.execution_receipt/1.0",
        "message_id": message_id,
        "lane": lane,
        "pane": pane,
        "lifecycle": lc,
        "at": at or _now_iso(),
        "evidence_path": evidence_path,
        "evidence_sha": evidence_sha,
        "delivery_path": delivery_path,
        "note": note
        or (
            "INJECTED ≠ DONE closed"
            if lc in TERMINAL
            else (
                "RECEIVED is a write, not CLI proof — INJECTED ≠ DONE"
                if lc == "RECEIVED"
                else "INJECTED ≠ DONE — execution in flight"
            )
        ),
        "path": str(path),
    }
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return payload


def load_execution_receipt(message_id: str | None) -> dict[str, Any] | None:
    if not message_id:
        return None
    path = execution_path(message_id)
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def bind_cj_execution_receipt(
    cj_path: Path,
    execution_receipt_path: str | Path,
) -> dict[str, Any] | None:
    """Set correspondence-join execution_receipt pointer (non-null). Soft-fail."""
    if not cj_path.is_file():
        return None
    try:
        cj = json.loads(cj_path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(cj, dict):
        return None
    cj["execution_receipt"] = str(execution_receipt_path)
    cj["updated_at"] = _now_iso()
    cj_path.write_text(json.dumps(cj, indent=2) + "\n", encoding="utf-8")
    return cj


__all__ = [
    "LIFECYCLES",
    "TERMINAL",
    "RECEIPTS",
    "execution_path",
    "write_execution_receipt",
    "load_execution_receipt",
    "bind_cj_execution_receipt",
]
