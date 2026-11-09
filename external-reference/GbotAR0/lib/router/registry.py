"""Layer A — Mini Lane Registry load + session verify against route-live."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME

REGISTRY_PATH = HOME / "lanes/MINI_REGISTRY.json"
ALIAS = {
    "M-G0": "G0", "MG0": "G0", "G0": "G0",
    "M-C0": "C0", "MC0": "C0", "C0": "C0",
    "M-A0": "A0", "MA0": "A0", "A0": "A0",
    "M-A1": "A1", "MA1": "A1", "A1": "A1",
    "M-A3": "A3", "MA3": "A3", "A3": "A3",
    "M-C1": "C1", "MC1": "C1", "C1": "C1",
    "M-C2": "C2", "MC2": "C2", "C2": "C2",
    "M-G1": "G1", "MG1": "G1", "G1": "G1",
    "M-G4": "G4", "MG4": "G4", "G4": "G4",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_registry(path: Path | None = None) -> dict[str, Any]:
    p = path or REGISTRY_PATH
    return json.loads(p.read_text(encoding="utf-8"))


def normalize_lane(lane: str | None) -> str | None:
    if not lane:
        return None
    key = str(lane).strip().upper()
    return ALIAS.get(key, key)


def get_lane(registry: dict[str, Any], lane_id: str) -> dict[str, Any] | None:
    lid = normalize_lane(lane_id)
    if not lid:
        return None
    lanes = registry.get("lanes") or {}
    if lid in lanes:
        return dict(lanes[lid])
    ext = registry.get("extended") or {}
    if lid in ext:
        return dict(ext[lid])
    return None


def load_route_live(registry: dict[str, Any] | None = None) -> dict[str, Any] | None:
    reg = registry or load_registry()
    live_path = Path(reg.get("authoritative_live") or "")
    if not live_path.is_file():
        return None
    try:
        return json.loads(live_path.read_text(encoding="utf-8"))
    except Exception:
        return None


def verify_lane(
    lane_id: str,
    registry: dict[str, Any] | None = None,
    *,
    update_registry: bool = False,
) -> dict[str, Any]:
    """Fresh exact identity check. Never auto-rebind or refresh stale claims."""
    reg = registry or load_registry()
    lid = normalize_lane(lane_id)
    lane = get_lane(reg, lid) if lid else None
    result: dict[str, Any] = {
        "lane_id": lid,
        "expected": lane,
        "route_status": "UNROUTED",
        "alive": False,
        "identity_match": False,
        "live": None,
        "updated_pane": None,
        "verified_at": _now_iso(),
    }
    if not lane:
        result["block_reason"] = "UNROUTED — lane not in Mini registry"
        return result

    from .panes import resolve_vocal

    current = resolve_vocal(lid, registry=reg, probe=True)
    exact = bool(current.get("ok") and current.get("live_verified"))
    result.update(alive=exact, identity_match=exact, live=current,
                  route_status="READY_TO_INJECT" if exact else "ROUTE_STALE",
                  block_reason=current.get("block_reason"), registry_updated=False)
    if update_registry:
        result["note"] = "Verification does not change identity bindings; use an explicitly authorized rebind."
    return result
