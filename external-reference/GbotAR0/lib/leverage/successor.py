"""Owner Gate4 successor LOOK — create-once auth/commission overlay a stale OPEN wave.

Exact missing proof for “ready to inject Gate4 header”:
Owner auth sha + commission sha + package sha — not S16/S17 assignment lines.
Does not invent GREEN. Does not restamp LIVE.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from leverage.mirror import HOME, load_worktree_bind

OWNER_S13 = Path(".agng/state/owner/s13")
STALE_WAVE_DAYS = 3


def _iso_to_dt(raw: str | None) -> datetime | None:
    text = (raw or "").strip()
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _newest_json(dirpath: Path, *needles: str) -> Path | None:
    if not dirpath.is_dir():
        return None
    cands: list[Path] = []
    for p in dirpath.glob("*.json"):
        name = p.name.upper()
        if not all(n.upper() in name for n in needles):
            continue
        if p.name.endswith(".sha256"):
            continue
        cands.append(p)
    if not cands:
        return None
    return sorted(cands, key=lambda p: p.stat().st_mtime, reverse=True)[0]


def _read(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def worktree_of() -> Path | None:
    try:
        bind = load_worktree_bind()
    except Exception:
        return None
    raw = str((bind or {}).get("worktree") or "").strip()
    if not raw:
        return None
    p = Path(raw).expanduser()
    return p if p.is_dir() else None


def discover_gate4_successor(
    worktree: Path | None = None,
    *,
    newer_than: str | None = None,
) -> dict[str, Any] | None:
    """Newest create-once OWNER_GATE4 AUTH + COMMISSION on the bound worktree."""
    wt = worktree if worktree is not None else worktree_of()
    if not wt:
        return None
    owner = wt / OWNER_S13
    auth_path = _newest_json(owner, "OWNER_GATE4", "AUTH")
    comm_path = _newest_json(owner, "OWNER_GATE4", "COMMISSION")
    if not auth_path and not comm_path:
        return None
    auth = _read(auth_path) if auth_path else {}
    comm = _read(comm_path) if comm_path else {}
    issued = (
        str(comm.get("issuedAtUtc") or auth.get("issuedAtUtc") or "")
        or None
    )
    floor = _iso_to_dt(newer_than)
    issued_dt = _iso_to_dt(issued)
    if floor and issued_dt and issued_dt <= floor:
        return None
    if floor and not issued_dt:
        # mtime fallback when the file has no issuedAtUtc
        stamp = None
        for p in (comm_path, auth_path):
            if p and p.is_file():
                stamp = datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc)
                break
        if stamp and stamp <= floor:
            return None
    pkg = ""
    pack = comm.get("package") if isinstance(comm.get("package"), dict) else {}
    succ = auth.get("packageSuccessor") if isinstance(auth.get("packageSuccessor"), dict) else {}
    pkg = str(
        pack.get("gatewayMjsSha256")
        or succ.get("gatewayMjsSha256")
        or comm.get("authSha256")
        or ""
    )
    auth_sha = _sha256(auth_path) if auth_path else None
    comm_sha = _sha256(comm_path) if comm_path else None
    return {
        "schema": "gbotar0.gate4.successor/1.0",
        "ok": True,
        "green": False,
        "live": False,
        "gate4Pass": False,
        "kind": "OWNER_GATE4_SUCCESSOR",
        "document": str(
            comm.get("documentClass")
            or auth.get("documentClass")
            or "OWNER_GATE4"
        ),
        "issuedAtUtc": issued,
        "auth_path": str(auth_path) if auth_path else None,
        "auth_sha256": auth_sha,
        "commission_path": str(comm_path) if comm_path else None,
        "commission_sha256": comm_sha,
        "package_sha256": pkg or None,
        "decision": auth.get("decision") or comm.get("status"),
        "createOnce": True,
        "missing_proof": [
            "auth_sha256",
            "commission_sha256",
            "package_sha256",
            "seat remasure /header 200",
        ],
        "next": "receipt_gap",
        "never": ["invent GREEN", "restamp LIVE", "11-lane Owner-wave table"],
    }


def wave_age_s(w: dict[str, Any] | None, *, now: datetime | None = None) -> float | None:
    if not isinstance(w, dict):
        return None
    opened = _iso_to_dt(str(w.get("opened_at") or ""))
    if not opened:
        return None
    clock = now or datetime.now(timezone.utc)
    if opened.tzinfo is None:
        opened = opened.replace(tzinfo=timezone.utc)
    return max(0.0, (clock - opened).total_seconds())


def wave_is_stale(
    w: dict[str, Any] | None,
    *,
    days: int = STALE_WAVE_DAYS,
    now: datetime | None = None,
) -> bool:
    age = wave_age_s(w, now=now)
    if age is None:
        return False
    return age > days * 86400


def successor_overlays_wave(
    w: dict[str, Any] | None,
    successor: dict[str, Any] | None,
    *,
    now: datetime | None = None,
) -> bool:
    """Fresh Owner Gate4 commission mutes a stale or older OPEN wave."""
    if not successor:
        return False
    if wave_is_stale(w, now=now):
        return True
    opened = _iso_to_dt(str((w or {}).get("opened_at") or ""))
    issued = _iso_to_dt(str(successor.get("issuedAtUtc") or ""))
    if opened and issued:
        if opened.tzinfo is None:
            opened = opened.replace(tzinfo=timezone.utc)
        return issued > opened
    return False


def successor_play_card(
    successor: dict[str, Any],
    w: dict[str, Any] | None = None,
) -> dict[str, Any]:
    auth = (successor.get("auth_sha256") or "—")[:16]
    comm = (successor.get("commission_sha256") or "—")[:16]
    pkg = (successor.get("package_sha256") or "—")[:16]
    wave_id = (w or {}).get("id") or "—"
    do = [
        f"Owner Gate4 successor overlays stale OPEN wave `{wave_id}`.",
        f"Missing proof: auth `{auth}` · commission `{comm}` · package `{pkg}`.",
        "Project receipt_gap / seat remasure for this successor — not the 11-lane table.",
        "Remeasure GET /header → 200 on Mini+Air+Linode, then re-commission live LC.",
        "gbotar0 receipt-gap <IR> · gbotar0 may-act tty-inject --lane G0",
    ]
    dont = [
        "Do not let a stale OPEN Owner-wave drown this Gate4 successor.",
        "Do not invent GREEN / restamp LIVE / remint / Path-1.",
        "Do not treat inbox SPOOL_ONLY as sent-to-lane.",
        "Do not fall back to the Sep-3 assignment table for this act.",
    ]
    refer = [
        {
            "name": "OWNER_GATE4_AUTH",
            "value": (successor.get("auth_sha256") or "")[:16] or "ABSENT",
            "path": successor.get("auth_path"),
            "sha256": successor.get("auth_sha256"),
        },
        {
            "name": "OWNER_GATE4_COMMISSION",
            "value": (successor.get("commission_sha256") or "")[:16] or "ABSENT",
            "path": successor.get("commission_path"),
            "sha256": successor.get("commission_sha256"),
        },
        {
            "name": "PACKAGE",
            "value": (successor.get("package_sha256") or "")[:16] or "ABSENT",
            "path": None,
            "sha256": successor.get("package_sha256"),
        },
        {
            "name": "STALE_WAVE",
            "value": "MUTED",
            "path": str(HOME / "state/wave/CURRENT.json"),
            "sha256": None,
        },
    ]
    return {
        "schema": "gbotar0.play/1.0",
        "id": successor.get("document") or "OWNER_GATE4_SUCCESSOR",
        "owner": "Owner-Gate4-successor",
        "do": do,
        "dont": dont,
        "refer": refer,
        "next_act": "receipt_gap / seat remasure — auth+commission+package sha",
        "jumpIsNotAct": True,
        "source": "owner_gate4_successor",
        "green": False,
        "successor": successor,
        "muted_wave": wave_id,
    }


__all__ = [
    "STALE_WAVE_DAYS",
    "discover_gate4_successor",
    "successor_overlays_wave",
    "successor_play_card",
    "wave_age_s",
    "wave_is_stale",
    "worktree_of",
]
