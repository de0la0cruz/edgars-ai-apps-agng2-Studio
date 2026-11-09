#!/usr/bin/env python3
"""Render GbotAR0 maps and NOW from LATEST measure. Never author sector state."""
from __future__ import annotations

import json
import sys
from pathlib import Path

_LIB = Path(__file__).resolve().parents[1]
if str(_LIB) not in sys.path:
    sys.path.insert(0, str(_LIB))

from engine import HOME, load_latest, ensure_fresh


def row_by_id(payload: dict, sid: str) -> dict | None:
    for r in payload.get("rows") or []:
        if r["id"] == sid:
            return r
    return None


def s13_vector_label(state: str | None) -> str:
    """Permit LIVE ≠ runtime. Display-only; does not rewrite LATEST.json."""
    raw = str(state or "").strip()
    if not raw:
        return "—"
    upper = raw.upper()
    if upper.startswith("LIVE") and "NOT_S13" in upper:
        rest = raw.split(";", 1)[1].strip() if ";" in raw else ""
        return f"LIVE_PERMIT_NOT_RUNTIME; {rest}" if rest else "LIVE_PERMIT_NOT_RUNTIME"
    return raw


def pred(row: dict | None, name: str) -> dict | None:
    if not row:
        return None
    for p in row.get("predicates") or []:
        if p["name"] == name:
            return p
    return None


def _is_parked(row: dict) -> bool:
    if row.get("parked"):
        return True
    return (row.get("state") or "") == "PARKED_NO_PROBE"


def _is_glance_noise(row: dict) -> bool:
    """Empty-Next PACKAGE_OR_SOURCE_* rows are glance noise once S05–S08 are parked."""
    st = row.get("state") or ""
    nxt = (row.get("next_act") or "").strip()
    if nxt:
        return False
    return st == "PACKAGE_OR_SOURCE_PRESENT_NOT_GREEN" or st.startswith(
        "PACKAGE_OR_SOURCE_PRESENT_NOT_GREEN"
    )


def visible_rows(payload: dict, show_parked: bool = False) -> list[dict]:
    rows = list(payload.get("rows") or [])
    if show_parked:
        return rows
    return [r for r in rows if not _is_parked(r) and not _is_glance_noise(r)]


def render_map(payload: dict, show_parked: bool = False) -> str:
    reuse = payload.get("reuse")
    reuse_s = (
        f" · reuse=true age_s={payload.get('age_s')} ttl={payload.get('ttl_seconds')}"
        if reuse
        else " · reuse=false (sample)"
    )
    parked_n = sum(1 for r in (payload.get("rows") or []) if _is_parked(r))
    lines = [
        "# Twenty-sector map (GbotAR0 operational)",
        "",
        f"**RENDERED FROM** `state/measure/LATEST.json` digest `{payload.get('digest', '')[:16]}…`  ",
        f"measured_at: {payload.get('measured_at')} · TTL {payload.get('ttl_seconds')}s{reuse_s}",
        "",
        "Map A identities. Not a second worktree. Tower does not attest, remint, or start Path-1.",
        "Parked sectors (no probe) omitted from this table. `gbotar0 sectors --all` to show.",
        "",
        "| # | ID | Name | Lane | State | Next |",
        "|---|---|---|---|---|---|",
    ]
    for i, r in enumerate(visible_rows(payload, show_parked), 1):
        lane = r.get("lane_10map") or "—"
        nxt = (r.get("next_act") or "—").replace("|", "/")
        st = (r.get("state") or "").replace("|", "/")
        lines.append(f"| {i} | {r['id']} | {r['name']} | {lane} | {st} | {nxt} |")
    if parked_n and not show_parked:
        lines.append("")
        lines.append(f"_Omitted {parked_n} parked sector(s) (`PARKED_NO_PROBE`)._")
    noise_n = sum(1 for r in (payload.get("rows") or []) if _is_glance_noise(r))
    if noise_n and not show_parked:
        lines.append("")
        lines.append(
            f"_Omitted {noise_n} empty-Next PACKAGE_OR_SOURCE glance-noise row(s). "
            "`gbotar0 sectors --all` to show._"
        )
    lines += [
        "",
        "## Law",
        "Markdown is a render. Edit probes + re-measure. Do not hand-author this table.",
        "HOLDs SoT is `state/HOLDS.json`. Markdown `state/HOLDS.md` is a render. Measure applies effective holds after exceptions; it does not lift.",
        "",
    ]
    return "\n".join(lines)


