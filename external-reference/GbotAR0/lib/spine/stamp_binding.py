"""stamp-binding — Owner-hop create-once binding. Distinct from HOLDed may-act stamp / Path-1."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .standing import record_standing_word

HOME = Path(__file__).resolve().parents[2]
BIND_DIR = HOME / "state" / "spine" / "bindings"
_ADMIT = re.compile(r"\badmit\s+(\S+)", re.I)
_EVERY = re.compile(r"execute next on every end", re.I)


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def stamp_binding(
    *,
    word: str = "",
    end_id: str = "",
    path: str | Path | None = None,
    ics_ic: str = "Owner",
    standing: bool = False,
    act: bool = False,
) -> dict[str, Any]:
    text = (word or "").strip()
    named = (end_id or "").strip()
    admit = _ADMIT.search(text)
    if admit and not named:
        named = admit.group(1)
    if not text:
        return {
            "schema": "gbotar0.stamp-binding/1.0",
            "ok": False,
            "green": False,
            "look": True,
            "acted": False,
            "stop_reason": "NAME_OWNER_WORD",
            "sentence": "stamp-binding needs exact Owner word (admit <end> [IR|sha])",
            "never": ["may-act stamp ALLOW-as-fire", "Path-1", "Relay as AEN"],
        }
    if str(ics_ic or "").strip().lower() not in {"owner", "ic=owner", "ic"}:
        return {
            "schema": "gbotar0.stamp-binding/1.0",
            "ok": False,
            "green": False,
            "look": True,
            "acted": False,
            "stop_reason": "ICS_IC_REQUIRED",
            "sentence": "ICS: IC=Owner word present. Ops may type/spool only.",
        }
    if not named:
        return {
            "schema": "gbotar0.stamp-binding/1.0",
            "ok": False,
            "green": False,
            "look": True,
            "acted": False,
            "underspecified": True,
            "stop_reason": "NAME_THE_END",
            "sentence": "approve_gate-grade: named end + bytes",
        }
    src = Path(path).expanduser() if path else None
    digest = _sha(src.read_bytes()) if src and src.is_file() else None
    if not act:
        return {
            "schema": "gbotar0.stamp-binding/1.0",
            "ok": True,
            "look": True,
            "acted": False,
            "green": False,
            "would": f"create-once binding for {named}",
            "word": text,
            "end_id": named,
            "path": str(src) if src else None,
            "sha256": digest,
            "ics_ic": "Owner",
            "next_verb": "STOP",
            "sentence": f"LOOK stamp-binding {named} — pass --act with the same Owner word",
            "never": ["may-act stamp ALLOW-as-fire", "Path-1", "Relay as AEN approve"],
        }
    if standing or _EVERY.search(text):
        rec_word = record_standing_word(text, spine=named)
        if not rec_word.get("ok"):
            return rec_word
    dest = BIND_DIR / f"{named}.{_iso().replace(':', '')}.json"
    if BIND_DIR.is_dir():
        for prev in BIND_DIR.glob(f"{named}.*.json"):
            try:
                old = json.loads(prev.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                old = {}
            if old.get("end_id") == named:
                return {
                    "schema": "gbotar0.stamp-binding/1.0",
                    "ok": True,
                    "acted": False,
                    "green": False,
                    "createOnce": True,
                    "path": str(prev),
                    "end_id": named,
                    "sentence": f"create-once already present {prev.name}",
                    "existing": True,
                }
    payload = {
        "schema": "gbotar0.stamp-binding/1.0",
        "ok": True,
        "green": False,
        "live": False,
        "createOnce": True,
        "end_id": named,
        "word": text,
        "ics_ic": "Owner",
        "source_path": str(src) if src else None,
        "source_sha256": digest,
        "at": _iso(),
        "topology": "Gate4Pred",
        "subject": "Binding",
        "never": ["Path-1", "Relay as AEN approve", "invent GREEN"],
    }
    BIND_DIR.mkdir(parents=True, exist_ok=True)
    blob = json.dumps(payload, indent=2) + "\n"
    dest.write_text(blob, encoding="utf-8")
    payload["path"] = str(dest)
    payload["sha256"] = _sha(blob.encode("utf-8"))
    payload["acted"] = True
    payload["sentence"] = f"BINDING {named} create-once · not GREEN"
    return payload


__all__ = ["stamp_binding"]
