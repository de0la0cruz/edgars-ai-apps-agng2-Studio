"""Standing Owner-word receipt. Create-once. Not a ninth routine."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HOME = Path(__file__).resolve().parents[2]
WORD_PATH = HOME / "state" / "spine" / "STANDING.WORD.json"


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_standing_word(path: Path | None = None) -> dict[str, Any] | None:
    p = path or WORD_PATH
    if not p.is_file():
        return None
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict) or not data.get("word"):
        return None
    return data


def record_standing_word(
    word: str,
    *,
    spine: str | None = None,
    home: Path | None = None,
) -> dict[str, Any]:
    named = (spine or "").strip()
    text = (word or "").strip()
    if not text:
        return {
            "schema": "gbotar0.standing-word/1.0",
            "ok": False,
            "green": False,
            "stop_reason": "NAME_A_WORD",
            "sentence": "need exact Owner word",
        }
    if not named:
        return {
            "schema": "gbotar0.standing-word/1.0",
            "ok": False,
            "green": False,
            "underspecified": True,
            "stop_reason": "NAME_THE_SPINE",
            "sentence": "standing law needs a named spine (end_id)",
        }
    dest = (home or HOME) / "state/spine/STANDING.WORD.json"
    existing = load_standing_word(dest)
    if existing and existing.get("spine") == named:
        return existing
    rec = {
        "schema": "gbotar0.standing-word/1.0",
        "ok": True,
        "green": False,
        "createOnce": True,
        "word": text,
        "spine": named,
        "at": _iso(),
        "admission": "standing-spine-law",
        "never": [
            "ninth routine",
            "whitelist --act on PASS/GREEN/LIVE/daemon",
            "generic yes",
        ],
    }
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
    return rec


def every_end_coupling(*, next_exact: str | None = None) -> dict[str, Any]:
    """Name the next hop after lane-close. Does not fire authority."""
    standing = load_standing_word()
    from .cursor import load_cursor

    cursor = load_cursor()
    nxt = next_exact or (cursor or {}).get("nextExact")
    if not standing:
        return {
            "schema": "gbotar0.every-end/1.0",
            "ok": True,
            "kind": "coupling",
            "green": False,
            "stop": True,
            "next_verb": "STOP",
            "reason": "standing-spine-law not on disk",
            "sentence": "every-end is memory until a create-once standing word names the spine",
        }
    if not nxt:
        return {
            "schema": "gbotar0.every-end/1.0",
            "ok": True,
            "kind": "coupling",
            "green": False,
            "stop": True,
            "next_verb": "STOP",
            "standing": standing,
            "reason": "nextExact not pinned",
            "sentence": "standing word present · pin nextExact before naming ir-tty",
        }
    return {
        "schema": "gbotar0.every-end/1.0",
        "ok": True,
        "kind": "coupling",
        "green": False,
        "stop": True,
        "acted": False,
        "next_verb": "ir-tty",
        "target": nxt,
        "standing": standing,
        "do_now": f"name look sequence ir-tty --key {nxt}",
        "do_not": "auto --act PASS/GREEN/LIVE/daemon · ninth routine",
        "sentence": f"every-end · next={nxt} · Owner-hop still required for authority",
    }


__all__ = ["WORD_PATH", "every_end_coupling", "load_standing_word", "record_standing_word"]
