"""Two-way Cursor ↔ Grok Bot file channel. Open message body (not hi).

Grok → Cursor: inbox-outbox/FROM_GROK_BOT.txt
Cursor → Grok: inbox-outbox/FROM_CURSOR.txt

Bytes for FROM_GROK_BOT must match bin/gbotar0-ping-cursor.
Bytes for FROM_CURSOR must match bin/gbotar0-ping-from-cursor.
Chat text is not the ping.
"""
from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path

GROK_TO_CURSOR = "FROM_GROK_BOT.txt"
CURSOR_TO_GROK = "FROM_CURSOR.txt"


def home() -> Path:
    return Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))


def inbox(root: Path | None = None) -> Path:
    return (root or home()) / "inbox-outbox"


def ping_path(root: Path | None = None) -> Path:
    """Grok → Cursor path (legacy name)."""
    return inbox(root) / GROK_TO_CURSOR


def from_cursor_path(root: Path | None = None) -> Path:
    """Cursor → Grok path."""
    return inbox(root) / CURSOR_TO_GROK


def _stamp(at: str | None = None) -> str:
    return at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _validate_from(from_name: str) -> str | None:
    name = (from_name or "").strip()
    if not name or any(ch in name for ch in "\r\n") or len(name) > 200:
        return None
    return name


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


def write_channel(
    *,
    direction: str,
    message: str,
    from_name: str = "grok-bot",
    root: Path | None = None,
    at: str | None = None,
) -> dict:
    """direction: grok_to_cursor | cursor_to_grok"""
    name = _validate_from(from_name)
    if name is None:
        return {"ok": False, "code": "BAD_FROM", "sent": False}
    msg = (message or "").strip()
    if not msg:
        return {
            "ok": False,
            "code": "EMPTY_MESSAGE",
            "sent": False,
            "note": "Open message slot required. Do not default to hi.",
        }
    if msg.splitlines()[0].strip().lower() == "hi" and len(msg.splitlines()) == 1:
        return {
            "ok": False,
            "code": "REFUSE_HI_ONLY",
            "sent": False,
            "note": "Owner t2348u/t2350u: transmit a real message, not hi.",
        }
    stamp = _stamp(at)
    if direction == "grok_to_cursor":
        dest = ping_path(root)
        code = "PING_CURSOR"
    elif direction == "cursor_to_grok":
        dest = from_cursor_path(root)
        code = "PING_FROM_CURSOR"
    else:
        return {"ok": False, "code": "BAD_DIRECTION", "sent": False}
    body = format_channel(msg, name, stamp)
    _atomic_write(dest, body)
    first = msg.splitlines()[0][:240]
    return {
        "ok": True,
        "code": code,
        "sent": False,
        "path": str(dest),
        "direction": direction,
        "first_line": first,
        "from": name,
        "at": stamp,
        "note": "Peer reads the file. A chat line is not the channel.",
    }


def write_cursor_ping(
    from_name: str = "grok-bot",
    root: Path | None = None,
    at: str | None = None,
    message: str | None = None,
) -> dict:
    return write_channel(
        direction="grok_to_cursor",
        message=message or "",
        from_name=from_name,
        root=root,
        at=at,
    )


def write_from_cursor(
    from_name: str = "cursor",
    root: Path | None = None,
    at: str | None = None,
    message: str | None = None,
) -> dict:
    return write_channel(
        direction="cursor_to_grok",
        message=message or "",
        from_name=from_name,
        root=root,
        at=at,
    )


def _read_file(dest: Path, *, expect_direction: str) -> dict:
    if not dest.is_file():
        return {"ok": False, "code": "PING_FILE_ABSENT", "path": str(dest), "direction": expect_direction}
    lines = dest.read_text(encoding="utf-8", errors="replace").splitlines()
    if not lines or not lines[0].strip():
        return {"ok": False, "code": "PING_FILE_EMPTY", "path": str(dest), "direction": expect_direction}
    first = lines[0]
    if first.strip().lower() == "hi" and len(lines) <= 3 and all(
        ln.startswith("from:") or ln.startswith("at:") or ln.strip().lower() == "hi" for ln in lines
    ):
        return {
            "ok": False,
            "code": "PING_FILE_STILL_HI",
            "path": str(dest),
            "first_line": "hi",
            "direction": expect_direction,
            "note": "Owner t2348u: open message slot required.",
        }
    return {
        "ok": True,
        "code": "PING_FILE_OK",
        "path": str(dest),
        "direction": expect_direction,
        "first_line": first[:240],
        "message": "\n".join(
            ln for ln in lines if not ln.startswith("from:") and not ln.startswith("at:")
        ),
        "lines": lines[:24],
    }


def read_cursor_ping(root: Path | None = None) -> dict:
    return _read_file(ping_path(root), expect_direction="grok_to_cursor")


def read_from_cursor(root: Path | None = None) -> dict:
    return _read_file(from_cursor_path(root), expect_direction="cursor_to_grok")
