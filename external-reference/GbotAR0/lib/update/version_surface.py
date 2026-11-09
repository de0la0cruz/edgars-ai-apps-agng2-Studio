"""Ship-time version surface. Face LOOK must not quote a stale banner or clock."""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from .index import HOME

_BANNER = re.compile(r"\b(\d+\.\d+\.\d+-[A-Za-z0-9][A-Za-z0-9._-]*)\b")
_FACE_STAMP = re.compile(
    r"^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)\s*(EDT|EST|ET)?$",
    re.I,
)
ET = ZoneInfo("America/Detroit")


def _first_banner(text: str) -> str | None:
    m = _BANNER.search(text or "")
    return m.group(1) if m else None


def parse_refreshed(raw: str | None) -> datetime | None:
    text = (raw or "").strip()
    if not text:
        return None
    m = _FACE_STAMP.match(text)
    if m:
        day, hour, minute, ampm = m.group(1), int(m.group(2)), int(m.group(3)), m.group(4).upper()
        if ampm == "PM" and hour != 12:
            hour += 12
        if ampm == "AM" and hour == 12:
            hour = 0
        try:
            return datetime.strptime(f"{day} {hour:02d}:{minute:02d}", "%Y-%m-%d %H:%M").replace(tzinfo=ET)
        except ValueError:
            return None
    try:
        iso = text.replace("Z", "+00:00")
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=ET)
        return dt.astimezone(ET)
    except ValueError:
        return None


def refreshed_ok(raw: str | None, *, now: datetime | None = None) -> bool:
    dt = parse_refreshed(raw)
    if not dt:
        return False
    clock = now or datetime.now(ET)
    if clock.tzinfo is None:
        clock = clock.replace(tzinfo=ET)
    return dt.astimezone(ET).date() == clock.astimezone(ET).date()


def check(home: Path | None = None, *, now: datetime | None = None) -> dict[str, Any]:
    root = home or HOME
    app = ""
    refreshed = ""
    app_path = root / "app.json"
    if app_path.is_file():
        try:
            payload = json.loads(app_path.read_text(encoding="utf-8"))
            app = str(payload.get("version") or "")
            refreshed = str(payload.get("refreshed") or "")
        except json.JSONDecodeError:
            app = ""
            refreshed = ""
    index = _first_banner((root / "INDEX.md").read_text(encoding="utf-8")) if (root / "INDEX.md").is_file() else None
    package = (
        _first_banner((root / "PACKAGE.md").read_text(encoding="utf-8")) if (root / "PACKAGE.md").is_file() else None
    )
    banners_ok = bool(app) and index == app and package == app
    stamp_ok = refreshed_ok(refreshed, now=now)
    ok = banners_ok and stamp_ok
    if not banners_ok:
        block = "VERSION_SURFACE_STALE"
    elif not stamp_ok:
        block = "REFRESHED_STALE"
    else:
        block = None
    rec: dict[str, Any] = {
        "schema": "gbotar0.version-surface/1.0",
        "green": False,
        "ok": ok,
        "app": app,
        "index": index,
        "package": package,
        "refreshed": refreshed or None,
        "refreshed_ok": stamp_ok,
        "block_reason": block,
        "never": [
            "quote stale INDEX banner",
            "ship with split versions",
            "quote a refreshed stamp the version did not bump",
        ],
    }
    return rec


def gate(home: Path | None = None) -> dict[str, Any] | None:
    rec = check(home)
    if rec.get("ok"):
        return None
    return rec
