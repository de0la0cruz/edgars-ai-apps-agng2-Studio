"""Owner-wave overlay — assignment table as data, not chat archaeology.

PLAY prefers a *live* OPEN wave. A stale OPEN wave does not drown a
fresh Owner Gate4 successor. Gate4 / CRITICAL_DEFAULT is fallback only
when no live wave and no successor overlay.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from leverage.mirror import HOME

WAVE_DIR = HOME / "state/wave"
WAVE_PATH = WAVE_DIR / "CURRENT.json"

# Owner IMMEDIATE = ACTIVE Critical Map v4 (WRITE_FORWARD).
# MASTER is nested reference only — not this table.
DEFAULT_ASSIGNMENTS: list[dict[str, Any]] = [
    {"lane": "M-A0", "sectors": ["S17", "S25"], "note": "INFERENCE_CLASS + Inbox"},
    {"lane": "M-A3", "sectors": ["S12"], "note": "REGEX_ASTSP_SSE (RASe)"},
    {"lane": "M-C0", "sectors": ["S16"], "note": "ALL_104_TERMINAL_GREEN"},
    {
        "lane": "M-C1",
        "sectors": ["S13B"],
        "note": "CERG (Corpus Epistemics & Resource Governance)",
    },
    {"lane": "M-C2", "sectors": ["S14"], "note": "LOCAL_TEE"},
    {"lane": "M-G0", "sectors": ["S13A"], "note": "Routing Contract"},
    {
        "lane": "M-G1",
        "sectors": ["S13"],
        "note": "RLDLOMLAN — NOT_LIVE; prep/WRITE_FORWARD only",
    },
    {"lane": "M-G4", "sectors": ["S14.2"], "note": "APORIA"},
]


def _iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _write(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def _find_owner_receipt() -> Path | None:
    receipts = HOME / "receipts"
    if not receipts.is_dir():
        return None
    cands = sorted(
        receipts.rglob("OWNER_IMMEDIATE*.md"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    return cands[0] if cands else None


def _parse_assignments(md: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for line in md.splitlines():
        # "- M-A0: S17 INFERENCE_CLASS + S25 Inbox"
        m = re.match(r"^\s*-\s+(M-[A-Z0-9]+):\s+(.+)$", line.strip())
        if not m:
            continue
        lane = m.group(1)
        rest = m.group(2).strip()
        sectors = re.findall(r"S\d+(?:\.\d+)?[A-Z]?", rest)
        out.append({"lane": lane, "sectors": sectors or [], "note": rest})
    return out


def render_wave_md(w: dict[str, Any]) -> str:
    lines = [
        "# Owner wave",
        "",
        f"- id: `{w.get('id')}`",
        f"- status: **{w.get('status')}**",
        f"- title: {w.get('title')}",
        f"- source: `{w.get('source')}`",
        "",
        "## Assignments",
    ]
    for a in w.get("assignments") or []:
        if not isinstance(a, dict):
            continue
        secs = ", ".join(a.get("sectors") or []) or "—"
        lines.append(f"- **{a.get('lane')}** → {secs} — {a.get('note') or ''}")
    lines += ["", "## Laws"]
    for law in w.get("laws") or []:
        lines.append(f"- {law}")
    lines.append("")
    return "\n".join(lines)


def seed_wave(*, force: bool = False, status: str = "OPEN") -> dict[str, Any]:
    if WAVE_PATH.is_file() and not force:
        return load_wave() or {}
    receipt = _find_owner_receipt()
    assignments = list(DEFAULT_ASSIGNMENTS)
    source = "DEFAULT_ASSIGNMENTS"
    if receipt and receipt.is_file():
        parsed = _parse_assignments(receipt.read_text(encoding="utf-8", errors="replace"))
        if parsed:
            assignments = parsed
            source = str(receipt)
    wave = {
        "schema": "gbotar0.owner_wave.v1",
        "id": "OWNER_IMMEDIATE_20260903T1258ET",
        "title": "Owner IMMEDIATE sectors",
        "status": status,
        "opened_at": _iso(),
        "source": source,
        "path": str(WAVE_PATH),
        "assignments": assignments,
        "laws": [
            "jump ≠ act",
            "INJECTED ≠ DONE",
            "S13 LIVE is A0-stamped — do not restamp; G0 P9",
            "Path-1 LIVE is A0-stamped — do not restart aen-path1d",
            "S13B CERG WRITE_FORWARD may proceed (decoupled from S13 LIVE)",
        ],
    }
    _write(WAVE_PATH, wave)
    (WAVE_DIR / "CURRENT.md").write_text(render_wave_md(wave), encoding="utf-8")
    return wave


def load_wave() -> dict[str, Any] | None:
    if not WAVE_PATH.is_file():
        return seed_wave()
    try:
        data = json.loads(WAVE_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def open_wave() -> dict[str, Any]:
    w = load_wave() or seed_wave(force=True)
    w["status"] = "OPEN"
    w["opened_at"] = w.get("opened_at") or _iso()
    w["closed_at"] = None
    w["path"] = str(WAVE_PATH)
    _write(WAVE_PATH, w)
    (WAVE_DIR / "CURRENT.md").write_text(render_wave_md(w), encoding="utf-8")
    return w


def close_wave() -> dict[str, Any]:
    w = load_wave() or seed_wave(force=True)
    w["status"] = "CLOSED"
    w["closed_at"] = _iso()
    w["path"] = str(WAVE_PATH)
    _write(WAVE_PATH, w)
    (WAVE_DIR / "CURRENT.md").write_text(render_wave_md(w), encoding="utf-8")
    return w


def wave_is_open(w: dict[str, Any] | None = None) -> bool:
    w = w if isinstance(w, dict) else load_wave()
    return bool(w) and str(w.get("status") or "").upper() == "OPEN"


def wave_projects_open(w: dict[str, Any] | None = None) -> bool:
    """OPEN and not stale. Stale OPEN must not outrank a Gate4 successor."""
    from leverage.successor import successor_overlays_wave, wave_is_stale

    w = w if isinstance(w, dict) else load_wave()
    if not wave_is_open(w):
        return False
    if wave_is_stale(w):
        return False
    try:
        from leverage.successor import discover_gate4_successor

        succ = discover_gate4_successor(newer_than=str((w or {}).get("opened_at") or "") or None)
        if successor_overlays_wave(w, succ):
            return False
    except Exception:
        pass
    return True


def wave_sector_ids(w: dict[str, Any] | None = None) -> list[str]:
    w = w if isinstance(w, dict) else load_wave()
    if not w:
        return []
    out: list[str] = []
    for a in w.get("assignments") or []:
        if not isinstance(a, dict):
            continue
        for sid in a.get("sectors") or []:
            if sid and sid not in out:
                out.append(str(sid))
    return out


def wave_play_overlay(w: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """PLAY card. Fresh Gate4 successor mutes a stale OPEN wave."""
    from leverage.successor import (
        discover_gate4_successor,
        successor_overlays_wave,
        successor_play_card,
        wave_is_stale,
    )

    w = w if isinstance(w, dict) else load_wave()
    succ = None
    try:
        succ = discover_gate4_successor()
    except Exception:
        succ = None
    try:
        import sys
        from pathlib import Path as _P

        _lib = str(_P(__file__).resolve().parents[1])
        if _lib not in sys.path:
            sys.path.insert(0, _lib)
        from spine.cursor import refresh_play_from_cursor  # type: ignore

        cursor_play = refresh_play_from_cursor(successor=succ, wave=w)
        if cursor_play:
            return cursor_play
    except Exception:
        pass
    if succ and successor_overlays_wave(w, succ):
        return successor_play_card(succ, w)
    if wave_is_stale(w):
        return None
    if not wave_is_open(w):
        return None
    assert w is not None
    do = [
        f"Owner wave OPEN `{w.get('id')}` — follow assignment table (not Gate4 spine).",
        "Jump ≠ act. Open a path only to the assigned sector for your lane.",
        "SPOOL_ONLY ≠ sent — inbox write is not a prompt. tty-inject confirms.",
    ]
    for a in w.get("assignments") or []:
        if not isinstance(a, dict):
            continue
        secs = ", ".join(a.get("sectors") or []) or "—"
        do.append(f"`{a.get('lane')}` → {secs}" + (f" — {a['note']}" if a.get("note") else ""))
    dont = [
        "Do not remint / restart Path-1 / lift HOLDs / restamp A0 LIVE.",
        "Do not pretend write-forward watch is alive when LATEST is deferred.",
        "Do not fall back to Gate4 spine while this Owner wave is OPEN.",
        "S13 LIVE is A0-stamped — M-G1 do not restamp. Path-1 LIVE is A0-stamped — do not start aen-path1d.",
    ]
    refer = [
        {
            "name": "OWNER_WAVE",
            "value": "OPEN",
            "path": str(WAVE_PATH),
            "sha256": None,
        }
    ]
    return {
        "schema": "gbotar0.play/1.0",
        "id": w.get("id"),
        "owner": "Owner-wave",
        "do": do,
        "dont": dont,
        "refer": refer,
        "next_act": "Execute assigned lane sector from Owner wave table",
        "jumpIsNotAct": True,
        "source": "owner_wave",
        "wave_sectors": wave_sector_ids(w),
    }


__all__ = [
    "WAVE_PATH",
    "DEFAULT_ASSIGNMENTS",
    "seed_wave",
    "load_wave",
    "open_wave",
    "close_wave",
    "wave_is_open",
    "wave_projects_open",
    "wave_sector_ids",
    "wave_play_overlay",
    "render_wave_md",
]
