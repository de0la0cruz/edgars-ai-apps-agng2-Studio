"""Read-only instance/pane preflight. A rebound requires a separate correction."""
import json
import subprocess
from pathlib import Path

from router.panes import lane_for_pane, normalize_vocal, resolve_vocal
from router.registry import load_route_live

PRIMARY = Path.home() / "Library/Application Support/Agentastic.dev/instances/primary.json"


def primary_instance():
    try:
        data = json.loads(PRIMARY.read_text(encoding="utf-8"))
        pid = str(data.get("pid") or "")
        return pid if pid.isdigit() else None
    except (OSError, ValueError, TypeError, AttributeError):
        return None


def instance_ids(text):
    # dev 0.9.3 `instances` emits a table even with --json. Also accept its
    # registry row shape if a later CLI honors --json; never infer another PID.
    try:
        rows = json.loads(text)
    except ValueError:
        lines = text.strip().splitlines()
        if not lines or lines[0].split() != ["pid", "version", "bundle_path", "socket", "started_at"]:
            return set()
        return {line.split()[0] for line in lines[1:] if line.split() and line.split()[0].isdigit()}
    if isinstance(rows, dict):
        rows = rows.get("instances")
    if not isinstance(rows, list):
        return set()
    return {str(r["pid"]) for r in rows if isinstance(r, dict) and str(r.get("pid", "")).isdigit()}


def preflight(target, dev, *, primary_required=False):
    live = load_route_live() or {}
    inst = (primary_instance() if primary_required else str(live.get("instance") or "")) or ""
    fail = {"ok": False, "code": "E3_INSTANCE_REBOUND", "block_reason": "LIVE_INSTANCE_REQUIRED", "pane": None}
    if not dev or not inst.isdigit():
        return fail
    try:
        proc = subprocess.run([dev, "--json", "instances"], capture_output=True, text=True, timeout=12, check=False)
        if proc.returncode or inst not in instance_ids(proc.stdout):
            return fail
        lane = normalize_vocal(target) or lane_for_pane(target, live=live)
        if not lane:
            return {**fail, "block_reason": "UNBOUND_LANE_NO_RAW_PANE_BYPASS"}
        # Pin terminal discovery to the same executable and instance as send.
        proc = subprocess.run([dev, "--instance", inst, "--json", "terminals"], capture_output=True, text=True, timeout=12, check=False)
        if proc.returncode:
            return {**fail, "block_reason": "LIVE_TERMINALS_UNAVAILABLE"}
        from router.panes import _normalize_terminal_rows
        rows = _normalize_terminal_rows(json.loads(proc.stdout))
        found = resolve_vocal(lane, live={**live, "instance": inst}, terminals=rows)
        if not found.get("ok") or not found.get("live_verified"):
            return {**fail, "block_reason": found.get("block_reason")}
        if not normalize_vocal(target) and found["pane"] != target:
            return {**fail, "block_reason": "EXACT_PANE_MISMATCH"}
        if load_route_live() != live:
            return {**fail, "block_reason": "ROUTE_CHANGED_DURING_PREFLIGHT"}
        if primary_required and primary_instance() != inst:
            return {**fail, "block_reason": "PRIMARY_CHANGED_DURING_PREFLIGHT"}
        return {**found, "role": lane, "instance": inst, "dev": dev, "health": "LIVE_INVENTORY_MATCH"}
    except (OSError, ValueError, TypeError, subprocess.TimeoutExpired) as exc:
        return {**fail, "block_reason": type(exc).__name__}
