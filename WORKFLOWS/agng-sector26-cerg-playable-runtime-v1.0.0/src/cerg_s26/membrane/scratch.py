"""Quota-bound, create-once, full-digest scratch handles for H2."""

from __future__ import annotations

import hashlib
import os
import stat
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .contracts import MembraneHold
from .h2_contracts import ScratchHandle, require_id


_DIRECTORY_FLAGS = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
_FILE_READ_FLAGS = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
_FILE_CREATE_FLAGS = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
_DOMAIN = b"agng.scratch-handle.v1\0"


def _read_fd(fd: int) -> bytes:
    chunks = []
    while True:
        chunk = os.read(fd, 64 * 1024)
        if not chunk:
            return b"".join(chunks)
        chunks.append(chunk)


class ScratchHandleStore:
    """Store opaque bytes below a pre-created per-run scratch capability."""

    def __init__(
        self,
        root: Path,
        *,
        run_id: str,
        max_item_bytes: int,
        max_total_bytes: int,
        ttl_seconds: int,
        preview_bytes: int = 160,
    ) -> None:
        if not isinstance(root, Path) or not root.is_absolute():
            raise ValueError("root must be an absolute Path")
        require_id(run_id, "run_id")
        for label, value in (
            ("max_item_bytes", max_item_bytes),
            ("max_total_bytes", max_total_bytes),
            ("ttl_seconds", ttl_seconds),
            ("preview_bytes", preview_bytes),
        ):
            if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
                raise ValueError(f"{label} must be positive")
        if max_item_bytes > max_total_bytes:
            raise ValueError("max_item_bytes cannot exceed max_total_bytes")
        self._root = root
        self._run_id = run_id
        self._max_item_bytes = max_item_bytes
        self._max_total_bytes = max_total_bytes
        self._ttl_seconds = ttl_seconds
        self._preview_bytes = preview_bytes

    def put(self, payload: bytes, *, now: datetime) -> ScratchHandle:
        if not isinstance(payload, bytes):
            raise TypeError("payload must be exact bytes")
        if len(payload) > self._max_item_bytes:
            raise MembraneHold("RESOURCE_HOLD", "scratch item exceeds admitted item quota")
        if now.tzinfo is None:
            raise ValueError("now must be timezone-aware")
        content_sha256 = hashlib.sha256(payload).hexdigest()
        handle_sha256 = hashlib.sha256(
            _DOMAIN + self._run_id.encode("utf-8") + b"\0" + bytes.fromhex(content_sha256)
        ).hexdigest()
        name = handle_sha256 + ".bin"
        root_fd = -1
        created_fd = -1
        created = False
        try:
            root_fd = os.open(str(self._root), _DIRECTORY_FLAGS)
            root_stat = os.fstat(root_fd)
            if not stat.S_ISDIR(root_stat.st_mode):
                raise MembraneHold("CUSTODY_HOLD", "scratch capability is not a directory")
            used = 0
            for entry in os.listdir(root_fd):
                if not entry.endswith(".bin"):
                    continue
                observed = os.stat(entry, dir_fd=root_fd, follow_symlinks=False)
                if not stat.S_ISREG(observed.st_mode):
                    raise MembraneHold("CUSTODY_HOLD", "scratch root contains a non-regular payload")
                used += observed.st_size
            try:
                created_fd = os.open(name, _FILE_CREATE_FLAGS, 0o600, dir_fd=root_fd)
                created = True
                if used + len(payload) > self._max_total_bytes:
                    raise MembraneHold("RESOURCE_HOLD", "scratch total quota would be exceeded")
                view = memoryview(payload)
                written = 0
                while written < len(view):
                    written += os.write(created_fd, view[written:])
                os.fsync(created_fd)
            except FileExistsError:
                existing_fd = os.open(name, _FILE_READ_FLAGS, dir_fd=root_fd)
                try:
                    existing = _read_fd(existing_fd)
                finally:
                    os.close(existing_fd)
                if existing != payload:
                    raise MembraneHold("CONFLICT", "scratch handle names different bytes")
            expires = now.astimezone(timezone.utc) + timedelta(seconds=self._ttl_seconds)
            return ScratchHandle(
                handle_sha256=handle_sha256,
                content_sha256=content_sha256,
                run_id=self._run_id,
                bytes=len(payload),
                expires_at=expires.isoformat().replace("+00:00", "Z"),
                preview_utf8=payload[: self._preview_bytes].decode("utf-8", errors="replace"),
                preview_evidentiary=False,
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
            raise MembraneHold("CUSTODY_HOLD", f"scratch staging failed: {error}") from error
        finally:
            if created_fd >= 0:
                os.close(created_fd)
            if root_fd >= 0:
                os.close(root_fd)
