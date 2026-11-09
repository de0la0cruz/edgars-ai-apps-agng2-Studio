"""Desktop CU provider rotation: Codex -> Grok -> Claude.

Owner t2007u: need NOT be Agentastic. If Agentastic is used: ONE pane per
provider only — never accumulate; reuse recorded pane; no newtab when known.
Keep existing seats as-is. Computer-use OK. Does not invent GREEN/LIVE.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from lean.paths import HOME, PROVIDER_STATE, SESSIONS, WATCH_DIR

ROTATION = ("Codex", "Grok", "Claude")
DEFAULT_CMDS = {
    "Codex": ["codex"],
    "Grok": ["grok"],
    "Claude": ["claude"],
}


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _load() -> dict[str, Any]:
    if PROVIDER_STATE.is_file():
        try:
            return json.loads(PROVIDER_STATE.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            pass
    return {
        "schema": "gbotar0.lean.provider_rotation/1.0",
        "rotation": list(ROTATION),
        "next": "Codex",
        "history": [],
        "panes": {},
        "agentasticPolicy": "one_pane_per_provider",
        "preferExternalCli": True,
    }


def _save(data: dict[str, Any]) -> None:
    PROVIDER_STATE.parent.mkdir(parents=True, exist_ok=True)
    data["atUtc"] = _iso()
    data.setdefault("agentasticPolicy", "one_pane_per_provider")
    data.setdefault("preferExternalCli", True)
    PROVIDER_STATE.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def peek_next() -> str:
    data = _load()
    nxt = str(data.get("next") or "Codex")
    return nxt if nxt in ROTATION else "Codex"


def advance(used: str | None = None) -> str:
    data = _load()
    cur = used or peek_next()
    if cur not in ROTATION:
        cur = "Codex"
    nxt = ROTATION[(ROTATION.index(cur) + 1) % len(ROTATION)]
    data["next"] = nxt
    hist = data.setdefault("history", [])
    hist.append({"used": cur, "atUtc": _iso()})
    data["history"] = hist[-24:]
    _save(data)
    if SESSIONS.is_file():
        text = SESSIONS.read_text(encoding="utf-8")
        text2 = re.sub(
            r"(Next to run:\s*\*\*)[^*]+(\*\*)",
            rf"\1{nxt}\2",
            text,
            count=1,
        )
        if text2 != text:
            SESSIONS.write_text(text2, encoding="utf-8")
    return nxt


def watch_prompt(*, chase_id: str, expect_sha: str | None, globs: list[str],
                 panes: list[str], write: bool = True) -> Path:
    from tower.storage import identifier, state_lock
    identifier(chase_id)
    provider = peek_next()
    path = WATCH_DIR / f"WATCH.{chase_id}.{provider}.md"
    if write:
        WATCH_DIR.mkdir(parents=True, exist_ok=True)
        lines = [
            f"# Prepared interpretation brief — {provider}",
            "", f"Chase: {chase_id}; exact pin: {expect_sha or 'UNBOUND'}.",
            "PREPARED_NOT_STARTED. This file does not launch a watcher.",
            "Use deterministic lean polling first. No model needed for unchanged state.",
            "Inspect only a changed or rejected evidence event. Keep current seats.",
            "Write a task-bound JSON receipt; DONE ping requires its full SHA-256.",
            "No new permissions, attestation, signing, dispatch or activation from this brief.",
            f"Recorded pane hints (not liveness proof): {', '.join(panes) or 'none'}",
            "Evidence hints (not completion proof):",
            *[f"- {g}" for g in globs],
        ]
        body = "\n".join(lines) + "\n"
        with state_lock(WATCH_DIR):
            if path.exists():
                if path.read_text(encoding="utf-8") != body:
                    raise ValueError("WATCH_BRIEF_CONFLICT_NO_OVERWRITE")
            else:
                with path.open("x", encoding="utf-8") as stream:
                    stream.write(body)
    return path


def open_watcher(*, chase_id: str, expect_sha: str | None = None,
                 globs: list[str] | None = None, panes: list[str] | None = None,
                 act: bool = False, allow_agentastic_newtab: bool = False) -> dict[str, Any]:
    """Prepare only; process creation requires a separate supported launch adapter."""
    from tower.storage import read_json, identifier
    from lean.paths import CHASE_DIR
    identifier(chase_id)
    card = read_json(CHASE_DIR / f"{chase_id}.json")
    pin = card.get("pin") or {}
    if expect_sha and expect_sha != pin.get("sha256"):
        return {"ok": False, "status": "BLOCKED", "reason": "WATCH_PIN_MISMATCH", "acted": False}
    if allow_agentastic_newtab:
        return {"ok": False, "status": "BLOCKED", "reason": "NO_IMPLICIT_PANE_CREATION", "acted": False}
    prompt = watch_prompt(chase_id=chase_id, expect_sha=pin.get("sha256"),
                          globs=globs if globs is not None else card.get("globs") or [],
                          panes=panes if panes is not None else card.get("panes") or [],
                          write=act)
    return {"schema": "gbotar0.lean.provider_prepare/2.0", "ok": True, "look": not act,
            "status": "PREPARED_NOT_STARTED" if act else "NOT_STARTED",
            "provider": peek_next(), "prompt": str(prompt), "promptWritten": act,
            "acted": False, "processStarted": False, "providerRotated": False,
            "next_verb": "lean run --act",
            "sentence": "Use deterministic polling; model interpretation is optional, separately launched."}
