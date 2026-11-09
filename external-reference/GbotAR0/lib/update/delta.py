"""Small content-addressed shard. Only changed referential files. Not the full tree."""
from __future__ import annotations

import json
import tarfile
from pathlib import Path
from typing import Any

from .card import card
from .index import HOME, STATE, _sha, snapshot


def build(*, dest: Path | None = None) -> dict[str, Any]:
    rec = card(refresh=False)
    changed = list(rec.get("changed") or [])
    if not changed:
        return {**rec, "delta": None, "note": "no material delta. silence."}
    stamp = str(rec.get("version") or "delta").replace("/", "-")
    out_dir = STATE / "delta"
    out_dir.mkdir(parents=True, exist_ok=True)
    dest = dest or (out_dir / f"{stamp}.tgz")
    manifest = {
        "schema": "gbotar0.update.delta/1.0",
        "version": rec.get("version"),
        "prior_version": rec.get("prior_version"),
        "files": [],
    }
    with tarfile.open(dest, "w:gz") as tar:
        for rel in changed:
            path = HOME / rel
            if not path.is_file():
                continue
            digest = _sha(path)
            manifest["files"].append({"path": rel, "sha256": digest, "bytes": path.stat().st_size})
            tar.add(path, arcname=rel)
        man_path = out_dir / "MANIFEST.json"
        man_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        tar.add(man_path, arcname="MANIFEST.json")
    rec["delta"] = str(dest)
    rec["delta_n"] = len(manifest["files"])
    rec["delta_sha"] = _sha(dest)
    rec["manifest"] = manifest
    rec["note"] = "delta shard only. full GbotAR0-mirror.tgz is cold-box fallback."
    (STATE / "DELTA.json").write_text(json.dumps({k: rec[k] for k in rec if k != "pinned"}, indent=2) + "\n")
    return rec


def apply(tgz: Path, dest: Path | None = None) -> dict[str, Any]:
    """Extract a shard pack or legacy delta onto dest. Verify sha."""
    from .apply import apply_pack

    target = dest or HOME
    rec = apply_pack(tgz, target)
    if rec.get("ok") and Path(target).resolve() == HOME.resolve():
        rec["version"] = snapshot().get("version")
        rec["note"] = "INJECTED ≠ DONE · files are on dest. verify gbotar0 version."
    return rec
