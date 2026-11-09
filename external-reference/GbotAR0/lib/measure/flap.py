"""Mini flap state machine — ListMachines ≠ CopyToBox-ready."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

STATES = (
    "UNKNOWN",
    "DISCONNECTED",
    "MACHINES_OK",
    "CU_FLAPPING",
    "COPY_FAIL",
    "COPY_OK",
    "CU_READY",
)

# CopyToBox receipt older than this → next hop may flap even if last_ok set.
COPY_FRESH_MINUTES = 120


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_when(value: Any) -> datetime | None:
    if value is None or value is True or value is False:
        return None
    s = str(value).strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            return datetime.fromisoformat(s.replace("Z", "+00:00"))
        return datetime.fromisoformat(s)
    except ValueError:
        return None



def next_act_for_flap(state: str) -> str | None:
    """Exact recovery when Mini-link is not CU_READY — pin the next physical act."""
    return {
        "DISCONNECTED": "Focus Grok Bot · restore Mini link / ListMachines",
        "MACHINES_OK": "Retry CopyToBox · confirm shard path on Mini",
        "CU_FLAPPING": "Retry CopyToBox · check box PULL_RECEIPT age vs export sha",
        "COPY_FAIL": "Fix export_missing members · re-run CopyToBox",
        "COPY_OK": "Bring triad panes live (M-A0/M-C0/M-G0) on this WT",
        "CU_READY": None,
        "UNKNOWN": "Probe Mini link + CopyToBox before inject",
    }.get(state)


def classify_flap(
    *,
    live_panes: list[str] | None,
    connected: bool | None,
    copy_to_box_last_ok: Any,
    last_export_sha: str | None,
    last_export_at: Any = None,
    export_missing: list | None = None,
    now: datetime | None = None,
    fresh_minutes: int = COPY_FRESH_MINUTES,
) -> dict[str, Any]:
    """Derive flap state from measured mini-link + panes.

    - DISCONNECTED: no live panes and connected is false/None
    - MACHINES_OK: live panes (ListMachines / route-live) but no usable copy yet
    - CU_FLAPPING: panes/connected ok, but copy unconfirmed or aged — classic flap
    - COPY_FAIL: export missing required members
    - COPY_OK: fresh confirmed copy_to_box_last_ok (not local export time)
    - CU_READY: fresh COPY_OK and live panes (hop usable this beat)
    """
    panes = list(live_panes or [])
    has_panes = bool(panes)
    copy_set = copy_to_box_last_ok not in (None, False, "", "false", "False")
    has_export = bool(last_export_sha)
    missing = list(export_missing or [])
    clock = now or datetime.now(timezone.utc)
    when = _parse_when(copy_to_box_last_ok)
    aged = False
    if when is not None:
        if when.tzinfo is None:
            when = None
        else:
            aged = clock - when > timedelta(minutes=fresh_minutes)
    copy_fresh = copy_set and when is not None and not aged and when <= clock

    reasons: list[str] = []
    if missing:
        state = "COPY_FAIL"
        reasons.append(f"export_missing={missing}")
    elif copy_fresh and has_panes:
        state = "CU_READY"
        reasons.append("fresh copy_ok + live_panes")
    elif copy_fresh:
        state = "COPY_OK"
        reasons.append("fresh copy_to_box_last_ok")
    elif has_panes and (has_export or copy_set):
        # Panes up + export/copy signal present but not fresh → classic flap
        state = "CU_FLAPPING"
        if aged:
            reasons.append(
                f"CopyToBox aged (>{fresh_minutes}m) — ListMachines may still be green"
            )
        elif copy_set:
            reasons.append("copy marked ok but timestamp unparseable/aged")
        else:
            reasons.append("ListMachines/route-live ok but CopyToBox unconfirmed")
    elif has_panes or connected is True:
        state = "MACHINES_OK"
        reasons.append("live_panes or connected; no confirmed CopyToBox")
    elif connected is False or (connected is None and not has_panes and not has_export):
        state = "DISCONNECTED"
        reasons.append("no live panes / connected=false")
    else:
        state = "UNKNOWN"
        reasons.append("insufficient probes")

    return {
        "schema": "gbotar0.mini_flap/1.0",
        "at": _iso(),
        "state": state,
        "reasons": reasons,
        "live_panes": panes,
        "connected": connected,
        "copy_to_box_last_ok": copy_to_box_last_ok,
        "last_export_sha": last_export_sha,
        "last_export_at": last_export_at,
        "copy_aged": aged,
        "fresh_minutes": fresh_minutes,
        "law": (
            "ListMachines green ≠ CopyToBox/Shell alive. "
            "Relay does not invent a second writer."
        ),
        "next_act": next_act_for_flap(state),
    }


def persist_flap(home: Path, flap: dict[str, Any]) -> Path:
    dest = home / "state/minilink"
    dest.mkdir(parents=True, exist_ok=True)
    path = dest / "FLAP.json"
    prev = None
    if path.is_file():
        try:
            prev = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            prev = None
    hist: list[dict[str, Any]] = []
    if isinstance(prev, dict):
        hist = list(prev.get("history") or [])
        if prev.get("state") and prev.get("state") != flap.get("state"):
            hist.insert(
                0,
                {
                    "from": prev.get("state"),
                    "to": flap.get("state"),
                    "at": flap.get("at"),
                },
            )
            hist = hist[:12]
    out = {**flap, "history": hist, "path": str(path)}
    path.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    return path


def render_flap_line(flap: dict[str, Any] | None) -> str:
    if not flap:
        return "Mini flap: UNKNOWN"
    reasons = "; ".join(flap.get("reasons") or []) or "—"
    return f"Mini flap: **{flap.get('state')}** — {reasons}"


def project_pulse(flap: dict[str, Any] | None) -> str:
    """Project the 7-state flap FSM to the 3-state host pulse.

    CU_READY stays. DISCONNECTED → OFFLINE. Everything else → FLAPPING.
    Does not replace the FSM. Agents read pulse; raw_state stays on the card.
    """
    state = (flap or {}).get("state") or "UNKNOWN"
    if state == "CU_READY":
        return "CU_READY"
    if state == "DISCONNECTED":
        return "OFFLINE"
    return "FLAPPING"


__all__ = [
    "STATES",
    "COPY_FRESH_MINUTES",
    "classify_flap",
    "next_act_for_flap",
    "persist_flap",
    "render_flap_line",
    "project_pulse",
]
