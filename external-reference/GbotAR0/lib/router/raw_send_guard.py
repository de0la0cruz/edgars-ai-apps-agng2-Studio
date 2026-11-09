"""Detect bare `dev send` that advanced a pane without DeliveryReceipt (WP1)."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from .delivery import delivery_receipt_path, load_latest_for_target

# Pane mtime newer than newest DeliveryReceipt by more than this ⇒ RAW_DEV_SEND_DETECTED
DEFAULT_LAG_S = 8.0


def _iso_to_epoch(iso: Optional[str]) -> Optional[float]:
    if not iso:
        return None
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def detect_raw_dev_sends(
    *,
    tower: Path,
    panes_root: Path,
    lanes: List[str],
    lag_s: float = DEFAULT_LAG_S,
    now: Optional[float] = None,
) -> Dict[str, Any]:
    """
    For each lane: if pane mtime is ahead of latest DeliveryReceipt.delivered_at
    by > lag_s (and no receipt at all while pane exists), flag RAW_DEV_SEND_DETECTED.
    """
    now = now if now is not None else datetime.now(timezone.utc).timestamp()
    hits: List[Dict[str, Any]] = []
    for lane in lanes:
        pane = panes_root / f"{lane}.inbox.md"
        if not pane.is_file():
            continue
        pane_mtime = pane.stat().st_mtime
        latest = load_latest_for_target(tower, lane)
        delivered_at = None
        if isinstance(latest, dict):
            delivered_at = latest.get("delivered_at") or latest.get("at")
        del_epoch = _iso_to_epoch(delivered_at)
        if del_epoch is None:
            # No recorded delivery ever — if pane touched recently, still flag
            age = now - pane_mtime
            if age <= 3600:  # only care about recent panes
                hits.append(
                    {
                        "lane": lane,
                        "alert": "RAW_DEV_SEND_DETECTED",
                        "reason": "pane_present_no_delivery_receipt",
                        "pane_mtime": datetime.fromtimestamp(pane_mtime, timezone.utc)
                        .isoformat()
                        .replace("+00:00", "Z"),
                        "delivery_at": None,
                        "lag_s": None,
                    }
                )
            continue
        lag = pane_mtime - del_epoch
        if lag > lag_s:
            hits.append(
                {
                    "lane": lane,
                    "alert": "RAW_DEV_SEND_DETECTED",
                    "reason": "pane_mtime_ahead_of_delivery_receipt",
                    "pane_mtime": datetime.fromtimestamp(pane_mtime, timezone.utc)
                    .isoformat()
                    .replace("+00:00", "Z"),
                    "delivery_at": delivered_at,
                    "lag_s": round(lag, 1),
                    "receipt_path": str(delivery_receipt_path(tower, str(latest.get("message_id") or ""))),
                }
            )
    return {
        "schema": "gbotar0.raw_dev_send_guard/1.0",
        "checked_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "lag_threshold_s": lag_s,
        "hit_count": len(hits),
        "hits": hits,
        "hard_rule": "never bare `dev send` — always `gbotar0 route send <M-A0|pane> \"…\"` (or route inject --commit)",
    }


def write_guard_snapshot(tower: Path, payload: Dict[str, Any]) -> Path:
    path = tower / "state" / "chase" / "RAW_DEV_SEND_GUARD.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return path
