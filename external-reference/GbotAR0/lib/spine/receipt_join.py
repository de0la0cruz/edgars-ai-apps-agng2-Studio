"""look receipt-join — multi-pin + Capp0 offline path. PASTE_LANDED ≠ SIGNED."""
from __future__ import annotations

from pathlib import Path
from typing import Any


def receipt_join(
    paths: list[str] | None = None,
    *,
    expects: list[str] | None = None,
) -> dict[str, Any]:
    from router.pin import pin

    rows: list[dict[str, Any]] = []
    targets = list(paths or [])
    wants = list(expects or [])
    while len(wants) < len(targets):
        wants.append("")
    for i, raw in enumerate(targets):
        p = Path(raw).expanduser()
        rec = pin(p, expect=wants[i] or None) if wants[i] else pin(p, expect=None, asserts=None)
        if not wants[i] and p.is_file():
            rec = pin(p, expect=None)
            rec["match"] = p.is_file()
            rec["sentence"] = "PRESENT" if p.is_file() else f"ABSENT {p}"
        life = None
        if p.is_file() and p.suffix == ".json":
            try:
                import json

                blob = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(blob, dict):
                    life = blob.get("lifecycle") or blob.get("status")
            except (OSError, ValueError):
                life = None
        signed = str(life or "").upper() in {"SIGNED", "TERMINAL_PASS"}
        rows.append(
            {
                "path": str(p),
                "match": rec.get("match"),
                "sha256": rec.get("sha256"),
                "lifecycle": life,
                "signed": signed,
                "sentence": rec.get("sentence"),
                "paste_landed_not_signed": str(life or "").upper() == "PASTE_LANDED",
            }
        )
    match_n = sum(1 for r in rows if r.get("match"))
    miss_n = len(rows) - match_n
    if any(r.get("paste_landed_not_signed") for r in rows):
        sentence = "PASTE_LANDED ≠ SIGNED"
        nxt = "STOP"
    elif miss_n:
        sentence = f"JOIN_MISS match={match_n} miss={miss_n}"
        nxt = "STOP"
    elif rows:
        sentence = f"JOIN_PRESENT n={match_n} · not product DONE"
        nxt = "STOP"
    else:
        sentence = "NAME_PATHS"
        nxt = "STOP"
    return {
        "schema": "gbotar0.receipt-join/1.0",
        "ok": bool(rows) and miss_n == 0,
        "look": True,
        "green": False,
        "topology": "Throughput",
        "subject": "Evidence",
        "rows": rows,
        "match_n": match_n,
        "miss_n": miss_n,
        "next_verb": nxt,
        "do_now": "STOP",
        "do_not": "PASTE_LANDED as SIGNED · invent GREEN",
        "refer": [r["path"] for r in rows],
        "sentence": sentence,
    }


__all__ = ["receipt_join"]
