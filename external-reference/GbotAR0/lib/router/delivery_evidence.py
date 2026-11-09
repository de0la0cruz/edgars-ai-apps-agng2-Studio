"""Transport evidence projection. No IO, lane ER fabrication, or resend authority.

Legacy claimed lifecycle/observed fields are retained but never proof. These
checks validate local receipt structure, not a cryptographic recipient identity.
"""
from __future__ import annotations

import re
from typing import Any


def typed_confirmed(record: dict[str, Any] | None) -> bool:
    rec = record or {}
    return (rec.get("tty_typed") is True and rec.get("cli_confirmed") is True
            and type(rec.get("rc")) is int and rec["rc"] == 0
            and rec.get("lifecycle") not in {"BLOCKED", "FAILED", "TERMINAL_FAIL", "EFFECT_UNKNOWN"})


def tail_observed(record: dict[str, Any]) -> bool:
    evidence = record.get("tail_observation")
    if not typed_confirmed(record) or not isinstance(evidence, dict):
        return False
    return (evidence.get("schema") == "gbotar0.tty-tail-observation/1.0"
            and record.get("source") == "gbotar0.tty_inject"
            and bool(record.get("message_id")) and bool(record.get("pane"))
            and evidence.get("message_id") == record["message_id"]
            and evidence.get("pane") == record["pane"]
            and evidence.get("method") in {"EXACT_CAPSULE_TAIL", "LEGACY_CARD_TAIL_MATCH"}
            and bool(evidence.get("at"))
            and all(isinstance(evidence.get(k), str) and re.fullmatch(r"[0-9a-f]{64}", evidence[k])
                    for k in ("tail_sha256", "typed_body_sha256")))


def effective_delivery(record: dict[str, Any]) -> dict[str, Any]:
    """Conservative read/write projection; original receipt files stay intact."""
    rec = dict(record)
    confirmed = typed_confirmed(rec)
    claimed = rec.get("lifecycle")
    rc = rec.get("rc")
    if confirmed:
        lifecycle = "TYPED_ON_TAIL" if rec.get("irCapsule") is not None else "INJECTED"
    elif claimed in {"EFFECT_UNKNOWN", "UNCONFIRMED_STOP"}:
        lifecycle = claimed
    elif claimed in {"BLOCKED", "PACKAGED", "READY_TO_INJECT", "DELIVERY_UNRECORDED"}:
        lifecycle = claimed
    elif claimed in {"FAILED", "TERMINAL_FAIL"} or (type(rc) is int and rc != 0):
        lifecycle = "TERMINAL_FAIL"
    elif rec.get("source") == "gbotar0.tty_inject" and rec.get("also_inbox") is False:
        lifecycle = "EFFECT_UNKNOWN"
    else:
        lifecycle = "SPOOL_ONLY"
    observed = tail_observed(rec)
    rec.update(
        reported_lifecycle=rec.get("reported_lifecycle", claimed),
        reported_observed=rec.get("reported_observed", rec.get("observed")),
        lifecycle=lifecycle, cli_confirmed=confirmed, tty_typed=confirmed,
        observed=True if observed else None,
        observation_status="TTY_TAIL_MATCH_NOT_EXECUTION" if observed else "UNKNOWN_NOT_REMEASURED",
        delivery_confirmed=confirmed, er_write_eligible=confirmed,
        reconciliation_required=not confirmed, auto_resend_allowed=False,
    )
    return rec
