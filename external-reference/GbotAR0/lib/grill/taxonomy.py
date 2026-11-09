"""Classify an intended hop. Awareness only. Not a gate."""
from __future__ import annotations

from typing import Any

# path: critical-path | slack
# permanence: reversible | permanent | historically-marked
# historically-marked = leaves a receipt / log / LAST card. Can be replayed as history.
# permanent = changes live custody, panes, packets, or attestation state.
# reversible = LOOK or dry-run. No live custody change.

HOPS: dict[str, dict[str, str]] = {
    "measure": {"path": "slack", "permanence": "reversible", "note": "sample ≠ GREEN"},
    "measure_tree": {"path": "slack", "permanence": "reversible", "note": "LOOK last sample"},
    "summon": {"path": "slack", "permanence": "reversible", "note": "card only"},
    "play": {"path": "slack", "permanence": "reversible", "note": "jump ≠ act"},
    "next": {"path": "slack", "permanence": "reversible", "note": "jump ≠ act"},
    "jumps": {"path": "slack", "permanence": "reversible", "note": "jump ≠ act"},
    "inboxes": {"path": "slack", "permanence": "reversible", "note": "glance only"},
    "list_ready": {"path": "slack", "permanence": "reversible", "note": "ready ≠ CP"},
    "cp_status": {"path": "critical-path", "permanence": "reversible", "note": "one spine row"},
    "wf_cp": {"path": "critical-path", "permanence": "reversible", "note": "one spine row"},
    "wf_status": {"path": "critical-path", "permanence": "reversible", "note": "counts. ready ≠ CP"},
    "wf_drain": {"path": "critical-path", "permanence": "historically-marked", "note": "heartbeat. no --unpark"},
    "wf_approve": {"path": "critical-path", "permanence": "permanent", "note": "exact wo_id + gate. Owner yes already given"},
    "wf_inject": {"path": "critical-path", "permanence": "permanent", "note": "Owner/Mac. persist packet"},
    "wf_forward": {"path": "critical-path", "permanence": "permanent", "note": "Owner/Mac. predecessor done"},
    "wf_seed": {"path": "critical-path", "permanence": "permanent", "note": "Owner/Mac"},
    "lane_pulse": {"path": "critical-path", "permanence": "reversible", "note": "classify nine. look unless --repair"},
    "lane_pulse_repair": {"path": "critical-path", "permanence": "historically-marked", "note": "re-injects stalls; types leftover spool"},
    "lane_wave": {"path": "critical-path", "permanence": "permanent", "note": "nine coded TTYs. INJECTED ≠ DONE"},
    "lane_send": {"path": "critical-path", "permanence": "historically-marked", "note": "one land. receipt follows"},
    "lane_receipt": {"path": "critical-path", "permanence": "reversible", "note": "LOOK last land"},
    "lane_join": {"path": "critical-path", "permanence": "historically-marked", "note": "fan-in look. Owner marks child"},
    "triad_fire": {"path": "critical-path", "permanence": "permanent", "note": "rouse M-A0/M-C0/M-G0. Mini-only GREEN"},
    "triad_status": {"path": "critical-path", "permanence": "reversible", "note": "Mini look. ignore Air / bare roots"},
    "approve_gate": {"path": "critical-path", "permanence": "permanent", "note": "Owner yes/no. not a grill-me gate"},
    "receipt_gap": {"path": "critical-path", "permanence": "reversible", "note": "earliest missing proof"},
    "state_delta": {"path": "slack", "permanence": "reversible", "note": "checkpoint vs live"},
    "successor_preview": {"path": "critical-path", "permanence": "reversible", "note": "does not select a child"},
    "resume_check": {"path": "slack", "permanence": "reversible", "note": "close vs live"},
    "follow_through": {"path": "slack", "permanence": "reversible", "note": "inspect then continue or STOP"},
    "caffeinate": {"path": "slack", "permanence": "reversible", "note": "Owner/Mac keep awake"},
    "wake": {"path": "slack", "permanence": "historically-marked", "note": "Owner/Mac morning row"},
    "close_day": {"path": "critical-path", "permanence": "historically-marked", "note": "Owner/Mac handoff"},
    "git_porcelain": {"path": "slack", "permanence": "reversible", "note": "dirty packages wave. does not block triad-fire"},
    "orient": {"path": "slack", "permanence": "reversible", "note": "sequence. everyday look"},
    "gap": {"path": "slack", "permanence": "reversible", "note": "sequence. strongest look"},
    "slack": {"path": "slack", "permanence": "reversible", "note": "sequence. ready ≠ CP"},
    "repair": {"path": "critical-path", "permanence": "historically-marked", "note": "sequence. one handoff"},
    "dispatch": {"path": "critical-path", "permanence": "historically-marked", "note": "sequence. one send if --act"},
    "recover": {"path": "critical-path", "permanence": "historically-marked", "note": "sequence. join look"},
    "complete": {"path": "critical-path", "permanence": "historically-marked", "note": "sequence. join look"},
    "gate-check": {"path": "critical-path", "permanence": "reversible", "note": "sequence. Owner yes/no"},
    "attest": {"path": "critical-path", "permanence": "permanent", "note": "routine or sequence. Mini triad"},
    "morning": {"path": "critical-path", "permanence": "permanent", "note": "routine. triad then wave"},
    "steer": {"path": "critical-path", "permanence": "reversible", "note": "routine. pulse look"},
    "decide": {"path": "critical-path", "permanence": "reversible", "note": "routine. waits Owner. grill-me is not this gate"},
    "wave": {"path": "critical-path", "permanence": "permanent", "note": "routine. 9-lane fire"},
    "pulse": {"path": "critical-path", "permanence": "historically-marked", "note": "routine. stall re-inject"},
    "join": {"path": "critical-path", "permanence": "historically-marked", "note": "routine. Owner marks one"},
    "close": {"path": "critical-path", "permanence": "historically-marked", "note": "routine. then Owner close-day"},
}

ALIASES = {
    "wf cp": "wf_cp",
    "wf status": "wf_status",
    "wf drain": "wf_drain",
    "wf approve": "wf_approve",
    "lane-pulse": "lane_pulse",
    "lane-pulse --repair": "lane_pulse_repair",
    "lane-wave": "lane_wave",
    "lane-send": "lane_send",
    "lane-join": "lane_join",
    "lane-receipt": "lane_receipt",
    "triad-fire": "triad_fire",
    "triad-status": "triad_status",
    "close-day": "close_day",
    "git porcelain": "git_porcelain",
    "receipt-gap": "receipt_gap",
    "state-delta": "state_delta",
    "successor-preview": "successor_preview",
    "resume-check": "resume_check",
}


def canon(name: str) -> str:
    raw = (name or "").strip().lower()
    if raw in ALIASES:
        return ALIASES[raw]
    return raw.replace("-", "_").replace(" ", "_")


def classify_hop(name: str) -> dict[str, Any]:
    key = canon(name)
    spec = HOPS.get(key) or {
        "path": "slack",
        "permanence": "reversible",
        "note": "unlisted hop — treat as LOOK until proven",
    }
    return {
        "hop": key,
        "path": spec["path"],
        "permanence": spec["permanence"],
        "permanent": spec["permanence"] == "permanent",
        "note": spec["note"],
    }