def _play_md(payload: dict) -> str:
    try:
        from leverage.instruct import play_from_jump, render_play
        from leverage.jumps import critical_jumps, first_move

        nxt = first_move(critical_jumps(payload))
        return render_play(play_from_jump(nxt), heading="DO NOW (mixed register)")
    except Exception:
        return ""


def render_now(payload: dict, extra: dict | None = None) -> str:
    extra = extra or {}
    s13 = row_by_id(payload, "S13")
    s13b = row_by_id(payload, "S13B")
    s12 = row_by_id(payload, "S12")
    s12a = row_by_id(payload, "S12A")
    s02 = row_by_id(payload, "S02")
    play = _play_md(payload)
    lines = [
        f"# NOW snapshot — {payload.get('measured_at')}",
        "",
    ]
    if payload.get("reuse"):
        lines += [
            f"**reuse=true** age_s={payload.get('age_s')} ttl={payload.get('ttl_seconds')} — this is a render, not a new sample. `gbotar0 measure` to re-sample.",
            "",
        ]
    elif payload.get("reuse") is False:
        lines += ["**reuse=false** — this payload is a sample.", ""]
    inbox = payload.get("inbox") or {}
    inject_lanes = inbox.get("inject_ready_lanes") or []
    if inbox.get("owner_inject_ready_total"):
        lanes = ", ".join(inject_lanes) or "—"
        lines += [
            f"**DO NOW (inbox):** Owner inject unacked on `{lanes}` "
            f"(owner_inject={inbox.get('owner_inject_ready_total', 0)}; "
            f"chase `.ready` is not Owner inject) — `gbotar0 inboxes` (read-only; do not drain).",
            "",
        ]
    addressed_n = inbox.get("addressed_fresh_24h_total") or 0
    if addressed_n:
        addr_lanes = ", ".join(inbox.get("addressed_lanes") or []) or "—"
        lines += [
            f"**Addressed (LOOK):** {addressed_n} fresh on `{addr_lanes}` — "
            f"`gbotar0 incoming` (addressed ≠ in flight; incoming ≠ actuator).",
            "",
        ]
    if play:
        lines += [play.rstrip(), ""]
    lines += [
        "## Measure plane",
        f"- Digest: `{payload.get('digest')}`",
        f"- Worktree: `{payload.get('worktree')}`",
        f"- Sealed home: `{payload.get('sealed_node_home')}`",
        f"- HOLDs SoT: `{payload.get('holds_sot') or 'state/HOLDS.json'}`",
        f"- Inboxes: inject={inbox.get('owner_inject_ready_total', 0)} morn_ready={inbox.get('morn_ready_total', 0)} inject_ready_scoped={inbox.get('ready_total', 0)} addressed={inbox.get('addressed_fresh_24h_total', 0)} incoming={inbox.get('incoming_total', 0)} → `state/inbox/LATEST.json`",
        f"- Source: `state/measure/LATEST.json` (writers: measure · EOD fan-in · write-forward watch)",
        "",
        "## Vector (do not invent GREEN)",
        f"- S02 triad: `{(s02 or {}).get('state')}`",
        f"- S12: `{(s12 or {}).get('state')}`",
        f"- S12A: `{(s12a or {}).get('state')}`",
        f"- S13: `{s13_vector_label((s13 or {}).get('state'))}`",
        f"- S13B: `{(s13b or {}).get('state')}`",
        "",
        "## S13 predicates (one clock)",
    ]
    if s13:
        for p in s13.get("predicates") or []:
            sha = (p.get("sha256") or "")[:16]
            lines.append(f"- `{p['name']}` = **{p['value']}** path=`{p.get('path')}` sha={sha or '—'}")
    if extra.get("fanin"):
        f = extra["fanin"]
        lines += [
            "",
            f"## Fan-in ({f.get('mode')}) — {f.get('date')}",
            f"- Capsules ingested: **{f.get('capsules')}**",
            f"- Report: `{f.get('report')}`",
            f"- Measure digest used: `{payload.get('digest')}`",
            "- Capsules do not set sector state.",
        ]
    if extra.get("writeforward"):
        w = extra["writeforward"]
        lines += [
            "",
            f"## Write-forward ({w.get('mode')})",
            f"- Events: **{w.get('events')}** · measure trigger: **{w.get('measure_triggered')}**",
            f"- Admit: {w.get('admit_reason')}",
            "- CERG-R(ASe)LDLOMLAN WRITE_FORWARD. Not EOD. Not a LIVE stamp.",
        ]
    lines += [
        "",
        "## Bandwidth",
        "Hourly capsules = awareness. EOD fan-in = capsule rollup. Write-forward watch fans in worktree writes (measure/mirror) under CERG M06/M07. Does not stamp LIVE.",
        "",
    ]
    return "\n".join(lines)


