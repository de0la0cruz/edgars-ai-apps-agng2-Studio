"""Stage a sharded GbotAR0 pack on Desktop for CopyToBox → box apply."""
from __future__ import annotations

import json
import shutil
import tarfile
from pathlib import Path
from typing import Any

from .apply import _sha
from .card import card, write_card
from .index import HOME, STATE, TZ, files, load_shipped, snapshot
from .version_surface import gate as version_surface_gate


def _decision_gate() -> dict[str, Any] | None:
    """Ship blocker: decision-face tests green and can dead list empty."""
    import io
    import sys
    import unittest

    lib = Path(__file__).resolve().parents[1]
    if str(lib) not in sys.path:
        sys.path.insert(0, str(lib))
    from router.capability import matrix

    buf = io.StringIO()
    suite = unittest.defaultTestLoader.loadTestsFromName("router.test_decision_face")
    result = unittest.TextTestRunner(stream=buf, verbosity=0).run(suite)
    dead = matrix().get("dead") or []
    if result.wasSuccessful() and not dead:
        return None
    return {
        "ok": False,
        "block_reason": "DECISION_GATE",
        "dead": dead,
        "tests_ok": result.wasSuccessful(),
        "test_out": buf.getvalue()[-2000:],
    }

DESKTOP = Path.home() / "Desktop"
SHARDS_NAME = "GbotAR0-shards"
WRAPPER_NAME = "GbotAR0-shard.tgz"
MAX_SHARD = 512 * 1024
BOX_COPY = "/workspace/mirrors/gbotar0-shard.tgz"
BOX_DEST = "/home/box/GbotAR0"
PULL_SH = """#!/usr/bin/env bash
# First-hop / old-box pull. Lives inside the shard pack.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="${1:-${GBOTAR0_HOME:-/home/box/GbotAR0}}"
PACK="${2:-${GBOTAR0_SHARD:-/workspace/mirrors/gbotar0-shard.tgz}}"
if [[ ! -f "$PACK" && -f "$HERE/MANIFEST.json" ]]; then
  PACK="$HERE"
fi
exec python3 "$HERE/APPLY.py" --dest "$DEST" --pack "$PACK"
"""


def _now() -> str:
    from datetime import datetime

    return datetime.now(TZ).isoformat(timespec="seconds")


