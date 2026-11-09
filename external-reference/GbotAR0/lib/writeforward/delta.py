"""M01 witness + M07 ledger: what actually changed on the bound worktree."""
from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = HOME / "state/writeforward"


def load_wf_bind() -> dict:
    return json.loads((HOME / "config/writeforward.bind.json").read_text(encoding="utf-8"))


def load_leverage_bind() -> dict:
    p = HOME / "config/leverage.bind.json"
    if not p.exists():
        return {}
    return json.loads(p.read_text(encoding="utf-8"))


def load_worktree_bind() -> dict:
    return json.loads((HOME / "config/worktree.bind.json").read_text(encoding="utf-8"))


def _iso() -> str:
    return datetime.now(ET).isoformat(timespec="seconds")


def _norm_rel(rel: str) -> str:
    rel = rel.replace("\\", "/")
    while rel.startswith("./"):
        rel = rel[2:]
    return rel


def classify(rel: str, folder_classes: dict) -> str:
    rel = _norm_rel(rel)
    if rel in folder_classes:
        return folder_classes[rel]
    for key, cls in folder_classes.items():
        if rel == key or rel.startswith(str(key).rstrip("/") + "/"):
            return cls
    top = rel.split("/", 1)[0]
    if top in folder_classes:
        return folder_classes[top]
    return "other"


def is_measure_trigger(rel: str, prefixes: list[str]) -> bool:
    rel = _norm_rel(rel)
    for p in prefixes:
        if rel == p.rstrip("/") or rel.startswith(p):
            return True
    return False


def _should_skip(name: str, skip: set[str]) -> bool:
    if name in skip or name.startswith("._"):
        return True
    if name.endswith(".sha256"):
        return False
    return False


def scan_tree(wt: Path, bind: dict, folder_classes: dict) -> dict[str, float]:
    """Directory pulse + named root files. Recursion-firewalled. Not a file clone.

    Stores one mtime pulse per directory (max child mtime, count encoded as
    fractional so create/delete still flips). Individual file paths are not
    ledgered — M07 growth budget.
    """
    skip = set(bind.get("skip_names") or [])
    never = set(bind.get("never_watch_rel") or [])
    max_depth = int(bind.get("max_depth", 2))
    wf_depth = int(bind.get("workflows_depth", 1))
    named_files = {k for k, v in (folder_classes or {}).items() if not k.endswith("/") and "/" not in k}
    named_files.update({"AGENTS.md", ".mcp.json", "README.md"})
    out: dict[str, float] = {}

    def pulse(cur: Path) -> float:
        mx = 0.0
        n = 0
        try:
            for child in cur.iterdir():
                if _should_skip(child.name, skip):
                    continue
                try:
                    st = child.stat()
                except OSError:
                    continue
                mx = max(mx, st.st_mtime)
                n += 1
        except OSError:
            return 0.0
        return mx + (n % 1000) / 10000.0

    def walk(cur: Path, rel: str, depth: int, cap: int) -> None:
        if depth > cap:
            return
        try:
            kids = list(cur.iterdir())
        except OSError:
            return
        for child in kids:
            name = child.name
            if _should_skip(name, skip):
                continue
            child_rel = f"{rel}/{name}" if rel else name
            top = child_rel.split("/", 1)[0]
            if top in never:
                continue
            if child.is_file() and (depth == 0 or name in named_files):
                try:
                    out[child_rel] = child.stat().st_mtime
                except OSError:
                    pass
                continue
            if not child.is_dir():
                continue
            try:
                out[child_rel] = pulse(child)
            except OSError:
                continue
            next_cap = wf_depth if child_rel == "WORKFLOWS" or rel == "WORKFLOWS" else cap
            walk(child, child_rel, depth + 1, next_cap)

    if wt.is_dir():
        try:
            out["."] = pulse(wt)
        except OSError:
            pass
        walk(wt, "", 0, max_depth)
    return out


