"""Mac-clock chase. Look-first. Act only via the repair/dispatch whitelist.

Not Bot MCP. Funnel flap is not a stall.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .act import record_act
from .parallel import dispatch_unlocked
from .predicate import evaluate, may_auto_fire
from .budget import autonomous_block

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = HOME / "state" / "throughput"
STALL = STATE / "STALL.json"
SLA_S = 900
VOCAL = ("A0", "C0", "G0", "A1", "A3", "C1", "C2", "G1", "G4")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None = None) -> str:
    return (dt or _now()).astimezone().isoformat(timespec="seconds")


def _load_stalls() -> dict[str, Any]:
    if not STALL.is_file():
        return {"schema": "gbotar0.throughput.stall/1.0", "spoken": {}}
    try:
        return json.loads(STALL.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {"schema": "gbotar0.throughput.stall/1.0", "spoken": {}}


def _save_stalls(data: dict[str, Any]) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    STALL.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def _age_s(at: str | None) -> int | None:
    if not at:
        return None
    raw = str(at).strip()
    try:
        if raw.endswith("Z"):
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        else:
            dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return max(0, int((_now() - dt).total_seconds()))
    except ValueError:
        return None


def _speak_stall_once(key: str) -> bool:
    data = _load_stalls()
    spoken = data.get("spoken") if isinstance(data.get("spoken"), dict) else {}
    if key in spoken:
        return False
    spoken[key] = _iso()
    data["spoken"] = spoken
    data["last"] = key
    _save_stalls(data)
    return True


def chase_beat(*, act: bool = False) -> dict[str, Any]:
    """receipt_gap per in-flight identity. Look. Optional whitelist fire."""
    if act:
        denied = autonomous_block(HOME)
        if denied:
            return {"ok": False, "schema": "gbotar0.throughput.chase/1.0",
                    "stop_reason": denied["reason"], "admission": denied,
                    "fires": [], "next_verb": "STOP", "look": True}
    from router.lane_send import lane_send
    from router.lane_wave import join_wave
    from router.look import receipt_gap
    from router.triad_fire import triad_status

    looks = []
    fires = []
    stalls = []
    joins = []
    for lid in VOCAL:
        if lid == "G1":
            continue
        gap = receipt_gap(lid)
        ident = gap.get("identity") or {}
        proofs = gap.get("proofs") or {}
        exe = proofs.get("execution") or {}
        delivery = proofs.get("delivery") or {}
        nxt = str(gap.get("next") or "")
        key = f"{lid}:{ident.get('message_id') or 'none'}"
        from router.incoming import scan_lane

        inc = scan_lane(lid)
        looks.append(
            {
                "lane": lid,
                "next": nxt,
                "earliest": gap.get("earliest_gap"),
                "reason": gap.get("reason"),
                "incoming": {"n_fresh": inc.get("n_fresh") or 0, "cards": inc.get("cards") or []},
            }
        )

        if nxt == "tty_inject" and act and delivery.get("present") and not delivery.get("cli_confirmed"):
            denied = autonomous_block(HOME)
            if denied:
                stalls.append({"lane": lid, "speak": "gate", "reason": denied["reason"]})
                continue
            from router.tty_inject import tty_inject

            typed = tty_inject(lid, commit=True, message_id=ident.get("message_id"))
            fires.append({"lane": lid, "tty_inject": typed})
            record_act(
                sequence="chase",
                what=f"tty-inject {lid}",
                why="spool delivers · type the same card",
                gap_next=nxt,
                identity=ident,
                dirty=False,
                hold_check={"blocked": False},
            )
            continue

        if nxt == "write_inject" and act and delivery.get("cli_confirmed") and not exe.get("present"):
            denied = autonomous_block(HOME)
            if denied:
                stalls.append({"lane": lid, "speak": "gate", "reason": denied["reason"]})
                continue
            from router.write_inject import write_inject

            wrote = write_inject(lid, commit=True, message_id=ident.get("message_id"))
            fires.append({"lane": lid, "write_inject": wrote})
            record_act(
                sequence="chase",
                what=f"write-inject {lid}",
                why="typed work ≠ ER · type RUN · Mini does not write the file",
                gap_next=nxt,
                identity=ident,
                dirty=False,
                hold_check={"blocked": False},
            )
            continue

        if nxt == "lane_send" and delivery.get("failed") and act and may_auto_fire(gap):
            try:
                from measure.andon import freeze_auto_move  # type: ignore
                from .wip import backpressure

                frozen = freeze_auto_move("lane-send", HOME) or autonomous_block(HOME)
                bp = backpressure(HOME)
                if frozen or bp.get("stop_new_lane_send"):
                    stalls.append({
                        "lane": lid,
                        "speak": "gate",
                        "reason": (frozen or {}).get("reason") or bp.get("allow") or "ANDON/SLI/WIP freeze",
                    })
                    continue
            except Exception as exc:
                stalls.append({"lane": lid, "speak": "gate",
                               "reason": "ADMISSION_CHECK_FAILED:" + type(exc).__name__})
                continue
            pred = evaluate(gap)
            sent = lane_send(str(ident.get("card")), commit=True, lane=ident.get("lane"))
            fires.append({"lane": lid, "send": sent})
            record_act(
                sequence="chase",
                what=f"repair {ident.get('card')} --lane {lid}",
                why="delivery failed · whitelist",
                gap_next=nxt,
                identity=ident,
                dirty=bool(pred.get("dirty")),
                hold_check=pred.get("holds"),
            )
            continue

        if exe.get("ok") and (proofs.get("join") or {}).get("pending"):
            joined = join_wave()
            ready = list(joined.get("ready_successors") or [])
            joins.append({"lane": lid, "ready": ready, "look": True})
            if len(ready) > 1:
                stalls.append({"lane": lid, "speak": "green-claim", "reason": "Owner marks one CP child"})
            continue

        if (
            gap.get("earliest_gap") == "execution"
            and delivery.get("present")
            and not exe.get("ok")
            and not exe.get("in_flight")
        ):
            age = _age_s(gap.get("at"))
            if age is not None and age > SLA_S and _speak_stall_once(key):
                stalls.append({"lane": lid, "speak": "stall", "age_s": age, "once": True})

    triad = triad_status()
    parallel = dispatch_unlocked() if act else {"ok": True, "fired": [], "reason": "look-only"}
    if parallel.get("fired"):
        fires.extend(parallel["fired"])

    admission_stopped = any(item.get("speak") == "gate" for item in stalls) or not parallel.get("ok", True)
    out = {
        "ok": not admission_stopped,
        "stop_reason": "AUTONOMOUS_ADMISSION_DENIED" if admission_stopped else None,
        "schema": "gbotar0.throughput.chase/1.0",
        "at": _iso(),
        "clock": "mac-launchd",
        "not": "bot-mcp",
        "looks": looks,
        "fires": fires,
        "joins": joins,
        "stalls": stalls,
        "triad_look": {"green": triad.get("green"), "holdout": triad.get("holdout"), "look": True},
        "parallel": {
            "fired": parallel.get("fired") or [],
            "skipped": parallel.get("skipped") or [],
            "wip": parallel.get("wip") or 0,
            "reason": parallel.get("reason"),
        },
        "speak": (stalls[0].get("speak") if stalls else None),
        "silence": not stalls,
        "note": "chase is Mac clock. Bot silent on throughput. stall once. G1 never.",
    }
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / "LAST_CHASE.json").write_text(json.dumps(out, indent=2, default=str) + "\n", encoding="utf-8")
    return out
