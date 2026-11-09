"""CorrespondenceJoin (CJ) — pointer/digest plane on bound AG:NG-2 worktree.

Single writer: gbotar0 route inject (create/update).
Readers: gbotar0 / capp0 route join show|doctor.
Bodies stay in WO / inbox / receipts — CJ never duplicates payload.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME

BIND_PATH = HOME / "config/worktree.bind.json"
SCHEMA = "agng.correspondence_join/1.0"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def worktree() -> Path:
    data = json.loads(BIND_PATH.read_text(encoding="utf-8"))
    return Path(data["worktree"])


def joins_root(wt: Path | None = None) -> Path:
    return (wt or worktree()) / ".agng" / "joins"


def _sha256_file(path: Path | None) -> str | None:
    if not path or not path.is_file():
        return None
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return "sha256:" + h.hexdigest()


def _wo_path(wt: Path, pred: str) -> Path | None:
    for rel in (
        f".agng/work-orders/{pred}.v1.json",
        f".agng/work-orders/{pred}.json",
    ):
        p = wt / rel
        if p.is_file():
            return p
    return None


def make_cj_id(pred: str, message_id: str) -> str:
    mid = (message_id or "nomsg").replace("/", "_")
    return f"CJ-{pred}-{mid}"


def emit_from_inject(
    *,
    result: dict[str, Any],
    commit: bool,
) -> dict[str, Any] | None:
    """Write/update CJ after inject dry-run or commit. Returns CJ dict or None if unwritable."""
    resolved = result.get("resolved") or {}
    succ = resolved.get("successor") or {}
    pred = succ.get("predicate_id") or succ.get("id")
    if not pred:
        return None
    env = result.get("envelope") or {}
    msg_id = env.get("MESSAGE_ID") or "nomsg"
    cj_id = make_cj_id(str(pred), str(msg_id))

    try:
        wt = worktree()
    except Exception:
        return None
    root = joins_root(wt)
    pred_dir = root / str(pred)
    pred_dir.mkdir(parents=True, exist_ok=True)
    index_path = root / "INDEX.jsonl"

    wo = _wo_path(wt, str(pred))
    pkg = Path(result["json_path"]) if result.get("json_path") else None
    delivery = result.get("delivery_path")
    lifecycle = result.get("lifecycle") or "IDENTIFIED"
    if lifecycle == "READY_TO_INJECT" and not commit:
        lifecycle = "PACKAGE_READY"

    lane = resolved.get("lane") or {}
    cj: dict[str, Any] = {
        "schema": SCHEMA,
        "id": cj_id,
        "predicate_id": pred,
        "role": "successor",
        "lifecycle": lifecycle,
        "commit": bool(commit),
        "join": resolved.get("join"),
        "lane": lane.get("lane_id") or lane.get("id"),
        "pane": lane.get("agentastic_pane"),
        "session": lane.get("terminal_session_id"),
        "local_wo": str(wo.relative_to(wt)) if wo else None,
        "package_path": str(pkg) if pkg else None,
        "delivery_receipt": delivery,
        "execution_receipt": None,
        "inbox_ref": None,
        "digests": {
            "wo": _sha256_file(wo),
            "package": _sha256_file(pkg),
        },
        "block_reason": result.get("block_reason"),
        "created_at": _now_iso(),
        "updated_at": _now_iso(),
        "note": "INJECTED ≠ DONE — pointers only; bodies remain at cited paths",
    }

    out = pred_dir / f"{cj_id}.json"
    if out.is_file():
        try:
            prev = json.loads(out.read_text(encoding="utf-8"))
            cj["created_at"] = prev.get("created_at") or cj["created_at"]
            if prev.get("execution_receipt") and not cj.get("execution_receipt"):
                cj["execution_receipt"] = prev["execution_receipt"]
            if prev.get("inbox_ref") and not cj.get("inbox_ref"):
                cj["inbox_ref"] = prev["inbox_ref"]
        except Exception:
            pass

    out.write_text(json.dumps(cj, indent=2) + "\n", encoding="utf-8")
    with index_path.open("a", encoding="utf-8") as fh:
        fh.write(
            json.dumps(
                {
                    "id": cj_id,
                    "predicate_id": pred,
                    "lifecycle": lifecycle,
                    "commit": bool(commit),
                    "path": str(out.relative_to(wt)),
                    "at": cj["updated_at"],
                },
                separators=(",", ":"),
            )
            + "\n"
        )
    return cj


def load_cj(key: str, wt: Path | None = None) -> dict[str, Any] | None:
    """Load by CJ id or predicate_id (latest file for that pred)."""
    try:
        root = joins_root(wt)
    except Exception:
        return None
    if not root.is_dir():
        return None
    if key.startswith("CJ-"):
        for p in root.glob(f"*/{key}.json"):
            return json.loads(p.read_text(encoding="utf-8"))
        for p in root.rglob(f"{key}.json"):
            return json.loads(p.read_text(encoding="utf-8"))
        return None
    pred_dir = root / key
    if pred_dir.is_dir():
        files = sorted(pred_dir.glob("CJ-*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        if files:
            return json.loads(files[0].read_text(encoding="utf-8"))
    return None


def show_cj(key: str) -> dict[str, Any]:
    cj = load_cj(key)
    if not cj:
        return {
            "found": False,
            "key": key,
            "hint": "no CJ yet — run gbotar0 route inject (dry-run ok)",
        }
    return {"found": True, "correspondence_join": cj}


def doctor_cj(key: str) -> dict[str, Any]:
    """Read-only digest check. Capp0-safe."""
    cj = load_cj(key)
    if not cj:
        return {"ok": False, "found": False, "key": key}
    wt = worktree()
    checks: dict[str, Any] = {}
    wo_rel = cj.get("local_wo")
    wo = (wt / wo_rel) if wo_rel else None
    pkg = Path(cj["package_path"]) if cj.get("package_path") else None
    want = cj.get("digests") or {}
    for label, path, want_key in (
        ("wo", wo, "wo"),
        ("package", pkg, "package"),
    ):
        path_obj = path if isinstance(path, Path) else None
        got = _sha256_file(path_obj)
        expected = want.get(want_key)
        checks[label] = {
            "path": str(path_obj) if path_obj else None,
            "exists": bool(path_obj and path_obj.is_file()),
            "expected": expected,
            "got": got,
            "match": (expected is None and got is None)
            or (expected is not None and expected == got),
        }
    path_checks = [c for c in checks.values() if c.get("path")]
    ok = all(c.get("match") for c in checks.values()) and all(
        c.get("exists") for c in path_checks
    )
    return {
        "ok": ok,
        "found": True,
        "id": cj.get("id"),
        "lifecycle": cj.get("lifecycle"),
        "commit": cj.get("commit"),
        "checks": checks,
        "note": "Capp0 doctor is read-only; does not mutate CJ",
    }
