"""Daemon: poll the bound worktree and fan in writes after debounce (M06)."""
from __future__ import annotations

import json
import os
import signal
import sys
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
HERE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = HOME / "state/writeforward"
PID_PATH = STATE / "WATCH.pid"
LOG_PATH = STATE / "WATCH.log"

sys.path.insert(0, str(HERE))

from admit import load_wf_bind  # noqa: E402
from refresh import poll_events, refresh  # noqa: E402


def _iso() -> str:
    return datetime.now(ET).isoformat(timespec="seconds")


def _trim_log(bind: dict) -> None:
    cap = int(bind.get("log_max_bytes", 262144))
    if not LOG_PATH.exists():
        return
    try:
        if LOG_PATH.stat().st_size <= cap:
            return
        data = LOG_PATH.read_bytes()[-cap // 2 :]
        LOG_PATH.write_bytes(b"...trimmed...\n" + data)
    except OSError:
        pass


def log(msg: str, bind: dict | None = None) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    line = f"{_iso()} {msg}\n"
    with LOG_PATH.open("a", encoding="utf-8") as f:
        f.write(line)
    if bind:
        _trim_log(bind)


def pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def read_pid() -> int | None:
    if not PID_PATH.exists():
        return None
    try:
        pid = int(PID_PATH.read_text(encoding="utf-8").strip())
    except Exception:
        return None
    if pid_alive(pid):
        return pid
    try:
        PID_PATH.unlink()
    except OSError:
        pass
    return None


def write_pid() -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    PID_PATH.write_text(str(os.getpid()) + "\n", encoding="utf-8")


def status() -> dict:
    bind = load_wf_bind()
    pid = read_pid()
    latest = {}
    p = STATE / "LATEST.json"
    if p.exists():
        try:
            latest = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            latest = {}
    return {
        "running": pid is not None,
        "pid": pid,
        "officialName": bind.get("officialName"),
        "writeForward": True,
        "last_mode": latest.get("mode"),
        "last_at": latest.get("refreshed_at"),
        "last_events": latest.get("event_count"),
        "admit_reason": latest.get("admit_reason"),
        "measure_digest": (latest.get("measure_digest") or "")[:16] or None,
        "delta": "state/writeforward/DELTA.md",
    }


def stop() -> dict:
    pid = read_pid()
    if pid is None:
        return {"stopped": False, "reason": "not running"}
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError as e:
        return {"stopped": False, "reason": str(e), "pid": pid}
    for _ in range(20):
        if not pid_alive(pid):
            break
        time.sleep(0.1)
    if pid_alive(pid):
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
    try:
        PID_PATH.unlink()
    except OSError:
        pass
    return {"stopped": True, "pid": pid}


def run_loop() -> int:
    bind = load_wf_bind()
    existing = read_pid()
    if existing and existing != os.getpid():
        log(f"already running pid={existing}", bind)
        return 1
    write_pid()
    stopping = {"v": False}

    def _stop(signum, frame):
        stopping["v"] = True

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    log(f"watch start pid={os.getpid()} CERG-R(ASe)LDLOMLAN WRITE_FORWARD", bind)
    buf: list[dict] = []
    last_event = 0.0
    first_event = 0.0
    poll = float(bind.get("poll_seconds", 8))
    debounce = float(bind.get("debounce_seconds", 12))
    max_batch = float(bind.get("max_batch_seconds", 30))
    try:
        while not stopping["v"]:
            ev = poll_events(bind)
            if ev:
                if not buf:
                    first_event = time.time()
                buf.extend(ev)
                last_event = time.time()
                log(f"tick events={len(ev)} buffered={len(buf)}", bind)
            quiet = buf and (time.time() - last_event) >= debounce
            aged = buf and (time.time() - first_event) >= max_batch
            if quiet or aged:
                rec = refresh(buf)
                log(
                    f"fanin mode={rec.get('mode')} admitted={rec.get('admitted')} "
                    f"reason={rec.get('admit_reason')} n={rec.get('event_count')} "
                    f"via={'quiet' if quiet else 'max_batch'}",
                    bind,
                )
                buf = []
            time.sleep(poll)
    finally:
        if read_pid() == os.getpid():
            try:
                PID_PATH.unlink()
            except OSError:
                pass
        log("watch stop", bind)
    return 0
