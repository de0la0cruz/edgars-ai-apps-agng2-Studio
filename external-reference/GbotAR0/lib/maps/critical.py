"""CRITICAL_PATH_MAP — ACTIVE is the WRITE/MEASURE/LOOK plane; MASTER is nested reference.

v5 is the corresponded PATH map (office / owner / custody on every gate).
v4 remains a fallback if the v5 roster is absent.
"""
from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path
from typing import Any

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))

MAP_DIR = HOME / "state/maps"
ROSTER_V5 = MAP_DIR / "CRITICAL_PATH_MAP.v5.roster.json"
ROSTER_V4 = MAP_DIR / "CRITICAL_PATH_MAP.v4.roster.json"
ACTIVE_V5 = MAP_DIR / "CRITICAL_PATH_MAP.v5.ACTIVE.md"
ACTIVE_V4 = MAP_DIR / "CRITICAL_PATH_MAP.v4.ACTIVE.md"
LATEST_PATH = MAP_DIR / "CRITICAL_PATH_MAP.LATEST.md"

# Fallback if roster file missing (Owner ACTIVE order)
DEFAULT_ACTIVE_IDS: tuple[str, ...] = (
    "S12",
    "S13",
    "S13A",
    "S13B",
    "S14",
    "S14.2",
    "S17",
    "S16",
    "S25",
)


def roster_path() -> Path:
    return ROSTER_V5 if ROSTER_V5.is_file() else ROSTER_V4


def active_md_path() -> Path:
    if roster_path() == ROSTER_V5 and ACTIVE_V5.is_file():
        return ACTIVE_V5
    return ACTIVE_V4


def _law_get(law: dict[str, Any], *keys: str, default: Any = None) -> Any:
    for k in keys:
        if k in law and law[k] is not None:
            return law[k]
    return default


