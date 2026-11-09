"""Content-addressed index of the referential set. Bot names this. Does not paste it."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

HOME = Path(__file__).resolve().parents[2]
TZ = ZoneInfo("America/Detroit")
STATE = HOME / "state" / "update"

# What the Bot/box must be able to name. Not the whole tree.
REFER = (
    "app.json",
    "INDEX.md",
    "PACKAGE.md",
    "bin",
    "cards",
    "skills",
    "docs/operations",
    "config",
    "lib",
    "machine",
    "daycycle",
    "aide",
    "schemas",
    "scripts",
    "runbooks",
    "p2",
)

SKIP_DIR = {
    ".git",
    ".venv",
    "node_modules",
    "__pycache__",
    ".mypy_cache",
    "runs",
    "receipts",
}

# Daycycle law + run scripts only. Not the day's ledger.
SKIP_DAYCYCLE = {
    "archive",
    "capsules",
    "handoff",
    "state",
    "_staging",
}


def _now() -> str:
    return datetime.now(TZ).strftime("%Y-%m-%dT%H:%M:%S%z")


def _sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _skip(path: Path) -> bool:
    if any(part in SKIP_DIR for part in path.parts):
        return True
    if path.suffix in {".bak"} or ".bak." in path.name:
        return True
    parts = path.parts
    if parts and parts[0] == "daycycle":
        return any(part in SKIP_DAYCYCLE for part in parts[1:])
    return False


def files() -> list[Path]:
    out: list[Path] = []
    for rel in REFER:
        root = HOME / rel
        if not root.exists():
            continue
        if root.is_file():
            out.append(root)
            continue
        for path in root.rglob("*"):
            if path.is_file() and not _skip(path.relative_to(HOME)):
                if path.suffix in {".pyc", ".pyo"}:
                    continue
                out.append(path)
    return sorted(out)


def snapshot() -> dict[str, Any]:
    app = json.loads((HOME / "app.json").read_text(encoding="utf-8")) if (HOME / "app.json").is_file() else {}
    items = []
    for path in files():
        rel = str(path.relative_to(HOME))
        digest = _sha(path)
        items.append({"path": rel, "sha256": digest, "bytes": path.stat().st_size})
    card = {
        "schema": "gbotar0.update.index/1.0",
        "ok": True,
        "at": _now(),
        "version": app.get("version"),
        "n": len(items),
        "bytes": sum(i["bytes"] for i in items),
        "items": items,
        "by_path": {i["path"]: i["sha256"] for i in items},
    }
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / "INDEX.json").write_text(json.dumps(card, indent=2) + "\n", encoding="utf-8")
    return card


def load_index() -> dict[str, Any]:
    path = STATE / "INDEX.json"
    if not path.is_file():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def load_shipped() -> dict[str, Any]:
    path = STATE / "SHIPPED.json"
    if not path.is_file():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}


def live() -> dict[str, str]:
    return {str(p.relative_to(HOME)): _sha(p) for p in files()}


def diff(prior: dict[str, str] | None = None) -> dict[str, Any]:
    old = prior if prior is not None else (load_index().get("by_path") or {})
    now = live()
    added = sorted(p for p in now if p not in old)
    removed = sorted(p for p in old if p not in now)
    changed = sorted(p for p in now if p in old and now[p] != old[p])
    return {
        "added": added,
        "removed": removed,
        "changed": changed,
        "same_n": len(now) - len(added) - len(changed),
        "live_n": len(now),
        "prior_n": len(old),
    }
