"""LOOK: open commission body. Cite hash is not the program.

Failure mode: CITE_HASH_NOT_OPEN_BODY (aka GAP_NEXT_DISPLACES_COMMISSION).
Pin the file, print authorOffice / what / producerMust / next.
A later gap's next.Owner is not the standing work order.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .decision import decision, sentence_of
from .pin import pin

HERE = Path(__file__).resolve().parent
HOME = HERE.parents[1]
CONFIG = HOME / "config/open-body.v1.json"
LAST = HOME / "state/open-body/LAST.json"
BIND = HOME / "config/worktree.bind.json"

FAILURE = "CITE_HASH_NOT_OPEN_BODY"
ALIAS = "GAP_NEXT_DISPLACES_COMMISSION"


def _worktree() -> Path:
    data = json.loads(BIND.read_text(encoding="utf-8"))
    return Path(str(data["worktree"])).expanduser()


def _load_catalog() -> dict[str, Any]:
    return json.loads(CONFIG.read_text(encoding="utf-8"))


def _walk(obj: Any, key: str) -> Any:
    cur = obj
    for part in key.split("."):
        if not isinstance(cur, dict):
            raise KeyError(key)
        cur = cur.get(part)
    return cur


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _open_packet(worktree: Path, spec: dict[str, Any]) -> dict[str, Any]:
    rel = spec["path"]
    target = worktree / rel
    rec = pin(target, expect=spec["expect"])
    opened: dict[str, Any] = {}
    missing_keys: list[str] = []
    body = None
    if target.is_file():
        try:
            body = json.loads(target.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            missing_keys.append(f"JSON {exc}")
    for key in spec.get("mustOpen") or []:
        if body is None:
            missing_keys.append(key)
            continue
        try:
            opened[key] = _walk(body, key)
        except KeyError:
            missing_keys.append(key)
    return {
        "role": spec.get("role"),
        "path": str(target),
        "relpath": rel,
        "expect": spec["expect"],
        "pin": rec,
        "match": bool(rec.get("match")),
        "digest": rec.get("sha256") or (_sha256(target) if target.is_file() else None),
        "opened": opened,
        "missing_keys": missing_keys,
        "body_open": bool(opened) and not missing_keys and bool(rec.get("match")),
        "note": spec.get("note"),
    }


def open_body(name: str = "S13B") -> dict[str, Any]:
    catalog = _load_catalog()
    key = (name or catalog.get("defaultSet") or "S13B").strip()
    if key in {"-h", "--help", "help"}:
        key = "S13B"
    sets = catalog.get("sets") or {}
    spec = sets.get(key.upper() if key.upper() in sets else key)
    if spec is None:
        card = decision(
            identity=key,
            provenance="open-body",
            lifecycle=FAILURE,
            next_verb="STOP",
            stop_reason="UNKNOWN_OPEN_BODY_SET",
        )
        card["ok"] = False
        card["sentence"] = sentence_of(card)
        return card

    worktree = _worktree()
    program = [_open_packet(worktree, item) for item in spec.get("program") or []]
    gap = [_open_packet(worktree, item) for item in spec.get("gapNotProgram") or []]
    all_packets = program + gap
    program_open = all(item.get("body_open") for item in program) if program else False
    misses = [
        item
        for item in all_packets
        if not item.get("match") or item.get("missing_keys")
    ]
    lifecycle = "BODY_OPEN" if program_open and not misses else FAILURE
    card = decision(
        identity=key,
        provenance="open-body",
        lifecycle=lifecycle,
        next_verb="STOP",
        stop_reason=None if lifecycle == "BODY_OPEN" else FAILURE,
        failure_mode=FAILURE,
        also_known_as=ALIAS,
        law=catalog.get("law"),
        refuse_first_verbs=catalog.get("refuseFirstVerbs"),
        program=program,
        gap_not_program=gap,
        program_is=program[0]["relpath"] if program else None,
        gap_next_is_not_the_program=True,
        cite_is_not_open=True,
    )
    card["ok"] = lifecycle == "BODY_OPEN"
    card["match"] = card["ok"]
    card["sentence"] = (
        f"{key} · lifecycle={lifecycle} · next=STOP · "
        f"{'commission body open' if card['ok'] else 'cite hash is not the program'}"
    )
    LAST.parent.mkdir(parents=True, exist_ok=True)
    LAST.write_text(
        json.dumps(
            {
                "schema": "gbotar0.open-body.last/1.0",
                "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "set": key,
                "failure_mode": FAILURE,
                "lifecycle": lifecycle,
                "program_open": program_open,
                "packets": [
                    {
                        "role": p.get("role"),
                        "path": p.get("relpath"),
                        "digest": p.get("digest"),
                        "body_open": p.get("body_open"),
                    }
                    for p in all_packets
                ],
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    card["last"] = str(LAST)
    return card


def last_open() -> dict[str, Any] | None:
    if not LAST.is_file():
        return None
    try:
        data = json.loads(LAST.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


__all__ = ["ALIAS", "FAILURE", "last_open", "open_body"]
