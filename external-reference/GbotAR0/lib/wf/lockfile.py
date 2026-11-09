"""Process lock (one kernel) and per-WO .wf/LOCK."""
from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

from db import LOCK_PATH, iso


def acquire_kernel_lock() -> bool:
    LOCK_PATH.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(LOCK_PATH), os.O_CREAT | os.O_RDWR)
    try:
        import fcntl

        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        os.close(fd)
        return False
    acquire_kernel_lock._fd = fd  # type: ignore[attr-defined]
    return True


def release_kernel_lock() -> None:
    fd = getattr(acquire_kernel_lock, "_fd", None)
    if fd is None:
        return
    try:
        import fcntl

        fcntl.flock(fd, fcntl.LOCK_UN)
    finally:
        os.close(fd)
        acquire_kernel_lock._fd = None  # type: ignore[attr-defined]


def write_wo_lock(wf_dir: Path, *, owner: str, token: str, exp: str, wo_id: str) -> None:
    payload = {"owner": owner, "token": token, "exp": exp, "wo_id": wo_id, "at": iso()}
    path = wf_dir / "LOCK"
    tmp = wf_dir / "LOCK.tmp"
    tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def read_wo_lock(wf_dir: Path) -> dict | None:
    path = wf_dir / "LOCK"
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def lock_live(lock: dict[str, Any] | None) -> bool:
    if not lock:
        return False
    exp = lock.get("exp")
    if exp is None:
        return True
    if isinstance(exp, (int, float)):
        return float(exp) > time.time()
    return str(exp) > iso()


def classify_lock(lock: dict[str, Any] | None, *, owner: str, token: str | None) -> str:
    """missing|expired|same → steal ok. split → refuse. self_stale → abort."""
    if lock is None:
        return "missing"
    if not lock_live(lock):
        return "expired"
    if lock.get("owner") == owner and (token is None or lock.get("token") == token):
        return "same"
    if lock.get("owner") == owner and token and lock.get("token") != token:
        return "self_stale"
    return "split"
