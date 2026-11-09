"""Verify pinned executable closure before importing either product namespace."""
import hashlib
import json
import sys
from pathlib import Path


def main():
    manifest_path, expected, *argv = sys.argv[1:]
    path = Path(manifest_path).resolve(strict=True)
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise RuntimeError("EXECUTABLE_MANIFEST_DRIFT")
    manifest = json.loads(raw)
    repo = path.parents[2]
    for entry in manifest["files"]:
        target = repo / entry["path"]
        if target.resolve(strict=True) != target or repo not in target.parents:
            raise RuntimeError("EXECUTABLE_PATH_ESCAPE")
        data = target.read_bytes()
        if len(data) != entry["bytes"] or hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise RuntimeError("EXECUTABLE_CLOSURE_DRIFT")
    for root in manifest["import_roots"]:
        expected_files = {e["path"] for e in manifest["files"] if e["path"].endswith(".py") and Path(root) in Path(e["path"]).parents}
        actual = {(p.relative_to(repo)).as_posix() for p in (repo / root).rglob("*.py")}
        if actual != expected_files:
            raise RuntimeError("EXECUTABLE_CLOSURE_UNLISTED_MODULE")
    sys.path[:0] = [str(repo / p) for p in manifest["import_roots"]]
    from cerg_s26.cli import main as cli
    return cli(argv, runtime_manifest_sha256=expected)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, OSError, RuntimeError, KeyError):
        print('{"terminal":"EXECUTABLE_CLOSURE_UNVERIFIED","green":false,"live":false,"path1Hold":true}')
        raise SystemExit(2)
