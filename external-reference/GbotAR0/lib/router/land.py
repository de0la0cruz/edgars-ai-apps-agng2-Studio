"""LOOK close for one message_id. File presence of an ER is not DONE.

Returns spool | typed | prompt-miss | ER lifecycle | one next verb.
STOP · write-inject · tty-inject. Same id. No mint. No repair chain.
"""
from __future__ import annotations

from typing import Any

from .decision import decision, sentence_of
from .execution import load_execution_receipt
from .proof import (
    delivery_typed,
    execution_proven,
    is_spool_delivery,
    load_delivery,
)

_TERMINAL = frozenset({"TERMINAL_PASS", "TERMINAL_FAIL", "BLOCKED"})


def _ids(message_id: str) -> list[str]:
    raw = (message_id or "").strip()
    if not raw:
        return []
    out = [raw]
    if raw.endswith(".raw") or raw.endswith(".card"):
        out.append(raw.rsplit(".", 1)[0])
    else:
        out.extend([f"{raw}.raw", f"{raw}.card"])
    seen: list[str] = []
    for item in out:
        if item not in seen:
            seen.append(item)
    return seen


def _load(message_id: str) -> tuple[str | None, dict[str, Any] | None]:
    for mid in _ids(message_id):
        rec = load_delivery(mid)
        if rec:
            return mid, rec
    return (message_id or "").strip() or None, None


def land(message_id: str | None) -> dict[str, Any]:
    mid = (message_id or "").strip()
    if not mid:
        card = decision(
            identity=None,
            provenance=None,
            lifecycle=None,
            next_verb="STOP",
            stop_reason="NAME_AN_ID",
            spool=False,
            typed=False,
            prompt_miss=False,
            er_present=False,
            er_lifecycle=None,
        )
        card["ok"] = False
        card["sentence"] = sentence_of(card)
        return card

    ident, delivery = _load(mid)
    exe = load_execution_receipt(ident) if ident else None
    if exe is None:
        for alt in _ids(mid):
            exe = load_execution_receipt(alt)
            if exe:
                break
    spool = is_spool_delivery(delivery)
    typed = delivery_typed(delivery, ident)
    prompt_miss = bool(delivery) and spool and not typed
    er_lc = str((exe or {}).get("lifecycle") or "ABSENT") if exe else "ABSENT"
    er_present = exe is not None
    proven = execution_proven(exe)

    # ER evidence outranks transport. Spool/typed never license a second type
    # when an ExecutionReceipt already exists for this id.
    if not delivery:
        nxt, stop = "STOP", "NO_DELIVERY"
    elif er_present and er_lc != "ABSENT":
        if proven:
            nxt, stop = "STOP", "ER_PROVEN"
        elif er_lc == "RECEIVED":
            nxt, stop = "STOP", "RECEIVED_NOT_DONE"
        elif er_lc in {"EXECUTING", "WAITING"}:
            nxt, stop = "STOP", f"ER_{er_lc}"
        elif er_lc in _TERMINAL:
            nxt, stop = "STOP", er_lc
        else:
            nxt, stop = "STOP", er_lc
    elif prompt_miss or not typed:
        nxt, stop = "STOP", "UNCONFIRMED_TTY_RECONCILE"
    elif not er_present or er_lc == "ABSENT":
        nxt, stop = "write-inject", None
    else:
        nxt, stop = "STOP", er_lc

    lane = (delivery or {}).get("to_lane") or (delivery or {}).get("lane")
    pane = None
    repair = None
    if delivery:
        from .mini_green import as_terminal_pane

        pane = as_terminal_pane(delivery)
        raw_claim = str(delivery.get("endpoint_subject") or delivery.get("pane") or "")
        uri_fail = "agentastic://" in raw_claim.lower() and not pane
        if nxt in {"tty-inject", "write-inject"} and uri_fail:
            nxt, stop = "STOP", "PANE_UNKNOWN"
            repair = "gbotar0 mcp-pane-reload"
        elif nxt in {"tty-inject", "write-inject"} and lane:
            from .mcp_pane_reload import discover_pane, mcp_up

            pane = discover_pane(str(lane)) or pane
            if nxt == "write-inject" and pane and not mcp_up(pane, str(lane)).get("ok"):
                nxt, stop = "STOP", "MCP_NOT_UP"
                repair = "gbotar0 mcp-pane-reload"

    if proven:
        try:
            from spine.cursor import advance_after_land

            advance_after_land(ident or mid, exe)
        except Exception:
            pass

    card = decision(
        identity=ident or mid,
        provenance="delivery" if delivery else None,
        lifecycle=er_lc,
        next_verb=nxt,
        stop_reason=stop,
        spool=spool,
        typed=typed,
        prompt_miss=prompt_miss,
        er_present=er_present,
        er_lifecycle=er_lc,
        er_proven=proven,
        lane=lane,
        pane=pane,
        repair=repair,
        law="spool ≠ typed ≠ ER · RECEIVED ≠ DONE · Mini does not write the file",
    )
    card["sentence"] = sentence_of(card)
    return card
