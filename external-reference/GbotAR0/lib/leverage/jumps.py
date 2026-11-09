"""Jump table: sector → live paths + next act. Jump is not act."""
from __future__ import annotations

import json
import os
from pathlib import Path

from leverage.mirror import HOME, load_leverage_bind, load_probes, load_worktree_bind

CRITICAL_DEFAULT = ["S13", "S03", "S02", "S12", "S12A", "S13B", "S14.2"]


def load_measure() -> dict | None:
    p = HOME / "state/measure/LATEST.json"
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))


def row_by_id(payload: dict | None, sid: str) -> dict | None:
    if not payload:
        return None
    for r in payload.get("rows") or []:
        if r.get("id") == sid:
            return r
    return None


def probe_by_id(sid: str) -> dict | None:
    for s in load_probes().get("sectors") or []:
        if s["id"] == sid:
            return s
    return None


def _abs(spec: dict, wbind: dict) -> str:
    rel = spec.get("rel") or ""
    kind = spec.get("in", "worktree")
    if kind == "absolute" or Path(rel).is_absolute():
        return rel
    if kind == "tower":
        return str(HOME / rel)
    if kind == "sealed":
        return str(Path(wbind["sealed_node_home"]) / rel)
    return str(Path(wbind["worktree"]) / rel)


def build_jump(sid: str, measure: dict | None = None, snap: dict | None = None) -> dict | None:
    measure = measure if measure is not None else load_measure()
    row = row_by_id(measure, sid)
    probe = probe_by_id(sid)
    if not probe and not row:
        return None
    wbind = load_worktree_bind()
    probe = probe or {}
    locs = []
    for fs in probe.get("files") or []:
        path = _abs(fs, wbind)
        locs.append(
            {
                "name": fs.get("name"),
                "in": fs.get("in"),
                "path": path,
                "present": Path(path).exists(),
                "dir": bool(fs.get("dir")),
            }
        )
    pkg = probe.get("package_relpath")
    pkg_abs = str(Path(wbind["worktree"]) / pkg) if pkg else None
    primary = None
    if pkg_abs and Path(pkg_abs).exists():
        primary = pkg_abs
    else:
        for loc in locs:
            if loc["present"]:
                primary = loc["path"]
                break
    drift = []
    if snap:
        for d in snap.get("binding_drift") or []:
            if d.get("id") == sid:
                drift.append(d)
    jump = {
        "schema": "gbotar0.jump/1.0",
        "id": sid,
        "name": (row or {}).get("name") or probe.get("name"),
        "map_b_folder": probe.get("map_b_folder"),
        "state": (row or {}).get("state") or "UNMEASURED",
        "next_act": (row or {}).get("next_act"),
        "next_act_owner": (row or probe).get("next_act_owner"),
        "holds": (row or {}).get("holds") or probe.get("holds") or [],
        "lane": (row or {}).get("lane_10map") or probe.get("lane_10map"),
        "package_relpath": pkg,
        "primary_path": primary,
        "locations": locs,
        "predicates": (row or {}).get("predicates") or [],
        "binding_drift": drift,
        "measure_digest": (measure or {}).get("digest"),
        "jumpIsNotAct": True,
        "graphify_hint": f"{sid} {(probe.get('name') or '')} {pkg or ''}".strip(),
    }
    return jump


def critical_jumps(measure: dict | None = None, snap: dict | None = None) -> list[dict]:
    lbind = load_leverage_bind()
    order = lbind.get("critical_jump_order") or CRITICAL_DEFAULT
    measure = measure if measure is not None else load_measure()
    out = []
    for sid in order:
        j = build_jump(sid, measure, snap)
        if j:
            out.append(j)
    return out


def first_move(jumps: list[dict] | None = None) -> dict | None:
    lbind = load_leverage_bind()
    parked = tuple(lbind.get("parked_ok_prefixes") or [])
    jumps = jumps if jumps is not None else critical_jumps()
    for j in jumps:
        st = j.get("state") or ""
        if any(st.startswith(p) for p in parked):
            continue
        # S12A held is parked via prefix; S13 NOT_LIVE is the spine
        return j
    return jumps[0] if jumps else None
