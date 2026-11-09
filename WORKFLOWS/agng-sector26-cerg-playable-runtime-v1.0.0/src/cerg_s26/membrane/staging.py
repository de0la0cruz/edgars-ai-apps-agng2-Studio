"""Create-once staging beneath a pre-admitted run-local directory."""

from __future__ import annotations

import hashlib
import os
import stat
from pathlib import Path

from .contracts import MembraneHold, StagingResult, require_hex64


_DIRECTORY_FLAGS = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
_FILE_READ_FLAGS = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
_FILE_CREATE_FLAGS = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)


def _read_fd(fd: int) -> bytes:
    chunks = []
    while True:
        chunk = os.read(fd, 64 * 1024)
        if not chunk:
            return b"".join(chunks)
        chunks.append(chunk)


class CreateOnceStager:
    """Stage exact bytes without creating directories or overwriting a prior key."""

    def __init__(self, staging_root: Path) -> None:
        if not isinstance(staging_root, Path) or not staging_root.is_absolute():
            raise ValueError("staging_root must be an absolute Path")
        self._staging_root = staging_root

    def stage(self, *, idempotency_key: str, payload: bytes, expected_sha256: str) -> StagingResult:
        require_hex64(idempotency_key, "idempotency_key")
        require_hex64(expected_sha256, "expected_sha256")
        if not isinstance(payload, bytes):
            raise TypeError("payload must be exact bytes")
        observed = hashlib.sha256(payload).hexdigest()
        if observed != expected_sha256:
            raise MembraneHold("CITATION_MISMATCH", "payload digest differs from expected_sha256")
        name = f"{idempotency_key}.json"
        root_fd = -1
        created_fd = -1
        created = False
        try:
            root_fd = os.open(str(self._staging_root), _DIRECTORY_FLAGS)
            root_stat = os.fstat(root_fd)
            if not stat.S_ISDIR(root_stat.st_mode):
                raise MembraneHold("CUSTODY_HOLD", "staging capability is not a directory")
            try:
                created_fd = os.open(name, _FILE_CREATE_FLAGS, 0o600, dir_fd=root_fd)
                created = True
            except FileExistsError:
                existing_fd = os.open(name, _FILE_READ_FLAGS, dir_fd=root_fd)
                try:
                    existing = _read_fd(existing_fd)
                finally:
                    os.close(existing_fd)
                if existing != payload:
                    raise MembraneHold("CONFLICT", "idempotency key already names different bytes")
                return StagingResult(
                    terminal="EXACT_RESULT",
                    path=str(self._staging_root / name),
                    sha256=observed,
                    bytes=len(payload),
                    replayed=True,
                )
            view = memoryview(payload)
            written = 0
            while written < len(view):
                written += os.write(created_fd, view[written:])
            os.fsync(created_fd)
            return StagingResult(
                terminal="EXACT_RESULT",
                path=str(self._staging_root / name),
                sha256=observed,
                bytes=len(payload),
                replayed=False,
            )
        except MembraneHold:
            if created and root_fd >= 0:
                try:
                    os.unlink(name, dir_fd=root_fd)
                except OSError:
                    pass
            raise
        except (FileNotFoundError, NotADirectoryError, OSError) as error:
            if created and root_fd >= 0:
                try:
                    os.unlink(name, dir_fd=root_fd)
                except OSError:
                    pass
            raise MembraneHold("CUSTODY_HOLD", f"create-once staging failed: {error}") from error
        finally:
            if created_fd >= 0:
                os.close(created_fd)
            if root_fd >= 0:
                os.close(root_fd)

