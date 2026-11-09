"""Fail-closed telemetry admission for autonomous throughput effects.

A clear error budget is not authority. Missing, invalid or stale data denies
automatic effects; this module never authorizes attestation or a model launch.
"""
from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HOME = Path(__file__).resolve().parents[2]
SLI = HOME / "state/sli/LATEST.json"
ER_ABSENT_P95_FREEZE_S = 15 * 60
MAX_TELEMETRY_AGE_S = 15 * 60
METRICS = ("measure_lie_rate", "wrong_sector_inject", "er_absent_p95", "owner_override_rate")


def _valid_metric(value: Any) -> bool:
    try:
        return type(value) in (int, float) and math.isfinite(value) and value >= 0
    except (OverflowError, ValueError):
        return False


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_sli(home: Path | None = None) -> dict[str, Any]:
    p = (home or HOME) / "state/sli/LATEST.json"
    unknown = {"schema": "gbotar0.sli/1.0", **{key: None for key in METRICS},
               "at": None, "telemetryStatus": "UNKNOWN"}
    try:
        if p.is_symlink():
            return {**unknown, "reason": "SYMLINK_TELEMETRY"}
        with p.open("rb") as stream:
            raw = stream.read(65537)
        if len(raw) > 65536:
            return {**unknown, "reason": "OVERSIZED_TELEMETRY"}
        data = json.loads(raw)
    except (OSError, ValueError):
        return {**unknown, "reason": "ABSENT_OR_UNREADABLE_TELEMETRY"}
    return data if isinstance(data, dict) else {**unknown, "reason": "INVALID_TELEMETRY_OBJECT"}


def assess_sli(data: dict[str, Any], *, now: datetime | None = None) -> dict[str, Any]:
    """Read-only assessment. KNOWN_CLEAR means only this gate did not deny."""
    reasons = []
    status = "KNOWN_CLEAR"
    if not isinstance(data, dict) or data.get("schema") != "gbotar0.sli/1.0":
        return {"status": "UNKNOWN", "reasons": ["UNKNOWN_TELEMETRY_SCHEMA"]}
    if data.get("telemetryStatus") not in (None, "MEASURED", "KNOWN_CLEAR"):
        reasons.append("UNKNOWN_TELEMETRY_STATUS")
    for key in METRICS:
        value = data.get(key)
        if not _valid_metric(value):
            reasons.append("UNKNOWN_METRIC:" + key)
    try:
        stamp = datetime.fromisoformat(data["at"].replace("Z", "+00:00"))
        clock = now or datetime.now(timezone.utc)
        if stamp.tzinfo is None or clock.tzinfo is None:
            raise ValueError("TIMEZONE_REQUIRED")
        age = (clock - stamp).total_seconds()
        if age < 0:
            reasons.append("FUTURE_TELEMETRY")
        elif age > MAX_TELEMETRY_AGE_S:
            reasons.append("STALE_TELEMETRY")
            status = "STALE"
    except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
        reasons.append("UNKNOWN_TELEMETRY_TIME")
    if reasons:
        return {"status": status if status == "STALE" else "UNKNOWN", "reasons": reasons}
    for key in METRICS:
        threshold = ER_ABSENT_P95_FREEZE_S if key == "er_absent_p95" else 0
        if data[key] > threshold:
            reasons.append(key)
    return {"status": "BREACHED" if reasons else "KNOWN_CLEAR", "reasons": reasons}


def write_sli(home: Path, **fields: Any) -> dict[str, Any]:
    dest = home / "state/sli/LATEST.json"
    # Never give old measurements a fresh timestamp through a partial update.
    if set(fields) - set(METRICS) or set(fields) != set(METRICS):
        raise ValueError("COMPLETE_METRIC_SNAPSHOT_REQUIRED")
    cur = {"schema": "gbotar0.sli/1.0", **fields, "at": _now()}
    if assess_sli(cur)["status"] == "UNKNOWN":
        raise ValueError("INVALID_METRIC_SNAPSHOT")
    from tower.storage import atomic_json
    atomic_json(dest, cur)
    return cur


def freeze_move(home: Path | None = None) -> dict[str, Any] | None:
    """Deny unknown/error-budget breach. None never grants other authority."""
    assessed = assess_sli(load_sli(home))
    if not assessed["reasons"]:
        return None
    return {
        "frozen": True,
        "reason": "AUTONOMOUS_ADMISSION_DENIED:" + assessed["status"],
        "reasons": assessed["reasons"],
        "telemetryStatus": assessed["status"],
        "admission": "DENY",
        "authorityGranted": False,
        "do": "observe only; require a complete current metric snapshot and all independent authority gates",
        "note": "UNKNOWN != 0; no automatic attestation/model/service exception",
    }


def autonomous_block(home: Path | None = None) -> dict[str, Any] | None:
    """Shared fail-closed entry used immediately before automatic effects."""
    try:
        return freeze_move(home)
    except Exception as exc:
        # Gate failure can never turn into permission to send.
        return {"frozen": True, "admission": "DENY", "authorityGranted": False,
                "reason": "AUTONOMOUS_ADMISSION_CHECK_FAILED", "errorType": type(exc).__name__}