def load_scan() -> dict[str, float]:
    p = STATE / "SCAN.json"
    if not p.exists():
        return {}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        return {k: float(v) for k, v in (raw.get("mtimes") or {}).items()}
    except Exception:
        return {}


def write_scan(mtimes: dict[str, float]) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / "SCAN.json").write_text(
        json.dumps({"schema": "gbotar0.writeforward.scan/1.0", "count": len(mtimes), "mtimes": mtimes}, indent=2)
        + "\n",
        encoding="utf-8",
    )


def diff_scans(prev: dict[str, float], cur: dict[str, float], bind: dict, folder_classes: dict) -> list[dict]:
    prefixes = list(bind.get("measure_trigger_prefixes") or [])
    events = []
    for rel, mt in cur.items():
        old = prev.get(rel)
        if old is None:
            kind = "created"
        elif mt > old + 0.01:
            kind = "modified"
        else:
            continue
        events.append(
            {
                "rel": rel,
                "kind": kind,
                "class": classify(rel, folder_classes),
                "measure_trigger": is_measure_trigger(rel, prefixes),
                "mtime": mt,
                "at": _iso(),
            }
        )
    for rel in prev:
        if rel not in cur:
            events.append(
                {
                    "rel": rel,
                    "kind": "removed",
                    "class": classify(rel, folder_classes),
                    "measure_trigger": is_measure_trigger(rel, prefixes),
                    "mtime": prev[rel],
                    "at": _iso(),
                }
            )
    return events


def load_ledger() -> dict:
    p = STATE / "LEDGER.json"
    if not p.exists():
        return {"schema": "gbotar0.writeforward.ledger/1.0", "events": [], "compacted": {}}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {"schema": "gbotar0.writeforward.ledger/1.0", "events": [], "compacted": {}}


def append_ledger(events: list[dict], bind: dict | None = None) -> dict:
    """M07: cap events; compact overflow by class."""
    bind = bind or load_wf_bind()
    cap = int(bind.get("ledger_max_events", 200))
    led = load_ledger()
    ev = list(led.get("events") or []) + events
    compacted = dict(led.get("compacted") or {})
    overflow = ev[:-cap] if len(ev) > cap else []
    for e in overflow:
        cls = e.get("class") or "other"
        compacted[cls] = int(compacted.get(cls, 0)) + 1
    led["events"] = ev[-cap:]
    led["compacted"] = compacted
    led["updated_at"] = _iso()
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / "LEDGER.json").write_text(json.dumps(led, indent=2) + "\n", encoding="utf-8")
    return led


def render_delta_md(latest: dict, ledger: dict) -> str:
    ev = latest.get("events") or []
    lines = [
        "# Write-forward delta",
        "",
        f"- Refreshed: {latest.get('refreshed_at')}",
        f"- Mode: `{latest.get('mode')}`",
        f"- Admitted: **{latest.get('admitted')}** ({latest.get('admit_reason')})",
        f"- Events this tick: **{len(ev)}**",
        f"- Measure trigger: **{latest.get('measure_triggered')}**",
        f"- Ledger kept: {len((ledger.get('events') or []))}",
        "",
        "WRITE_FORWARD fans in worktree writes. This is not EOD fan-in and not a LIVE stamp.",
        "",
        "## This tick",
    ]
    if not ev:
        lines.append("- (none)")
    else:
        for e in ev[:40]:
            flag = " · measure" if e.get("measure_trigger") else ""
            lines.append(f"- `{e.get('kind')}` `{e.get('rel')}` ({e.get('class')}){flag}")
        if len(ev) > 40:
            lines.append(f"- … {len(ev) - 40} more")
    compact = ledger.get("compacted") or {}
    if compact:
        lines += ["", "## Compacted (M07 overflow)", ""]
        for k, n in sorted(compact.items()):
            lines.append(f"- {k}: {n}")
    lines.append("")
    return "\n".join(lines)
