"""Cursor → Grok Bot. CoreGraphics paste into the one on-screen Grok Bot window.

PASTE_POSTED is not sent. The window title is the app name, not the chat name.
osascript is refused: AE_HANG.
"""
from __future__ import annotations

import json
import os
import subprocess
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIST_SWIFT = HERE / "list_windows.swift"
POST_SWIFT = HERE / "post_ping.swift"
OWNER = "Grok Bot"
ALLOWED_NAMES = {"", "Grok Bot", "GbotAR0 · Agentastic Relay"}
MIN_W = 400.0
MIN_H = 400.0
COOLDOWN_S = 30.0

DEFAULT_NOTE = """\
Two-way open-message channel in GbotAR0 (Owner t2348u–t2350u). Messages free both ways. Not hi.

Grok → Cursor (file):
gbotar0 ping-cursor --from "GbotAR0 · Agentastic Relay" --message "…"
MCP: ping_cursor(from_name, message) → inbox-outbox/FROM_GROK_BOT.txt

Cursor → Grok (file):
gbotar0 ping-from-cursor --from "Cursor" --message "…"
MCP: ping_from_cursor(from_name, message) → inbox-outbox/FROM_CURSOR.txt

Cursor → Grok (paste hop): MCP ping_grok(note="…"). PASTE_POSTED ≠ sent.

Read: gbotar0 read-channel grok|cursor

Plugin URL (no token):
https://edgars-mac-mini.tail9ff217.ts.net/bridge/mcp
Auth: state/wf/mcp.bearer — do not paste it.
Debug: gbotar0 bridge doctor
"""


def home() -> Path:
    return Path(os.environ.get("GBOTAR0_HOME", HERE.parents[1]))


def state_dir() -> Path:
    path = home() / "state" / "bridge"
    path.mkdir(parents=True, exist_ok=True)
    return path


def composer_point(bounds: dict) -> tuple[float, float]:
    return (
        float(bounds["x"]) + float(bounds["width"]) * 0.62,
        float(bounds["y"]) + float(bounds["height"]) - 48.0,
    )


def classify(rows: list[dict]) -> dict:
    wins = []
    for row in rows:
        if str(row.get("owner") or "") != OWNER:
            continue
        if int(row.get("layer") or 0) != 0:
            continue
        if float(row.get("width") or 0) < MIN_W or float(row.get("height") or 0) < MIN_H:
            continue
        wins.append(row)
    if not wins:
        return {"ok": False, "code": "NO_WINDOW", "sent": False, "windows": 0}
    if len(wins) != 1:
        return {"ok": False, "code": "WRONG_CHAT", "sent": False, "windows": len(wins)}
    window = wins[0]
    name = str(window.get("name") or "")
    if name not in ALLOWED_NAMES:
        return {"ok": False, "code": "WRONG_CHAT", "sent": False, "window_name": name, "windows": 1}
    x, y = composer_point(window)
    return {
        "ok": True,
        "code": "WOULD_PASTE",
        "sent": False,
        "windows": 1,
        "window_name": name,
        "chat_title": "unreadable",
        "bounds": {
            "x": float(window["x"]),
            "y": float(window["y"]),
            "width": float(window["width"]),
            "height": float(window["height"]),
        },
        "point": {"x": x, "y": y},
        "note": "Window title is Grok Bot. The chat title is not on the window. One window is the gate.",
    }


def list_windows() -> dict:
    try:
        proc = subprocess.run(
            ["swift", str(LIST_SWIFT)],
            capture_output=True,
            text=True,
            timeout=25,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "code": "SWIFT_FAILED", "sent": False, "error": "timeout"}
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()[-400:]
        return {"ok": False, "code": "SWIFT_FAILED", "sent": False, "error": err}
    try:
        rows = json.loads(proc.stdout or "[]")
    except json.JSONDecodeError:
        return {"ok": False, "code": "SWIFT_FAILED", "sent": False, "error": "bad json"}
    if not isinstance(rows, list):
        return {"ok": False, "code": "SWIFT_FAILED", "sent": False, "error": "not a list"}
    card = classify(rows)
    card["ok"] = card.get("code") == "WOULD_PASTE"
    return card


def _last_path() -> Path:
    return state_dir() / "LAST.json"


def _cooldown_block(force: bool) -> dict | None:
    if force or not _last_path().is_file():
        return None
    try:
        last = json.loads(_last_path().read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if last.get("code") != "PASTE_POSTED":
        return None
    age = time.time() - _last_path().stat().st_mtime
    if age >= COOLDOWN_S:
        return None
    return {
        "ok": False,
        "code": "PING_COOLDOWN",
        "sent": False,
        "age_s": int(age),
        "note": "Wait. Do not paste again. PASTE_POSTED is not sent.",
    }


def _note(note: str) -> dict | str:
    text = (note or "").strip() or DEFAULT_NOTE.strip()
    secret = ""
    path = home() / "state" / "wf" / "mcp.bearer"
    if path.is_file():
        secret = path.read_text(encoding="utf-8").strip()
    if "Bearer " in text or (secret and secret in text):
        return {"ok": False, "code": "NOTE_HAS_BEARER", "sent": False}
    if len(text) > 1200:
        return {"ok": False, "code": "NOTE_TOO_LONG", "sent": False}
    return text


def _record(card: dict) -> dict:
    safe = {k: v for k, v in card.items() if k != "note_body"}
    _last_path().write_text(json.dumps(safe, indent=2) + "\n", encoding="utf-8")
    log = state_dir() / "bridge.log"
    line = f"{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} {safe.get('code')} windows={safe.get('windows')}\n"
    with log.open("a", encoding="utf-8") as handle:
        handle.write(line)
    return card


def _post(x: float, y: float) -> dict:
    proc = subprocess.run(
        ["swift", str(POST_SWIFT), str(x), str(y)],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    if proc.returncode != 0:
        err = (proc.stderr or "").strip()[-400:]
        code = "CLICK_FAILED" if "CLICK_FAILED" in err else "SWIFT_FAILED"
        return {"ok": False, "code": code, "sent": False, "error": err}
    return {"ok": True, "code": "PASTE_POSTED", "sent": False}


def ping_grok(
    *,
    dry: bool = False,
    note: str = "",
    force: bool = False,
    osascript: bool = False,
) -> dict:
    if osascript:
        return _record({
            "ok": False,
            "code": "AE_HANG",
            "sent": False,
            "note": "osascript is not a path. CoreGraphics only.",
        })
    blocked = _cooldown_block(force)
    if blocked and not dry:
        return _record(blocked)
    text = _note(note)
    if isinstance(text, dict):
        return _record(text)
    look = list_windows()
    if look.get("code") != "WOULD_PASTE":
        return _record(look)
    if dry:
        look["code"] = "WOULD_PASTE"
        look["dry"] = True
        return _record(look)
    point = look["point"]
    old = subprocess.run(["pbpaste"], capture_output=True).stdout
    try:
        subprocess.run(["pbcopy"], input=text.encode(), check=True)
        posted = _post(float(point["x"]), float(point["y"]))
    finally:
        subprocess.run(["pbcopy"], input=old)
    look.update(posted)
    look["sent"] = False
    if posted.get("code") == "PASTE_POSTED":
        look["note"] = "PASTE_POSTED ≠ sent. Proof is ping_cursor from the chat. Composer still holding text is COMPOSER_STAGED."
    return _record(look)
