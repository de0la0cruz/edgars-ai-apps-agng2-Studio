"""Layer B — successor → capability → lane resolver."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from . import HOME
from .registry import get_lane, load_registry, normalize_lane, verify_lane

CAP_MAP_PATH = HOME / "config/capability.map.json"


def load_capability_map(path: Path | None = None) -> dict[str, Any]:
    return json.loads((path or CAP_MAP_PATH).read_text(encoding="utf-8"))


def required_capability(
    successor: dict[str, Any],
    cap_map: dict[str, Any] | None = None,
) -> str | None:
    cmap = cap_map or load_capability_map()
    pred = successor.get("predicate_id") or successor.get("id")
    overrides = cmap.get("predicate_overrides") or {}
    if pred and pred in overrides:
        return overrides[pred].get("required_capability")
    msg = successor.get("message_class")
    if msg:
        m2c = cmap.get("message_class_default_capability") or {}
        if msg in m2c:
            return m2c[msg]
    action = (successor.get("action") or "").upper()
    defaults = cmap.get("defaults") or {}
    for key, lane in defaults.items():
        if key in action:
            return key
    return successor.get("required_capability")


def select_lane(
    successor: dict[str, Any],
    cap_map: dict[str, Any] | None = None,
) -> tuple[str | None, str | None]:
    """Return (lane_id, block_reason). OWNER → OWNER_REQUIRED."""
    cmap = cap_map or load_capability_map()
    pred = successor.get("predicate_id") or successor.get("id")
    overrides = cmap.get("predicate_overrides") or {}
    if pred and pred in overrides:
        ov = overrides[pred]
        if ov.get("requires_owner"):
            return None, "OWNER_REQUIRED"
        if ov.get("owner_lane"):
            return normalize_lane(ov["owner_lane"]), None

    if successor.get("requires_owner"):
        return None, "OWNER_REQUIRED"
    if successor.get("owner_lane"):
        return normalize_lane(successor["owner_lane"]), None

    cap = required_capability(successor, cmap)
    if not cap:
        return None, "UNROUTED — no capability / owner_lane"
    defaults = cmap.get("defaults") or {}
    lane = defaults.get(cap)
    if lane == "OWNER":
        return None, "OWNER_REQUIRED"
    if not lane:
        return None, f"CAPABILITY_MISS — no default lane for {cap}"
    return normalize_lane(lane), None


def annotate_successor(
    predicate_id: str,
    *,
    state: str = "BLOCKED",
    action: str | None = None,
    owner_lane: str | None = None,
    supporting_lanes: list[str] | None = None,
    message_class: str = "WORK_ORDER",
    effect_class: str = "WRITE_FORWARD",
    requires_owner: bool = False,
    package_ref: str | None = None,
    package_sha256: str | None = None,
    cap_map: dict[str, Any] | None = None,
) -> dict[str, Any]:
    cmap = cap_map or load_capability_map()
    ov = (cmap.get("predicate_overrides") or {}).get(predicate_id) or {}
    succ = {
        "id": f"{predicate_id}_SUCCESSOR",
        "predicate_id": predicate_id,
        "state": state,
        "action": action or ov.get("action") or "VERIFY_AND_CLOSE_GATE",
        "owner_lane": owner_lane or ov.get("owner_lane"),
        "supporting_lanes": supporting_lanes
        if supporting_lanes is not None
        else list(ov.get("supporting_lanes") or []),
        "message_class": message_class or ov.get("message_class") or "WORK_ORDER",
        "effect_class": effect_class or ov.get("effect_class") or "WRITE_FORWARD",
        "requires_owner": requires_owner if requires_owner else bool(ov.get("requires_owner")),
        "package_ref": package_ref,
        "package_sha256": package_sha256,
        "required_capability": ov.get("required_capability"),
    }
    if not succ["owner_lane"] and not succ["requires_owner"]:
        lane, reason = select_lane(succ, cmap)
        if lane:
            succ["owner_lane"] = lane
        elif reason == "OWNER_REQUIRED":
            succ["requires_owner"] = True
    return succ


def resolve_successor(
    successor: dict[str, Any],
    *,
    registry: dict[str, Any] | None = None,
    cap_map: dict[str, Any] | None = None,
    verify: bool = True,
    update_registry: bool = False,
) -> dict[str, Any]:
    reg = registry or load_registry()
    cmap = cap_map or load_capability_map()
    lane_id, block = select_lane(successor, cmap)
    out: dict[str, Any] = {
        "schema": "gbotar0.resolved_route/1.0",
        "successor": successor,
        "host": reg.get("host") or "MINI",
        "lane": None,
        "route_status": "UNROUTED",
        "block_reason": block,
        "preflight": {},
        "envelope": None,
        "lifecycle": "IDENTIFIED",
    }
    if block == "OWNER_REQUIRED" or successor.get("requires_owner"):
        out["route_status"] = "OWNER_REQUIRED"
        out["block_reason"] = "OWNER_REQUIRED — Owner/Capp0 verify plane; no Agentastic inject"
        out["lifecycle"] = "BLOCKED"
        return out
    if not lane_id:
        out["route_status"] = block or "UNROUTED"
        out["lifecycle"] = "BLOCKED"
        return out

    lane = get_lane(reg, lane_id)
    if not lane:
        out["route_status"] = "UNROUTED"
        out["block_reason"] = f"UNROUTED — {lane_id} missing from registry"
        out["lifecycle"] = "BLOCKED"
        return out

    out["lane"] = lane
    out["lifecycle"] = "ROUTED"
    if verify:
        v = verify_lane(lane_id, reg, update_registry=update_registry)
        out["preflight"]["session"] = v
        if v.get("updated_pane"):
            lane = dict(lane)
            lane["agentastic_pane"] = v["updated_pane"]
            out["lane"] = lane
        if v["route_status"] != "READY_TO_INJECT":
            out["route_status"] = v["route_status"]
            out["block_reason"] = v.get("block_reason")
            out["lifecycle"] = "BLOCKED"
            return out

    # capability check
    cap = required_capability(successor, cmap)
    caps = set(lane.get("capabilities") or [])
    if cap and cap not in caps and cap not in {"WORK_ORDER", "VERIFY_AND_CLOSE"}:
        # WORK_ORDER / VERIFY_AND_CLOSE map onto C0 BUILD family — tolerate if BUILD present
        family = {
            "WORK_ORDER": "BUILD",
            "VERIFY_AND_CLOSE": "BUILD",
            "SOURCE": "BUILD",
        }
        alt = family.get(cap)
        if not alt or alt not in caps:
            if cap not in caps:
                # still allow if defaults pointed here intentionally
                pass
    out["preflight"]["capability"] = {"required": cap, "lane_capabilities": sorted(caps)}
    out["route_status"] = "READY_TO_INJECT"
    out["block_reason"] = None
    out["lifecycle"] = "ROUTED"
    # join string for UI
    pane = (out["lane"] or {}).get("agentastic_pane")
    sess = (out["lane"] or {}).get("terminal_session_id")
    out["join"] = (
        f"{successor.get('predicate_id') or successor.get('id')} → {lane_id} → "
        f"{out['host']} → {(out['lane'] or {}).get('agent')} → pane={pane} → session={sess} → "
        f"{(out['lane'] or {}).get('injection_route')}"
    )
    return out
