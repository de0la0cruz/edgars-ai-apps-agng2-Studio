"""May the Mac auto-fire this exact next? Look ≠ fire."""
from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Any

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
LIB = HOME / "lib"
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))

from throughput.holds import hold_blocks  # noqa: E402

FIRE_NEXT = "lane_send"
LOOK_NEXTS = frozenset({"lane_receipt", "triad_status", "lane_join"})
CATALOG_FIRE = frozenset({"MOVE", "ATTEST", "A0", "C0", "G0", "A1", "A3", "C1", "C2", "G1", "G4"})


def _worktree() -> Path:
    bind = HOME / "config" / "worktree.bind.json"
    if bind.is_file():
        try:
            import json

            wt = json.loads(bind.read_text(encoding="utf-8")).get("worktree")
            if wt:
                return Path(wt)
        except json.JSONDecodeError:
            pass
    return Path(os.environ.get("GBOTAR0_WORKTREE", str(HOME)))


def dirty_unrelated() -> bool:
    wf = str(HOME / "lib" / "wf")
    if wf not in sys.path:
        sys.path.insert(0, wf)
    from unpark import dirty_unrelated as dirty  # type: ignore

    return bool(dirty(_worktree()))


def _lookup(card: str | None) -> dict[str, Any] | None:
    if not card:
        return None
    from router.instructions import lookup

    return lookup(str(card))


def _pane_live(lane: str | None) -> bool:
    if not lane:
        return False
    try:
        from router.panes import resolve_vocal

        rec = resolve_vocal(str(lane), probe=True)
        return bool(rec.get("ok") and rec.get("pane"))
    except Exception:
        return False


def identity_ok(ident: dict[str, Any] | None, *, resend: bool) -> tuple[bool, str]:
    ident = ident or {}
    if not ident.get("lane") or not ident.get("card"):
        return False, "identity missing lane or card"
    wave = ident.get("wave_id") or ident.get("wave")
    if not wave:
        return False, "identity missing wave"
    if resend and not ident.get("message_id"):
        return False, "resend needs failed message_id — not LAST_SEND"
    return True, "ok"


def evaluate(
    gap: dict[str, Any] | None,
    *,
    dirty: bool | None = None,
    resend: bool | None = None,
) -> dict[str, Any]:
    """Look at receipt_gap. Decide follow vs fire. Never Bot MCP."""
    gap = gap or {}
    nxt = str(gap.get("next") or "")
    ident = dict(gap.get("identity") or {})
    earliest = str(gap.get("earliest_gap") or "")
    if resend is None:
        resend = earliest in {"delivery"} and bool((gap.get("proofs") or {}).get("delivery", {}).get("failed"))
        resend = resend or earliest == "execution" and bool((gap.get("proofs") or {}).get("execution", {}).get("failed"))
    card = ident.get("card")
    lane = ident.get("lane")
    sector = None
    try:
        from router.instructions import assignment_for

        sector = (assignment_for(str(lane)) or {}).get("sector") if lane else None
    except Exception:
        sector = None
    holds = hold_blocks(lane=str(lane) if lane else None, card=str(card) if card else None, sector=sector)
    looked_up = _lookup(str(card) if card else None)
    catalog_id = (looked_up or {}).get("id")
    dirty_now = dirty_unrelated() if dirty is None else bool(dirty)
    ident_ok, ident_why = identity_ok(ident, resend=bool(resend))
    pane = _pane_live(str(lane) if lane else None)
    reasons = []
    fire = False
    follow = nxt in LOOK_NEXTS or nxt == "triad_status"

    if nxt != FIRE_NEXT:
        if follow:
            reasons.append(f"look-only next={nxt}")
        else:
            reasons.append(f"not a fire next={nxt or 'empty'}")
    if not ident_ok:
        reasons.append(ident_why)
    if not looked_up or catalog_id not in CATALOG_FIRE:
        reasons.append("UNKNOWN_INSTRUCTION — MOVE / ATTEST / lane card only")
    if catalog_id == "G1" or (lane or "").upper() == "G1":
        reasons.append("G1 never-auto")
    if holds.get("blocked"):
        reasons.extend(holds.get("reasons") or [])
    if dirty_now and catalog_id not in {None, "ATTEST"}:
        reasons.append("dirty-unrelated — no auto MOVE/children")
    if nxt == FIRE_NEXT and not pane:
        reasons.append("pane not live")
    if nxt == FIRE_NEXT and ident_ok and looked_up and catalog_id in CATALOG_FIRE:
        if catalog_id != "G1" and (lane or "").upper() != "G1":
            if not holds.get("blocked") and not (dirty_now and catalog_id != "ATTEST") and pane:
                fire = True
                reasons = ["ok"]
    proofs = gap.get("proofs") if isinstance(gap.get("proofs"), dict) else {}
    delivery_p = proofs.get("delivery") if isinstance(proofs.get("delivery"), dict) else {}
    if delivery_p.get("spool") and not delivery_p.get("failed"):
        fire = False
        reasons = [r for r in reasons if r != "ok"]
        reasons.append("spool ≠ CLI — no auto-fire")
    if delivery_p.get("cli_confirmed") and not delivery_p.get("failed"):
        fire = False
        reasons = [r for r in reasons if r != "ok"]
        reasons.append("typed ≠ fire — wait ExecutionReceipt")
    addressed = ident.get("addressed") if isinstance(ident.get("addressed"), dict) else {}
    if addressed.get("n_fresh") and not delivery_p.get("failed"):
        if nxt != FIRE_NEXT:
            fire = False
            reasons.append("addressed ≠ fire")
        elif nxt == FIRE_NEXT and not delivery_p.get("failed"):
            fire = False
            reasons = [r for r in reasons if r != "ok"]
            reasons.append("addressed ≠ CLI — no auto-fire")

    return {
        "ok": fire,
        "fire": fire,
        "follow": follow and not fire,
        "next": nxt,
        "identity": ident,
        "card": catalog_id,
        "lane": lane,
        "sector": sector,
        "dirty": dirty_now,
        "resend": bool(resend),
        "holds": holds,
        "pane_live": pane,
        "reasons": reasons,
        "note": "auto-fire only lane_send. triad_status/lane_receipt/lane_join are looks. G1 never.",
    }


def may_auto_fire(gap: dict[str, Any] | None, *, dirty: bool | None = None) -> bool:
    return bool(evaluate(gap, dirty=dirty).get("ok"))
