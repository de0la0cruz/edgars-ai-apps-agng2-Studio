"""Fire → inspect → decide → continue or stop. Bounded. Never a pipe."""
from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any, Callable

from .after import after, canon, cut_routine
from .kinds import ARROW, COMPACT, KINDS, ROUTINES, SEQUENCES
from .speak import line as speak_line

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = HOME / "state" / "loop"
MAX_HOPS = 6

# Tools the loop may run autonomously (look-safe). Never inject / forward / seed / unpark.
LOOK_FIRES: dict[str, str] = {
    "triad_status": "triad_status",
    "lane_receipt": "lane_receipt",
    "receipt_gap": "receipt_gap",
    "cp_status": "cp_status",
    "lane_pulse": "lane_pulse_look",
    "lane_join": "lane_join",
}


def _write(card: dict[str, Any]) -> Path:
    STATE.mkdir(parents=True, exist_ok=True)
    path = STATE / "LAST.json"
    path.write_text(json.dumps(card, indent=2, default=str) + "\n", encoding="utf-8")
    lines = [
        f"# LOOP {card.get('started')}",
        f"stopped: {card.get('stopped')}",
        f"speak: {card.get('speak') or '(silence)'}",
        "",
        "HOPS",
    ]
    for hop in card.get("hops") or []:
        lines.append(f"- {hop.get('command')} → {hop.get('class')} → next={((hop.get('next') or {}).get('name'))}")
    (STATE / "LAST.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def envelope(command: str, result: Any, *, dirty: bool | None = None, surface: str = "mac") -> dict[str, Any]:
    """Attach follow-through to any command result. Does not fire."""
    card = after(command, result, dirty=dirty, surface=surface)
    return {**card, "result": result}


def spool_lanes_of(result: Any) -> list[str] | None:
    """Lanes whose deliverable is still an inbox write. None = every current spool."""
    data = result if isinstance(result, dict) else {}
    roll = data.get("rollup") if isinstance(data.get("rollup"), dict) else data
    classes = roll.get("classes") if isinstance(roll.get("classes"), dict) else {}
    spooled = classes.get("spooled")
    if isinstance(spooled, list) and spooled:
        return [str(x) for x in spooled if x]
    lane = str(roll.get("lane") or "").strip()
    if lane and (
        roll.get("spool")
        or str(roll.get("lifecycle") or "") in {"INJECTED", "SPOOL_ONLY", "INBOX_DELIVERED"}
    ):
        if not roll.get("cli_confirmed"):
            return [lane]
    return None


def fire_spool_act(result: Any = None) -> dict[str, Any]:
    """Mac act: type each corresponding spool card. Same message_id. Not a resend."""
    from router.tty_inject import fire_spool

    return fire_spool(spool_lanes_of(result), commit=True)


def write_lanes_of(result: Any) -> list[str] | None:
    """Lanes whose work card is typed and ExecutionReceipt is missing."""
    data = result if isinstance(result, dict) else {}
    roll = data.get("rollup") if isinstance(data.get("rollup"), dict) else data
    classes = roll.get("classes") if isinstance(roll.get("classes"), dict) else {}
    due = classes.get("write-due")
    if isinstance(due, list) and due:
        return [str(x) for x in due if x]
    lane = str(roll.get("lane") or "").strip()
    if lane and roll.get("cli_confirmed") and not roll.get("er_present"):
        return [lane]
    return None


def fire_write_act(result: Any = None) -> dict[str, Any]:
    """Mac act: type WRITE_RECEIPT. Lane writes the ER. Mini does not."""
    from router.write_inject import fire_write

    return fire_write(write_lanes_of(result), commit=True)


def mandated_follow(
    command: str,
    result: Any,
    *,
    fires: dict[str, Callable[..., Any]] | None = None,
    dirty: bool | None = None,
    surface: str = "mac",
    key: str = "",
) -> dict[str, Any]:
    """Run the one mandated next. Look-safe always. tty-inject / write-inject --act on Mac only."""
    card = after(command, result, dirty=dirty, surface=surface)
    hops = [card]
    followed = None
    nxt = card.get("next") or {}
    name = canon(str(nxt.get("name") or ""))
    if card.get("mandated") and name == "tty_inject" and surface == "mac":
        followed = fire_spool_act(result)
        hops.append(after("tty_inject", followed, dirty=dirty, surface=surface))
    elif card.get("mandated") and name == "write_inject" and surface == "mac":
        followed = fire_write_act(result)
        hops.append(after("write_inject", followed, dirty=dirty, surface=surface))
    elif card.get("mandated") and fires:
        fn = fires.get(name)
        if fn:
            try:
                followed = fn(key) if key and name == "lane_receipt" else fn()
            except TypeError:
                followed = fn()
            hops.append(after(str(nxt.get("name")), followed, dirty=dirty, surface=surface))
    out = {
        "ok": True,
        "schema": "gbotar0.loop/1.0",
        "arrow": ARROW,
        "command": canon(command),
        "result": result,
        "after": card,
        "followed": followed,
        "hops": hops,
        "stopped": hops[-1].get("stop"),
        "speak": hops[-1].get("speak") or "",
        "kinds": KINDS,
    }
    _write(
        {
            "started": canon(command),
            "stopped": out["stopped"],
            "speak": out["speak"],
            "hops": hops,
            "at": time.strftime("%Y-%m-%d %H:%M %Z"),
        }
    )
    return out


def inspect_step(
    routine: str | None,
    command: str,
    result: Any,
    *,
    dirty: bool | None = None,
) -> dict[str, Any]:
    """After one routine/sequence step: continue, skip later steps, or stop."""
    card = after(command, result, dirty=dirty, surface="mac")
    cut = cut_routine(routine or "", command, card["class"]) if routine else {"cut": False}
    skip = list(cut.get("skip") or [])
    # Standalone FOLLOW STOP is for `gbotar0 after <cmd>`. A named routine
    # already lists its hops — no-follow-table, play, drain-silence, and
    # triad skip must not abort morning before lane-wave.
    stop_now = False if routine else bool(card["stop"])
    if routine == "attest" and card["class"] == "green" and canon(command) == "triad_status":
        stop_now = True
        skip.append("triad-fire")
    if routine == "morning" and card["class"] == "land-fail" and canon(command) == "triad_fire":
        stop_now = True
        skip.append("lane-wave")
    if routine == "morning" and card["class"] == "dirty":
        stop_now = False
    wave_commit = cut.get("wave_commit")
    if card["class"] == "dirty" and routine in {"morning", "wave"}:
        wave_commit = False
    return {
        "ok": True,
        "arrow": ARROW,
        "command": command,
        "after": card,
        "cut": cut,
        "skip": skip,
        "stop": stop_now,
        "wave_commit": wave_commit,
        "speak": card.get("speak") or "",
        "do_now": cut.get("stop") or (card.get("next") or {}).get("name"),
    }


def walk(
    start: str,
    result: Any,
    *,
    act: bool = False,
    surface: str = "mac",
    dirty: bool | None = None,
    fires: dict[str, Callable[..., Any]] | None = None,
    key: str = "",
    max_hops: int = MAX_HOPS,
) -> dict[str, Any]:
    """Autonomous look-safe continuation until STOP, owner, or act-needed."""
    hops: list[dict[str, Any]] = []
    command = start
    current = result
    fires = fires or {}
    for _ in range(max_hops):
        card = after(command, current, dirty=dirty, surface=surface)
        hops.append(card)
        nxt = card.get("next") or {}
        name = str(nxt.get("name") or "STOP")
        if card.get("stop") or name == "STOP":
            break
        if nxt.get("owner") and surface != "mac-routine":
            break
        if nxt.get("act") and not act and not nxt.get("auto"):
            break
        if nxt.get("kind") == "routine" and not act:
            break
        if name == "tty_inject" and (act or nxt.get("auto")) and surface == "mac":
            current = fire_spool_act(current)
            command = name
            continue
        if name == "write_inject" and (act or nxt.get("auto")) and surface == "mac":
            current = fire_write_act(current)
            command = name
            continue
        if not nxt.get("look") and not (act and nxt.get("act")):
            break
        fn_key = canon(name)
        fn = fires.get(fn_key)
        if not fn:
            break
        try:
            current = fn(key) if key and fn_key == "lane_receipt" else fn()
        except TypeError:
            current = fn()
        command = name
    out = {
        "ok": True,
        "schema": "gbotar0.loop/1.0",
        "arrow": ARROW,
        "started": canon(start),
        "hops": hops,
        "stopped": True,
        "speak": (hops[-1].get("speak") if hops else "") or "",
        "next": (hops[-1].get("next") if hops else None),
        "kinds": KINDS,
        "compact": list(COMPACT),
        "routines": list(ROUTINES),
        "sequences": list(SEQUENCES),
        "note": "Commands are atomic. Sequences are conditional. Routines fire the day-cycle.",
    }
    _write({**out, "at": time.strftime("%Y-%m-%d %H:%M %Z")})
    return out


def look_fires() -> dict[str, Callable[..., Any]]:
    """Cheap look-safe fires for mandated follow-through."""
    import sys

    lib = str(HOME / "lib")
    if lib not in sys.path:
        sys.path.insert(0, lib)
    from router.lane_send import lane_receipt
    from router.lane_wave import join_wave, pulse_wave
    from router.look import cp_look, receipt_gap
    from router.triad_fire import triad_status

    return {
        "triad_status": triad_status,
        "lane_receipt": lane_receipt,
        "receipt_gap": receipt_gap,
        "cp_status": cp_look,
        "lane_pulse": lambda: pulse_wave(repair=False),
        "lane_join": join_wave,
    }


def speak_only(card: dict[str, Any]) -> str:
    return speak_line(str((card.get("after") or card).get("class") or ""), detail=str((card.get("after") or card).get("detail") or ""))
