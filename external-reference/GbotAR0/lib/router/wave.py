"""Owner-wave fan-out: loop route send + write WAVE_<id>.json rollup (WP2)."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME
from .delivery import mark_delivery_unrecorded
from .send import send_raw

WAVE_CURRENT = HOME / "state/wave/CURRENT.json"
CHASE_DIR = HOME / "state/chase"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _load_open_wave() -> dict[str, Any] | None:
    if not WAVE_CURRENT.is_file():
        return None
    try:
        data = json.loads(WAVE_CURRENT.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    if str(data.get("status") or "").upper() != "OPEN":
        return None
    return data


def wave_inject(
    text: str,
    *,
    lanes: list[str] | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Single fan-out: route send each OPEN-wave lane; write rollup."""
    wave = _load_open_wave()
    if not wave:
        return {"ok": False, "error": "no OPEN Owner-wave at state/wave/CURRENT.json"}
    wave_id = str(wave.get("id") or "WAVE")
    assigns = wave.get("assignments") if isinstance(wave.get("assignments"), list) else []
    targets: list[str] = []
    if lanes:
        targets = [str(x) for x in lanes]
    else:
        for a in assigns:
            if isinstance(a, dict) and a.get("lane"):
                targets.append(str(a["lane"]))
    if not targets:
        return {"ok": False, "error": "no lanes on OPEN wave", "wave_id": wave_id}

    results: list[dict[str, Any]] = []
    for lane in targets:
        if dry_run:
            results.append(
                {
                    "lane": lane,
                    "ok": None,
                    "dry_run": True,
                    "would_call": f"gbotar0 route send {lane} …",
                }
            )
            continue
        out = send_raw(lane, text, record=True)
        delivery = out.get("last_send") if isinstance(out.get("last_send"), dict) else out
        results.append(
            {
                "lane": lane,
                "ok": bool(out.get("ok")),
                "message_id": delivery.get("message_id") or out.get("message_id"),
                "inject_sha": delivery.get("inject_sha") or out.get("inject_sha"),
                "delivery_path": delivery.get("delivery_path") or out.get("delivery_path"),
                "delivered_at": delivery.get("at") or out.get("at"),
                "pane": (out.get("resolved") or {}).get("pane") if isinstance(out, dict) else None,
                "error": out.get("error"),
            }
        )

    CHASE_DIR.mkdir(parents=True, exist_ok=True)
    rollup = {
        "schema": "gbotar0.wave_inject/1.0",
        "wave_id": wave_id,
        "at": _now_iso(),
        "n": len(results),
        "ok_n": sum(1 for r in results if r.get("ok") is True),
        "dry_run": dry_run,
        "text_sha_prefix": None,
        "lanes": results,
        "law": "wave inject = loop route send — never bare dev send",
        "path": str(CHASE_DIR / f"WAVE_{wave_id}.json"),
    }
    path = CHASE_DIR / f"WAVE_{wave_id}.json"
    path.write_text(json.dumps(rollup, indent=2) + "\n", encoding="utf-8")
    rollup["path"] = str(path)
    rollup["ok"] = (not dry_run) and all(r.get("ok") for r in results)
    return rollup


def backfill_unrecorded(*, only_missing: bool = True) -> dict[str, Any]:
    """One-shot: mint DELIVERY_UNRECORDED for OPEN lanes lacking by_target."""
    wave = _load_open_wave()
    if not wave:
        return {"ok": False, "error": "no OPEN wave"}
    wave_id = str(wave.get("id") or "WAVE")
    by_target = HOME / "state/router/receipts/by_target"
    minted: list[dict[str, Any]] = []
    skipped: list[str] = []
    for a in wave.get("assignments") or []:
        if not isinstance(a, dict):
            continue
        lane = str(a.get("lane") or "")
        if not lane:
            continue
        # Check common keys
        keys = [lane, lane.upper()]
        if lane.upper().startswith("M-"):
            keys.append(lane.upper()[2:])
        exists = False
        if by_target.is_dir():
            for k in keys:
                safe = "".join(c if c.isalnum() or c in "._-" else "_" for c in k)
                if (by_target / f"{safe}.latest.json").is_file():
                    exists = True
                    break
        if exists and only_missing:
            skipped.append(lane)
            continue
        minted.append(
            mark_delivery_unrecorded(
                to_lane=lane,
                wave_id=wave_id,
                note=f"Backfill UNRECORDED for OPEN wave {wave_id} lane {lane}",
            )
        )
    return {
        "ok": True,
        "wave_id": wave_id,
        "minted_n": len(minted),
        "skipped": skipped,
        "minted": minted,
    }


__all__ = ["wave_inject", "backfill_unrecorded", "WAVE_CURRENT", "CHASE_DIR"]
