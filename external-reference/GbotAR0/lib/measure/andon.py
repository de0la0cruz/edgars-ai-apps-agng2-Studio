"""Andon: freeze auto MOVE on measure_lie / wrong-sector / ER_STALE.

triad_fire / ATTEST still allowed. INJECTED ≠ DONE.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ALLOWED_WHEN_FROZEN = {"triad-fire", "triad_fire", "mcp-pane-reload", "mcp_pane_reload", "attest", "look"}


def _load_json(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def measure_lie(home: Path) -> bool:
    """go/measure state vs ladder digest diverge."""
    latest = _load_json(home / "state/measure/LATEST.json")
    ladder = _load_json(home / "state/assets/S13B.json")
    rec = _load_json(home / "state/reconcile/S13B.LATEST.json")
    row = None
    for r in latest.get("rows") or []:
        if isinstance(r, dict) and r.get("id") == "S13B":
            row = r
            break
    if not row:
        return False
    state = str(row.get("state") or "")
    prefix = str(ladder.get("prefix") or rec.get("prefix") or "")
    if not prefix:
        return False
    if state.startswith("ARCHIVE_PRESENT") or "prep/verify" in (row.get("next_act") or ""):
        if prefix.startswith("BLOCKED_07") or prefix.startswith("HOST_06") or prefix.startswith("STAGED_"):
            return True
    digest = str(ladder.get("digest") or rec.get("digest") or "")
    row_digest = str(row.get("ladder_digest") or "")
    if digest and row_digest and digest != row_digest:
        return True
    if prefix and state and prefix != state and not state.startswith(prefix):
        # PARKED and other labels are not lies
        if state not in {"PARKED_NO_PROBE"} and "LIVE" not in state:
            if any(state.startswith(p) for p in ("ARCHIVE_PRESENT", "CERG_")):
                return True
    return False


def wrong_sector_escape(home: Path) -> bool:
    rec = home / "state/router/outbox"
    # A packaged wrong-sector that escaped the gate is recorded as escape in SLI.
    sli = _load_json(home / "state/sli/LATEST.json")
    return int(sli.get("wrong_sector_inject") or 0) > 0


def er_stale_open(home: Path, n: int = 1) -> bool:
    chase = _load_json(home / "state/measure/CHASE.json")
    if not chase:
        # summon slim may carry the count
        slim = _load_json(home / "state/summon/SUMMON.SLIM.json")
        n_stale = int((slim.get("chase") or {}).get("er_stale_n") or slim.get("er_stale_n") or 0)
        return n_stale >= n
    return int(chase.get("er_stale_n") or 0) >= n


def andon_status(home: Path) -> dict[str, Any]:
    codes: list[str] = []
    if measure_lie(home):
        codes.append("ANDON_MEASURE_LIE")
    if wrong_sector_escape(home):
        codes.append("ANDON_WRONG_SECTOR")
    if er_stale_open(home):
        codes.append("ANDON_ER_STALE")
    return {
        "ok": True,
        "schema": "gbotar0.andon/1.0",
        "frozen": bool(codes),
        "codes": codes,
        "allow": sorted(ALLOWED_WHEN_FROZEN),
        "note": "freeze auto MOVE · triad-fire / ATTEST still allowed",
    }


def freeze_auto_move(intent: str, home: Path | None = None) -> dict[str, Any] | None:
    """Return a block card if auto MOVE must freeze. None = no freeze."""
    raw = (intent or "").strip().lower().replace("_", "-")
    if raw in ALLOWED_WHEN_FROZEN or raw == "look":
        return None
    root = home or Path.home() / "Desktop" / "GbotAR0"
    st = andon_status(root)
    if not st.get("frozen"):
        return None
    code = (st.get("codes") or ["ANDON_MEASURE_LIE"])[0]
    return {
        "code": code,
        "reason": f"{code} — freeze auto MOVE",
        "do": "do not lane-send / inject; triad-fire / ATTEST ok",
        "codes": st.get("codes"),
    }


def andon_blocks(intent: str, home: Path | None = None) -> dict[str, Any] | None:
    return freeze_auto_move(intent, home)
