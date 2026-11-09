"""Resolve Agentastic TTY panes for the nine vocal lanes.

Recorded identities must be present in a fresh terminal inventory before use.
Cached lookup is a hint, never live proof. This module never rebinds roots.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME
from .registry import get_lane, load_registry, load_route_live, normalize_lane

VOCAL = ("A0", "C0", "G0", "A1", "A3", "C1", "C2", "G1", "G4")
CACHE = HOME / "state/router/LANE_PANES.json"

ALIASES = {
    "A0": "A0", "M-A0": "A0", "MA0": "A0",
    "C0": "C0", "M-C0": "C0", "MC0": "C0",
    "G0": "G0", "M-G0": "G0", "MG0": "G0",
    "A1": "A1", "M-A1": "A1", "MA1": "A1",
    "A3": "A3", "M-A3": "A3", "MA3": "A3",
    "C1": "C1", "M-C1": "C1", "MC1": "C1",
    "C2": "C2", "M-C2": "C2", "MC2": "C2",
    "G1": "G1", "M-G1": "G1", "MG1": "G1",
    "G4": "G4", "M-G4": "G4", "MG4": "G4",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def normalize_vocal(target: str | None) -> str | None:
    if not target:
        return None
    key = str(target).strip().upper()
    if key in ALIASES:
        return ALIASES[key]
    lid = normalize_lane(key)
    return lid if lid in VOCAL else None


def _load_cache() -> dict[str, Any]:
    if not CACHE.is_file():
        return {}
    try:
        data = json.loads(CACHE.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def _save_cache(rows: dict[str, Any]) -> None:
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    payload = {"schema": "gbotar0.lane_panes/1.0", "at": _now_iso(), "lanes": rows}
    CACHE.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def _instance(live: dict[str, Any] | None) -> str:
    if not live:
        return ""
    return str(live.get("instance") or "")


def probe_terminals(live: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Best-effort `dev terminals` JSON. Empty if Agentastic is down."""
    dev = shutil.which("dev")
    if not dev:
        return []
    inst = _instance(live)
    argv_sets = []
    if inst:
        argv_sets.append([dev, "--instance", inst, "--json", "terminals"])
        argv_sets.append([dev, "--instance", inst, "terminals", "--json"])
    else:
        argv_sets.append([dev, "--json", "terminals"])
        argv_sets.append([dev, "terminals", "--json"])
    for argv in argv_sets:
        try:
            proc = subprocess.run(argv, capture_output=True, text=True, timeout=12, check=False)
        except Exception:
            continue
        if proc.returncode != 0 or not (proc.stdout or "").strip():
            continue
        try:
            data = json.loads(proc.stdout)
        except json.JSONDecodeError:
            continue
        rows = _normalize_terminal_rows(data)
        if rows:
            return rows
    return []


def _normalize_terminal_rows(data: Any) -> list[dict[str, Any]]:
    if isinstance(data, dict):
        for key in ("terminals", "data", "items", "rows"):
            if isinstance(data.get(key), list):
                data = data[key]
                break
        else:
            data = [data]
    if not isinstance(data, list):
        return []
    out: list[dict[str, Any]] = []
    for row in data:
        if not isinstance(row, dict):
            continue
        tid = (
            row.get("terminal_id")
            or row.get("terminalId")
            or row.get("id")
            or row.get("pane")
        )
        title = str(
            row.get("title")
            or row.get("session_name")
            or row.get("sessionName")
            or row.get("name")
            or row.get("title_from_terminals")
            or ""
        )
        if tid:
            out.append({"terminal_id": str(tid), "title": title, "raw": row})
    return out


def _match_title(title: str, lane: str) -> bool:
    t = title.strip().rstrip("'’′").strip().upper()
    want = {lane, f"M-{lane}", f"M{lane}"}
    return t in want or t.endswith(f"-{lane}") or t.endswith(f" {lane}")


