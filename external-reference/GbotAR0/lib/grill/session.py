"""Persist Grill-Me sessions in the app. Copy for future instruction."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from .questions import PROMPT, QUESTIONS

HOME = Path(__file__).resolve().parents[2]
TZ = ZoneInfo("America/Detroit")
STATE = HOME / "state" / "grill"
SESSIONS = STATE / "sessions"
DOCS = HOME / "docs" / "grill" / "sessions"
SKILLS = HOME / "skills" / "saved"


def _now() -> tuple[str, str]:
    from datetime import datetime

    now = datetime.now(TZ)
    stamp = now.strftime("%Y%m%dT%H%M%SET")
    iso = now.strftime("%Y-%m-%dT%H:%M:%S%z")
    return stamp, iso


def list_sessions() -> list[dict[str, Any]]:
    SESSIONS.mkdir(parents=True, exist_ok=True)
    rows = []
    for path in sorted(SESSIONS.glob("*.json"), reverse=True):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        rows.append(
            {
                "id": data.get("id") or path.stem,
                "at": data.get("at"),
                "goal": data.get("goal"),
                "path": str(path),
            }
        )
    return rows


def load(session_id: str | None = None) -> dict[str, Any]:
    if session_id:
        path = SESSIONS / f"{session_id}.json"
        if not path.is_file():
            matches = list(SESSIONS.glob(f"*{session_id}*.json"))
            path = matches[0] if matches else path
        if not path.is_file():
            return {"ok": False, "block_reason": f"unknown session: {session_id}"}
        data = json.loads(path.read_text(encoding="utf-8"))
        data["ok"] = True
        return data
    latest = STATE / "LATEST.json"
    if not latest.is_file():
        return {"ok": False, "block_reason": "no grill-me session yet"}
    data = json.loads(latest.read_text(encoding="utf-8"))
    data["ok"] = True
    return data


def start(goal: str = "") -> dict[str, Any]:
    stamp, iso = _now()
    card = {
        "ok": True,
        "schema": "gbotar0.grill/1.0",
        "id": stamp,
        "at": iso,
        "status": "open",
        "goal": goal,
        "prompt": PROMPT.strip(),
        "questions": QUESTIONS,
        "answers": {},
        "note": "LOOK. Interview before writing or executing a new routine. Not a gate.",
    }
    return card


def save(goal: str, answers: dict[str, Any], *, session_id: str | None = None) -> dict[str, Any]:
    stamp, iso = _now()
    sid = session_id or stamp
    missing = [q["id"] for q in QUESTIONS if not str(answers.get(q["id"]) or "").strip()]
    card = {
        "ok": True,
        "schema": "gbotar0.grill/1.0",
        "id": sid,
        "at": iso,
        "status": "saved" if not missing else "partial",
        "goal": goal,
        "answers": dict(answers),
        "missing": missing,
        "questions": QUESTIONS,
        "note": "Saved into the app. Copy under docs/grill/sessions and skills/saved. Not a gate.",
    }
    SESSIONS.mkdir(parents=True, exist_ok=True)
    DOCS.mkdir(parents=True, exist_ok=True)
    SKILLS.mkdir(parents=True, exist_ok=True)
    STATE.mkdir(parents=True, exist_ok=True)
    path = SESSIONS / f"{sid}.json"
    path.write_text(json.dumps(card, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (STATE / "LATEST.json").write_text(json.dumps(card, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    md = _render_md(card)
    (STATE / "LATEST.md").write_text(md, encoding="utf-8")
    (DOCS / f"{sid}.md").write_text(md, encoding="utf-8")
    (SKILLS / f"grill-{sid}.md").write_text(_render_skill(card), encoding="utf-8")
    card["paths"] = {
        "json": str(path),
        "docs": str(DOCS / f"{sid}.md"),
        "skill": str(SKILLS / f"grill-{sid}.md"),
        "latest": str(STATE / "LATEST.md"),
    }
    return card


def _render_md(card: dict[str, Any]) -> str:
    lines = [
        f"# Grill-Me {card.get('id')}",
        "",
        f"at: {card.get('at')}",
        f"goal: {card.get('goal')}",
        f"status: {card.get('status')}",
        "",
        "This session is explicit context. Bot must reference it. Not a gate.",
        "",
    ]
    answers = card.get("answers") or {}
    by_id = {q["id"]: q["ask"] for q in QUESTIONS}
    for qid, ask in by_id.items():
        lines.append(f"## {qid}")
        lines.append(ask)
        lines.append("")
        lines.append(str(answers.get(qid) or "_(unanswered)_"))
        lines.append("")
    return "\n".join(lines)


def _render_skill(card: dict[str, Any]) -> str:
    return (
        "---\n"
        f"name: grill-{card.get('id')}\n"
        f"description: Saved Grill-Me session. Explicit operational logic. Reference before new automation.\n"
        "---\n"
        f"{_render_md(card)}"
        "\nDo not invent hops that contradict these answers.\n"
    )