def render_blockers_s13(payload: dict) -> tuple[dict, str]:
    row = row_by_id(payload, "S13")
    preds = (row or {}).get("predicates") or []
    live_pred = next((p for p in preds if p.get("name") == "live"), None)
    live_val = (live_pred or {}).get("value") or "NOT_LIVE"
    obj = {
        "schema": "gbotar0.blocker.s13/1.0",
        "id": "S13",
        "measured_at": payload.get("measured_at"),
        "source_measure_digest": payload.get("digest"),
        "live": live_val,
        "predicates": preds,
        "state": (row or {}).get("state"),
        "next_act": (row or {}).get("next_act"),
        "supersedes": [
            "state/S13_BLOCKERS.NOW.md",
            "hand-authored 21/23 MAP row",
            "INDEX standing ABSENT line",
        ],
    }
    live_line = (
        f"LIVE is **{live_val}**. A0 stamped; tower did not."
        if live_val == "LIVE"
        else "LIVE is **NOT_LIVE**. Tower does not stamp LIVE."
    )
    md = [
        "# Blocker — S13 (single clock)",
        "",
        f"**RENDERED** from measure `{payload.get('digest', '')[:16]}…` at {payload.get('measured_at')}",
        "",
        f"State: `{(row or {}).get('state')}`",
        "",
        live_line,
        "",
        "## Predicates",
    ]
    for p in obj["predicates"]:
        md.append(f"- **{p['name']}**: {p['value']}")
        md.append(f"  - path: `{p.get('path')}`")
        if p.get("sha256"):
            md.append(f"  - sha256: `{p['sha256']}`")
        if p.get("search_scope"):
            md.append(f"  - search_scope: {p['search_scope']}")
    md += [
        "",
        "## Retired as authority",
        "- `state/S13_BLOCKERS.NOW.md` (SUPERSEDED)",
        "- Standing INDEX “signer ABSENT” line",
        "",
    ]
    return obj, "\n".join(md)


def render_blockers_s13b(payload: dict) -> tuple[dict, str]:
    row = row_by_id(payload, "S13B")
    obj = {
        "schema": "gbotar0.blocker.s13b/1.0",
        "id": "S13B",
        "measured_at": payload.get("measured_at"),
        "source_measure_digest": payload.get("digest"),
        "predicates": (row or {}).get("predicates") or [],
        "state": (row or {}).get("state"),
        "next_act": (row or {}).get("next_act"),
        "ladder_prefix": (row or {}).get("ladder_prefix") or (row or {}).get("state"),
        "ladder_blocker": (row or {}).get("ladder_blocker"),
        "ladder_digest": (row or {}).get("ladder_digest"),
    }
    md = [
        "# Blocker — S13B CERG (single clock)",
        "",
        f"**RENDERED** from measure `{payload.get('digest', '')[:16]}…` at {payload.get('measured_at')}",
        "",
        f"prefix: `{(row or {}).get('ladder_prefix') or (row or {}).get('state')}`",
        f"blocker: `{(row or {}).get('ladder_blocker') or 'none'}`",
        f"next: `{(row or {}).get('next_act')}`",
        "",
        "WF_CAPSULE is mail, not an asset. 07 BLOCKED is the honest prefix.",
        "Desktop-only ABSENT is invalid. Archive probe includes iCloud Drive.",
        "",
        "## Predicates",
    ]
    for p in obj["predicates"]:
        md.append(f"- **{p['name']}**: {p['value']}")
        md.append(f"  - path: `{p.get('path')}`")
        if p.get("sha256"):
            md.append(f"  - sha256: `{p['sha256']}`")
        if p.get("search_scope"):
            md.append(f"  - search_scope: {p['search_scope']}")
    md.append("")
    return obj, "\n".join(md)


