"""Content-addressed receipt writer for noncanonical outputs."""

from __future__ import annotations

import json
import os
import hashlib
import tempfile
from pathlib import Path

from .contracts import canonical_digest


def write_atomic_json(path: Path, value: dict) -> dict:
    """Compatibility name with B3 create-once semantics; never replaces bytes."""
    written = write_atomic_json_create_once(path, value)
    return {**written, "canonical_digest": canonical_digest(value)}


class ReceiptConflict(RuntimeError):
    pass


def canonical_json_file_bytes(value: dict) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode(
        "utf-8"
    )


def write_atomic_bytes_create_once(path: Path, payload: bytes) -> dict:
    """Atomically create ``path`` without an exists-then-replace race.

    A byte-identical predecessor is a read-only no-op. Different bytes at the
    same identity are a hard conflict and are never overwritten.
    """

    path.parent.mkdir(parents=True, exist_ok=True)
    incoming = hashlib.sha256(payload).hexdigest()
    descriptor, temporary = tempfile.mkstemp(prefix=path.name + ".", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        try:
            os.link(temporary, path)
            created = True
        except FileExistsError:
            created = False
            existing = hashlib.sha256(path.read_bytes()).hexdigest()
            if existing != incoming:
                raise ReceiptConflict(
                    f"create-once identity conflict: path={path} "
                    f"existing={existing} incoming={incoming}"
                )
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return {
        "path": str(path),
        "sha256": incoming,
        "bytes": len(payload),
        "created": created,
        "identical_noop": not created,
    }


def write_atomic_json_create_once(path: Path, value: dict) -> dict:
    return write_atomic_bytes_create_once(path, canonical_json_file_bytes(value))
