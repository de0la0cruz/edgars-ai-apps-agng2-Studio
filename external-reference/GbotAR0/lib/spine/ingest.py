"""look ingest-lane-report — STATUS/PROOF → ordered pin list. No prose verify."""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from .grammar import classify_utterance

_FIELD = re.compile(r"^(STATUS|GOAL|DELTA|PROOF|NEXT)\s*:\s*(.+)$", re.I | re.M)
_SHA = re.compile(r"\b(?:sha256:)?([0-9a-fA-F]{8,64})\b")


def ingest_lane_report(
    text: str = "",
    *,
    path: str | Path | None = None,
    pin_path: str | Path | None = None,
) -> dict[str, Any]:
    body = (text or "").strip()
    src = None
    if path:
        p = Path(path).expanduser()
        src = str(p)
        if p.is_file():
            body = p.read_text(encoding="utf-8")
        else:
            return {
                "schema": "gbotar0.ingest-lane-report/1.0",
                "ok": False,
                "look": True,
                "green": False,
                "stop_reason": "ABSENT",
                "sentence": f"ABSENT {p}",
                "pins": [],
            }
    fields: dict[str, str] = {}
    for m in _FIELD.finditer(body):
        fields[m.group(1).upper()] = m.group(2).strip()
    classified = classify_utterance(body or text)
    pins: list[dict[str, Any]] = []
    proof = fields.get("PROOF") or ""
    sha_m = _SHA.search(proof)
    expect = sha_m.group(1) if sha_m else None
    target = pin_path
    if expect and target:
        from router.pin import pin

        rec = pin(target, expect=expect)
        pins.append(
            {
                "field": "PROOF",
                "path": str(target),
                "expect": expect,
                "match": bool(rec.get("match")),
                "sha256": rec.get("sha256"),
                "sentence": rec.get("sentence"),
            }
        )
    elif expect:
        pins.append(
            {
                "field": "PROOF",
                "path": None,
                "expect": expect,
                "match": None,
                "sentence": "PROOF sha present — name --path to pin",
            }
        )
    elif fields.get("STATUS"):
        pins.append(
            {
                "field": "STATUS",
                "value": fields["STATUS"],
                "match": None,
                "sentence": "STATUS without sha — land the card. Do not prose-verify.",
            }
        )
    match_n = sum(1 for p in pins if p.get("match") is True)
    miss_n = sum(1 for p in pins if p.get("match") is False)
    return {
        "schema": "gbotar0.ingest-lane-report/1.0",
        "ok": True,
        "look": True,
        "green": False,
        "topology": classified.get("topology") or "Delivery",
        "subject": "Evidence" if expect else "Card",
        "source": src,
        "fields": fields,
        "pins": pins,
        "match_n": match_n,
        "miss_n": miss_n,
        "classify": classified,
        "next_verb": "STOP",
        "do_now": "pin the listed targets" if pins else "land the named IR",
        "do_not": "I verified · invent GREEN · treat STATUS: DONE as product DONE",
        "refer": pins,
        "sentence": (
            f"MATCH n={match_n} miss={miss_n}"
            if pins
            else "no pin targets — STATUS without sha"
        ),
    }


__all__ = ["ingest_lane_report"]