def render_inventory(payload: dict) -> dict:
    return {
        "schema": "gbotar0.sectors20/2.0-measure",
        "refreshed": payload.get("measured_at"),
        "digest": payload.get("digest"),
        "caution": "RENDERED. Do not hand-author. Operational 10-lane from probe file.",
        "sectors": [
            {
                "id": r["id"],
                "name": r["name"],
                "state": r["state"],
                "package": r.get("package"),
                "lane_10map": r.get("lane_10map"),
                "notes": r.get("next_act"),
            }
            for r in payload.get("rows") or []
        ],
    }


def render_critical(payload: dict) -> str:
    """ACTIVE plane first; MASTER nested reference. Measure against ACTIVE only."""
    try:
        from maps.critical import active_sector_ids, map_card, render_active_map_md  # type: ignore

        focus_ids = tuple(active_sector_ids())
        card = map_card()
        map_md = render_active_map_md(include_master=True)
    except Exception:
        focus_ids = ("S12", "S13", "S13A", "S13B", "S14", "S14.2", "S17", "S16", "S25")
        card = {"plane": "ACTIVE", "master_imposed": False}
        map_md = ""

    play = _play_md(payload)
    by_id = {
        str(r.get("id")): r
        for r in (payload.get("rows") or [])
        if isinstance(r, dict) and r.get("id")
    }
    lines = [
        "# Critical path (rendered) — ACTIVE plane",
        "",
        f"From measure `{payload.get('digest', '')[:16]}…` at {payload.get('measured_at')}",
        "",
        f"Plane: **{card.get('plane', 'ACTIVE')}** · master_imposed=`{card.get('master_imposed', False)}`",
        "",
        "HOLDs bind. Not LIVE. Not product GREEN. Instruction is not act.",
        "WRITE / MEASURE / LOOK use ACTIVE. MASTER is nested reference only.",
        "",
    ]
    inbox = payload.get("inbox") or {}
    if inbox.get("addressed_fresh_24h_total"):
        addr_lanes = ", ".join(inbox.get("addressed_lanes") or []) or "—"
        lines += [
            f"**Addressed (LOOK):** {inbox.get('addressed_fresh_24h_total')} fresh on `{addr_lanes}` — "
            f"`gbotar0 incoming` (addressed ≠ in flight).",
            "",
        ]
    if map_md:
        lines += [map_md.rstrip(), ""]
    lines += ["## MEASURE focus (ACTIVE ids)", ""]
    for sid in focus_ids:
        r = by_id.get(sid) or {}
        state = r.get("state") or "—"
        lines.append(f"- **{sid}**: `{state}`")
        if r.get("next_act"):
            lines.append(f"  - next: {r['next_act']} ({r.get('next_act_owner')})")
    lines.append("")
    if play:
        lines += [play.rstrip(), ""]
    lines += [
        "More: `gbotar0 play` · `gbotar0 next` · `gbotar0 go S13` · `gbotar0 tree`.",
        "",
    ]
    return "\n".join(lines)


def render_regex(payload: dict) -> str:
    s12 = row_by_id(payload, "S12")
    gh = pred(s12, "generate_hold") if s12 else None
    lines = [
        "# REGEX NOW (rendered)",
        "",
        f"measured_at: {payload.get('measured_at')}",
        "",
        f"- GENERATE hold (from Owner HOLDS.json): `{(gh or {}).get('value')}`",
        f"- S12 state: `{(s12 or {}).get('state')}`",
        f"- S12 holds_applied (effective): `{(s12 or {}).get('holds_applied')}`",
        "",
        "Tower does not lift GENERATE. `SCOPED_LIFT` means Owner exception (057+); Path-1/validator-start still LIVE-stamp only.",
        "",
    ]
    return "\n".join(lines)


def render_index_s13_line(payload: dict) -> str:
    s13 = row_by_id(payload, "S13")
    return f"- S13 state (rendered): `{s13_vector_label((s13 or {}).get('state'))}` — see `state/blockers/S13.json`"


