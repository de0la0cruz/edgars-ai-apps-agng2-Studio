"""Bounded exact-byte reads and private, create-once run-local effects.

The effective local uid is trusted. These checks do not provide isolation from
another malicious process running as the same uid.
"""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import stat
from contextlib import contextmanager
from pathlib import Path

from .membrane.contracts import MembraneHold


def canonical(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def strict_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("duplicate JSON key")
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("nonfinite JSON")))


def verify_large_ref(reference):
    """Streaming exact-file verifier for the executable; never log its bytes."""
    if set(reference) != {"path", "sha256", "bytes"}:
        raise ValueError("exact executable reference required")
    path = physical(Path(reference["path"]))
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or before.st_size != reference["bytes"]:
            raise MembraneHold("BINDING_MISMATCH", "executable size/type mismatch")
        hashed = hashlib.sha256()
        while chunk := os.read(fd, 1024 * 1024):
            hashed.update(chunk)
        identity = lambda st: (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
        if (identity(before) != identity(os.fstat(fd)) or identity(before) != identity(path.stat())
                or hashed.hexdigest() != reference["sha256"]):
            raise MembraneHold("BINDING_MISMATCH", "executable drift")
    finally:
        os.close(fd)


def physical(path: Path) -> Path:
    path = path.absolute()
    if path.resolve(strict=True) != path:
        raise MembraneHold("BOUNDARY_RISK", "symlink or noncanonical path")
    return path


def contained(path: Path, root: Path) -> Path:
    path, root = physical(path), physical(root)
    if root not in path.parents:
        raise MembraneHold("BOUNDARY_RISK", "path is not strictly below admitted root")
    return path


def read_bytes(path: Path, limit: int = 4 * 1024 * 1024) -> bytes:
    path = physical(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or before.st_size > limit:
            raise MembraneHold("BOUNDARY_RISK", "artifact is not a bounded regular file")
        raw = bytearray()
        while len(raw) <= limit:
            chunk = os.read(fd, min(65536, limit + 1 - len(raw)))
            if not chunk:
                break
            raw.extend(chunk)
        after = os.fstat(fd)
        def identity(st):
            return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns, st.st_mode
        if identity(before) != identity(after) or identity(path.stat()) != identity(after) or len(raw) != before.st_size:
            raise MembraneHold("STALE_SNAPSHOT", "artifact changed during read")
        return bytes(raw)
    finally:
        os.close(fd)


def ref(path: Path) -> dict:
    raw = read_bytes(path)
    return {"path": str(physical(path)), "sha256": digest(raw), "bytes": len(raw)}


def verify_ref(reference: dict) -> bytes:
    if set(reference) != {"path", "sha256", "bytes"}:
        raise MembraneHold("BINDING_MISMATCH", "exact path/digest/bytes reference required")
    raw = read_bytes(Path(reference["path"]))
    if digest(raw) != reference["sha256"] or len(raw) != reference["bytes"]:
        raise MembraneHold("BINDING_MISMATCH", "artifact bytes do not match binding")
    return raw


class RunStore:
    """No constructor writes. Caller must supply an admitted private directory."""

    def __init__(self, root: Path):
        self.root = physical(root)
        st = self.root.stat()
        if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
            raise MembraneHold("BOUNDARY_RISK", "run-local staging must be owner-private")

    def path(self, name: str) -> Path:
        if not name or Path(name).name != name or name in {".", ".."}:
            raise MembraneHold("BOUNDARY_RISK", "flat run-local filename required")
        return self.root / name

    def write(self, name: str, raw: bytes) -> dict:
        path = self.path(name)
        dirfd = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            try:
                fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dirfd)
            except FileExistsError:
                if read_bytes(path) != raw:
                    raise MembraneHold("EFFECT_CONFLICT", "create-once bytes conflict")
                return ref(path)
            try:
                view = memoryview(raw)
                while view:
                    written = os.write(fd, view)
                    if written <= 0:
                        raise OSError("short write")
                    view = view[written:]
                os.fsync(fd)
            finally:
                os.close(fd)
            os.fsync(dirfd)
            return ref(path)
        finally:
            os.close(dirfd)

    @contextmanager
    def lock(self):
        fd = os.open(self.path("run.lock"), os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            os.close(fd)
            raise MembraneHold("RUN_BUSY", "another continuation holds the run lock") from error
        try:
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)
