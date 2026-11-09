"""Named instruction cards. Bot names. Mac codes the TTY."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from . import HOME

CATALOG_PATH = HOME / "config/instructions/CATALOG.json"
WAVE_PATH = HOME / "config/instructions/WAVE.STANDING.json"
VOCAL = ("A0", "C0", "G0", "A1", "A3", "C1", "C2", "G1", "G4")


def _norm(name: str | None) -> str:
    raw = (name or "").strip().upper().replace("_", "-")
    if raw.startswith("M-"):
        raw = raw[2:]
    if raw.startswith("M") and len(raw) == 3 and raw[1].isalpha() and raw[2].isdigit():
        raw = raw[1:]
    return raw.replace("-", "") if raw in {"MA0", "MC0", "MG0", "MA1", "MA3", "MC1", "MC2", "MG1", "MG4"} else raw


def load_catalog(path: Path | None = None) -> dict[str, Any]:
    p = path or CATALOG_PATH
    return json.loads(p.read_text(encoding="utf-8"))


def catalog_sha(path: Path | None = None) -> str:
    p = path or CATALOG_PATH
    return hashlib.sha256(p.read_bytes()).hexdigest()


def lookup(name: str, catalog: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Return a card dict with id, or None if not a catalog instruction."""
    cat = catalog or load_catalog()
    cards = cat.get("cards") or {}
    key = (name or "").strip()
    if not key or " " in key or len(key) > 40:
        return None
    upper = key.upper()
    compact = upper.replace("-", "").replace("_", "")
    if upper in cards:
        return {"id": upper, **dict(cards[upper])}
    if compact in cards:
        return {"id": compact, **dict(cards[compact])}
    # M-A0 / MA0 → A0
    for cid, card in cards.items():
        aliases = [str(a).upper() for a in (card.get("aliases") or [])]
        alias_compact = {a.replace("-", "").replace("_", "") for a in aliases}
        if upper in aliases or compact in alias_compact:
            return {"id": cid, **dict(card)}
        lane = str(card.get("lane") or "").upper()
        if lane and (upper == lane or compact == lane.replace("-", "")):
            return {"id": cid, **dict(card)}
    # vocal lane shorthand even if card id matches
    lane = _lane_token(upper)
    if lane and lane in cards:
        return {"id": lane, **dict(cards[lane])}
    return None


def _lane_token(raw: str) -> str | None:
    t = raw.strip().upper().replace("_", "-")
    if t.startswith("M-"):
        t = t[2:]
    if t.startswith("M") and len(t) == 3 and t[1].isalpha() and t[2].isdigit():
        t = t[1:]
    if t in VOCAL:
        return t
    return None


def is_vocal(lane: str | None) -> bool:
    return bool(lane) and str(lane).upper() in VOCAL


def load_standing(path: Path | None = None) -> dict[str, Any]:
    p = path or WAVE_PATH
    return json.loads(p.read_text(encoding="utf-8"))


def standing_sha(path: Path | None = None) -> str:
    p = path or WAVE_PATH
    return hashlib.sha256(p.read_bytes()).hexdigest()


def assignment_for(lane: str, standing: dict[str, Any] | None = None) -> dict[str, Any] | None:
    lid = (lane or "").strip().upper()
    if lid.startswith("M-"):
        lid = lid[2:]
    wave = standing or load_standing()
    for row in wave.get("assignments") or []:
        if str(row.get("lane") or "").upper() == lid:
            return dict(row)
    return None


def render_tty(
    card: dict[str, Any],
    *,
    lane: str,
    pane: str,
    session: str | None,
    message_id: str,
    sha: str,
    wave_id: str | None = None,
    depends: list[str] | None = None,
    unlocks: list[str] | None = None,
    sector: str | None = None,
    note: str | None = None,
) -> str:
    never = " · ".join(
        (load_catalog().get("never") or ["invent GREEN", "LIVE", "lift HOLD"])
    )
    cid = card.get("id") or "MOVE"
    do = card.get("do") or "Execute the standing card. File ExecutionReceipt."
    dep = depends if depends is not None else list(card.get("depends") or [])
    unl = unlocks if unlocks is not None else list(card.get("unlocks") or [])
    sec = sector or card.get("sector")
    wid = wave_id or "STANDING"
    wave_file = {
        "TRIAD": "config/instructions/WAVE.TRIAD.json",
    }.get(wid, "config/instructions/WAVE.STANDING.json")
    dep_s = ",".join(dep) if dep else "none — start"
    unl_s = ",".join(unl) if unl else "none"
    lines = [
        f"WAVE {wid}",
        f"INSTRUCTION {cid}",
        f"from=GbotAR0 to=M-{lane} lane={lane} pane={pane} session={session or f'M-{lane}'}",
        f"card=config/instructions/CATALOG.json#{cid} sha={sha}",
        f"wave={wave_file}#{wid}",
        f"message_id={message_id}",
    ]
    if sec:
        lines.append(f"sector={sec}")
    if note:
        lines.append(f"note={note}")
    lines += [
        f"DEPENDS: {dep_s}",
        f"UNLOCKS: {unl_s}",
        f"DO: {do}",
        "JOIN: wait for ExecutionReceipt on DEPENDS, then file yours. Concurrent start is allowed.",
        "ESCALATE: stall | gate | green-claim | auth",
        f"NEVER: {never}",
        f"THEN: gbotar0 route execution write {message_id} {lane} RECEIVED",
        "INJECTED ≠ DONE",
        "",
    ]
    return "\n".join(lines)


WRITE_TOKEN = "WRITE_RECEIPT"


def render_write_tty(*, lane: str, message_id: str) -> str:
    """Short WRITE TTY. Distinct needle from the work card. Mini does not write the ER."""
    lid = (lane or "").strip().upper()
    mid = (message_id or "").strip()
    return "\n".join(
        [
            WRITE_TOKEN,
            "INSTRUCTION WRITE",
            f"from=GbotAR0 to=M-{lid} lane={lid} message_id={mid}",
            "DO: File ExecutionReceipt for this card. Run the RUN line. Mini does not write this file.",
            f"RUN: gbotar0 route execution write {mid} {lid} RECEIVED",
            "NEVER: invent GREEN · invent TERMINAL_PASS · remint · tight-resend the work card",
            "INJECTED ≠ DONE",
            "",
        ]
    )


__all__ = [
    "CATALOG_PATH",
    "VOCAL",
    "WAVE_PATH",
    "assignment_for",
    "catalog_sha",
    "is_vocal",
    "load_catalog",
    "load_standing",
    "lookup",
    "WRITE_TOKEN",
    "render_tty",
    "render_write_tty",
    "standing_sha",
]
