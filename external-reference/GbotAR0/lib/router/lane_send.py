"""Bot lever: name an instruction → Mac codes TTY → land on the Agentastic pane.

IR plane. Not kernel `wf inject`. INJECTED ≠ DONE.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from . import HOME
from .delivery import LAST_SEND, BY_TARGET, ensure_rebound
from .instructions import VOCAL, assignment_for, catalog_sha, load_catalog, lookup, render_tty
from .panes import remember, resolve_vocal
from .sector_gate import SectorPinMismatch, check_sector_pin
from .send import send_raw

OUTBOX = HOME / "state/router/outbox"
IDEM_PATH = HOME / "state/router/IDEMPOTENCY.json"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _refuse(code: str, **extra: Any) -> dict[str, Any]:
    rec = {
        "ok": False,
        "instruction": extra.pop("instruction", None),
        "lane": extra.pop("lane", None),
        "pane": extra.pop("pane", None),
        "message_id": extra.pop("message_id", None),
        "delivery": extra.pop("delivery", "BLOCKED"),
        "lifecycle": extra.pop("lifecycle", "BLOCKED"),
        "block_reason": code,
        "escalate": True,
        "note": "INJECTED ≠ DONE",
    }
    rec.update(extra)
    return rec


def _compact(
    *,
    ok: bool,
    instruction: str,
    lane: str | None,
    pane: str | None,
    message_id: str | None,
    delivery: str,
    lifecycle: str,
    block_reason: str | None = None,
    **extra: Any,
) -> dict[str, Any]:
    landed = ok and lifecycle in {"INJECTED", "SPOOL_ONLY", "INBOX_DELIVERED"}
    rec = {
        "ok": ok,
        "instruction": instruction,
        "lane": lane,
        "pane": pane,
        "message_id": message_id,
        "delivery": delivery,
        "lifecycle": lifecycle,
        "block_reason": block_reason,
        "escalate": not landed,
        "note": "INJECTED ≠ DONE",
    }
    rec.update(extra)
    return rec


def _looks_like_predicate(name: str) -> bool:
    raw = (name or "").strip()
    if not raw or " " in raw or len(raw) > 40:
        return False
    if raw.upper() in VOCAL or raw.upper().replace("-", "") in {f"M{x}" for x in VOCAL}:
        return False
    return any(ch.isdigit() for ch in raw) or "_" in raw


def lane_send(
    instruction: str,
    *,
    commit: bool = True,
    lane: str | None = None,
    send: Callable[..., dict[str, Any]] | None = None,
    wave_id: str | None = None,
    depends: list[str] | None = None,
    unlocks: list[str] | None = None,
    sector: str | None = None,
    note: str | None = None,
    do: str | None = None,
    type_after: bool | None = None,
    type_fn: Callable[..., dict[str, Any]] | None = None,
    message_id: str | None = None,
    attempt: int = 1,
) -> dict[str, Any]:
    """Name a catalog card (or known predicate). Mac routes. Bot reads the receipt."""
    if type_after is None:
        type_after = send is None
    name = (instruction or "").strip()
    if not name or " " in name or len(name) > 40:
        return _refuse("UNKNOWN_INSTRUCTION — name a card, not a paragraph", instruction=name)

    card = lookup(name)
    target = (lane or "").strip() or None
    if card:
        dest = target or card.get("lane")
        if not dest:
            return _refuse("LANE_REQUIRED — MOVE needs --lane", instruction=card.get("id") or name)
        graph = assignment_for(str(dest)) or {}
        if do:
            card = {**card, "do": do}
        return _fire_card(
            card,
            dest,
            commit=commit,
            send=send,
            wave_id=wave_id or graph.get("wave_id") or "STANDING",
            depends=depends if depends is not None else list(graph.get("depends") or []),
            unlocks=unlocks if unlocks is not None else list(graph.get("unlocks") or []),
            sector=sector or graph.get("sector"),
            note=note or graph.get("note"),
            type_after=type_after,
            type_fn=type_fn,
            message_id=message_id,
            attempt=attempt,
        )

    if _looks_like_predicate(name):
        return _fire_predicate(
            name,
            commit=commit,
            owner_lane=target,
            type_after=type_after,
            type_fn=type_fn,
        )

    return _refuse("UNKNOWN_INSTRUCTION — not a card or predicate", instruction=name)


def _type_spool(
    lane: str,
    *,
    message_id: str | None,
    type_fn: Callable[..., dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Inbox land is not a move. Type the same outbox TTY."""
    fn = type_fn
    if fn is None:
        from .tty_inject import tty_inject

        fn = tty_inject
    return fn(lane, commit=True, message_id=message_id)


