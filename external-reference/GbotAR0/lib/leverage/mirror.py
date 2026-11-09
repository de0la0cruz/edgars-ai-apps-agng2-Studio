"""Last-state mirror of the bound worktree. Inventory only — never a file clone."""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))

FAMILY_HINTS = [
    ("agng-sector13b-", "S13B"),
    ("agng-sector13-g-rag", "S13"),
    ("agng-sector14-2-", "S14.2"),
    ("agng-sector14-local", "S14"),
    ("agng-sector12-5-", "S12.5"),
    ("agng-sector12-regex", "S12"),
    ("Sector 12 A", "S12A"),
    ("agng-sector11-", "S11"),
    ("agng-sector9-agent-peer", "S15A"),
    ("agng-sector10-computer-use", "S15B"),
    ("aen-triad-mcp-workflow", "S02"),
    ("aen-executable-truth", "S10"),
]


def _iso(dt: datetime | None = None) -> str:
    return (dt or datetime.now(ET)).isoformat(timespec="seconds")


def load_worktree_bind() -> dict:
    return json.loads((HOME / "config/worktree.bind.json").read_text(encoding="utf-8"))


def load_leverage_bind() -> dict:
    return json.loads((HOME / "config/leverage.bind.json").read_text(encoding="utf-8"))


def load_probes() -> dict:
    return json.loads((HOME / "config/probes/SECTORS_20.PROBES.json").read_text(encoding="utf-8"))


def _mtime(p: Path) -> str | None:
    try:
        return datetime.fromtimestamp(p.stat().st_mtime, ET).isoformat(timespec="seconds")
    except OSError:
        return None


def _count_children(p: Path, skip: set[str]) -> int | None:
    if not p.is_dir():
        return None
    try:
        return sum(1 for c in p.iterdir() if c.name not in skip and not c.name.startswith("._"))
    except OSError:
        return None


def _family(name: str) -> str | None:
    for prefix, sid in FAMILY_HINTS:
        if name.startswith(prefix) or name == prefix:
            return sid
    return None


def _git_last(wt: Path) -> dict:
    def run(args: list[str], timeout: float = 8.0) -> str:
        try:
            return subprocess.check_output(
                args, cwd=str(wt), text=True, stderr=subprocess.DEVNULL, timeout=timeout
            ).strip()
        except Exception:
            return ""

    head = run(["git", "log", "-1", "--format=%H"])
    when = run(["git", "log", "-1", "--format=%cI"])
    subj = run(["git", "log", "-1", "--format=%s"])
    branch = run(["git", "rev-parse", "--abbrev-ref", "HEAD"])
    # Untracked-off: 8k+ dirty trees otherwise pin the Mini (M06).
    dirty = run(["git", "status", "--porcelain", "--untracked-files=no"], timeout=12.0)
    dirty_n = len([ln for ln in dirty.splitlines() if ln.strip()]) if dirty else 0
    return {
        "head": head or None,
        "committed_at": when or None,
        "subject": subj or None,
        "branch": branch or None,
        "dirty_count": dirty_n,
        "note": "Dirty count only. Paths not listed (may include secrets).",
    }


def _mcp_names(wt: Path) -> list[str]:
    p = wt / ".mcp.json"
    if not p.is_file():
        return []
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return []
    servers = d.get("mcpServers") or d.get("servers") or {}
    return sorted(servers.keys())


def _stat_file(p: Path) -> dict:
    out = {"path": str(p), "present": p.exists()}
    if p.exists():
        st = p.stat()
        out["bytes"] = st.st_size
        out["mtime"] = _mtime(p)
    return out


