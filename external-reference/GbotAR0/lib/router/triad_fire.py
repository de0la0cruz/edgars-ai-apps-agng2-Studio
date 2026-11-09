"""AEN triad-fire — rouse M-A0 / M-C0 / M-G0. Relay does not attest.

Morning + hourly. Mini-only GREEN. INJECTED ≠ DONE.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from . import HOME
from .lane_send import lane_send
from .mini_green import MINI, MINI_TO_LANE, TRIAD, parse_mini_roots  # noqa: F401
from .panes import normalize_vocal
from .registry import load_route_live

WAVE_TRIAD = HOME / "config/instructions/WAVE.TRIAD.json"
LAST = HOME / "state/wave/LAST_TRIAD.json"
BIND = HOME / "config/worktree.bind.json"
AWAIT_ATTEST_S = 120
IN_FLIGHT_STOP = "STOP — in-flight · do not triad-fire"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_triad_wave() -> dict[str, Any]:
    return json.loads(WAVE_TRIAD.read_text(encoding="utf-8"))


def worktree() -> Path:
    data = json.loads(BIND.read_text(encoding="utf-8"))
    return Path(data["worktree"])


def triad_cli() -> Path:
    return worktree() / "WORKFLOWS/aen-triad-mcp-workflow/src/cli.js"


def worktree_active(*, live: dict[str, Any] | None = None) -> dict[str, Any]:
    """Hourly guard: Agentastic triad LIVE or caffeinate. Else skip."""
    reasons: list[str] = []
    live = live if live is not None else load_route_live()
    roles = (live or {}).get("roles") if isinstance(live, dict) else {}
    live_n = 0
    for lid in TRIAD:
        role = roles.get(lid) if isinstance(roles, dict) else None
        if isinstance(role, dict) and role.get("present") and str(role.get("status") or "").upper() in {
            "LIVE",
            "ACTIVE",
            "PRESENT",
            "OK",
        }:
            live_n += 1
    if live_n:
        reasons.append(f"route-live {live_n}/3")
    cafe = subprocess.run(["pgrep", "-x", "caffeinate"], capture_output=True)
    if cafe.returncode == 0:
        reasons.append("caffeinate")
    wt = worktree()
    if not wt.is_dir():
        return {"ok": False, "active": False, "reason": "worktree missing"}
    active = live_n >= 1 or cafe.returncode == 0
    return {
        "ok": True,
        "active": active,
        "live_n": live_n,
        "reason": " · ".join(reasons) if reasons else "inactive — no LIVE triad pane, no caffeinate",
    }


def parse_triad_lanes(raw: Any) -> list[str]:
    """A0/C0/G0 or M-A0/…. One, two, or three. Refuse children."""
    if raw is None:
        return list(TRIAD)
    if isinstance(raw, str):
        items = [x.strip() for x in raw.replace(" ", ",").split(",") if x.strip()]
    elif isinstance(raw, (list, tuple)):
        items = [str(x).strip() for x in raw if str(x).strip()]
    else:
        raise ValueError("triad-fire lanes must be A0|C0|G0 (or M-A0|…)")
    if not items:
        raise ValueError("triad-fire --lanes empty")
    out: list[str] = []
    bad: list[str] = []
    for item in items:
        lid = normalize_vocal(item)
        if lid in TRIAD:
            if lid not in out:
                out.append(lid)
        else:
            bad.append(item)
    if bad:
        raise ValueError(
            "triad-fire lanes must be A0|C0|G0 (or M-A0|…): refused " + ",".join(bad)
        )
    return [lid for lid in TRIAD if lid in out]


def need_attest_lanes(status: dict[str, Any] | None) -> list[str]:
    """Vocal lanes whose Mini root is not current. Status only — no pulse."""
    status = status if isinstance(status, dict) else {}
    if status.get("green"):
        return []
    named = status.get("need_attest")
    if isinstance(named, list) and named:
        return [lid for lid in TRIAD if lid in {str(x).upper() for x in named}]
    mini = status.get("mini") if isinstance(status.get("mini"), dict) else {}
    holdout = [str(x) for x in (status.get("holdout") or [])]
    need: list[str] = []
    for lid, mid in MINI.items():
        row = mini.get(mid) if isinstance(mini.get(mid), dict) else {}
        if row:
            if not row.get("current"):
                need.append(lid)
            continue
        if mid in holdout or lid in holdout:
            need.append(lid)
    if not need and holdout and not status.get("green"):
        for raw in holdout:
            lid = MINI_TO_LANE.get(raw) or (raw if raw in TRIAD else None)
            if lid and lid not in need:
                need.append(lid)
        need = [lid for lid in TRIAD if lid in need]
    return need


def lane_is_current(lid: str, status: dict[str, Any] | None) -> bool:
    return lid not in need_attest_lanes(status) and bool(
        (status or {}).get("green")
        or (status or {}).get("mini")
        or (status or {}).get("holdout")
    )


def select_fire_lanes(
    status: dict[str, Any] | None,
    *,
    lanes: Any = None,
    force: bool = False,
) -> dict[str, Any]:
    """Default: all three in scope, skip already-current. --lanes narrows. --force re-attests."""
    scope = parse_triad_lanes(lanes)
    need = need_attest_lanes(status)
    fire: list[str] = []
    skip: list[str] = []
    for lid in scope:
        if not force and need and lid not in need:
            skip.append(lid)
            continue
        if not force and not need and (status or {}).get("green"):
            skip.append(lid)
            continue
        fire.append(lid)
    mode = "force" if force else ("filter" if lanes is not None else "holdout")
    return {
        "scope": scope,
        "fire": fire,
        "skip": skip,
        "need_attest": need,
        "force": bool(force),
        "mode": mode,
    }


def motion_from_pulse(pulse: dict[str, Any] | None) -> dict[str, Any]:
    """Pulse is the only in-flight source. Holdout never sets this."""
    pulse = pulse if isinstance(pulse, dict) else {}
    classes = pulse.get("classes") if isinstance(pulse.get("classes"), dict) else {}
    moving = [str(x) for x in (classes.get("moving") or [])]
    waiting = [str(x) for x in (classes.get("waiting") or [])]
    in_flight_lanes: list[str] = []
    for row in pulse.get("lanes") or []:
        if isinstance(row, dict) and row.get("in_flight"):
            lid = str(row.get("lane") or "")
            if lid:
                in_flight_lanes.append(lid)
    return {
        "in_flight": bool(moving or in_flight_lanes),
        "moving": moving,
        "waiting": waiting,
        "in_flight_lanes": in_flight_lanes,
    }


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    raw = str(ts).strip()
    for fmt in ("%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%dT%H:%M:%S.%fZ"):
        try:
            return datetime.strptime(raw, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def calibrate_triad(
    parsed: dict[str, Any],
    *,
    pulse: dict[str, Any] | None = None,
    last_fire: dict[str, Any] | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Split measurement from policy. Expired Mini GREEN is not in-flight."""
    now = now or datetime.now(timezone.utc)
    motion = motion_from_pulse(pulse)
    green = bool(parsed.get("green"))
    holdout = [str(x) for x in (parsed.get("holdout") or [])]
    mini = parsed.get("mini") if isinstance(parsed.get("mini"), dict) else {}
    need = need_attest_lanes(parsed)
    if green:
        green_state = "current"
    elif any(isinstance(mini.get(k), dict) for k in MINI.values()) or holdout:
        green_state = "expired"
    else:
        green_state = "absent"

    last = last_fire if isinstance(last_fire, dict) else {}
    last_at = _parse_iso(str(last.get("at") or "") or None)
    landed = (
        last.get("commit") is not False
        and not last.get("skipped")
        and int(last.get("landed_n") or 0) > 0
    )
    age_s: float | None = (now - last_at).total_seconds() if last_at is not None else None
    awaiting = (
        not green
        and not motion["in_flight"]
        and landed
        and age_s is not None
        and 0 <= age_s < AWAIT_ATTEST_S
    )

    if green:
        next_action = "stop"
        next_reason = "Mini GREEN current — silence. Mini GREEN ≠ product GREEN"
    elif motion["in_flight"]:
        next_action = "stop"
        next_reason = IN_FLIGHT_STOP
    elif awaiting:
        next_action = "triad_status"
        next_reason = "EXPIRED · awaiting root attest — not in-flight · do not tight-refire"
    else:
        next_action = "triad_fire"
        if need and need != list(TRIAD):
            next_reason = (
                f"EXPIRED Mini GREEN — not in-flight · triad-fire --lanes {','.join(need)}"
            )
        else:
            next_reason = "EXPIRED Mini GREEN — not in-flight · triad-fire --act"

    hold_s = ",".join(holdout) if holdout else "—"
    currents = []
    for mid in MINI.values():
        row = mini.get(mid) if isinstance(mini.get(mid), dict) else {}
        currents.append(f"{mid} current={bool(row.get('current'))}")
    move_s = ",".join(motion["moving"] or motion["in_flight_lanes"]) or "[]"
    if green:
        sentence = "GREEN · Mini current · in_flight=false · next=stop"
    elif motion["in_flight"]:
        sentence = (
            f"NOT_GREEN · holdout {hold_s} · in_flight=true · moving={move_s} · {IN_FLIGHT_STOP}"
        )
    elif awaiting:
        sentence = (
            f"NOT_GREEN · EXPIRED {hold_s} ({'; '.join(currents)}) · in_flight=false · "
            f"moving=[] · awaiting root attest — not in-flight · do not tight-refire"
        )
    else:
        fire_s = f"triad-fire --lanes {','.join(need)}" if need and need != list(TRIAD) else "triad-fire --act"
        sentence = (
            f"NOT_GREEN · EXPIRED {hold_s} ({'; '.join(currents)}) · in_flight=false · "
            f"moving=[] · next={fire_s}"
        )
    ident = [str(x) for x in (parsed.get("identity") or []) if x]
    if ident and not green:
        sentence = sentence + " · " + ident[0]
    if not motion["in_flight"] and IN_FLIGHT_STOP in sentence:
        raise AssertionError("calibrate_triad: in-flight stop leaked onto idle status")
    return {
        "in_flight": motion["in_flight"],
        "moving": motion["moving"],
        "waiting": motion["waiting"],
        "in_flight_lanes": motion["in_flight_lanes"],
        "need_attest": need,
        "green_state": green_state,
        "awaiting_attest": awaiting,
        "next_action": next_action,
        "next_reason": next_reason,
        "sentence": sentence,
        "note": (
            "Mini seats M-A0/M-C0/M-G0. AEN-legal A0/C0/G0 rule on the same pane. "
            "Air never decides. Holdout is not in-flight. Relay does not attest."
        ),
        "identity": ident,
    }


