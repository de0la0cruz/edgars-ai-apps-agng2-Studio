"""Read-only Agentastic lane inbox plane. Not drain/ack authority."""
from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/Detroit")

VOCAL_LANES = (
    "a0", "a1", "a3",
    "c0", "c1", "c2",
    "g0", "g1", "g4",
    "gx", "ax",
)

# Visible DO NOW uses fresh window — not the historical incoming pile.
FRESH_HOURS = 24


def _scan_addressed(worktree: str, lid: str) -> dict:
    """LOOK facet. Failure is skip, not Mini fail."""
    try:
        from router.incoming import owner_sentence, scan_lane
    except ImportError:
        return {}
    try:
        row = scan_lane(lid, worktree=worktree)
    except Exception:
        return {}
    row = row if isinstance(row, dict) else {}
    try:
        row["sentence"] = owner_sentence(row)
    except Exception:
        row["sentence"] = ""
    return row


def _owner_sentence(lid: str, addressed: dict) -> str:
    n = int(addressed.get("n_fresh") or 0)
    if n <= 0:
        return ""
    issued = ",".join(addressed.get("issued_by") or []) or "—"
    kinds = ",".join(addressed.get("kinds") or []) or "—"
    cards = [str(c).upper() for c in (addressed.get("cards") or [])]
    card_s = ",".join(cards) or "—"
    build = "none BUILD" if "BUILD" not in cards else "includes BUILD"
    newest = addressed.get("newest") if isinstance(addressed.get("newest"), dict) else {}
    name = newest.get("name") or "—"
    return (
        f"{lid}: {n} fresh addressed · issuedBy {issued} · kinds {kinds} · "
        f"cards {card_s} · {build} · newest {name}"
    )


def _iso(ts: float | None = None) -> str | None:
    if ts is None:
        return None
    return datetime.fromtimestamp(ts, ET).isoformat(timespec="seconds")


def _today_stamp() -> str:
    return datetime.now(ET).strftime("%Y%m%d")


def _is_payload(p: Path) -> bool:
    if not p.is_file():
        return False
    if p.name.startswith("."):
        return False
    if p.name.endswith(".sha256"):
        return False
    if p.name.endswith(".ready"):
        return False
    return True


def _lane_visible_payloads(path: Path) -> list[Path]:
    """incoming/ plus lane-root files.

    A glance that only reads incoming/ reports a silent mesh while the mesh
    is talking — newest work often sits one level up in <lane>/.
    """
    seen: dict[str, Path] = {}
    incoming = path / "incoming"
    if incoming.is_dir():
        for p in incoming.iterdir():
            if _is_payload(p):
                seen[p.name] = p
    for p in path.iterdir():
        if p.is_dir():
            continue
        if _is_payload(p) and p.name not in seen:
            seen[p.name] = p
    return list(seen.values())


