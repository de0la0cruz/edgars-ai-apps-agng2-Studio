"""Decision object — the only look output that may license an act.

identity · provenance · lifecycle · next_verb · stop_reason
Prose may wrap it. Clocks key off next_verb, never a table vibe.
A DeliveryReceipt cannot satisfy an ExecutionReceipt look.
RECEIVED is a write, not DONE. Mini GREEN ≠ product GREEN.
"""
from __future__ import annotations

from typing import Any

SCHEMA = "gbotar0.decision/1.0"
NEXT_VERBS = frozenset({"STOP", "write-inject", "tty-inject", "triad-fire", "lane-send"})


def decision(
    *,
    identity: str | None,
    provenance: str | None,
    lifecycle: str | None,
    next_verb: str,
    stop_reason: str | None = None,
    **extra: Any,
) -> dict[str, Any]:
    verb = str(next_verb or "STOP").strip() or "STOP"
    if verb.lower() == "stop":
        verb = "STOP"
    return {
        "schema": SCHEMA,
        "look": True,
        "ok": True,
        "identity": identity,
        "provenance": provenance,
        "lifecycle": lifecycle,
        "next_verb": verb,
        "stop_reason": stop_reason,
        **extra,
    }


def map_next(raw: str | None) -> str:
    """Collapse dialects onto NEXT_VERBS. Do not grow the set."""
    key = (raw or "STOP").strip().lower().replace("_", "-")
    if key in {"stop", "no-owner-action", "backfill-unrecorded", "approve-gate", "lane-join", "triad-status"}:
        return "STOP"
    if key == "stop":
        return "STOP"
    for verb in NEXT_VERBS:
        if verb.lower() == key:
            return verb
    return "STOP"


def sentence_of(card: dict[str, Any]) -> str:
    ident = card.get("identity") or "—"
    life = card.get("lifecycle") or "—"
    nxt = card.get("next_verb") or "STOP"
    stop = card.get("stop_reason")
    bits = [str(ident), f"lifecycle={life}", f"next={nxt}"]
    if stop and nxt == "STOP":
        bits.append(str(stop))
    return " · ".join(bits)


def attach(card: dict[str, Any]) -> dict[str, Any]:
    card["schema"] = SCHEMA
    card["look"] = True
    card["next_verb"] = map_next(card.get("next_verb"))
    card["sentence"] = sentence_of(card)
    return card
