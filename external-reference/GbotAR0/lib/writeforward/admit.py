"""M06 host resource governor — admit a write-forward refresh, or degrade."""
from __future__ import annotations

import json
import os
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")
HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = HOME / "state/writeforward"


def load_wf_bind() -> dict:
    return json.loads((HOME / "config/writeforward.bind.json").read_text(encoding="utf-8"))


def _iso() -> str:
    return datetime.now(ET).isoformat(timespec="seconds")


def host_snapshot() -> dict:
    load1, load5, load15 = os.getloadavg()
    free_mb = None
    try:
        out = os.popen("vm_stat").read()
        page = 16384
        free_pages = 0
        for line in out.splitlines():
            if "page size of" in line:
                digits = "".join(ch for ch in line if ch.isdigit())
                if digits:
                    page = int(digits)
            key = line.split(":")[0].strip().lower()
            if key in {"pages free", "pages speculative", "pages inactive"}:
                n = "".join(ch for ch in line.split(":")[-1] if ch.isdigit())
                if n:
                    free_pages += int(n)
        free_mb = int((free_pages * page) / (1024 * 1024))
    except Exception:
        free_mb = None
    return {
        "load_1m": round(load1, 2),
        "load_5m": round(load5, 2),
        "load_15m": round(load15, 2),
        "free_mb": free_mb,
        "at": _iso(),
    }


def last_refresh_age() -> float | None:
    p = STATE / "LATEST.json"
    if not p.exists():
        return None
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
        ts = d.get("refreshed_at_epoch")
        if ts is None:
            return None
        return time.time() - float(ts)
    except Exception:
        return None


def admit(bind: dict | None = None, kind: str = "measure") -> dict:
    """Return {ok, reason, host}. kind=measure|mirror. Never raises."""
    bind = bind or load_wf_bind()
    host = host_snapshot()
    if kind == "mirror":
        load_max = float(bind.get("load_1m_max_mirror", 24.0))
    else:
        load_max = float(bind.get("load_1m_max", 12.0))
    free_min = int(bind.get("free_mb_min", 400))
    min_gap = float(bind.get("min_refresh_seconds", 45))
    if host["load_1m"] > load_max:
        return {"ok": False, "reason": f"load_1m {host['load_1m']} > {load_max} ({kind})", "host": host}
    if host.get("free_mb") is not None and host["free_mb"] < free_min:
        return {"ok": False, "reason": f"free_mb {host['free_mb']} < {free_min}", "host": host}
    age = last_refresh_age()
    if age is not None and age < min_gap:
        return {"ok": False, "reason": f"cooldown {age:.0f}s < {min_gap:.0f}s", "host": host}
    return {"ok": True, "reason": f"admitted-{kind}", "host": host}