@lru_cache(maxsize=1)
def load_roster() -> dict[str, Any]:
    path = roster_path()
    if not path.is_file():
        return {
            "schema": "agng.critical_path_map/5.0",
            "version": "v5",
            "active": {"rows": [{"sector_id": s} for s in DEFAULT_ACTIVE_IDS]},
            "master": {"rows": []},
            "law": {
                "measure_against": "ACTIVE",
                "write_against": "ACTIVE",
                "look_against": "ACTIVE",
                "master_role": "REFERENCE_ONLY",
                "master_imposed": False,
                "lane_owns_row": True,
                "package_assigns_office": True,
            },
        }
    data = json.loads(path.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else {}


def reload_roster() -> dict[str, Any]:
    load_roster.cache_clear()
    return load_roster()


def active_rows() -> list[dict[str, Any]]:
    active = load_roster().get("active") or {}
    rows = active.get("rows") if isinstance(active, dict) else None
    return [r for r in (rows or []) if isinstance(r, dict)]


def master_rows() -> list[dict[str, Any]]:
    master = load_roster().get("master") or {}
    rows = master.get("rows") if isinstance(master, dict) else None
    return [r for r in (rows or []) if isinstance(r, dict)]


def active_sector_ids() -> list[str]:
    ids = [str(r.get("sector_id") or "").strip() for r in active_rows()]
    ids = [i for i in ids if i]
    return ids or list(DEFAULT_ACTIVE_IDS)


def active_lane_for(sector_id: str) -> str | None:
    """Custody lane for a sector row (not the office)."""
    sid = str(sector_id or "").strip()
    for r in active_rows():
        if str(r.get("sector_id") or "") == sid:
            lane = r.get("lane") or r.get("custody")
            return str(lane) if lane else None
    return None


def _offices_for_row(row: dict[str, Any]) -> list[str]:
    gates = row.get("gates") or []
    offs: list[str] = []
    for g in gates:
        if not isinstance(g, dict):
            continue
        if g.get("status") in {"CLOSED", "REFERENCE"}:
            continue
        office = g.get("office")
        if office and office not in offs:
            offs.append(str(office))
    return offs


def map_card() -> dict[str, Any]:
    """Compact card for summon / play — ACTIVE first; MASTER nested as reference."""
    roster = load_roster()
    law_raw = roster.get("law")
    law = law_raw if isinstance(law_raw, dict) else {}
    measure = _law_get(law, "measure_against", default="ACTIVE")
    write = _law_get(law, "write_against", default="ACTIVE")
    look = _law_get(law, "look_against", default="ACTIVE")
    version = str(roster.get("version") or ("v5" if roster_path() == ROSTER_V5 else "v4"))
    roles = roster.get("roles") if isinstance(roster.get("roles"), dict) else {}
    return {
        "version": version,
        "schema": roster.get("schema"),
        "path": str(roster_path()),
        "latest_path": str(LATEST_PATH),
        "active_md": str(active_md_path()),
        "main_md": str(MAP_DIR / "CRITICAL_PATH_MAP.v5.MAIN.md"),
        "plane": "ACTIVE",
        "measure_against": measure,
        "write_against": write,
        "look_against": look,
        "master_role": _law_get(law, "master_role", default="REFERENCE_ONLY"),
        "master_imposed": bool(_law_get(law, "master_imposed", default=False)),
        "lane_owns_row": bool(_law_get(law, "lane_owns_row", default=True)),
        "package_assigns_office": bool(_law_get(law, "package_assigns_office", default=True)),
        "roles": roles,
        "active": active_rows(),
        "active_sector_ids": active_sector_ids(),
        "master_nested": True,
        "master_row_count": len(master_rows()),
        "master": master_rows(),
        "note": (
            "WRITE/MEASURE/LOOK use ACTIVE. A lane owns a ROW (custody). "
            "A package assigns each step to an OFFICE. Owner holds the close-right. "
            "MASTER nested reference — accessible, not imposed."
        ),
    }


def render_active_map_md(*, include_master: bool = True) -> str:
    """ACTIVE-first markdown for WRITE/MEASURE/LOOK. MASTER nested, not imposed."""
    card = map_card()
    lines = [
        "# ACTIVE Critical Map (WRITE / MEASURE / LOOK)",
        "",
        f"_plane=`{card['plane']}` · master_imposed=`{card['master_imposed']}` · {card['version']}_",
        "",
        "A lane owns a ROW (custody). A package assigns each step to an OFFICE. Owner holds the close-right.",
        "",
        "| Lane (custody) | Sector | Remaining | Offices still required |",
        "|---|---|---|---|",
    ]
    for r in card["active"]:
        rem = r.get("remaining")
        total = r.get("total")
        rem_s = "proposal" if r.get("countable") is False else (
            f"{rem} / {total}" if rem is not None and total is not None else "—"
        )
        offs = ", ".join(_offices_for_row(r)) or "—"
        lines.append(
            f"| {r.get('lane') or r.get('custody') or '—'} | "
            f"{r.get('sector') or r.get('sector_id') or '—'} | {rem_s} | {offs} |"
        )
    lines += [
        "",
        "Law: measure/write/look against **ACTIVE** only. Custody ≠ office. Appearing ≠ GREEN.",
        f"Parse: `{Path(card['path']).name}` · MAIN assignments: `CRITICAL_PATH_MAP.v5.MAIN.md`.",
    ]
    if include_master:
        lines += [
            "",
            "<details>",
            "<summary>MASTER nested reference (25 sectors — accessible, not imposed)</summary>",
            "",
            "| # | Sector | Custody |",
            "|---|---|---|",
        ]
        for r in card["master"]:
            lines.append(
                f"| {r.get('row') or '—'} | {r.get('sector') or r.get('sector_id') or '—'} | "
                f"{r.get('custody') or r.get('lane') or '—'} |"
            )
        lines += ["", "</details>", ""]
    return "\n".join(lines)