def measure_inboxes(worktree: str, measured_at: str) -> dict:
    root = Path(worktree) / ".agng" / "inbox"
    lanes = []
    extra = []
    if root.is_dir():
        extra = sorted(
            d.name for d in root.iterdir()
            if d.is_dir() and d.name not in VOCAL_LANES and not d.name.startswith(".")
        )
    ids = list(VOCAL_LANES) + extra
    today = _today_stamp()
    now = datetime.now(ET)
    fresh_cutoff = now - timedelta(hours=FRESH_HOURS)
    for lid in ids:
        path = root / lid
        rec = {
            "id": lid,
            "path": str(path),
            "present": path.is_dir(),
            "incoming_count": 0,
            "incoming_fresh_today_count": 0,
            "incoming_fresh_24h_count": 0,
            "top_ready_count": 0,
            "owner_inject_ready_count": 0,
            "morn_ready_count": 0,
            "morn_count": 0,
            "newest_incoming_mtime": None,
            "newest_incoming_name": None,
            "search_scope": None,
        }
        if not path.is_dir():
            rec["search_scope"] = [str(path), str(root)]
            lanes.append(rec)
            continue
        files = _lane_visible_payloads(path)
        rec["incoming_count"] = len(files)
        rec["visible_depths"] = ["incoming/", "<lane>/"]
        newest_m = None
        newest_n = None
        newest_depth = None
        for p in files:
            try:
                m = p.stat().st_mtime
            except OSError:
                continue
            if newest_m is None or m > newest_m:
                newest_m = m
                newest_n = p.name
                newest_depth = "incoming/" if p.parent.name == "incoming" else "<lane>/"
            if today in p.name:
                rec["incoming_fresh_today_count"] += 1
                rec["morn_count"] += 1
            try:
                mdt = datetime.fromtimestamp(m, ET)
            except (OSError, OverflowError, ValueError):
                continue
            if mdt >= fresh_cutoff:
                rec["incoming_fresh_24h_count"] += 1
        rec["newest_incoming_mtime"] = _iso(newest_m)
        rec["newest_incoming_name"] = newest_n
        rec["newest_incoming_depth"] = newest_depth
        # Owner inject is a name, not a .ready marker. A 37h M-G0 chase .ready
        # is leftover — do not union *{today}*.ready into Owner inject.
        def _ready_current(q: Path) -> bool:
            if today in q.name:
                return True
            try:
                return datetime.fromtimestamp(q.stat().st_mtime, ET) >= fresh_cutoff
            except OSError:
                return False

        owner_hits = {
            q
            for q in path.glob("*OWNER_INJECT*.ready")
            if q.is_file() and _ready_current(q)
        }
        morn_hits = {
            q
            for q in path.glob(f"*{today}*.ready")
            if q.is_file() and "OWNER_INJECT" not in q.name.upper()
        }
        rec["owner_inject_ready_count"] = len(owner_hits)
        rec["morn_ready_count"] = len(morn_hits)
        rec["top_ready_count"] = len(owner_hits)  # Owner inject only
        rec["leftover_ready_not_scanned"] = True
        rec["chase_ready_not_owner_inject"] = True
        addressed = _scan_addressed(worktree, lid)
        rec["addressed_fresh_24h_count"] = int(addressed.get("n_fresh") or 0)
        rec["addressed_issued_by"] = list(addressed.get("issued_by") or [])
        rec["addressed_kinds"] = list(addressed.get("kinds") or [])
        rec["addressed_cards"] = list(addressed.get("cards") or [])
        rec["addressed_newest"] = addressed.get("newest")
        rec["addressed_sentence"] = addressed.get("sentence") or _owner_sentence(lid, addressed)
        lanes.append(rec)
    ready_lanes = [l["id"] for l in lanes if l.get("owner_inject_ready_count")]
    inject_ready_lanes = [l["id"] for l in lanes if l.get("owner_inject_ready_count")]
    morn_ready_lanes = [l["id"] for l in lanes if l.get("morn_ready_count")]
    fresh_lanes = [
        l["id"]
        for l in lanes
        if (l.get("incoming_fresh_24h_count") or 0) > 0
        or (l.get("incoming_fresh_today_count") or 0) > 0
    ]
    payload = {
        "schema": "gbotar0.inbox/1.3",
        "measured_at": measured_at,
        "worktree": worktree,
        "inbox_root": str(root),
        "present": root.is_dir(),
        "search_scope": None if root.is_dir() else [str(root), str(Path(worktree) / ".agng")],
        "read_only": True,
        "notDrainAuthority": True,
        "relay_has_no_own_inbox": True,
        "lanes": lanes,
        "ready_lanes": ready_lanes,
        "inject_ready_lanes": inject_ready_lanes,
        "morn_ready_lanes": morn_ready_lanes,
        "ready_total": sum(l.get("owner_inject_ready_count") or 0 for l in lanes),
        "leftover_ready_scanned": False,
        "leftover_ready_note": "Owner inject = current *OWNER_INJECT*.ready only (today in name or mtime <24h); chase/.stale .ready is not Owner inject",
        "home_casing": "Desktop/gbotar0 ≡ Desktop/GbotAR0 — one directory, two spellings, not two towers",
        "inbox_outbox_is": "outbox",
        "owner_inject_ready_total": sum(l.get("owner_inject_ready_count") or 0 for l in lanes),
        "morn_ready_total": sum(l.get("morn_ready_count") or 0 for l in lanes),
        "incoming_total": sum(l.get("incoming_count") or 0 for l in lanes),
        "incoming_fresh_today_total": sum(
            l.get("incoming_fresh_today_count") or 0 for l in lanes
        ),
        "incoming_fresh_24h_total": sum(
            l.get("incoming_fresh_24h_count") or 0 for l in lanes
        ),
        "fresh_incoming_lanes": fresh_lanes,
        "addressed_lanes": [
            l["id"] for l in lanes if (l.get("addressed_fresh_24h_count") or 0) > 0
        ],
        "addressed_fresh_24h_total": sum(
            l.get("addressed_fresh_24h_count") or 0 for l in lanes
        ),
        "fresh_hours": FRESH_HOURS,
        "do_now_pin_law": "inject_ready ∪ addressed ∪ spool-ack — not incoming_total",
    }
    return payload