def resolve_vocal(
    target: str,
    *,
    probe: bool = True,
    terminals: list[dict[str, Any]] | None = None,
    registry: dict[str, Any] | None = None,
    live: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Resolve a vocal lane → pane UUID + session. Does not invent a send."""
    lid = normalize_vocal(target)
    out: dict[str, Any] = {
        "ok": False,
        "lane": lid,
        "mini": f"M-{lid}" if lid else None,
        "pane": None,
        "session": None,
        "source": None,
        "block_reason": None,
    }
    if not lid:
        out["block_reason"] = f"UNROUTED — {target!r} is not a vocal lane"
        return out

    def _finish(rec: dict[str, Any]) -> dict[str, Any]:
        from .mini_green import as_terminal_pane

        keyed = as_terminal_pane(rec.get("pane"))
        if keyed:
            rec["pane"] = keyed
            return rec
        if rec.get("ok"):
            rec["ok"] = False
            rec["block_reason"] = "PANE_UNKNOWN — pane_key fail closed (terminal UUID required)"
        rec["pane"] = None
        return rec

    reg = registry or load_registry()
    live = live if live is not None else load_route_live(reg)
    if not isinstance(reg, dict) or not isinstance(live, dict):
        out["block_reason"] = "ROUTE_STATE_MALFORMED"
        return out
    lane_row = get_lane(reg, lid) or {}
    session = lane_row.get("terminal_session_id") or lane_row.get("mini_alias") or f"M-{lid}"

    roles = (live or {}).get("roles") or {}
    role = roles.get(lid) if isinstance(roles, dict) else None
    pc = (live or {}).get("positiveControl") or {}
    if not isinstance(pc, dict) or (role is not None and not isinstance(role, dict)):
        out["block_reason"] = "ROUTE_STATE_MALFORMED"
        return out
    if not role and normalize_vocal(pc.get("role")) == lid:
        role = pc
    cache = _load_cache().get("lanes") or {}
    cached = (cache.get(lid) or {}) if isinstance(cache, dict) else {}
    if not isinstance(cached, dict):
        cached = {}
    expected = (role or {}).get("terminal_id") or lane_row.get("agentastic_pane") or cached.get("pane")
    out.update(session=(role or {}).get("session_name") or session,
               source="route-live" if role else "registry/cache", live_verified=False)
    if expected:
        out.update(pane=expected, ok=True)
        _finish(out)
        if not out["ok"]:
            return out
        out["ok"] = False
    rows = terminals if terminals is not None else (probe_terminals(live) if probe else None)
    if rows is None:
        out["block_reason"] = "LIVE_PROBE_REQUIRED — cached identity is not dispatch proof"
        return out
    matches = [r for r in rows if _match_title(str(r.get("title") or ""), lid)]
    if len(matches) > 1:
        out["block_reason"] = "AMBIGUOUS_LIVE_IDENTITY"
        return out
    if not matches:
        out["block_reason"] = "RECIPIENT_OFFLINE_OR_PROBE_UNAVAILABLE"
        return out
    row = matches[0]
    observed = str(row.get("terminal_id") or "")
    out["observed_pane"] = observed
    if expected and str(out["pane"]).upper() != observed.upper():
        out["block_reason"] = "ROUTE_IDENTITY_DRIFT — explicit rebind required; no automatic substitution"
        return out
    if lid in {"A0", "C0", "G0"} and not expected:
        out["block_reason"] = "ROOT_BINDING_REQUIRED — title alone is not root authority"
        return out
    expected_ws = (role or {}).get("workspace_id") or (live or {}).get("workspace_id")
    actual_ws = (row.get("raw") or row).get("workspace_id")
    if expected_ws and str(expected_ws).upper() != str(actual_ws or "").upper():
        out["block_reason"] = "WORKSPACE_IDENTITY_MISMATCH"
        return out
    out.update(ok=True, pane=observed, live_verified=True, verified_at=_now_iso(),
               source="route-live+dev-terminals" if role else "dev-terminals", block_reason=None)
    return _finish(out)


def lane_for_pane(pane: str | None, *, live: dict[str, Any] | None = None) -> str | None:
    """Reverse-lookup a pane UUID → vocal lane. Cache, then route-live. Never invent X."""
    want = str(pane or "").strip()
    if not want:
        return None
    cache = _load_cache().get("lanes") if isinstance(_load_cache().get("lanes"), dict) else {}
    for lid, row in (cache or {}).items():
        if isinstance(row, dict) and str(row.get("pane") or "") == want:
            return normalize_vocal(str(lid)) or str(lid)
    live = live if live is not None else load_route_live()
    roles = (live or {}).get("roles") if isinstance((live or {}).get("roles"), dict) else {}
    for lid, role in (roles or {}).items():
        if isinstance(role, dict) and str(role.get("terminal_id") or "") == want:
            return normalize_vocal(str(lid)) or str(lid)
    return None


def remember(lane: str, pane: str, session: str | None = None) -> None:
    from .mini_green import as_terminal_pane

    lid = normalize_vocal(lane)
    pane = as_terminal_pane(pane) or ""
    if not lid or not pane:
        return
    cache = _load_cache()
    rows = cache.get("lanes") if isinstance(cache.get("lanes"), dict) else {}
    rows[lid] = {"pane": pane, "session": session or f"M-{lid}", "at": _now_iso()}
    _save_cache(rows)


def resolve_all(*, probe: bool = True) -> dict[str, Any]:
    live = load_route_live()
    terminals = probe_terminals(live) if probe else None
    rows = {lid: resolve_vocal(lid, probe=False, terminals=terminals, live=live) for lid in VOCAL}
    remembered = {lid: r for lid, r in rows.items() if r.get("ok") and r.get("pane")}
    if remembered:
        _save_cache(
            {
                lid: {"pane": r["pane"], "session": r.get("session"), "source": r.get("source")}
                for lid, r in remembered.items()
            }
        )
    return {
        "ok": all(r.get("ok") for r in rows.values()),
        "n": len(rows),
        "ready_n": sum(1 for r in rows.values() if r.get("ok")),
        "lanes": rows,
    }


__all__ = [
    "ALIASES",
    "CACHE",
    "VOCAL",
    "lane_for_pane",
    "normalize_vocal",
    "probe_terminals",
    "remember",
    "resolve_all",
    "resolve_vocal",
]
