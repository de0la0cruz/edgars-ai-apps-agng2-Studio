"""File channel between Cursor / GbotAR0 and the Muse app.

Muse → Cursor: muse/state/channel/FROM_MUSE.txt
Cursor → Muse: muse/state/channel/TO_MUSE.txt

A file write is not a chat send. There is no osascript and no paste into Muse.
"""
from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path

FROM_MUSE = "FROM_MUSE.txt"
TO_MUSE = "TO_MUSE.txt"


def home() -> Path:
    return Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))


def channel_dir(root: Path | None = None) -> Path:
    return (root or home()) / "muse" / "state" / "channel"


def _stamp(at: str | None = None) -> str:
    return at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _validate_from(from_name: str) -> str | None:
    name = (from_name or "").strip()
    if not name or any(ch in name for ch in "\r\n") or len(name) > 200:
        return None
    return name


def _reject_secret(message: str) -> str | None:
    if "Bearer " in message:
        return "NOTE_HAS_BEARER"
    return None


def format_channel(message: str, from_name: str, at: str) -> str:
    body = (message or "").rstrip("\n")
    if not body.strip():
        raise ValueError("empty channel message")
    return f"{body}\nfrom: {from_name}\nat: {at}\n"


def _atomic_write(dest: Path, body: str) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    tmp.write_text(body, encoding="utf-8")
    os.replace(tmp, dest)


def write_muse(
    *,
    direction: str,
    message: str,
    from_name: str,
    root: Path | None = None,
    at: str | None = None,
) -> dict:
    """direction: from_muse | to_muse. sent is always false."""
    name = _validate_from(from_name)
    if name is None:
        return {"ok": False, "code": "BAD_FROM", "sent": False}
    msg = (message or "").strip()
    if not msg:
        return {"ok": False, "code": "EMPTY_MESSAGE", "sent": False}
    secret = _reject_secret(msg)
    if secret:
        return {"ok": False, "code": secret, "sent": False}
    filename = FROM_MUSE if direction == "from_muse" else TO_MUSE
    if direction not in {"from_muse", "to_muse"}:
        return {"ok": False, "code": "BAD_DIRECTION", "sent": False}
    stamp = _stamp(at)
    dest = channel_dir(root) / filename
    body = format_channel(msg, name, stamp)
    _atomic_write(dest, body)
    return {
        "ok": True,
        "code": "FILE_WRITTEN",
        "sent": False,
        "direction": direction,
        "path": str(dest),
        "from": name,
        "at": stamp,
        "note": "File channel. Not a Muse chat send.",
    }


def read_muse(*, direction: str, root: Path | None = None) -> dict:
    filename = FROM_MUSE if direction == "from_muse" else TO_MUSE
    if direction not in {"from_muse", "to_muse"}:
        return {"ok": False, "code": "BAD_DIRECTION", "sent": False}
    dest = channel_dir(root) / filename
    if not dest.is_file():
        return {"ok": False, "code": "ABSENT", "sent": False, "path": str(dest)}
    text = dest.read_text(encoding="utf-8")
    return {
        "ok": True,
        "code": "FILE_READ",
        "sent": False,
        "direction": direction,
        "path": str(dest),
        "text": text,
    }
