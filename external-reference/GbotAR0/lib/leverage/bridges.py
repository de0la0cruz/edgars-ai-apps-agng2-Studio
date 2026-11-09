"""MCP / graphify / triad bridges. Inventory and query — do not rebuild the graph."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from leverage.mirror import HOME, load_leverage_bind, load_worktree_bind, _stat_file

ET = ZoneInfo("America/Detroit")


def inventory() -> dict:
    wbind = load_worktree_bind()
    wt = Path(wbind["worktree"])
    mcp = wt / ".mcp.json"
    names = []
    if mcp.is_file():
        try:
            d = json.loads(mcp.read_text(encoding="utf-8"))
            names = sorted((d.get("mcpServers") or {}).keys())
        except Exception:
            names = []
    triad_cli = wt / "WORKFLOWS/aen-triad-mcp-workflow/src/cli.js"
    mcp_server = wt / "WORKFLOWS/aen-triad-mcp-workflow/src/mcp-server.js"
    graph = wt / "graphify-out/graph.json"
    gbin = shutil.which("graphify") or shutil.which(str(Path.home() / ".local/bin/graphify"))
    return {
        "schema": "gbotar0.bridges/1.0",
        "measured_at": datetime.now(ET).isoformat(timespec="seconds"),
        "mcp_json": _stat_file(mcp),
        "mcp_servers": names,
        "graphify": {
            "bin": gbin,
            "present": bool(gbin),
            "graph": _stat_file(graph),
            "rebuild_forbidden_here": True,
            "note": "Query only from the tower. Rebuild is Owner-admitted in the worktree.",
        },
        "triad": {
            "cli": _stat_file(triad_cli),
            "mcp_server": _stat_file(mcp_server),
            "command": "gbotar0 triad",
            "kind": "aen-child-triad",
        },
        "app_triad": {
            "bind": _stat_file(wt / "WORKFLOWS/app-triad-context-bridge/config/triad.bind.json"),
            "mcp_server": _stat_file(wt / "WORKFLOWS/app-triad-context-bridge/src/server.py"),
            "command": "gbotar0 windows",
            "role": "gbotar0",
            "route_to_agng": "READ_ONLY",
            "kind": "application-context-windows",
            "notCourierHop": True,
        },
        "capp0": {
            "role": "Owner-key / CU mover on Mini desktop — not an AEN seat",
            "ask": "gbotar0 capp0-ask",
            "windows": "capp0 windows",
        },
        "law": [
            "Bridge ≠ canon.",
            "Listing an MCP server does not start it.",
            "Graphify query is orientation; empty result ≠ ABSENT.",
        ],
    }


def graphify_query(question: str, budget: int = 4000) -> dict:
    wbind = load_worktree_bind()
    lbind = load_leverage_bind()
    wt = Path(wbind["worktree"])
    bin_name = lbind.get("graphify_bin") or "graphify"
    gbin = shutil.which(bin_name) or str(Path.home() / ".local/bin/graphify")
    cmd = [gbin, "query", question]
    try:
        out = subprocess.check_output(
            cmd,
            cwd=str(wt),
            text=True,
            stderr=subprocess.STDOUT,
            timeout=20,
        )
        err = None
        rc = 0
    except subprocess.CalledProcessError as e:
        out = e.output or ""
        err = str(e)
        rc = e.returncode
    except Exception as e:
        out = ""
        err = str(e)
        rc = 1
    rec = {
        "schema": "gbotar0.graphify.query/1.0",
        "question": question,
        "cwd": str(wt),
        "rc": rc,
        "error": err,
        "output": out[:12000],
        "truncated": len(out) > 12000,
        "measured_at": datetime.now(ET).isoformat(timespec="seconds"),
    }
    dest = HOME / "state/mirror"
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "GRAPHIFY_LAST.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    (dest / "GRAPHIFY_LAST.md").write_text(
        f"# Graphify last query\n\n`{question}`\n\n```\n{rec['output'][:8000]}\n```\n",
        encoding="utf-8",
    )
    return rec
