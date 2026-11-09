#!/usr/bin/env python3
"""Exact-manifest Linux mirror apply; isolated preflight, scoped backup, no services."""
import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path

TEST_INPUTS = ("lanes/MINI_REGISTRY.json", "config/instructions/CATALOG.json",
               "config/instructions/WAVE.STANDING.json", "config/worktree.bind.json")
RUNTIME_DIRS = frozenset({".venv", "venv", "__pycache__"})


def sha(body):
    return hashlib.sha256(body).hexdigest()


def target(root, rel):
    p = Path(rel)
    if not rel or p.is_absolute() or ".." in p.parts or "\\" in rel or p.as_posix() != rel:
        raise ValueError("UNSAFE_PATH")
    path = root / p
    if any(x.is_symlink() for x in (path, *path.parents) if x != root.parent):
        raise ValueError("SYMLINK_REFUSED")
    if path.exists() and not path.is_file():
        raise ValueError("REGULAR_FILE_REQUIRED")
    return path


def snapshot(path):
    return {"sha256": sha(path.read_bytes()), "mode": stat.S_IMODE(path.stat().st_mode)} if path.exists() else None


def atomic(path, body, mode):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".apply-", dir=path.parent)
    with os.fdopen(fd, "wb") as stream:
        stream.write(body)
        stream.flush()
        os.fsync(stream.fileno())
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def write_once(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x") as stream:
        json.dump(data, stream, sort_keys=True, indent=2)
        stream.write("\n")


def load_payload(pack, expected):
    raw = target(pack, "MANIFEST.json").read_bytes()
    if not re.fullmatch(r"[0-9a-f]{64}", expected) or sha(raw) != expected:
        raise ValueError("EXACT_MANIFEST_SHA_REQUIRED")
    manifest = json.loads(raw)
    rows = {r["path"]: r for r in manifest["files"]}
    if not rows or len(rows) != len(manifest["files"]) or len(rows) > 2000:
        raise ValueError("FILE_SET_INVALID")
    for rel in rows:
        target(pack, rel)  # Syntax and symlink check, no extraction.
        if RUNTIME_DIRS.intersection(Path(rel).parts):
            raise ValueError("RUNTIME_PATH_NOT_CODE_RELEASE: " + rel)
        if not (rel.startswith(("lib/", "scripts/", "docs/", "runbooks/", "daycycle/run/", "schemas/", "cards/"))
                or rel in {"bin/gbotar0", "app.json", "README.md", "INDEX.md", "INDEX.md.sha256", "PACKAGE.md"}):
            raise ValueError("OUTSIDE_CODE_RELEASE_SCOPE: " + rel)
    if sum(r["bytes"] for r in rows.values()) > 32 * 1024 * 1024:
        raise ValueError("PAYLOAD_TOO_LARGE")
    payload = {}
    for shard in manifest["shards"]:
        name = shard["name"]
        if Path(name).name != name:
            raise ValueError("SHARD_NAME_INVALID")
        path = target(pack, name)
        if sha(path.read_bytes()) != shard["sha256"]:
            raise ValueError("SHARD_SHA_MISMATCH")
        with tarfile.open(path, "r:gz") as archive:
            for member in archive:
                rel = member.name
                if not member.isfile() or rel not in rows or rel in payload:
                    raise ValueError("UNEXPECTED_MEMBER")
                row = rows[rel]
                if row["shard"] != name or member.size != row["bytes"]:
                    raise ValueError("MEMBER_METADATA_MISMATCH")
                body = archive.extractfile(member).read(member.size + 1)
                if sha(body) != row["sha256"]:
                    raise ValueError("FILE_SHA_MISMATCH")
                payload[rel] = (body, 0o755 if rel.startswith(("scripts/", "bin/")) else 0o644)
    if set(payload) != set(rows):
        raise ValueError("INCOMPLETE_PAYLOAD")
    app = json.loads(payload["app.json"][0])
    if app.get("name") != "GbotAR0" or app.get("version") != manifest["version"]:
        raise ValueError("APP_MANIFEST_VERSION_MISMATCH")
    return manifest, payload


def isolated_preflight(candidate, forbidden, *, python=None):
    env = dict(os.environ)
    for key in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV", "__PYVENV_LAUNCHER__", "PYTHONUSERBASE"):
        env.pop(key, None)
    env.update(GBOTAR0_HOME=str(candidate), GBOTAR0_TEST_FORBIDDEN_ROOTS=str(forbidden), PYTHONDONTWRITEBYTECODE="1")
    # -I ignores PYTHON* and user site; -S excludes sitecustomize/venv site paths.
    command = [python or sys.executable, "-I", "-S", str(candidate / "scripts/check-tower-hardening.py")]
    result = subprocess.run(command, cwd=candidate, env=env, capture_output=True, text=True, timeout=180)
    log = candidate.parent / "PREFLIGHT_TESTS.txt"
    log.write_text(result.stdout + result.stderr)
    lines = [line[len("SUITE_PROOF="):] for line in result.stdout.splitlines() if line.startswith("SUITE_PROOF=")]
    proof = json.loads(lines[0]) if len(lines) == 1 else {}
    if (result.returncode or proof.get("schema") != "gbotar0.offline-suite/1.0"
            or proof.get("success") is not True or proof.get("testsRun", 0) < 124
            or proof.get("effectViolations") != 0 or proof.get("candidateRoot") != str(candidate)
            or not proof.get("moduleOrigins")
            or any(candidate / "lib" not in Path(p).parents for p in proof.get("moduleOrigins", {}).values())):
        raise ValueError("ISOLATED_PREFLIGHT_FAIL: " + str(log))
    return {"command": command, "exitCode": result.returncode, "proof": proof,
            "log": str(log), "sha256": sha(log.read_bytes())}


def apply_pack(dest, pack, expected, *, act=False):
    dest = Path(dest).absolute()
    if dest != dest.resolve() or not dest.is_dir() or sys.platform != "linux":
        raise ValueError("EXISTING_REAL_LINUX_MIRROR_REQUIRED")
    app = json.loads(target(dest, "app.json").read_text())
    manifest, payload = load_payload(Path(pack).resolve(), expected)
    def version(value):
        m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:-[\w.-]+)?", str(value))
        if not m:
            raise ValueError("UNKNOWN_VERSION")
        return tuple(map(int, m.groups()))
    if app.get("name") != "GbotAR0" or not (version(manifest["prior_version"]) <= version(app["version"]) <= version(manifest["version"])):
        raise ValueError("BASELINE_INCOMPATIBLE_OR_DOWNGRADE")
    before = {rel: snapshot(target(dest, rel)) for rel in payload}
    candidate = Path(tempfile.mkdtemp(prefix="gbotar0-isolated-apply-")).resolve() / "candidate"
    candidate.mkdir()
    if not (dest / "lib").is_dir() or (dest / "lib").is_symlink():
        raise ValueError("BASELINE_LIB_REQUIRED")
    # Box-owned environments are neither code baseline nor release payload.
    # Prune before descent, including a symlink at an excluded runtime name.
    # All other baseline links still fail closed rather than being followed.
    for base, dirs, files in os.walk(dest / "lib", followlinks=False):
        dirs[:] = [d for d in dirs if d not in RUNTIME_DIRS]
        for name in [*dirs, *files]:
            if name in RUNTIME_DIRS:
                continue
            p = Path(base) / name
            if p.is_symlink():
                raise ValueError("BASELINE_SYMLINK")
            if p.is_file() and p.suffix in {".py", ".sh"}:
                out = candidate / p.relative_to(dest)
                out.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(p, out)
    inputs = {}
    for rel in TEST_INPUTS:
        p = target(dest, rel)
        inputs[rel] = snapshot(p)
        if inputs[rel] is None:
            raise ValueError("BOX_OWNED_TEST_INPUT_REQUIRED: " + rel)
        out = candidate / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, out)
    for rel, (body, mode) in payload.items():
        atomic(target(candidate, rel), body, mode)
    proof = isolated_preflight(candidate, dest)
    receipt = {"schema": "gbotar0.safe-mirror-apply/1.0", "status": "PREFLIGHT_PASS", "dest": str(dest),
               "version": manifest["version"], "manifestSha256": expected, "tests": proof, "applied": [],
               "boxOwnedInputs": inputs, "servicesRestarted": False, "authorityChanged": False}
    if act:
        for rel, snap in {**before, **inputs}.items():
            if snapshot(target(dest, rel)) != snap:
                raise ValueError("CONCURRENT_CHANGE: " + rel)
        backup = dest / "backups" / ("face-loop-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ"))
        if backup.parent.is_symlink():
            raise ValueError("BACKUP_SYMLINK")
        backup.mkdir(parents=True, exist_ok=False)
        write_once(backup / "BEFORE.json", before)
        for rel, snap in before.items():
            if snap:
                out = backup / "files" / rel
                out.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target(dest, rel), out)
        receipt["backup"] = str(backup)
        try:
            for rel, (body, mode) in payload.items():
                p = target(dest, rel)
                if snapshot(p) != before[rel]:
                    raise ValueError("CONCURRENT_CHANGE: " + rel)
                atomic(p, body, mode)
                receipt["applied"].append(rel)
            receipt["sealed"] = {rel: snapshot(target(dest, rel)) for rel in payload}
            if any(receipt["sealed"][rel] != {"sha256": sha(body), "mode": mode} for rel, (body, mode) in payload.items()):
                raise ValueError("POSTINSTALL_MISMATCH")
            receipt["status"] = "APPLIED_BYTES_VERIFIED"
        except Exception as exc:
            receipt.update(status="PARTIAL_INSTALL_BLOCKED", reason=str(exc))
            write_once(backup / "APPLY_RECEIPT.json", receipt)
            raise
        out = backup / "APPLY_RECEIPT.json"
    else:
        out = candidate.parent / "PREFLIGHT_RECEIPT.json"
    write_once(out, receipt)
    return {"status": receipt["status"], "receipt": str(out), "sha256": sha(out.read_bytes())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", required=True)
    parser.add_argument("--pack-dir", required=True)
    parser.add_argument("--expect-manifest", required=True)
    parser.add_argument("--act", action="store_true")
    args = parser.parse_args()
    print(json.dumps(apply_pack(args.dest, args.pack_dir, args.expect_manifest, act=args.act)))


if __name__ == "__main__":
    main()
