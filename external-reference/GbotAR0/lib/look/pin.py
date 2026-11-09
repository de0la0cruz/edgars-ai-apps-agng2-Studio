"""Mini look pin for box hunt. Not AGNG2. Read-only. Hunt ≠ act."""
from __future__ import annotations

import json
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HOME = Path(__file__).resolve().parents[2]
SPOTLIGHT = ("S12", "S13", "S13A", "S13B", "S14.2")
SCHEMA = "gbotar0.look_pin/1.0"
DEST = HOME / "config" / "look.pin.json"


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _load(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def _git_pin(worktree: Path) -> dict[str, Any]:
    if not (worktree / ".git").exists():
        return {"head": None, "dirty_n": None}
    try:
        head = subprocess.run(
            ["git", "-C", str(worktree), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=15,
        )
        dirty = subprocess.run(
            ["git", "-C", str(worktree), "status", "--porcelain"],
            capture_output=True,
            text=True,
            timeout=20,
        )
    except Exception:
        return {"head": None, "dirty_n": None}
    lines = [ln for ln in (dirty.stdout or "").splitlines() if ln.strip()]
    return {
        "head": (head.stdout or "").strip() or None,
        "dirty_n": len(lines),
    }


def _wf_cp(worktree: Path | None) -> dict[str, Any]:
    if not worktree or not worktree.is_dir():
        return {"cp": None, "packet_label": None, "source": "missing"}
    path = worktree / ".wf" / "CRITICAL_PATH"
    if not path.is_file():
        return {"cp": None, "packet_label": None, "source": "missing"}
    raw = path.read_text(encoding="utf-8", errors="replace").strip()
    line = raw.splitlines()[0].strip() if raw else ""
    return {"cp": line or None, "packet_label": line or None, "source": "worktree.wf"}


def _spotlight(measure: dict[str, Any]) -> list[dict[str, str]]:
    out = []
    for row in measure.get("rows") or []:
        rid = str(row.get("id") or "")
        if rid in SPOTLIGHT:
            out.append(
                {
                    "id": rid,
                    "name": str(row.get("name") or ""),
                    "state": str(row.get("state") or ""),
                    "next": str(row.get("next_act") or ""),
                }
            )
    return out


def build_pin(*, home: Path | None = None) -> dict[str, Any]:
    root = home or HOME
    bind = _load(root / "config" / "worktree.bind.json")
    wt = Path(str(bind.get("worktree") or ""))
    exists = wt.is_dir()
    git = _git_pin(wt) if exists else {"head": None, "dirty_n": None}
    latest = root / "state" / "measure" / "LATEST.json"
    measure = _load(latest)
    age_s = int(time.time() - latest.stat().st_mtime) if latest.is_file() else None
    ttl = int(bind.get("measure_ttl_seconds") or 900)
    return {
        "schema": SCHEMA,
        "look": True,
        "huntIsNotAnAct": True,
        "notASecondWorktree": True,
        "notASecondIndex": True,
        "acts": "nothing acts",
        "at": _now(),
        "worktree": str(wt) if wt else None,
        "head": git.get("head"),
        "dirty": {
            "n": git.get("dirty_n"),
            "report": False,
            "note": "delta only vs last applied pin. n is not news.",
        },
        "measure": {
            "digest": (str(measure.get("digest") or "")[:16] or None),
            "age_s": age_s,
            "stale": bool(age_s is not None and age_s > ttl),
            "ttl_seconds": ttl,
            "wrong_worktree": False,
        },
        "spotlight": _spotlight(measure),
        "wf": _wf_cp(wt if exists else None),
        "note": (
            "LOOK pin. Not AGNG2. Box hunt uses this when the Mini tree is absent. "
            "WF_CP_LAG is a Mini predicate, not a box rsync trigger. "
            "Do not add a 23:55 AGNG2 clock. Hunt ≠ act."
        ),
    }


def write_pin(*, home: Path | None = None, dest: Path | None = None) -> dict[str, Any]:
    rec = build_pin(home=home)
    path = dest or ((home or HOME) / "config" / "look.pin.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    rec["path"] = str(path)
    rec["ok"] = True
    return rec


def main() -> int:
    rec = write_pin()
    print(json.dumps({"ok": rec.get("ok"), "path": rec.get("path"), "head": rec.get("head"), "wf": rec.get("wf")}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
