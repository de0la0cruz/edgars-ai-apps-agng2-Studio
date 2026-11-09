"""look watch-card <IR> — Face clock on one named id. Never auto-type.

Does not overload gbotar0 watch (CERG mtime). Silence while moving.
"""
from __future__ import annotations

from typing import Any


def watch_card(message_id: str) -> dict[str, Any]:
    mid = (message_id or "").strip()
    from router.land import land
    from router.triad_fire import triad_status

    bind = triad_status()
    pane_ok = bool(bind.get("ok")) and not bind.get("fail_closed")
    if bind.get("pane_bind") is False or bind.get("bind_ok") is False:
        pane_ok = False
    closed = land(mid) if mid else land("")
    nxt = str(closed.get("next_verb") or "STOP")
    life = str(closed.get("er_lifecycle") or closed.get("lifecycle") or "")
    moving = nxt == "STOP" and life in {"RECEIVED", "EXECUTING", "WAITING"}
    write_due = nxt == "write-inject"
    stall = nxt == "tty-inject" or closed.get("stop_reason") in {"NO_DELIVERY", "NAME_AN_ID"}
    speak = ""
    if not mid:
        speak = "NAME_AN_ID"
    elif not pane_ok and bind.get("sentence"):
        speak = str(bind.get("sentence"))
    elif write_due:
        speak = f"write-due {mid}"
    elif stall:
        speak = str(closed.get("sentence") or closed.get("stop_reason") or "stall")
    elif closed.get("stop_reason") == "ER_PROVEN":
        speak = f"MATCH {mid} · RECEIVED ≠ product DONE"
    elif moving:
        speak = ""
    else:
        speak = str(closed.get("sentence") or "")
    return {
        "schema": "gbotar0.watch-card/1.0",
        "ok": bool(mid) and closed.get("ok") is not False,
        "look": True,
        "green": False,
        "topology": "Delivery",
        "subject": "Card",
        "identity": mid or None,
        "pane_bind": pane_ok,
        "land": closed,
        "lifecycle": life or None,
        "next_verb": nxt,
        "silence": moving and not speak,
        "auto_type": False,
        "never": [
            "auto-tty-inject",
            "overload gbotar0 watch",
            "invent GREEN",
            "fifth injector",
        ],
        "do_now": nxt if nxt != "STOP" else "STOP",
        "do_not": "type from watch alone",
        "refer": mid,
        "sentence": speak,
        "triad_status": {
            "ok": bind.get("ok"),
            "green": bind.get("green"),
            "sentence": bind.get("sentence"),
        },
    }


__all__ = ["watch_card"]
