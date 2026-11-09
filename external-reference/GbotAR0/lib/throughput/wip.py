"""WIP + backpressure. addressed_fresh ≤ K. Capsules age out. Owed ER never buried."""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

K_ADDRESSED = 3
CAPSULE_AGE_S = 36 * 3600


def addressed_fresh(lane_scan: dict[str, Any], k: int = K_ADDRESSED) -> dict[str, Any]:
    n = int(lane_scan.get("n_fresh") or 0)
    return {
        "n": n,
        "k": k,
        "over": n > k,
        "note": "addressed_fresh per lane ≤ K",
    }


def owner_wait_parked(home: Path) -> bool:
    wait = home / "state/owner/waits/S13B-07.json"
    if not wait.is_file():
        return False
    try:
        data = json.loads(wait.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    return bool(data.get("parked"))


def er_gap_open(home: Path) -> bool:
    chase = home / "state/measure/CHASE.json"
    if not chase.is_file():
        return False
    try:
        data = json.loads(chase.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    return int(data.get("who_owes_n") or 0) > 0 or int(data.get("er_stale_n") or 0) > 0


def backpressure(home: Path) -> dict[str, Any]:
    """Stop new lane_send. pulse --repair may type leftover spool only."""
    parked = owner_wait_parked(home)
    gap = er_gap_open(home)
    stop_new = parked or gap
    return {
        "stop_new_lane_send": stop_new,
        "owner_wait_parked": parked,
        "er_gap": gap,
        "allow": "pulse --repair leftover spool only" if stop_new else "open",
    }


def age_out_capsules(root: Path, *, max_age_s: int = CAPSULE_AGE_S) -> int:
    """Age-out WF_CAPSULE ir-pointers. Never bury owed-ER."""
    if not root.is_dir():
        return 0
    now = time.time()
    n = 0
    for p in root.rglob("*.json"):
        name = p.name.upper()
        if "WF_CAPSULE" not in name and "IR_POINTER" not in name:
            continue
        if "WF_CAPSULE" not in name:
            continue
        try:
            age = now - p.stat().st_mtime
        except OSError:
            continue
        if age > max_age_s:
            try:
                p.unlink()
                n += 1
            except OSError:
                pass
    return n
