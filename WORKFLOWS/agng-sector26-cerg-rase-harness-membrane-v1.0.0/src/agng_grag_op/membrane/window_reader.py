"""Descriptor-safe bounded reads from a frozen source witness."""

from __future__ import annotations

import hashlib
import os
import stat
from pathlib import Path

from .catalog import CatalogAdapter
from .contracts import MembraneHold, WindowResult, require_relative_source_path


_DIRECTORY_FLAGS = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
_FILE_FLAGS = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)


def _identity(value: os.stat_result) -> tuple:
    return (value.st_dev, value.st_ino, value.st_size, value.st_mtime_ns)


class BoundedWindowReader:
    """Read one exact byte window; never load the whole source to slice it."""

    def __init__(self, source_root: Path, catalog: CatalogAdapter, *, max_window_bytes: int) -> None:
        if not isinstance(source_root, Path) or not source_root.is_absolute():
            raise ValueError("source_root must be an absolute Path")
        if isinstance(max_window_bytes, bool) or not isinstance(max_window_bytes, int) or max_window_bytes <= 0:
            raise ValueError("max_window_bytes must be positive")
        self._source_root = source_root
        self._catalog = catalog
        self._max_window_bytes = max_window_bytes

    def read(self, witness_id: str, *, start_byte: int, length: int, offset_unit: str) -> WindowResult:
        if offset_unit != "UTF8_BYTE":
            raise MembraneHold("BOUNDARY_RISK", "only explicit UTF8_BYTE windows are accepted")
        if isinstance(start_byte, bool) or not isinstance(start_byte, int) or start_byte < 0:
            raise MembraneHold("BOUNDARY_RISK", "start_byte must be non-negative")
        if isinstance(length, bool) or not isinstance(length, int) or length <= 0:
            raise MembraneHold("BOUNDARY_RISK", "window length must be positive")
        if length > self._max_window_bytes:
            raise MembraneHold("RESOURCE_HOLD", "window exceeds admitted byte limit")

        entry = self._catalog.get(witness_id)
        if entry.admission_status != "SUPPORTED":
            raise MembraneHold("UNSUPPORTED_FORMAT", "witness remains retained but unsupported")
        parts = require_relative_source_path(entry.archive_relative_path)
        root_fd = -1
        parent_fd = -1
        file_fd = -1
        try:
            root_fd = os.open(str(self._source_root), _DIRECTORY_FLAGS)
            parent_fd = root_fd
            for part in parts[:-1]:
                child_fd = os.open(part, _DIRECTORY_FLAGS, dir_fd=parent_fd)
                if parent_fd != root_fd:
                    os.close(parent_fd)
                parent_fd = child_fd
            file_fd = os.open(parts[-1], _FILE_FLAGS, dir_fd=parent_fd)
            before = os.fstat(file_fd)
            expected = (entry.device, entry.inode, entry.bytes, entry.mtime_ns)
            if not stat.S_ISREG(before.st_mode) or _identity(before) != expected:
                raise MembraneHold("STALE_SNAPSHOT", "source identity differs from frozen witness")
            end_byte = start_byte + length
            if end_byte > entry.bytes:
                raise MembraneHold("BOUNDARY_RISK", "window exceeds source extent")
            raw = os.pread(file_fd, length, start_byte)
            if len(raw) != length:
                raise MembraneHold("STALE_SNAPSHOT", "bounded read returned fewer bytes than admitted")
            after = os.fstat(file_fd)
            path_after = os.stat(parts[-1], dir_fd=parent_fd, follow_symlinks=False)
            if _identity(after) != expected or _identity(path_after) != expected:
                raise MembraneHold("STALE_SNAPSHOT", "source changed or path was replaced during read")
            return WindowResult(
                terminal="EXACT_RESULT",
                witness_id=entry.witness_id,
                source_sha256=entry.source_sha256,
                offset_unit=offset_unit,
                start_byte=start_byte,
                end_byte=end_byte,
                raw_span_sha256=hashlib.sha256(raw).hexdigest(),
                raw_bytes=raw,
                next_cursor=end_byte if end_byte < entry.bytes else None,
            )
        except MembraneHold:
            raise
        except (FileNotFoundError, NotADirectoryError, OSError) as error:
            raise MembraneHold("BOUNDARY_RISK", f"descriptor-safe source open failed: {error}") from error
        finally:
            if file_fd >= 0:
                os.close(file_fd)
            if parent_fd >= 0 and parent_fd != root_fd:
                os.close(parent_fd)
            if root_fd >= 0:
                os.close(root_fd)