def _last_fire() -> dict[str, Any]:
    if not LAST.is_file():
        return {}
    try:
        data = json.loads(LAST.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return {}
    return data if isinstance(data, dict) else {}


def _live_pulse() -> dict[str, Any]:
    try:
        from .lane_wave import pulse_wave

        rec = pulse_wave(repair=False)
        return rec if isinstance(rec, dict) else {}
    except Exception:
        return {}


def _status_decision(
    *,
    lifecycle: str,
    next_verb: str,
    stop_reason: str | None,
    for_id: str | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    from .decision import decision, sentence_of

    card = decision(
        identity=for_id or "mini-triad",
        provenance="pane_bind",
        lifecycle=lifecycle,
        next_verb=next_verb,
        stop_reason=stop_reason,
    )
    card["sentence"] = sentence_of(card)
    out = {**(extra or {}), **card}
    out["ok"] = bool(extra.get("ok")) if extra and "ok" in extra else card["ok"]
    return out


def triad_status(for_id: str | None = None) -> dict[str, Any]:
    cli = triad_cli()
    if not cli.is_file():
        parsed = {
            "green": False,
            "state": "NOT_GREEN",
            "mini": {},
            "holdout": list(MINI.values()),
        }
        cal = calibrate_triad(parsed, pulse=_live_pulse(), last_fire=_last_fire())
        return _status_decision(
            lifecycle="PROVENANCE_UNKNOWN",
            next_verb="STOP",
            stop_reason="ABSENT-cli",
            for_id=for_id,
            extra={
                "ok": False,
                "green": False,
                "block_reason": "triad cli ABSENT",
                "holdout": list(MINI.values()),
                **cal,
            },
        )
    node = shutil.which("node") or "node"
    try:
        proc = subprocess.run(
            [node, str(cli), "status"],
            cwd=str(worktree()),
            env={**{k: v for k, v in __import__("os").environ.items() if k != "AEN_ROOT_ID"}},
            text=True,
            capture_output=True,
            timeout=40,
        )
    except Exception as exc:
        parsed = {
            "green": False,
            "state": "NOT_GREEN",
            "mini": {},
            "holdout": list(MINI.values()),
        }
        cal = calibrate_triad(parsed, pulse=_live_pulse(), last_fire=_last_fire())
        return _status_decision(
            lifecycle="PROVENANCE_UNKNOWN",
            next_verb="STOP",
            stop_reason="ABSENT-cli",
            for_id=for_id,
            extra={
                "ok": False,
                "green": False,
                "block_reason": str(exc),
                "holdout": list(MINI.values()),
                **cal,
            },
        )
    blob = (proc.stdout or "").strip()
    data: dict[str, Any] = {}
    try:
        data = json.loads(blob) if blob.startswith("{") else {}
    except json.JSONDecodeError:
        data = {}
    triad = data.get("triad") if isinstance(data.get("triad"), dict) else {}
    roots = triad.get("roots") if isinstance(triad.get("roots"), list) else []
    parsed = parse_mini_roots(roots)
    from .mini_green import pane_bind_check

    bind = pane_bind_check(parsed)
    work_pane = None
    if for_id:
        from .mini_green import pane_key
        from .proof import load_delivery

        delivery = load_delivery(for_id)
        work_pane = pane_key(delivery) if delivery else None
        if work_pane:
            for mid, row in (parsed.get("mini") or {}).items():
                attested = str((row or {}).get("pane") or "").upper() or None
                if attested and attested != work_pane:
                    bind = {
                        "ok": False,
                        "code": "PANE_MISMATCH",
                        "mismatches": [
                            {
                                "seat": mid,
                                "lane": str(mid).replace("M-", ""),
                                "attested_pane": attested,
                                "registry_pane": work_pane,
                                "work_pane": work_pane,
                            }
                        ],
                        "unknown": bind.get("unknown") or [],
                    }
                    break
    if not bind.get("ok"):
        parsed["green"] = False
        parsed["state"] = "NOT_GREEN"
        code = bind.get("code") or "PANE_MISMATCH"
        miss = (bind.get("mismatches") or bind.get("unknown") or [{}])[0]
        ident = list(parsed.get("identity") or [])
        ident.insert(
            0,
            (
                f"{code} registry={str(miss.get('registry_pane') or '—')[:8]} "
                f"attested={str(miss.get('attested_pane') or '—')[:8]} "
                f"seat={miss.get('seat')}"
            ),
        )
        parsed["identity"] = ident
    cal = calibrate_triad(parsed, pulse=_live_pulse(), last_fire=_last_fire())
    if not bind.get("ok"):
        miss = (bind.get("mismatches") or bind.get("unknown") or [{}])[0]
        code = bind.get("code") or "PANE_MISMATCH"
        cal["sentence"] = (
            f"{code} registry={miss.get('registry_pane')} "
            f"attested={miss.get('attested_pane')} seat={miss.get('seat')} "
            "· NOT_GREEN · Mini GREEN refused · next=STOP"
        )
        cal["next_action"] = "stop"
        cal["next_reason"] = code
        cal["green_state"] = code.lower()
    from .decision import decision, map_next, sentence_of

    life = (
        bind.get("code")
        if not bind.get("ok")
        else ("GREEN" if parsed.get("green") else "NOT_GREEN")
    )
    nxt = "STOP" if not bind.get("ok") or parsed.get("green") else map_next(cal.get("next_action") or "triad-fire")
    if life == "PROVENANCE_UNKNOWN":
        nxt = "STOP"
    card = decision(
        identity="mini-triad" if not for_id else for_id,
        provenance="pane_bind",
        lifecycle=life,
        next_verb=nxt,
        stop_reason=None if nxt != "STOP" else (bind.get("code") if not bind.get("ok") else ("GREEN" if parsed.get("green") else "holdout")),
        pane=work_pane,
        evidence={"mini": parsed.get("mini"), "holdout": parsed.get("holdout"), "calibrate": cal},
    )
    card["sentence"] = cal.get("sentence") or sentence_of(card)
    if card["sentence"] and not str(card["sentence"]).startswith(("PANE_MISMATCH", "PROVENANCE")):
        if parsed.get("green") and bind.get("ok"):
            card["sentence"] = f"PROVENANCE_OK · holdout=∅ · GREEN · next=STOP · Mini GREEN ≠ product GREEN"
        elif not bind.get("ok"):
            pass
        else:
            hold = ",".join(parsed.get("holdout") or []) or "∅"
            card["sentence"] = f"PROVENANCE_OK · holdout={hold} · NOT_GREEN · next={nxt}"
    return {
        "ok": proc.returncode == 0 and bind.get("ok") is not False,
        "green": False if not bind.get("ok") else parsed["green"],
        "state": "NOT_GREEN" if not bind.get("ok") else parsed["state"],
        "mini": parsed["mini"],
        "holdout": parsed["holdout"],
        "identity": parsed.get("identity") or [],
        "pane_bind": bind,
        "cli_state": triad.get("state"),
        "rc": proc.returncode,
        "next_verb": nxt,
        "evidence": card.get("evidence"),
        **cal,
        **card,
    }


def triad_fire(
    *,
    commit: bool = True,
    hourly: bool = False,
    lanes: Any = None,
    force: bool = False,
    send: Callable[..., dict[str, Any]] | None = None,
    status: dict[str, Any] | None = None,
    active: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Inject ATTEST to named Mini roots. Default: all three in scope, skip current.

    --lanes A0 | A0,C0 | A0,C0,G0. --force re-attests a current root.
    Unique TTY is among the lanes actually fired, not a fixed three.
    """
    act = active if active is not None else worktree_active()
    before = status if status is not None else triad_status()
    if hourly and not act.get("active"):
        out = {
            "schema": "gbotar0.triad_fire/1.0",
            "ok": True,
            "skipped": True,
            "reason": act.get("reason"),
            "hourly": True,
            "green": before.get("green"),
            "holdout": before.get("holdout"),
            "need_attest": before.get("need_attest") or need_attest_lanes(before),
            "escalate": False,
            "note": "worktree inactive — no triad-fire",
            "at": _now_iso(),
        }
        _write(out)
        return out

    try:
        picked = select_fire_lanes(before, lanes=lanes, force=force)
    except ValueError as exc:
        return {
            "schema": "gbotar0.triad_fire/1.0",
            "ok": False,
            "skipped": True,
            "reason": str(exc),
            "block_reason": "BAD_LANES",
            "hourly": hourly,
            "commit": commit,
            "n": 0,
            "landed_n": 0,
            "blocked_n": 0,
            "unique_tty": False,
            "green": before.get("green"),
            "holdout": before.get("holdout"),
            "need_attest": need_attest_lanes(before),
            "escalate": False,
            "lanes": [],
            "note": "refused — not a triad root",
            "at": _now_iso(),
        }

    if not picked["fire"]:
        skip_s = ",".join(picked["skip"]) or "—"
        out = {
            "schema": "gbotar0.triad_fire/1.0",
            "ok": True,
            "skipped": True,
            "reason": f"already attested — skip {skip_s} · no remaining holdout in scope",
            "hourly": hourly,
            "commit": commit,
            "n": 0,
            "landed_n": 0,
            "blocked_n": 0,
            "unique_tty": True,
            "green": before.get("green"),
            "holdout": before.get("holdout"),
            "need_attest": picked["need_attest"],
            "scope": picked["scope"],
            "fired": [],
            "skipped_attested": picked["skip"],
            "filter": picked["mode"],
            "force": force,
            "escalate": False,
            "lanes": [],
            "law": "Relay rouses. Roots attest. Mini-only GREEN. INJECTED ≠ DONE.",
            "note": "current root is not a fire · GREEN only after three current Mini attests",
            "at": _now_iso(),
        }
        if commit:
            _write(out)
        return out

    from .aen_endpoint import attest_do, derive_endpoint_subject

    wave = load_triad_wave()
    want = set(picked["fire"])
    results: list[dict[str, Any]] = []
    bodies: list[str] = []
    for row in wave.get("assignments") or []:
        lid = str(row.get("lane") or "")
        if lid not in want:
            continue
        endpoint = derive_endpoint_subject(lid)
        rec = lane_send(
            "ATTEST",
            commit=commit,
            lane=lid,
            send=send,
            wave_id="TRIAD",
            depends=list(row.get("depends") or []),
            unlocks=list(row.get("unlocks") or []),
            note=row.get("mini"),
            do=attest_do(lid, endpoint=endpoint),
        )
        tty = Path(rec.get("tty_path") or "")
        body = tty.read_text(encoding="utf-8") if tty.is_file() else ""
        bodies.append(body)
        rec["mini"] = row.get("mini")
        results.append(rec)

    wanted_n = len(picked["fire"])
    unique = len(results) == wanted_n and len({b for b in bodies if b}) == wanted_n
    landed = [r for r in results if r.get("ok") and r.get("lifecycle") in {"INJECTED", "READY_TO_INJECT"}]
    blocked = [r for r in results if not r.get("ok")]
    after = before if not commit else triad_status()
    out = {
        "schema": "gbotar0.triad_fire/1.0",
        "ok": unique and not blocked,
        "skipped": False,
        "hourly": hourly,
        "commit": commit,
        "n": len(results),
        "landed_n": len(landed),
        "blocked_n": len(blocked),
        "unique_tty": unique,
        "green": after.get("green"),
        "state": after.get("state"),
        "holdout": after.get("holdout"),
        "need_attest": after.get("need_attest") or need_attest_lanes(after),
        "in_flight": after.get("in_flight"),
        "green_state": after.get("green_state"),
        "next_action": after.get("next_action"),
        "sentence": after.get("sentence"),
        "scope": picked["scope"],
        "fired": picked["fire"],
        "skipped_attested": picked["skip"],
        "filter": picked["mode"],
        "force": force,
        "before": {
            "green": before.get("green"),
            "holdout": before.get("holdout"),
            "need_attest": picked["need_attest"],
        },
        "escalate": bool(blocked) or not unique,
        "lanes": results,
        "law": "Relay rouses. Roots attest. Mini-only GREEN. INJECTED ≠ DONE.",
        "note": "INJECTED ≠ DONE · GREEN only after three current Mini attests · current root is not a default fire",
        "at": _now_iso(),
    }
    if not unique:
        out["block_reason"] = "SAME_TEXT_BROADCAST" if wanted_n > 1 else "NO_TTY"
        out["ok"] = False
        out["escalate"] = True
    if commit:
        _write(out)
    return out


def _write(out: dict[str, Any]) -> None:
    LAST.parent.mkdir(parents=True, exist_ok=True)
    LAST.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    out["path"] = str(LAST)


__all__ = [
    "AWAIT_ATTEST_S",
    "IN_FLIGHT_STOP",
    "calibrate_triad",
    "motion_from_pulse",
    "need_attest_lanes",
    "parse_mini_roots",
    "parse_triad_lanes",
    "select_fire_lanes",
    "triad_fire",
    "triad_status",
    "worktree_active",
    "TRIAD",
]