def write_sector_card(row: dict) -> None:
    dest = HOME / "sectors" / f"{row['id']}.md"
    dest.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        f"# {row['id']} — {row['name']}",
        "",
        f"**RENDERED** measure `{row.get('source_measure_digest', '')[:16]}…` at {row.get('measured_at')}",
        "",
        f"- Lane: `{row.get('lane_10map')}`",
        f"- Package (worktree): `{row.get('package_relpath')}`",
        f"- State: `{row.get('state')}`",
        f"- Next: {row.get('next_act')} ({row.get('next_act_owner')})",
        f"- HOLDs listed: {row.get('holds')}",
        f"- HOLDs applied (effective): {row.get('holds_applied')}",
        f"- Parked: {row.get('parked')}",
        "",
        "Link only. Do not copy the WORKFLOWS tree into GbotAR0.",
        "",
        "## Predicates",
    ]
    for p in row.get("predicates") or []:
        lines.append(f"- `{p['name']}` = **{p['value']}**")
        if p.get("path"):
            lines.append(f"  - `{p['path']}`")
    lines.append("")
    dest.write_text("\n".join(lines), encoding="utf-8")


def render_all(payload: dict | None = None, fanin: dict | None = None, writeforward: dict | None = None, show_parked: bool = False) -> dict:
    payload = payload or ensure_fresh()
    (HOME / "state/sectors").mkdir(parents=True, exist_ok=True)
    (HOME / "state/blockers").mkdir(parents=True, exist_ok=True)
    map_md = render_map(payload, show_parked=show_parked)
    (HOME / "state/sectors/SECTORS_20.MAP.md").write_text(map_md + "\n", encoding="utf-8")
    inv = render_inventory(payload)
    (HOME / "state/sectors/SECTORS_20.INVENTORY.json").write_text(json.dumps(inv, indent=2) + "\n", encoding="utf-8")
    extra = {}
    if fanin:
        extra["fanin"] = fanin
    if writeforward:
        extra["writeforward"] = writeforward
    now_md = render_now(payload, extra or None)
    (HOME / "state/NOW.md").write_text(now_md, encoding="utf-8")
    s13o, s13m = render_blockers_s13(payload)
    (HOME / "state/blockers/S13.json").write_text(json.dumps(s13o, indent=2) + "\n", encoding="utf-8")
    (HOME / "state/blockers/S13_CHAIN_START.md").write_text(s13m + "\n", encoding="utf-8")
    s13bo, s13bm = render_blockers_s13b(payload)
    (HOME / "state/blockers/S13B.json").write_text(json.dumps(s13bo, indent=2) + "\n", encoding="utf-8")
    (HOME / "state/blockers/S13B_PARENT.md").write_text(s13bm + "\n", encoding="utf-8")
    (HOME / "state/CRITICAL_PATH.md").write_text(render_critical(payload), encoding="utf-8")
    (HOME / "state/regex").mkdir(parents=True, exist_ok=True)
    (HOME / "state/regex/REGEX_NOW.md").write_text(render_regex(payload), encoding="utf-8")
    latest_md = [
        f"# Measure LATEST",
        "",
        f"- measured_at: {payload.get('measured_at')}",
        f"- digest: `{payload.get('digest')}`",
        f"- reuse: {payload.get('reuse')}",
        f"- rows: {len(payload.get('rows') or [])}",
        f"- holds_sot: `{payload.get('holds_sot') or 'state/HOLDS.json'}`",
        f"- inbox: `state/inbox/LATEST.json`",
        "",
    ]
    (HOME / "state/measure/LATEST.md").write_text("\n".join(latest_md), encoding="utf-8")
    for r in payload.get("rows") or []:
        write_sector_card(r)
    # Leverage plane: last-state mirror + jumps (not a second measure).
    try:
        from leverage.cli import refresh as leverage_refresh

        leverage_refresh(payload)
    except Exception as e:
        (HOME / "state/mirror").mkdir(parents=True, exist_ok=True)
        (HOME / "state/mirror/REFRESH_ERROR.txt").write_text(str(e) + "\n", encoding="utf-8")
    return {"digest": payload.get("digest"), "measured_at": payload.get("measured_at")}


if __name__ == "__main__":
    print(json.dumps(render_all(), indent=2))
