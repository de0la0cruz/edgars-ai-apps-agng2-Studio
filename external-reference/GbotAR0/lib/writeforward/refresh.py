"""Light write-forward fan-in: witness writes, then measure/mirror if admitted.

Not EOD capsule rollup. Not a LIVE stamp. Not Path-1 start.
"""
from __future__ import annotations

import fcntl
import json
import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
HERE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = HOME / "state/writeforward"

sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "measure"))
sys.path.insert(0, str(HERE.parent / "leverage"))

from admit import admit, host_snapshot, load_wf_bind  # noqa: E402
from delta import (  # noqa: E402
    append_ledger,
    diff_scans,
    load_leverage_bind,
    load_scan,
    load_worktree_bind,
    render_delta_md,
    scan_tree,
    write_scan,
)


def _iso() -> str:
    return datetime.now(ET).isoformat(timespec="seconds")


def poll_events(bind: dict | None = None) -> list[dict]:
    bind = bind or load_wf_bind()
    wt_bind = load_worktree_bind()
    lev = load_leverage_bind()
    classes = lev.get("folder_classes") or {}
    wt = Path(wt_bind["worktree"])
    if not wt.is_dir():
        return []
    prev = load_scan()
    cur = scan_tree(wt, bind, classes)
    if not prev:
        # M07: first inventory is a baseline, not a created-storm.
        write_scan(cur)
        return []
    events = diff_scans(prev, cur, bind, classes)
    write_scan(cur)
    return events


def _measure_running() -> int | None:
    p = STATE / "MEASURE.pid"
    if not p.exists():
        return None
    try:
        pid = int(p.read_text(encoding="utf-8").strip())
        os.kill(pid, 0)
        return pid
    except Exception:
        return None


def _spawn_measure() -> dict:
    """M06: never block the watch loop on a full measure + git inventory."""
    running = _measure_running()
    if running:
        return {"spawned": False, "reason": "measure already running", "pid": running}
    STATE.mkdir(parents=True, exist_ok=True)
    logf = (STATE / "MEASURE.log").open("a", encoding="utf-8")
    env = os.environ.copy()
    env["GBOTAR0_HOME"] = str(HOME)
    proc = subprocess.Popen(
        [sys.executable, str(HOME / "lib/measure/cli.py"), "measure", "--force"],
        stdout=logf,
        stderr=logf,
        stdin=subprocess.DEVNULL,
        env=env,
        start_new_session=True,
        cwd=str(HOME),
    )
    (STATE / "MEASURE.pid").write_text(str(proc.pid) + "\n", encoding="utf-8")
    return {"spawned": True, "reason": "queued", "pid": proc.pid}


def refresh(events: list[dict] | None = None, force: bool = False) -> dict:
    """Fan in current writes. force=True still honors M06 load/memory, skips cooldown."""
    bind = load_wf_bind()
    STATE.mkdir(parents=True, exist_ok=True)
    lock_f = (STATE / "LOCK").open("a+")
    try:
        try:
            fcntl.flock(lock_f.fileno(), fcntl.LOCK_EX)
        except OSError:
            pass
        if events is None:
            events = poll_events(bind)
        ledger = append_ledger(events, bind) if events else append_ledger([], bind)
        trigger = any(e.get("measure_trigger") for e in events)
        want_measure = bool(trigger or force)
        decision = admit(bind, kind="measure" if want_measure else "mirror")
        if force and "cooldown" in decision["reason"]:
            decision = admit(bind, kind="measure")
            if not decision["ok"] or "cooldown" in decision["reason"]:
                decision = {"ok": True, "reason": "forced", "host": host_snapshot()}
        if want_measure and not decision["ok"]:
            # M06 degrade: still try last-state mirror under a looser load cap.
            decision = admit(bind, kind="mirror")
            want_measure = False
        mode = "idle"
        spawn = None
        if decision["ok"] and (events or force):
            if want_measure:
                mode = "measure-queued"
                spawn = _spawn_measure()
            else:
                # Witness + delta is the fan-in. Full mirror/git stays with measure.
                mode = "witness"
        elif not decision["ok"]:
            mode = "deferred"

        latest = {
            "schema": "gbotar0.writeforward/1.0",
            "officialName": bind.get("officialName"),
            "writeForward": True,
            "decoupledFromS13Live": True,
            "notActivation": True,
            "notEodFanin": True,
            "refreshed_at": _iso(),
            "refreshed_at_epoch": time.time(),
            "mode": mode,
            "admitted": decision["ok"],
            "admit_reason": decision["reason"],
            "host": decision.get("host"),
            "events": events,
            "event_count": len(events),
            "measure_triggered": trigger,
            "measure_spawn": spawn,
            "worktree": load_worktree_bind().get("worktree"),
        }
        (STATE / "LATEST.json").write_text(json.dumps(latest, indent=2) + "\n", encoding="utf-8")
        (STATE / "DELTA.md").write_text(render_delta_md(latest, ledger), encoding="utf-8")
        return latest
    finally:
        try:
            fcntl.flock(lock_f.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass
        lock_f.close()
