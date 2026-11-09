"""One-way Mini → box mirror receipts. Box is never a second writer."""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")

REQUIRED_EXPORT_RELS = (
    "app.json",
    "state/measure/LATEST.json",
    "config/worktree.bind.json",
    "lib",
    "bin",
)


def _iso() -> str:
    return datetime.now(ET).isoformat(timespec="seconds")


def load_app(home: Path) -> dict:
    p = home / "app.json"
    if not p.exists():
        return {}
    return json.loads(p.read_text(encoding="utf-8"))


def missing_export_paths(home: Path) -> list[str]:
    miss = []
    for rel in REQUIRED_EXPORT_RELS:
        if not (home / rel).exists():
            miss.append(rel)
    return miss


def write_export_receipt(home: Path, dest_tgz: Path | None = None, sha256: str | None = None) -> dict:
    app = load_app(home)
    dest = home / "state/mirror"
    dest.mkdir(parents=True, exist_ok=True)
    rec = {
        "schema": "gbotar0.mirror.export/1.0",
        "direction": "mini_to_box",
        "app_version": app.get("version"),
        "exported_at": _iso(),
        "home": str(home),
        "tarball": str(dest_tgz) if dest_tgz else None,
        "export_sha": sha256,
        "required": list(REQUIRED_EXPORT_RELS),
        "missing": missing_export_paths(home),
        "oneWay": True,
        "notASecondWriter": True,
    }
    (dest / "EXPORT_RECEIPT.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    return rec


def write_pull_receipt(home: Path, export_sha: str | None = None) -> dict:
    app = load_app(home)
    export = {}
    ep = home / "state/mirror/EXPORT_RECEIPT.json"
    if ep.exists():
        try:
            export = json.loads(ep.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            export = {}
    dest = home / "state/mirror"
    dest.mkdir(parents=True, exist_ok=True)
    rec = {
        "schema": "gbotar0.mirror.pull/1.0",
        "direction": "mini_to_box",
        "app_version": app.get("version"),
        "export_app_version": export.get("app_version"),
        "export_sha": export_sha or export.get("export_sha"),
        "exported_at": export.get("exported_at"),
        "pulled_at": _iso(),
        "home": str(home),
        "oneWay": True,
        "notASecondWriter": True,
    }
    (dest / "PULL_RECEIPT.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    return rec


def mirror_stale_report(home: Path) -> dict:
    app_v = load_app(home).get("version")
    export = _read(home / "state/mirror/EXPORT_RECEIPT.json")
    pull = _read(home / "state/mirror/PULL_RECEIPT.json")
    flags = []
    if export and export.get("app_version") and app_v and export.get("app_version") != app_v:
        flags.append("EXPORT_STALE")
    if pull and pull.get("app_version") and app_v and pull.get("app_version") != app_v:
        flags.append("MIRROR_STALE")
    if export and pull:
        ev = export.get("app_version")
        pv = pull.get("app_version") or pull.get("export_app_version")
        if ev and pv and ev != pv:
            flags.append("MIRROR_STALE")
        if export.get("exported_at") and pull.get("pulled_at") and export["exported_at"] > pull["pulled_at"]:
            flags.append("MIRROR_STALE")
    if pull and pull.get("export_app_version") and pull.get("app_version"):
        if _version_lt(pull.get("app_version"), pull.get("export_app_version")):
            flags.append("MIRROR_STALE")
    return {
        "app_version": app_v,
        "export": export,
        "pull": pull,
        "flags": flags,
        "stale": "MIRROR_STALE" in flags,
    }


def _read(p: Path) -> dict | None:
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None


def _version_lt(a: str | None, b: str | None) -> bool:
    if not a or not b:
        return False
    return a < b