def _attach_type(rec: dict[str, Any], *, type_after: bool, type_fn: Callable[..., dict[str, Any]] | None) -> dict[str, Any]:
    landed = rec.get("ok") and str(rec.get("lifecycle") or "") in {
        "INJECTED",
        "SPOOL_ONLY",
        "INBOX_DELIVERED",
    }
    rec["spool"] = bool(landed)
    rec["cli_confirmed"] = False
    rec["typed"] = False
    if not (type_after and landed):
        return rec
    typed = _type_spool(
        str(rec.get("lane") or ""),
        message_id=str(rec.get("message_id") or "") or None,
        type_fn=type_fn,
    )
    rec["tty_inject"] = typed
    rec["cli_confirmed"] = bool(typed.get("cli_confirmed"))
    rec["typed"] = rec["cli_confirmed"]
    rec["spool"] = not rec["cli_confirmed"]
    return rec


def _idem_load() -> dict[str, Any]:
    if not IDEM_PATH.is_file():
        return {}
    try:
        data = json.loads(IDEM_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _idem_save(store: dict[str, Any]) -> None:
    IDEM_PATH.parent.mkdir(parents=True, exist_ok=True)
    IDEM_PATH.write_text(json.dumps(store, indent=2) + "\n", encoding="utf-8")


def _idem_check(lane: str, message_id: str, attempt: int) -> dict[str, Any] | None:
    key = f"{lane}:{message_id}:{attempt}"
    store = _idem_load()
    prev = store.get(key)
    if not isinstance(prev, dict):
        return None
    return _compact(
        ok=True,
        instruction=str(prev.get("instruction") or ""),
        lane=lane,
        pane=prev.get("pane"),
        message_id=message_id,
        delivery=str(prev.get("delivery") or "PACKAGED"),
        lifecycle="NOOP_SAME_ATTEMPT",
        block_reason=None,
        escalate=False,
        noop_same_attempt=True,
        attempt=attempt,
        note="same (lane, message_id, attempt) — never remint",
    )


def _idem_remember(lane: str, message_id: str, attempt: int, rec: dict[str, Any]) -> None:
    key = f"{lane}:{message_id}:{attempt}"
    store = _idem_load()
    store[key] = {
        "instruction": rec.get("instruction"),
        "lane": lane,
        "pane": rec.get("pane"),
        "delivery": rec.get("delivery"),
        "lifecycle": rec.get("lifecycle"),
        "message_id": message_id,
        "attempt": attempt,
    }
    _idem_save(store)


def _fire_card(
    card: dict[str, Any],
    lane: str,
    *,
    commit: bool,
    send: Callable[..., dict[str, Any]] | None,
    wave_id: str | None = None,
    depends: list[str] | None = None,
    unlocks: list[str] | None = None,
    sector: str | None = None,
    note: str | None = None,
    type_after: bool = True,
    type_fn: Callable[..., dict[str, Any]] | None = None,
    message_id: str | None = None,
    attempt: int = 1,
) -> dict[str, Any]:
    resolved = resolve_vocal(lane)
    cid = str(card.get("id") or "MOVE")
    if not resolved.get("ok") or not resolved.get("pane"):
        return _refuse(
            resolved.get("block_reason") or "RECIPIENT_OFFLINE",
            instruction=cid,
            lane=resolved.get("lane") or lane,
            pane=resolved.get("pane"),
        )
    dest = str(resolved["lane"])
    pane = str(resolved["pane"])
    session = str(resolved.get("session") or f"M-{dest}")
    packaged = (sector or card.get("sector") or "").strip()
    try:
        check_sector_pin(HOME, packaged, lane=dest)
    except SectorPinMismatch as exc:
        return _refuse(
            exc.code,
            instruction=cid,
            lane=dest,
            pane=pane,
            packaged=exc.packaged,
            required=sorted(exc.required),
            note="standing catalog must not ride the play/CP pin",
        )
    msg_id = (message_id or "").strip() or f"IR.{dest}.{_stamp()}.card"
    idem = _idem_check(dest, msg_id, attempt)
    if idem:
        return idem
    sha = catalog_sha()
    tty = render_tty(
        card,
        lane=dest,
        pane=pane,
        session=session,
        message_id=msg_id,
        sha=sha,
        wave_id=wave_id,
        depends=depends,
        unlocks=unlocks,
        sector=sector,
        note=note,
    )
    OUTBOX.mkdir(parents=True, exist_ok=True)
    tty_path = OUTBOX / f"{msg_id}.tty.txt"
    tty_path.write_text(tty, encoding="utf-8")

    if not commit:
        rec = _compact(
            ok=True,
            instruction=cid,
            lane=dest,
            pane=pane,
            message_id=msg_id,
            delivery="PACKAGED",
            lifecycle="READY_TO_INJECT",
            block_reason=None,
            escalate=False,
            tty_path=str(tty_path),
            source=resolved.get("source"),
            wave_id=wave_id,
            depends=depends or [],
            unlocks=unlocks or [],
            sector=sector,
        )
        return rec

    fn = send or send_raw
    try:
        result = fn(pane, tty, message_id=msg_id, to_lane=dest)
    except TypeError:
        result = fn(pane, tty)
    remember(dest, pane, session)
    delivery = result.get("last_send") if isinstance(result.get("last_send"), dict) else {}
    status = str(delivery.get("delivery") or ("OK" if result.get("ok") else "FAILED"))
    lifecycle = str(
        delivery.get("lifecycle")
        or result.get("lifecycle")
        or ("SPOOL_ONLY" if result.get("ok") else "TERMINAL_FAIL")
    )
    pointer = None
    if result.get("ok"):
        try:
            from .incoming import fan_ir_pointer

            pointer = fan_ir_pointer(
                lane=dest,
                message_id=str(msg_id or delivery.get("message_id") or result.get("message_id")),
                card=cid,
                standing_card=cid,
                wave_id=wave_id,
                tty_path=str(tty_path),
            )
        except Exception as exc:
            pointer = {"ok": False, "error": str(exc), "wrote": False}
    rec = _compact(
        ok=bool(result.get("ok")),
        instruction=cid,
        lane=dest,
        pane=pane,
        message_id=str(msg_id or delivery.get("message_id") or result.get("message_id")),
        delivery=status,
        lifecycle=lifecycle,
        block_reason=None if result.get("ok") else (result.get("error") or lifecycle),
        source=resolved.get("source"),
        tty_path=str(tty_path),
        wave_id=wave_id,
        depends=depends or [],
        unlocks=unlocks or [],
        sector=sector,
        incoming_pointer=pointer,
    )
    rec = _attach_type(rec, type_after=type_after, type_fn=type_fn)
    if rec.get("ok"):
        _idem_remember(dest, msg_id, attempt, rec)
    return rec


def _fire_predicate(
    predicate_id: str,
    *,
    commit: bool,
    owner_lane: str | None,
    type_after: bool = True,
    type_fn: Callable[..., dict[str, Any]] | None = None,
) -> dict[str, Any]:
    from .inject import inject_successor
    from .resolve import annotate_successor

    succ = annotate_successor(predicate_id, owner_lane=owner_lane)
    result = inject_successor(succ, commit=commit)
    env = result.get("envelope") or {}
    lane = (result.get("resolved") or {}).get("lane") or {}
    delivery = result.get("delivery") or {}
    lifecycle = str(result.get("lifecycle") or "BLOCKED")
    ok = lifecycle == "INJECTED"
    status = "OK" if ok else ("PACKAGED" if lifecycle == "READY_TO_INJECT" and not commit else "BLOCKED")
    if lifecycle == "READY_TO_INJECT" and not commit:
        ok = True
    rec = _compact(
        ok=ok,
        instruction=predicate_id,
        lane=lane.get("lane_id") or env.get("TO_LANE"),
        pane=lane.get("agentastic_pane"),
        message_id=env.get("MESSAGE_ID"),
        delivery=status if lifecycle != "INJECTED" else "OK",
        lifecycle=lifecycle if commit or lifecycle != "READY_TO_INJECT" else "READY_TO_INJECT",
        block_reason=result.get("block_reason"),
        cj_id=(result.get("correspondence_join") or {}).get("id"),
    )
    return _attach_type(rec, type_after=type_after, type_fn=type_fn)


def lane_receipt(key: str | None = None) -> dict[str, Any]:
    """LOOK: last land, or by lane / message_id. No terminal read."""
    ensure_rebound()
    raw = (key or "").strip()
    if raw.startswith("IR.") and raw.endswith((".card", ".raw")):
        rec = HOME / "state/router/receipts" / f"{raw}.delivery.json"
        if rec.is_file():
            data = json.loads(rec.read_text(encoding="utf-8"))
            return {
                "ok": True,
                "found": True,
                "source": str(rec),
                "lane": data.get("to_lane"),
                "pane": data.get("pane"),
                "message_id": data.get("message_id") or raw,
                "delivery": data.get("delivery") or "OK",
                "lifecycle": data.get("lifecycle"),
                "note": "INJECTED ≠ DONE",
                "escalate": str(data.get("lifecycle") or "") != "INJECTED",
            }
    if not raw:
        if not LAST_SEND.is_file():
            return {"ok": False, "found": False, "block_reason": "NO_LAST_SEND", "escalate": True}
        try:
            data = json.loads(LAST_SEND.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return {"ok": False, "found": False, "block_reason": "LAST_SEND_CORRUPT", "escalate": True}
        return {
            "ok": True,
            "found": True,
            "source": "LAST_SEND",
            "lane": data.get("to_lane"),
            "pane": data.get("pane"),
            "message_id": data.get("message_id"),
            "delivery": data.get("delivery"),
            "lifecycle": data.get("lifecycle"),
            "note": data.get("note") or "INJECTED ≠ DONE",
            "escalate": str(data.get("lifecycle") or "") != "INJECTED"
            and str(data.get("delivery") or "") not in {"OK", "PACKAGED"},
        }

    vocal = resolve_vocal(raw, probe=False)
    lid = vocal.get("lane") if vocal.get("lane") else raw
    safe = "".join(c if c.isalnum() or c in "._-" else "_" for c in str(lid))
    by = BY_TARGET / f"{safe}.latest.json"
    if not by.is_file() and vocal.get("lane"):
        by = BY_TARGET / f"{vocal['lane']}.latest.json"
    if by.is_file():
        data = json.loads(by.read_text(encoding="utf-8"))
        return {
            "ok": True,
            "found": True,
            "source": str(by),
            "lane": data.get("to_lane") or vocal.get("lane"),
            "pane": data.get("pane"),
            "message_id": data.get("message_id"),
            "delivery": data.get("delivery"),
            "lifecycle": data.get("lifecycle"),
            "note": "INJECTED ≠ DONE",
            "escalate": str(data.get("lifecycle") or "") != "INJECTED",
        }

    rec = HOME / "state/router/receipts" / f"{raw}.delivery.json"
    if rec.is_file():
        data = json.loads(rec.read_text(encoding="utf-8"))
        return {
            "ok": True,
            "found": True,
            "source": str(rec),
            "lane": data.get("to_lane"),
            "pane": data.get("pane"),
            "message_id": data.get("message_id") or raw,
            "delivery": data.get("delivery"),
            "lifecycle": data.get("lifecycle"),
            "note": "INJECTED ≠ DONE",
            "escalate": str(data.get("lifecycle") or "") != "INJECTED",
        }
    return {"ok": False, "found": False, "key": raw, "block_reason": "NO_RECEIPT", "escalate": True}


def catalog_card() -> dict[str, Any]:
    cat = load_catalog()
    return {
        "ok": True,
        "vocal": list(cat.get("vocal") or VOCAL),
        "cards": sorted((cat.get("cards") or {}).keys()),
        "sha": catalog_sha(),
        "note": "name a card · Mac codes TTY · INJECTED ≠ DONE",
    }


__all__ = ["catalog_card", "lane_receipt", "lane_send"]
