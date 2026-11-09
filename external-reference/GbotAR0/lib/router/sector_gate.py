"""Refuse wrong-catalog cards before TTY write.

Catalog/standing C1 = S15B. Play / CRITICAL_PATH C1 = S13B.
Do not rewrite WAVE.STANDING.json. Refuse SECTOR_PIN_MISMATCH.
"""
from __future__ import annotations

import json
from pathlib import Path


class SectorPinMismatch(Exception):
    def __init__(self, packaged: str, required: set[str]):
        self.packaged = packaged
        self.required = required
        self.code = "SECTOR_PIN_MISMATCH"
        super().__init__(f"SECTOR_PIN_MISMATCH packaged={packaged} required={sorted(required)}")


def _is_sector(token: str) -> bool:
    t = (token or "").strip().upper()
    return t.startswith("S") and any(ch.isdigit() for ch in t)


def load_play_pin(home: Path) -> str:
    p = home / "state" / "jumps" / "PLAY.json"
    if not p.is_file():
        return ""
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return ""
    for key in ("sector", "id"):
        tok = str(data.get(key) or "").strip().upper()
        if _is_sector(tok):
            return tok
    return ""


def load_wave_pin(home: Path, lane: str) -> str:
    """OPEN wave overlay for that lane, if any."""
    try:
        from chase import load_wave  # type: ignore
        from pathlib import Path as P
        # chase lives in lib/measure; caller may have already imported
    except ImportError:
        load_wave = None
    try:
        sys_path_ok = True
        import sys
        meas = home / "lib" / "measure"
        if str(meas) not in sys.path:
            sys.path.insert(0, str(meas))
        from chase import load_wave  # type: ignore
        wave = load_wave(home)
    except Exception:
        return ""
    if not wave.get("open"):
        return ""
    for a in wave.get("assignments") or []:
        if str(a.get("lane") or "").upper() != str(lane or "").upper():
            continue
        return str(a.get("sector") or "").strip().upper()
    return ""


_CP_FALLBACK = {
    "C0": "S16",
    "C1": "S13B",
    "C2": "S14",
    "A0": "S17",
    "A1": "S10.10",
    "A3": "S12",
    "G0": "S13A",
    "G1": "S13",
    "G4": "S14.2",
}


def load_cp_pin(home: Path, lane: str) -> str:
    lid = str(lane or "").strip().upper()
    if lid.startswith("M-"):
        lid = lid[2:]
    roster = home / "state" / "maps" / "CRITICAL_PATH_MAP.v5.roster.json"
    if roster.is_file():
        try:
            data = json.loads(roster.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            data = {}
        for plane in ("active", "master"):
            rows = ((data.get(plane) or {}).get("rows") or []) if isinstance(data.get(plane), dict) else []
            for row in rows:
                if not isinstance(row, dict):
                    continue
                custody = str(row.get("custody") or "").upper().replace("M-", "")
                if custody == lid:
                    sid = str(row.get("sector_id") or row.get("sector") or "").strip().upper()
                    if sid:
                        return sid
    return _CP_FALLBACK.get(lid, "")


def required_pins(home: Path, lane: str, play_sector: str = "", wave_sector: str = "") -> set[str]:
    play = (play_sector or load_play_pin(home) or "").strip().upper()
    wave = (wave_sector or load_wave_pin(home, lane) or "").strip().upper()
    req = {s for s in (play, wave) if s}
    if not req:
        cp = load_cp_pin(home, lane)
        if cp:
            req.add(cp)
    return req


def check_sector_pin(
    home: Path,
    packaged_sector: str,
    lane: str = "",
    play_sector: str = "",
    wave_sector: str = "",
) -> None:
    packaged = (packaged_sector or "").strip().upper()
    req = required_pins(home, lane, play_sector, wave_sector)
    if not req:
        return
    if not packaged:
        raise SectorPinMismatch("(empty)", req)
    if packaged not in req:
        raise SectorPinMismatch(packaged, req)
