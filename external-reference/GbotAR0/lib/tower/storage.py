"""Bounded JSON, exact digests and atomic single-writer state updates."""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import tempfile
from contextlib import contextmanager
from pathlib import Path


def identifier(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,179}", value) or ".." in value:
        raise ValueError("INVALID_IDENTIFIER")
    return value


def full_sha(value: str) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(r"[0-9a-f]{64}", value))


def digest(path: Path) -> str | None:
    try:
        h = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                h.update(chunk)
        return h.hexdigest()
    except (OSError, ValueError):
        return None


def read_json(path: Path, limit: int = 2 * 1024 * 1024) -> dict:
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError("JSON_SIZE_LIMIT")
    obj = json.loads(data)
    if not isinstance(obj, dict):
        raise ValueError("JSON_OBJECT_REQUIRED")
    return obj


def atomic_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".pending-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, sort_keys=True, indent=2, allow_nan=False)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)  # Only our own unpublished temporary file.


@contextmanager
def state_lock(root: Path):
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".writer.lock").open("a") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(stream, fcntl.LOCK_UN)


def bound_receipt(path: Path, expected: str, *, run_id: str, message_id: str | None = None) -> dict:
    if not full_sha(expected):
        raise ValueError("FULL_RECEIPT_SHA_REQUIRED")
    # Hash and decode the same bounded read (no hash/read race).
    with path.open("rb") as stream:
        raw = stream.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise ValueError("RECEIPT_SIZE_LIMIT")
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("RECEIPT_SHA_MISMATCH")
    obj = json.loads(raw)
    if not isinstance(obj, dict):
        raise ValueError("RECEIPT_OBJECT_REQUIRED")
    subject = obj.get("runId") or obj.get("run_id") or obj.get("chaseId")
    if subject != run_id and not (message_id and obj.get("message_id") == message_id):
        raise ValueError("RECEIPT_SUBJECT_MISMATCH")
    status = obj.get("lifecycle") or obj.get("status")
    if status not in {"DONE", "PASS", "TERMINAL_PASS", "success"}:
        raise ValueError("RECEIPT_NOT_TERMINAL_SUCCESS")
    return obj