def pack_files(
    root: Path,
    rels: list[str],
    out_dir: Path,
    *,
    version: str | None,
    prior: str | None,
    kind: str,
    max_bytes: int = MAX_SHARD,
) -> dict[str, Any]:
    """Write size-capped shard-*.tgz + MANIFEST.json into out_dir."""
    out_dir.mkdir(parents=True, exist_ok=True)
    for stale in out_dir.glob("shard-*.tgz"):
        stale.unlink()
    batches: list[list[str]] = []
    current: list[str] = []
    current_n = 0
    file_rows = []
    for rel in rels:
        path = root / rel
        if not path.is_file():
            continue
        digest = _sha(path)
        size = path.stat().st_size
        file_rows.append({"path": rel, "sha256": digest, "bytes": size})
        if current and current_n + size > max_bytes:
            batches.append(current)
            current = []
            current_n = 0
        current.append(rel)
        current_n += size
    if current:
        batches.append(current)
    shards = []
    by_rel = {r["path"]: r for r in file_rows}
    for i, batch in enumerate(batches):
        name = f"shard-{i:03d}.tgz"
        dest = out_dir / name
        with tarfile.open(dest, "w:gz") as tar:
            for rel in batch:
                tar.add(root / rel, arcname=rel)
                by_rel[rel]["shard"] = name
        shards.append(
            {
                "name": name,
                "sha256": _sha(dest),
                "bytes": dest.stat().st_size,
                "n": len(batch),
            }
        )
    apply_src = Path(__file__).resolve().parent / "apply.py"
    if apply_src.is_file():
        shutil.copy2(apply_src, out_dir / "APPLY.py")
    (out_dir / "PULL.sh").write_text(PULL_SH, encoding="utf-8")
    (out_dir / "PULL.sh").chmod(0o755)
    safe = "lib/update/safe_apply.py" in rels and "scripts/check-tower-hardening.py" in rels
    if safe:
        shutil.copy2(root / "lib/update/safe_apply.py", out_dir / "SAFE_APPLY.py")
        (out_dir / "PULL.sh").write_text('''#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="${1:?explicit existing Linux box root required}"
EXPECT="${2:?full MANIFEST.json SHA from the trusted handoff required}"
shift 2
exec python3 -I -S "$HERE/SAFE_APPLY.py" --dest "$DEST" --pack-dir "$HERE" --expect-manifest "$EXPECT" "$@"
''', encoding="utf-8")
    manifest = {
        "schema": "gbotar0.update.shard/1.0",
        "kind": kind,
        "version": version,
        "prior_version": prior,
        "shipped_at": _now(),
        "dest_hint": BOX_DEST,
        "box_copy": BOX_COPY,
        "files": file_rows,
        "shards": shards,
        "apply": f"python3 APPLY.py --dest {BOX_DEST} --pack {BOX_COPY}",
        "oneWay": True,
        "notASecondWriter": True,
    }
    if safe:
        manifest["apply"] = "python3 -I -S SAFE_APPLY.py --dest <BOX_ROOT> --pack-dir <PACK_DIR> --expect-manifest <TRUSTED_SHA> [--act]"
        manifest["guardedApply"] = True
        manifest["defaultIsPreflight"] = True
    (out_dir / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


WRAPPER_KEEP = {"APPLY.py", "SAFE_APPLY.py", "PULL.sh", "MANIFEST.json", "CARD.json"}


def _wrapper_member(path: Path) -> bool:
    if not path.is_file():
        return False
    name = path.name
    if name.startswith("._") or name == ".DS_Store":
        return False
    return name in WRAPPER_KEEP or (name.startswith("shard-") and name.endswith(".tgz"))


def _write_wrapper(shards_dir: Path, wrapper: Path) -> str:
    if wrapper.exists():
        wrapper.unlink()
    with tarfile.open(wrapper, "w:gz") as tar:
        for path in sorted(shards_dir.iterdir()):
            if not _wrapper_member(path):
                continue
            tar.add(path, arcname=path.name)
    return _sha(wrapper)


def _export_receipt(home: Path, wrapper: Path, sha: str, manifest: dict[str, Any]) -> None:
    dest = home / "state" / "mirror"
    dest.mkdir(parents=True, exist_ok=True)
    rec = {
        "schema": "gbotar0.mirror.export/1.1",
        "direction": "mini_to_box",
        "kind": "shard",
        "app_version": manifest.get("version"),
        "exported_at": manifest.get("shipped_at") or _now(),
        "home": str(home),
        "tarball": str(wrapper),
        "full_tarball": str(Path.home() / "Desktop" / "GbotAR0-mirror.tgz"),
        "export_sha": sha,
        "shard_n": len(manifest.get("shards") or []),
        "files_n": len(manifest.get("files") or []),
        "box_copy": BOX_COPY,
        "box_apply": manifest.get("apply"),
        "oneWay": True,
        "notASecondWriter": True,
        "note": "routine = shard pack. gbotar0 mirror-export --full is cold-box only.",
    }
    (dest / "EXPORT_RECEIPT.json").write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")


def _receipt_for_version(root: Path, version: str) -> Path | None:
    """Version receipt, not a later analysis that merely cites the version."""
    rec_dir = root / "receipts"
    if not rec_dir.is_dir() or not version:
        return None
    needle = version.strip()
    ver_head = needle.split("-", 1)[0]
    feature = needle[len(ver_head) :].lstrip("-")
    name_needles = {
        needle.lower(),
        needle.replace("-", "_").lower(),
        f"{ver_head}_{feature.replace('-', '_')}".lower(),
    }
    hits: list[Path] = []
    for path in rec_dir.glob("*.md"):
        name = path.name.lower()
        if any(tok and tok in name for tok in name_needles):
            hits.append(path)
    if hits:
        # Prefer the hop receipt (GBOTAR0_<ver>...) over later cites.
        hops = [p for p in hits if p.name.upper().startswith("GBOTAR0_")]
        return max(hops or hits, key=lambda p: p.stat().st_mtime)
    return None


def files_since(version: str, *, root: Path | None = None, slack_s: float = 2.0) -> dict[str, Any]:
    """REFER files newer than the named version receipt. LOOK. Does not remint."""
    home = root or HOME
    receipt = _receipt_for_version(home, version)
    if receipt is None:
        return {"ok": False, "block_reason": f"no receipt for since={version}", "files": []}
    cutoff = receipt.stat().st_mtime + slack_s
    out: list[str] = []
    for path in files() if home == HOME else []:
        rel = str(path.relative_to(home))
        if path.stat().st_mtime > cutoff or rel in {"app.json", "INDEX.md", "PACKAGE.md"}:
            out.append(rel)
    # Always carry the version triple even if mtime tied the receipt.
    for must in ("app.json", "INDEX.md", "PACKAGE.md"):
        if (home / must).is_file() and must not in out:
            out.append(must)
    return {
        "ok": True,
        "since": version,
        "receipt": str(receipt),
        "cutoff_s": cutoff,
        "files": sorted(out),
        "n": len(out),
    }


def ship(
    *,
    desktop: Path | None = None,
    home: Path | None = None,
    since: str | None = None,
) -> dict[str, Any]:
    """Pack changed (or all) referential files onto Desktop for CopyToBox."""
    root = home or HOME
    desk = desktop or DESKTOP
    desk.mkdir(parents=True, exist_ok=True)
    shards_dir = desk / SHARDS_NAME
    wrapper = desk / WRAPPER_NAME
    live_paths = []
    live_by = {}
    for path in files() if root == HOME else []:
        rel = str(path.relative_to(root))
        live_paths.append(rel)
        live_by[rel] = _sha(path)
    if root != HOME:
        # tests pass an explicit tree via pack_files; ship() is Mini-only.
        raise ValueError("ship() packs the live GbotAR0 tree; use pack_files for fixtures")
    app = json.loads((root / "app.json").read_text(encoding="utf-8"))
    version = app.get("version")
    gate = _decision_gate()
    if gate:
        look = card(refresh=False)
        look.update(gate)
        write_card(look)
        return look
    surface = version_surface_gate(root)
    if surface:
        look = card(refresh=False)
        look.update(surface)
        look["ok"] = False
        write_card(look)
        return look
    prior_rec = load_shipped()
    prior_by = prior_rec.get("by_path") or {}
    prior_version = prior_rec.get("version")
    since_card = None
    if since:
        since_card = files_since(since, root=root)
        if not since_card.get("ok"):
            look = card(refresh=False)
            look["ok"] = False
            look["block_reason"] = since_card.get("block_reason")
            return look
        prior_version = since
        changed = [p for p in since_card["files"] if p in live_by]
        pack_paths = list(changed)
        kind = "delta"
    else:
        if not prior_by:
            changed = list(live_paths)
        else:
            changed = sorted(p for p in live_paths if p not in prior_by or prior_by[p] != live_by[p])
        # Always pack the live referential set. Delta-only wrappers miss files
        # when a prior CopyToBox never landed. Shards stay small vs the full tree.
        pack_paths = list(live_paths)
        kind = "full-refer"
    look = card(refresh=False)
    if not changed:
        look["needs_ship"] = False
        look["shipped_version"] = prior_version or version
        look["desktop_shard"] = str(wrapper) if wrapper.is_file() else None
        look["box_apply"] = f"gbotar0 update apply {BOX_COPY} --dest {BOX_DEST}"
        look["do"] = "shards current on Mini Desktop. CopyToBox if box version lags. then box apply."
        look["note"] = "no new shard. full GbotAR0-mirror.tgz is cold-box fallback."
        write_card(look)
        return {**look, "delta": None, "shard_n": 0, "ok": True}
    shards_dir.mkdir(parents=True, exist_ok=True)
    manifest = pack_files(
        root,
        pack_paths,
        shards_dir,
        version=version,
        prior=prior_version,
        kind=kind,
    )
    # Pack CARD/MANIFEST must be dest-relative. Mini Desktop paths stay on Mini only.
    box_card = {
        "schema": "gbotar0.update.card/1.1",
        "look": True,
        "version": version,
        "prior_version": prior_version,
        "desktop_shard": None,
        "box_copy": BOX_COPY,
        "box_apply": f"gbotar0 update apply {BOX_COPY} --dest {BOX_DEST}",
        "box_first_hop": (
            f"mkdir -p /tmp/gbotar0-shard && tar xzf {BOX_COPY} -C /tmp/gbotar0-shard "
            f"&& python3 /tmp/gbotar0-shard/APPLY.py --dest {BOX_DEST} --pack {BOX_COPY}"
        ),
        "do": f"box: gbotar0 update apply {BOX_COPY} --dest {BOX_DEST}",
        "never": ["resolve Mini /Users dest on box", "paste lib/"],
        "kind": kind,
        "since": since,
        "files_n": len(pack_paths),
    }
    (shards_dir / "CARD.json").write_text(json.dumps(box_card, indent=2) + "\n", encoding="utf-8")
    wrapper_sha = _write_wrapper(shards_dir, wrapper)
    named = None
    if since:
        named = desk / f"GbotAR0-since-{since.replace('/', '-')}.tgz"
        shutil.copy2(wrapper, named)
    manifest["wrapper"] = WRAPPER_NAME
    manifest["wrapper_sha"] = wrapper_sha
    if named:
        manifest["since_wrapper"] = named.name
        manifest["since"] = since
    (shards_dir / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    shipped = {
        "schema": "gbotar0.update.shipped/1.0",
        "version": version,
        "prior_version": prior_version,
        "at": manifest["shipped_at"],
        "kind": kind,
        "n": len(live_by),
        "changed_n": len(changed),
        "shard_n": len(manifest["shards"]),
        "wrapper": str(wrapper),
        "wrapper_sha": wrapper_sha,
        "by_path": live_by,
    }
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / "SHIPPED.json").write_text(json.dumps(shipped, indent=2) + "\n", encoding="utf-8")
    snapshot()
    _export_receipt(root, wrapper, wrapper_sha, manifest)
    look = card(refresh=False)
    look["needs_ship"] = False
    look["shipped_version"] = version
    look["prior_version"] = prior_version
    look["desktop_shard"] = str(wrapper)
    look["box_copy"] = BOX_COPY
    look["box_apply"] = f"gbotar0 update apply {BOX_COPY} --dest {BOX_DEST}"
    look["shard_n"] = len(manifest["shards"])
    look["files_n"] = len(manifest["files"])
    look["kind"] = kind
    look["do"] = (
        f"CopyToBox {named.name if named else 'GbotAR0-shard.tgz'}. box: update apply. verify version. do not paste."
    )
    look["since"] = since
    look["changed"] = list(pack_paths)
    write_card(look)
    note = (
        f"delta since {since}. box must already be {since}. CopyToBox then box apply."
        if since
        else "sharded pack on Desktop. CopyToBox then box apply. full tgz is cold-box only."
    )
    return {
        **look,
        "ok": True,
        "delta": str(named or wrapper),
        "delta_sha": wrapper_sha,
        "shard_n": len(manifest["shards"]),
        "files_n": len(manifest["files"]),
        "kind": kind,
        "since": since,
        "since_wrapper": str(named) if named else None,
        "shards": manifest.get("shards"),
        "note": note,
    }
