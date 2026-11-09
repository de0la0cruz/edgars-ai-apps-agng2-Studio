"""Agentastic unpark. Pointer only — never the work-order body."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

DEV = os.environ.get("AGENTASTIC_DEV", shutil.which("dev") or "/Users/edgardelacruz/.local/bin/dev")
POINTER = "Execute .wf/WORK_ORDER.md. The capsule file is the signal. Do not invent GREEN."


def agentastic_up() -> bool:
    if not DEV or not Path(DEV).exists():
        return False
    try:
        r = subprocess.run(
            [DEV, "--json", "instances"],
            capture_output=True,
            text=True,
            timeout=8,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return r.returncode == 0 and bool((r.stdout or "").strip())


def worktree_busy_foreign(worktree: Path, our_session: str | None) -> bool:
    if not agentastic_up():
        return False
    try:
        r = subprocess.run(
            [DEV, "--json", "status", str(worktree)],
            capture_output=True,
            text=True,
            timeout=8,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    if r.returncode != 0:
        return False
    try:
        data = json.loads(r.stdout)
    except json.JSONDecodeError:
        return False
    waiting = bool(data.get("waiting_for_input"))
    # Active sidebar without our session → treat as foreign mid-thought.
    icon = data.get("agent_icon")
    if waiting and our_session:
        return True
    return bool(waiting and icon)


def dirty_unrelated(worktree: Path) -> bool:
    try:
        r = subprocess.run(
            ["git", "-C", str(worktree), "status", "--porcelain"],
            capture_output=True,
            text=True,
            timeout=8,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    if r.returncode != 0:
        return False
    dirty = []
    for line in r.stdout.splitlines():
        path = line[3:].strip()
        if path.startswith(".wf/") or path == ".wf":
            continue
        if path:
            dirty.append(path)
    return bool(dirty)


def preflight(worktree: Path, *, session_id: str | None) -> str | None:
    if not worktree.is_dir():
        return "no_worktree"
    if not agentastic_up():
        return "agentastic_down"
    if worktree_busy_foreign(worktree, session_id):
        return "lane_running" if not session_id else "session_alive"
    if dirty_unrelated(worktree):
        return "dirty_unrelated"
    wo = worktree / ".wf" / "WORK_ORDER.md"
    if not wo.is_file():
        return "incomplete_template"
    return None


def unpark(worktree: Path, *, session_id: str | None = None) -> tuple[str, str | None]:
    """dev agent task --worktree PATH — message is a pointer, never the body."""
    cmd = [DEV, "agent", "task", "--worktree", str(worktree), "--cwd", str(worktree)]
    if session_id:
        cmd += ["--session", session_id]
    cmd += ["--", POINTER]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return "retry_unpark", str(exc)
    if r.returncode != 0:
        return "retry_unpark", (r.stderr or r.stdout or "dev failed")[:400]
    return "delivered", session_id