def render_inboxes_md(payload: dict) -> str:
    lines = [
        "# Lane inboxes (read-only glance)",
        "",
        f"**RENDERED** `{payload.get('measured_at')}` from `{payload.get('inbox_root')}`",
        "",
        "Relay has no own inbox requirement. Counts + newest. Not drain/ack.",
        "Visible = `<lane>/incoming/` ∪ `<lane>/` (lane-root). A glance that only reads incoming/ stands down a live mesh.",
        "Owner inject = `*OWNER_INJECT*.ready` only. A chase `.ready` is not an Owner packet.",
        "Tower `inbox-outbox/` is an **outbox** (authorship), not addressing. DO NOW = Owner inject ∪ addressed ∪ spool-ack — not `incoming_total`.",
        "Desktop/gbotar0 ≡ Desktop/GbotAR0 (same inode). One tower.",
        "",
        "| Lane | Incoming | Fresh24h | Addressed | IssuedBy | Newest kind/card |",
        "|---|---:|---:|---:|---|---|",
    ]
    for l in payload.get("lanes") or []:
        if not l.get("present"):
            lines.append(
                f"| {l['id']} | ABSENT | — | — | — | search `{l.get('search_scope')}` |"
            )
            continue
        newest = l.get("newest_incoming_name") or "—"
        addr_n = l.get("addressed_newest") or {}
        kind_card = "—"
        if isinstance(addr_n, dict) and (addr_n.get("kind") or addr_n.get("card")):
            kind_card = f"{addr_n.get('kind') or '—'}/{addr_n.get('card') or '—'}"
        issued = ",".join(l.get("addressed_issued_by") or []) or "—"
        lines.append(
            f"| {l['id']} | {l.get('incoming_count', 0)} | {l.get('incoming_fresh_24h_count', 0)} | "
            f"{l.get('addressed_fresh_24h_count', 0)} | {issued} | {kind_card} |"
        )
        _ = newest
    inject = payload.get("inject_ready_lanes") or []
    lines += [
        "",
        f"inject_ready_lanes (OWNER_INJECT only): {', '.join(inject) if inject else '(none)'}",
        f"owner_inject_ready_total: {payload.get('owner_inject_ready_total', 0)}",
        f"morn_ready_total: {payload.get('morn_ready_total', 0)}",
        f"ready_total (inject/morn only; leftover *.ready NOT scanned): {payload.get('ready_total', 0)}",
        f"incoming_fresh_24h_total: {payload.get('incoming_fresh_24h_total', 0)} "
        f"(today={payload.get('incoming_fresh_today_total', 0)}; "
        f"lanes={', '.join(payload.get('fresh_incoming_lanes') or []) or '—'})",
        f"addressed_fresh_24h_total: {payload.get('addressed_fresh_24h_total', 0)} "
        f"(lanes={', '.join(payload.get('addressed_lanes') or []) or '—'})",
        f"incoming_total (historical pile; not DO NOW): {payload.get('incoming_total', 0)}",
        "",
        "Addressed (to[] contains the lane; misfile excluded):",
    ]
    for l in payload.get("lanes") or []:
        if (l.get("addressed_fresh_24h_count") or 0) > 0:
            lines.append(f"- {l.get('addressed_sentence') or l['id']}")
    lines.append("")
    return "\n".join(lines)


def write_inboxes(payload: dict, home: Path) -> Path:
    dest = home / "state/inbox"
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "LATEST.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    (dest / "INBOXES.md").write_text(render_inboxes_md(payload) + "\n", encoding="utf-8")
    return dest / "LATEST.json"


def load_inboxes(home: Path) -> dict | None:
    p = home / "state/inbox/LATEST.json"
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))
