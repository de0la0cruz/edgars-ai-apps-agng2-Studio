"""Apply a GbotAR0 shard pack onto dest. Stdlib only.

Safe to copy into the Desktop pack as APPLY.py so an old box can land
the latest app without already having lib/update.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def _sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _safe_rel(rel: str) -> bool:
    if not rel or rel.startswith("/") or rel.startswith("\\"):
        return False
    parts = Path(rel).parts
    return ".." not in parts and not Path(rel).is_absolute()


def _read_manifest(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _extract_member(tar: tarfile.TarFile, name: str, dest: Path) -> None:
    info = tar.getmember(name)
    if not _safe_rel(name) or not info.isfile():
        raise ValueError(f"unsafe member {name}")
    target = dest / name
    target.parent.mkdir(parents=True, exist_ok=True)
    src = tar.extractfile(info)
    if src is None:
        raise ValueError(f"cannot read {name}")
    target.write_bytes(src.read())


def _unpack_pack(pack: Path, work: Path) -> Path:
    """Return the directory that contains MANIFEST.json."""
    if pack.is_dir():
        return pack
    if not pack.is_file():
        raise FileNotFoundError(str(pack))
    with tarfile.open(pack, "r:gz") as tar:
        for name in tar.getnames():
            if name.startswith("/") or ".." in Path(name).parts:
                raise ValueError(f"unsafe pack member {name}")
        tar.extractall(work)
    if (work / "MANIFEST.json").is_file():
        return work
    found = list(work.rglob("MANIFEST.json"))
    if not found:
        raise ValueError("pack missing MANIFEST.json")
    return found[0].parent


def _apply_legacy_delta(root: Path, dest: Path, manifest: dict[str, Any]) -> list[str]:
    """Single tgz that already contains file bodies + MANIFEST.json."""
    pack = root
    # When root is an extracted wrapper that itself is the legacy delta, files sit beside MANIFEST.
    applied = []
    tgz = None
    # Caller may pass the original tgz path via manifest["_pack_tgz"]
    raw = manifest.get("_pack_tgz")
    if raw:
        tgz = Path(raw)
    errors = []
    if tgz and tgz.is_file():
        with tarfile.open(tgz, "r:gz") as tar:
            for row in manifest.get("files") or []:
                rel = row["path"]
                if not _safe_rel(rel):
                    errors.append(rel)
                    continue
                if rel not in tar.getnames():
                    errors.append(rel)
                    continue
                _extract_member(tar, rel, dest)
                applied.append(rel)
    else:
        for row in manifest.get("files") or []:
            rel = row["path"]
            src = pack / rel
            if not _safe_rel(rel) or not src.is_file():
                errors.append(rel)
                continue
            target = dest / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(src.read_bytes())
            applied.append(rel)
    if errors:
        raise ValueError("legacy delta missing/unsafe: " + ", ".join(errors[:8]))
    return applied


def _apply_shards(root: Path, dest: Path, manifest: dict[str, Any]) -> list[str]:
    applied: list[str] = []
    by_name = {row["name"]: row for row in (manifest.get("shards") or [])}
    for row in manifest.get("shards") or []:
        name = row["name"]
        shard = root / name
        if not shard.is_file():
            raise ValueError(f"missing shard {name}")
        if _sha(shard) != row.get("sha256"):
            raise ValueError(f"shard sha mismatch {name}")
        with tarfile.open(shard, "r:gz") as tar:
            for member in tar.getmembers():
                if not member.isfile():
                    continue
                if not _safe_rel(member.name):
                    raise ValueError(f"unsafe path {member.name}")
                _extract_member(tar, member.name, dest)
                applied.append(member.name)
        by_name[name] = row
    return applied


def _verify(dest: Path, manifest: dict[str, Any]) -> list[str]:
    errors = []
    for row in manifest.get("files") or []:
        rel = row.get("path")
        if not rel:
            continue
        path = dest / rel
        if not path.is_file() or _sha(path) != row.get("sha256"):
            errors.append(rel)
    return errors


def _write_receipts(dest: Path, manifest: dict[str, Any], rec: dict[str, Any]) -> None:
    now = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    update_dir = dest / "state" / "update"
    mirror_dir = dest / "state" / "mirror"
    update_dir.mkdir(parents=True, exist_ok=True)
    mirror_dir.mkdir(parents=True, exist_ok=True)
    applied = {
        "schema": "gbotar0.update.applied/1.0",
        "ok": rec.get("ok"),
        "version": manifest.get("version"),
        "prior_version": manifest.get("prior_version"),
        "applied_n": len(rec.get("applied") or []),
        "errors": rec.get("errors") or [],
        "applied_at": now,
        "kind": manifest.get("kind") or "shard",
        "oneWay": True,
        "notASecondWriter": True,
    }
    (update_dir / "APPLIED.json").write_text(json.dumps(applied, indent=2) + "\n", encoding="utf-8")
    pull = {
        "schema": "gbotar0.mirror.pull/1.0",
        "direction": "mini_to_box",
        "app_version": manifest.get("version"),
        "export_app_version": manifest.get("version"),
        "export_sha": manifest.get("wrapper_sha") or manifest.get("delta_sha"),
        "exported_at": manifest.get("shipped_at"),
        "pulled_at": now,
        "kind": manifest.get("kind") or "shard",
        "home": str(dest),
        "oneWay": True,
        "notASecondWriter": True,
    }
    (mirror_dir / "PULL_RECEIPT.json").write_text(json.dumps(pull, indent=2) + "\n", encoding="utf-8")


def _is_mini_users_path(path: Path) -> bool:
    text = str(path)
    return "/Users/" in text and "GbotAR0" in text


def apply_pack(pack: Path, dest: Path) -> dict[str, Any]:
    pack = Path(pack)
    dest = Path(dest)
    here = Path(__file__).resolve().parents[2]
    if _is_mini_users_path(dest) and not _is_mini_users_path(here):
        return {
            "ok": False,
            "block_reason": (
                "dest is Mini /Users path and is not on this host; "
                "use --dest /home/box/GbotAR0"
            ),
        }
    if not pack.exists():
        return {"ok": False, "block_reason": f"missing pack {pack}"}
    work = Path(tempfile.mkdtemp(prefix="gbotar0-shard-"))
    try:
        root = _unpack_pack(pack, work)
        man_path = root / "MANIFEST.json"
        if not man_path.is_file():
            return {"ok": False, "block_reason": "pack missing MANIFEST.json"}
        manifest = _read_manifest(man_path)
        for row in manifest.get("files") or []:
            rel = row.get("path") or ""
            if not _safe_rel(rel):
                return {"ok": False, "block_reason": f"unsafe path {rel}"}
        dest.mkdir(parents=True, exist_ok=True)
        if manifest.get("shards"):
            applied = _apply_shards(root, dest, manifest)
        else:
            if pack.is_file():
                manifest["_pack_tgz"] = str(pack)
            applied = _apply_legacy_delta(root, dest, manifest)
        errors = _verify(dest, manifest)
        rec = {
            "ok": not errors,
            "applied": applied,
            "errors": errors,
            "version": manifest.get("version"),
            "kind": manifest.get("kind") or "shard",
            "dest": str(dest),
            "note": "INJECTED ≠ DONE · files are on dest. verify gbotar0 version.",
        }
        _write_receipts(dest, manifest, rec)
        return rec
    except (ValueError, FileNotFoundError, tarfile.TarError, OSError, json.JSONDecodeError) as exc:
        return {"ok": False, "block_reason": str(exc)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Apply GbotAR0 shard pack onto dest")
    parser.add_argument("--dest", required=True, help="GbotAR0 home on this computer")
    parser.add_argument("--pack", required=True, help="shard tgz or exploded shards dir")
    args = parser.parse_args(argv)
    rec = apply_pack(Path(args.pack).expanduser(), Path(args.dest).expanduser())
    print(json.dumps(rec, indent=2, default=str))
    return 0 if rec.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
