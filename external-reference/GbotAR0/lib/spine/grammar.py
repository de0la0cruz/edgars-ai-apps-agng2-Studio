"""Task B utterance classifier. Look only. Default hop is look."""
from __future__ import annotations

import re
from typing import Any

UTTERANCE = ("OwnerWord", "LaneReport", "Question", "Slack", "Forbidden")
TOPOLOGY = ("WfCp", "Gate4Pred", "Delivery", "Triad", "Ring", "Rhizome", "Throughput")
SUBJECT = ("Binding", "Evidence", "Card", "Hold", "Jump", "Capsule", "Cursor")
HOP = ("look", "type", "write", "stamp", "stop")
ADMISSION = ("none", "standing-spine-law", "explicit-word", "proof-clear-auto")

_FORBIDDEN = re.compile(
    r"\b(invent\s+green|path-1|remint|fifth\s+injector|ninth\s+routine|restamp)\b",
    re.I,
)
_LANE_REPORT = re.compile(r"\b(STATUS|PROOF|GOAL|DELTA|NEXT)\s*:", re.I)
_LIFT = re.compile(r"lift\s+holds?\s*:\s*(\S+)", re.I)
_ADMIT = re.compile(r"\badmit\s+(\S+)", re.I)
_IR = re.compile(r"\bIR\.[A-Z0-9][A-Z0-9._-]*", re.I)


def classify_utterance(text: str) -> dict[str, Any]:
    raw = (text or "").strip()
    if not raw:
        return _card(
            "Question",
            None,
            "Cursor",
            "look",
            "none",
            underspecified=True,
            reason="empty",
        )
    if _FORBIDDEN.search(raw):
        return _card("Forbidden", None, None, "stop", "none", reason="forbidden token")
    if re.search(r"\b(ready\[\]|11-lane|slack)\b", raw, re.I):
        return _card("Slack", "WfCp", "Jump", "stop", "none", reason="ready ≠ spine")
    if _LANE_REPORT.search(raw):
        topo = "Gate4Pred" if re.search(r"\b(RESULT|DONE|n8|Gate23|W6|remasure|remeasure)\b", raw, re.I) else "Delivery"
        subj = "Evidence" if re.search(r"\bPROOF\s*:", raw, re.I) else "Card"
        return _card("LaneReport", topo, subj, "look", "none", pin=_pin_list(raw))
    if _LIFT.search(raw):
        hid = _LIFT.search(raw).group(1)
        return _card("OwnerWord", "Gate4Pred", "Hold", "stamp", "explicit-word", hold=hid)
    if re.search(r"\b(courier|--act)\b", raw, re.I) and "capp0" in raw.lower() or raw.lower().strip() in {
        "courier",
        "--act",
    }:
        return _card("OwnerWord", "Throughput", "Evidence", "look", "explicit-word")
    if _ADMIT.search(raw):
        named = _ADMIT.search(raw).group(1)
        mid = _IR.search(raw)
        exact = bool(mid)
        return _card(
            "OwnerWord",
            "Gate4Pred",
            "Binding",
            "stamp" if exact else "stop",
            "explicit-word" if exact else "none",
            named_end=named,
            message_id=mid.group(0) if mid else None,
            underspecified=not exact,
            reason=None if exact else "admit needs named end + IR or sha",
        )
    if re.search(r"\b(what.?s the next sequence|next sequence|\bnext\b)\b", raw, re.I) and not re.search(
        r"\bexecute\b", raw, re.I
    ):
        return _card("Question", None, "Cursor", "look", "none")
    if re.search(r"execute next on every end", raw, re.I):
        return _card(
            "OwnerWord",
            "Gate4Pred",
            "Cursor",
            "stop",
            "standing-spine-law",
            underspecified=True,
            reason="standing law needs create-once receipt that names the spine",
        )
    if re.search(r"\b(execute|proceed|yes)\b", raw, re.I):
        mid = _IR.search(raw)
        return _card(
            "OwnerWord",
            None,
            "Cursor",
            "look",
            "none",
            underspecified=True,
            message_id=mid.group(0) if mid else None,
            reason="need named end + named IR or nextExact pin",
        )
    if re.search(r"\binject\b", raw, re.I):
        mid = _IR.search(raw)
        return _card(
            "OwnerWord",
            "Delivery",
            "Card",
            "type" if mid else "stop",
            "explicit-word" if mid else "none",
            message_id=mid.group(0) if mid else None,
            underspecified=not bool(mid),
            reason=None if mid else "NAME_AN_ID",
        )
    if re.search(r"\b(ER|WRITE|typed|spool)\b", raw, re.I):
        return _card("LaneReport", "Delivery", "Card", "look", "none")
    return _card("Question", None, "Cursor", "look", "none", underspecified=True, reason="unclassified")


def _pin_list(raw: str) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for m in re.finditer(r"PROOF\s*:\s*([0-9a-fA-F]{8,64}|sha256:[0-9a-fA-F]+|\S+)", raw):
        out.append({"field": "PROOF", "expect": m.group(1).removeprefix("sha256:")})
    for m in re.finditer(r"STATUS\s*:\s*(\S+)", raw):
        out.append({"field": "STATUS", "value": m.group(1)})
    return out


def _card(
    utterance: str,
    topology: str | None,
    subject: str | None,
    hop: str,
    admission: str,
    **extra: Any,
) -> dict[str, Any]:
    rec = {
        "schema": "gbotar0.utterance/1.0",
        "ok": True,
        "look": True,
        "green": False,
        "utterance": utterance,
        "topology": topology,
        "subject": subject,
        "hop": hop,
        "admission": admission,
        "do_now": hop if hop != "stop" else "STOP",
        "do_not": "invent GREEN · collapse Delivery into Gate4Pred",
        "refer": "docs/operations/INTERACTION.SUBJECT.GRAMMAR.v1.md",
        "closed": {
            "UtteranceClass": list(UTTERANCE),
            "Topology": list(TOPOLOGY),
            "Subject": list(SUBJECT),
            "Hop": list(HOP),
            "Admission": list(ADMISSION),
        },
    }
    rec.update(extra)
    missing = []
    if extra.get("underspecified"):
        missing.append("approve_gate-grade exactness")
    if not topology:
        missing.append("topology")
    if not subject:
        missing.append("subject")
    rec["stop"] = hop == "stop" or bool(missing)
    rec["missing"] = missing
    rec["sentence"] = (
        f"{utterance} · {topology or 'topology?'} · {subject or 'subject?'} · hop={hop}"
        + (f" · STOP {extra.get('reason')}" if extra.get("reason") else "")
    )
    return rec


__all__ = ["ADMISSION", "HOP", "SUBJECT", "TOPOLOGY", "UTTERANCE", "classify_utterance"]
