"""Mini GREEN seats vs AEN-legal roots.

AEN legal roots are C0/A0/G0. Mini seats stay labeled M-A0/M-C0/M-G0.
On an Agentastic root pane, mcp-server takes identity from AGENTASTIC_TERMINAL_ID
(not AEN_ROOT_ID=M-*). Shared Codex config must not set AEN_ROOT_ID=C0.
On the same pane the AEN root is ruling. Air never decides. Do not invent GREEN.
"""
from __future__ import annotations

import re
from typing import Any

TRIAD = ("A0", "C0", "G0")
MINI = {"A0": "M-A0", "C0": "M-C0", "G0": "M-G0"}
MINI_TO_LANE = {mid: lid for lid, mid in MINI.items()}
AEN_LEGAL = frozenset(TRIAD)
PANE_RE = re.compile(
    r"([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})"
)


def pane_key(row: dict[str, Any] | None) -> str | None:
    """Terminal pane UUID only.

    agentastic://{workspace|instance}/{terminal_id}/{ROOT} → second UUID.
    Fail closed if that form cannot yield a terminal UUID (do not return workspace).
    Bare pane / legacy agentastic/<pane>/ROOT → sole UUID.
    """
    if not isinstance(row, dict):
        return None
    subj = str(row.get("endpoint_subject") or row.get("pane") or row.get("terminal_id") or "")
    if not subj.strip():
        return None
    low = subj.lower()
    if "agentastic://" in low:
        uuids = PANE_RE.findall(subj)
        if len(uuids) < 2:
            return None
        return uuids[1].upper()
    m = PANE_RE.search(subj)
    return m.group(1).upper() if m else None


def as_terminal_pane(value: Any) -> str | None:
    """Coerce a pane field or URI to the terminal UUID. Fail closed otherwise."""
    if isinstance(value, dict):
        return pane_key(value)
    text = str(value or "").strip()
    if not text:
        return None
    return pane_key({"endpoint_subject": text, "pane": text, "terminal_id": text})


def same_pane(a: dict[str, Any] | None, b: dict[str, Any] | None) -> bool:
    """Known panes only. Unknown is not same. Unknown → not GREEN."""
    if not a or not b:
        return False
    pa, pb = pane_key(a), pane_key(b)
    if not pa or not pb:
        return False
    return pa == pb


def _row_current(row: dict[str, Any] | None) -> bool:
    return bool(row and row.get("current_at_audit_time"))


def parse_mini_roots(roots: list[Any]) -> dict[str, Any]:
    """Mini seats. AEN-legal C0/A0/G0 rule on the same pane. Air never decides."""
    by_id: dict[str, dict[str, Any]] = {}
    for r in roots:
        if not isinstance(r, dict):
            continue
        rid = str(r.get("root_id") or "").strip()
        if not rid:
            continue
        by_id[rid] = r
        by_id[rid.upper()] = r

    mini: dict[str, Any] = {}
    holdout: list[str] = []
    identity: list[str] = []
    for lid, mid in MINI.items():
        aen = by_id.get(lid) or by_id.get(lid.upper())
        label = by_id.get(mid) or by_id.get(mid.upper())
        shared = same_pane(aen, label)
        aen_cur = _row_current(aen)
        label_cur = _row_current(label)
        if shared:
            current = aen_cur or label_cur
            ruling = lid if aen else mid
            if aen_cur:
                src = aen
            elif label_cur:
                src = label
            else:
                src = aen or label
        else:
            current = label_cur
            ruling = mid
            src = label
            if aen_cur and not label_cur:
                identity.append(
                    f"holdout {mid} · AEN {lid} current on another pane — does not clear Mini GREEN"
                )
        warn = None
        if not current and shared:
            warn = (
                f"holdout {mid} · pane labeled {lid} · AEN_ROOT_ID={lid} is the attestor "
                f"(AEN refuses {mid})"
            )
            identity.append(warn)
        elif not current and (not pane_key(aen) or not pane_key(label)):
            identity.append(f"PROVENANCE_UNKNOWN {mid} · unknown pane ≠ same pane")
        mini[mid] = {
            "current": current,
            "ruling": ruling,
            "aen_root": lid,
            "mini_label": mid,
            "same_pane": shared,
            "aen_current": aen_cur,
            "label_current": label_cur,
            "status": (src or {}).get("status") or (label or {}).get("status") or (aen or {}).get("status"),
            "last_attested_at": (src or {}).get("last_attested_at"),
            "seq": (src or {}).get("last_seq") or (src or {}).get("seq"),
            "pane": pane_key(aen) or pane_key(label),
            "warn": warn,
        }
        if not current:
            holdout.append(mid)
    green = not holdout
    return {
        "green": green,
        "state": "GREEN" if green else "NOT_GREEN",
        "mini": mini,
        "holdout": holdout,
        "need_attest": [MINI_TO_LANE[mid] for mid in holdout if mid in MINI_TO_LANE],
        "identity": identity,
        "law": (
            "Mini seats M-A0/M-C0/M-G0. AEN-legal A0/C0/G0 rule on the same pane. "
            "Air never decides. AEN refuses AEN_ROOT_ID=M-*."
        ),
    }


def pane_bind_check(
    parsed: dict[str, Any],
    registry: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Registry pane vs attested pane. Diverge → fail closed. Not GREEN."""
    try:
        from .registry import get_lane, load_registry
    except Exception:
        from router.registry import get_lane, load_registry  # type: ignore

    try:
        reg = registry if registry is not None else load_registry()
    except Exception:
        reg = {}
    mini = parsed.get("mini") if isinstance(parsed.get("mini"), dict) else {}
    mismatches: list[dict[str, Any]] = []
    unknown: list[dict[str, Any]] = []
    for lid, mid in MINI.items():
        row = mini.get(mid) if isinstance(mini.get(mid), dict) else {}
        attested = str(row.get("pane") or "").upper() or None
        lane = get_lane(reg, lid) or {}
        registry_pane = str(lane.get("agentastic_pane") or lane.get("terminal_id") or "").upper() or None
        if not attested or not registry_pane:
            unknown.append(
                {
                    "seat": mid,
                    "lane": lid,
                    "attested_pane": attested,
                    "registry_pane": registry_pane,
                }
            )
            continue
        if attested != registry_pane:
            mismatches.append(
                {
                    "seat": mid,
                    "lane": lid,
                    "attested_pane": attested,
                    "registry_pane": registry_pane,
                }
            )
    if mismatches:
        code = "PANE_MISMATCH"
    elif unknown:
        code = "PROVENANCE_UNKNOWN"
    else:
        code = None
    return {
        "ok": code is None,
        "code": code,
        "mismatches": mismatches,
        "unknown": unknown,
    }


__all__ = [
    "MINI",
    "MINI_TO_LANE",
    "TRIAD",
    "as_terminal_pane",
    "pane_key",
    "parse_mini_roots",
    "pane_bind_check",
    "same_pane",
]