def snapshot() -> dict:
    wbind = load_worktree_bind()
    lbind = load_leverage_bind()
    probes = load_probes()
    wt = Path(wbind["worktree"])
    skip = set(lbind.get("skip_names") or [])
    classes = lbind.get("folder_classes") or {}
    measured_at = _iso()

    top = []
    if wt.is_dir():
        for c in sorted(wt.iterdir(), key=lambda p: p.name.lower()):
            if c.name in skip or c.name.startswith("._") or c.name == ".DS_Store":
                continue
            top.append(
                {
                    "name": c.name,
                    "class": classes.get(c.name, "other"),
                    "dir": c.is_dir(),
                    "mtime": _mtime(c),
                    "children": _count_children(c, skip) if c.is_dir() else None,
                }
            )

    bound_by_id = {}
    for sec in probes.get("sectors") or []:
        rel = sec.get("package_relpath")
        if rel:
            bound_by_id[sec["id"]] = Path(rel).name

    workflows = []
    wf = wt / "WORKFLOWS"
    drift = []
    if wf.is_dir():
        for c in sorted(wf.iterdir(), key=lambda p: p.name.lower()):
            if not c.is_dir() or c.name.startswith("."):
                continue
            fam = _family(c.name)
            bound = bound_by_id.get(fam) if fam else None
            rec = {
                "name": c.name,
                "map_a": fam,
                "mtime": _mtime(c),
                "bound_by_probe": bool(bound and bound == c.name),
            }
            workflows.append(rec)

    def _ver(name: str) -> tuple[int, ...]:
        m = re.search(r"v(\d+(?:\.\d+)*)", name)
        if not m:
            return (0,)
        return tuple(int(x) for x in m.group(1).split("."))

    by_fam: dict[str, list[str]] = {}
    for rec in workflows:
        if rec["map_a"]:
            by_fam.setdefault(rec["map_a"], []).append(rec["name"])
    for sid, names in by_fam.items():
        bound = bound_by_id.get(sid)
        if bound and bound in names:
            newer = [n for n in names if n != bound and _ver(n) > _ver(bound)]
            older = [n for n in names if n != bound and n not in newer]
            if newer or older:
                drift.append(
                    {
                        "id": sid,
                        "probe_binds": bound,
                        "newer_than_bind": newer,
                        "older_lineage": older,
                        "also_on_disk": [n for n in names if n != bound],
                        "note": "Newer successor than probe bind is last-state, not a silent retarget.",
                    }
                )

    key_files = {
        "AGENTS.md": _stat_file(wt / "AGENTS.md"),
        "mcp_json": _stat_file(wt / ".mcp.json"),
        "graphify_graph": _stat_file(wt / "graphify-out" / "graph.json"),
        "worktree_pubkey": _stat_file(wt / "config" / "owner-start-authority.pub"),
        "worktree_permit": _stat_file(wt / "config" / "chain-start-permit.json"),
        "s12_active_binding": _stat_file(wt / ".sector12" / "registries" / "active-binding.json"),
        "s12a_machine_def": _stat_file(wt / ".sector12" / "machine" / "SECTOR12A_MACHINE_DEFINITION.v1.json"),
    }
    sealed = Path(wbind["sealed_node_home"])
    key_files["sealed_pubkey"] = _stat_file(sealed / "config" / "owner-start-authority.pub")
    key_files["sealed_permit"] = _stat_file(sealed / "config" / "chain-start-permit.json")

    payload = {
        "schema": "gbotar0.worktree.mirror/1.0",
        "kind": "last-state-inventory",
        "mirrorIsNotCanon": True,
        "notASecondWorktree": True,
        "measured_at": measured_at,
        "worktree": str(wt),
        "worktree_present": wt.is_dir(),
        "sealed_node_home": str(sealed),
        "sealed_present": sealed.is_dir(),
        "git": _git_last(wt) if wt.is_dir() else {},
        "mcp_servers": _mcp_names(wt),
        "top": top,
        "workflows": workflows,
        "workflow_count": len(workflows),
        "binding_drift": drift,
        "key_files": key_files,
        "classes_seen": sorted({t["class"] for t in top}),
    }
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
    payload["digest"] = digest
    return payload


def write_snapshot(payload: dict) -> Path:
    dest = HOME / "state/mirror"
    dest.mkdir(parents=True, exist_ok=True)
    latest = dest / "LATEST.json"
    latest.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    ts = datetime.fromisoformat(payload["measured_at"]).astimezone(ET).strftime("%Y%m%dT%H%MET")
    run = dest / "runs" / f"{ts}.json"
    run.parent.mkdir(parents=True, exist_ok=True)
    run.write_text(latest.read_text(encoding="utf-8"), encoding="utf-8")
    return latest


def load_snapshot() -> dict | None:
    p = HOME / "state/mirror/LATEST.json"
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))
