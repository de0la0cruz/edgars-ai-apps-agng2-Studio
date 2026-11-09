"""Truth-neutral H1 contracts with no filesystem effects."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Optional, Tuple


HEX64 = re.compile(r"^[0-9a-f]{64}$")
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
SUPPORTED_STATUSES = frozenset({"SUPPORTED", "PENDING_UNSUPPORTED"})


class MembraneHold(RuntimeError):
    """A typed, fail-closed membrane terminal."""

    def __init__(self, terminal: str, message: str) -> None:
        super().__init__(message)
        self.terminal = terminal


def require_hex64(value: str, label: str) -> None:
    if not isinstance(value, str) or HEX64.fullmatch(value) is None:
        raise ValueError(f"{label} must be lowercase SHA-256")


def require_relative_source_path(value: str) -> Tuple[str, ...]:
    if not isinstance(value, str) or not value or "\\" in value:
        raise ValueError("archive_relative_path must be non-empty POSIX relative text")
    candidate = PurePosixPath(value)
    if candidate.is_absolute() or any(part in ("", ".", "..") for part in candidate.parts):
        raise ValueError("archive_relative_path must not escape the frozen archive")
    return candidate.parts


@dataclass(frozen=True)
class CatalogEntry:
    witness_id: str
    archive_relative_path: str
    source_sha256: str
    bytes: int
    media_type: str
    admission_status: str
    device: int
    inode: int
    mtime_ns: int

    def __post_init__(self) -> None:
        if not isinstance(self.witness_id, str) or ID.fullmatch(self.witness_id) is None:
            raise ValueError("witness_id is invalid")
        require_relative_source_path(self.archive_relative_path)
        require_hex64(self.source_sha256, "source_sha256")
        if isinstance(self.bytes, bool) or not isinstance(self.bytes, int) or self.bytes < 0:
            raise ValueError("bytes must be a non-negative integer")
        if not isinstance(self.media_type, str) or not self.media_type:
            raise ValueError("media_type is required")
        if self.admission_status not in SUPPORTED_STATUSES:
            raise ValueError("admission_status is not recognized")
        for label, value in (
            ("device", self.device),
            ("inode", self.inode),
            ("mtime_ns", self.mtime_ns),
        ):
            if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                raise ValueError(f"{label} must be a non-negative integer")


@dataclass(frozen=True)
class FrozenCatalog:
    snapshot_sha256: str
    source_archive_canon_sha256: str
    entries: Tuple[CatalogEntry, ...]

    def __post_init__(self) -> None:
        require_hex64(self.snapshot_sha256, "snapshot_sha256")
        require_hex64(self.source_archive_canon_sha256, "source_archive_canon_sha256")
        if not self.entries:
            raise ValueError("a missing or empty frozen catalog is not successful inventory")
        witness_ids = [entry.witness_id for entry in self.entries]
        paths = [entry.archive_relative_path for entry in self.entries]
        if len(witness_ids) != len(set(witness_ids)):
            raise ValueError("catalog witness_id values must be unique")
        if len(paths) != len(set(paths)):
            raise ValueError("catalog source paths must be unique")


@dataclass(frozen=True)
class WindowResult:
    terminal: str
    witness_id: str
    source_sha256: str
    offset_unit: str
    start_byte: int
    end_byte: int
    raw_span_sha256: str
    raw_bytes: bytes
    next_cursor: Optional[int]


@dataclass(frozen=True)
class StagingResult:
    terminal: str
    path: str
    sha256: str
    bytes: int
    replayed: bool

