#!/usr/bin/env python3
"""Refuse a local harness job when the Mini cannot hold another inference."""
from __future__ import annotations

import json
import os
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
POLICY = ROOT / ".agng/harness/policy/grind.json"


def ollama_up() -> bool:
    try:
        with urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=2) as resp:
            return resp.status == 200
    except Exception:
        return False


def free_gib(path: str = "/") -> float:
    st = os.statvfs(path)
    return (st.f_bavail * st.f_frsize) / (1024**3)


def main() -> int:
    policy = json.loads(POLICY.read_text())
    local_required = "--local" in sys.argv
    reasons = []
    if local_required and not ollama_up():
        reasons.append("ollama_not_serving_and_task_requires_local")
    if free_gib(str(ROOT)) < 20:
        reasons.append("host_free_disk_below_20GiB")
    out = {
        "schema": "agng.harness.grind_check.v1",
        "admitLocal": not reasons,
        "reasons": reasons,
        "ollamaServing": ollama_up(),
        "freeDiskGiB": round(free_gib(str(ROOT)), 1),
        "maxTurns": policy["defaults"]["maxTurns"],
        "maxMinutes": policy["defaults"]["maxMinutes"],
        "escalate": "cloud" if reasons else "local_or_cloud",
    }
    print(json.dumps(out))
    return 2 if reasons and local_required else 0


if __name__ == "__main__":
    raise SystemExit(main())
