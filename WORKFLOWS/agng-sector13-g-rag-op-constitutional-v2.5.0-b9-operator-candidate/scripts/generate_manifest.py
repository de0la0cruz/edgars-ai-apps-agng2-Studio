#!/usr/bin/env python3
"""Generate the deterministic package SHA-256 manifest."""

from __future__ import annotations

import hashlib
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "MANIFEST.sha256"


def included(path: Path) -> bool:
    relative = path.relative_to(ROOT)
    if relative == Path("MANIFEST.sha256"):
        return False
    if "runtime" in relative.parts or "__pycache__" in relative.parts:
        return False
    if path.suffix in {".pyc", ".pyo"} or path.name == ".DS_Store":
        return False
    return path.is_file()


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def main() -> int:
    paths = sorted(path for path in ROOT.rglob("*") if included(path))
    payload = "".join(
        f"{digest(path)}  {path.relative_to(ROOT).as_posix()}\n"
        for path in paths
    )
    MANIFEST.write_text(payload, encoding="utf-8")
    print(f"manifested {len(paths)} files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
