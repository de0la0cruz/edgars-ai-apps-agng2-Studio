"""One summon card: measure + inbox + Agentastic WT/panes + last-send + mini-link.

Tower cannot act on what it cannot see. Owner asked for this — not more maps.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Measure cli puts `lib/measure` on sys.path; maps live under `lib/`.
_LIB = Path(__file__).resolve().parents[1]
if str(_LIB) not in sys.path:
    sys.path.insert(0, str(_LIB))

from engine import (
    HOME,
    _load_route_live,
    _mini_panes_live,
    _route_live_path,
    latest_age_seconds,
    load_bind,
    load_latest,
    measure,
    write_measure,
)

SUMMON_DIR = HOME / "state/summon"
SUMMON_JSON = SUMMON_DIR / "LATEST.json"
SUMMON_MD = SUMMON_DIR / "LATEST.md"
SUMMON_SLIM_JSON = SUMMON_DIR / "LATEST.slim.json"
SUMMON_SLIM_MD = SUMMON_DIR / "LATEST.slim.md"
LAST_SEND = HOME / "state/router/LAST_SEND.json"
WAVE_PATH = HOME / "state/wave/CURRENT.json"
SLIM_SCHEMA = "gbotar0.summon.slim/1.0"

# ACTIVE Critical Map v4 — WRITE/MEASURE/LOOK plane (MASTER is nested reference only)
try:
    from maps.critical import active_sector_ids as _active_sector_ids  # type: ignore

    FOCUS_IDS = tuple(_active_sector_ids())
    _ROSTER_IMPORT_OK = True
except Exception:  # pragma: no cover — roster always present in tower
    FOCUS_IDS = ("S12", "S13", "S13A", "S13B", "S14", "S14.2", "S16", "S17", "S25")
    _ROSTER_IMPORT_OK = False


def _iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _read_json(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def _inbox_block() -> dict[str, Any]:
    """Measured inbox LATEST only (inject/morn + fresh). No leftover *.ready inventory here."""
    inbox_path = HOME / "state/inbox/LATEST.json"
    data = _read_json(inbox_path) or {}
    inject_lanes = list(
        data.get("inject_ready_lanes")
        or data.get("ready_lanes_inject")
        or []
    )
    owner_n = int(data.get("owner_inject_ready_total") or 0)
    morn_n = int(data.get("morn_ready_total") or 0)
    raw_total = int(data.get("ready_total") or 0)
    leftover_scanned = data.get("leftover_ready_scanned")
    if leftover_scanned is False:
        inject_total = raw_total
        hist = None
        note = data.get("leftover_ready_note") or "leftover *.ready not scanned"
    else:
        inject_total = owner_n + morn_n
        hist = raw_total if raw_total > inject_total else None
        note = (
            "stale LATEST lists leftover *.ready; re-measure clears it"
            if hist
            else "leftover *.ready not scanned"
        )
    return {
        "path": str(inbox_path),
        "present": inbox_path.is_file(),
        "inject_ready_total": inject_total,
        "owner_inject_ready_total": owner_n,
        "morn_ready_total": morn_n,
        "inject_ready_lanes": inject_lanes,
        "historical_ready_total": hist,
        "historical_ready_note": note,
        "leftover_ready_scanned": leftover_scanned,
        "incoming_total": data.get("incoming_total"),
        "incoming_fresh_24h_total": data.get("incoming_fresh_24h_total"),
        "incoming_fresh_today_total": data.get("incoming_fresh_today_total"),
        "fresh_incoming_lanes": list(data.get("fresh_incoming_lanes") or []),
        "do_now_pin_law": data.get("do_now_pin_law")
        or "inject_ready ∪ addressed ∪ spool-ack — not incoming_total",
        "addressed_fresh_24h_total": data.get("addressed_fresh_24h_total"),
        "addressed_lanes": list(data.get("addressed_lanes") or []),
    }


def _panes_block() -> dict[str, Any]:
    bind = load_bind()
    wt = str(bind.get("worktree") or "")
    rl_path = _route_live_path(bind)
    rl = _load_route_live(bind)
    live = list(_mini_panes_live(bind) or [])
    roles_out: list[dict[str, Any]] = []
    roles = (rl or {}).get("roles") if isinstance(rl, dict) else {}
    roles = roles if isinstance(roles, dict) else {}
    defaults = {"A0": "M-A0", "C0": "M-C0", "G0": "M-G0"}
    for role in ("A0", "C0", "G0"):
        r = roles.get(role) if isinstance(roles.get(role), dict) else {}
        mini = str(r.get("mini") or defaults[role])
        roles_out.append(
            {
                "role": role,
                "mini": mini,
                "status": r.get("status"),
                "present": r.get("present"),
                "live": mini in live,
            }
        )
    wrong_wt = False
    if rl and wt:
        root = str(rl.get("root") or "")
        try:
            wrong_wt = bool(root) and Path(root).resolve() != Path(wt).expanduser().resolve()
        except Exception:
            wrong_wt = True
    return {
        "worktree": wt,
        "worktree_exists": Path(wt).expanduser().is_dir() if wt else False,
        "route_live_path": str(rl_path) if rl_path else None,
        "route_live_present": rl is not None,
        "wrong_worktree": wrong_wt,
        "live_panes": live,
        "roles": roles_out,
    }


def _backfill_last_send_from_outbox() -> dict[str, Any] | None:
    """If LAST_SEND absent but outbox has packages, surface latest as PACKAGED (not sent)."""
    outbox = HOME / "state/router/outbox"
    if not outbox.is_dir():
        return None
    cands = sorted(outbox.glob("IR.*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for path in cands[:5]:
        data = _read_json(path)
        if not data:
            continue
        env = data.get("envelope") or {}
        msg_id = env.get("MESSAGE_ID") or path.stem
        # Skip accidental CLI help packages
        subj = str(env.get("SUBJECT") or "")
        if (
            subj.strip() in {"--help", "-h", "help"}
            or subj.lstrip().startswith("--help")
            or "--help" in subj
            or msg_id.startswith("IR.--help")
        ):
            continue
        return {
            "schema": "gbotar0.last_send/1.0",
            "at": env.get("CREATED_AT") or data.get("at"),
            "ok": None,
            "delivery": "PACKAGED",
            "queued": False,
            "disk_queued": False,
            "rc": None,
            "message_id": msg_id,
            "target": env.get("TO_LANE"),
            "to_lane": env.get("TO_LANE"),
            "mode": "agentastic",
            "lifecycle": "READY_TO_INJECT",
            "json_path": str(path),
            "note": "backfilled from outbox — packaged, not --commit sent",
            "backfilled": True,
        }
    return None


def _last_send_block() -> dict[str, Any]:
    data = _read_json(LAST_SEND)
    backfilled = False
    if not data:
        data = _backfill_last_send_from_outbox() or {}
        backfilled = bool(data)
        if not data:
            return {
                "present": False,
                "ok": None,
                "delivery": "MISSING",
                "path": str(LAST_SEND),
            }
    ok = data.get("ok")
    delivery = data.get("delivery")
    known = ("OK", "DISK_QUEUED", "FAILED", "PACKAGED", "BLOCKED")
    if delivery not in known:
        if ok is True:
            delivery = "OK"
        elif data.get("queued") or data.get("disk_queued"):
            delivery = "DISK_QUEUED"
        elif ok is False:
            delivery = "FAILED"
        else:
            delivery = str(delivery or "UNKNOWN")
    return {
        "present": True,
        "ok": ok,
        "delivery": delivery,
        "at": data.get("at") or data.get("ts"),
        "target": data.get("target") or data.get("pane") or data.get("to_lane"),
        "mode": data.get("mode"),
        "message_id": data.get("message_id"),
        "path": str(LAST_SEND),
        "json_path": data.get("json_path"),
        "note": data.get("note"),
        "backfilled": backfilled or bool(data.get("backfilled")),
        "stdout_tail": (data.get("stdout_tail") or data.get("stdout") or "")[-240:],
    }


def _mini_link_block() -> dict[str, Any]:
    """Mini-link: connected / CopyToBox last-ok / last-export sha + flap state."""
    out: dict[str, Any] = {
        "connected": None,
        "copy_to_box_last_ok": None,
        "last_export_sha": None,
        "last_export_at": None,
        "export_missing": None,
        "pull_receipt_at": None,
        "pull_receipt_age_s": None,
        "pull_receipt_path": None,
        "sources": [],
        "flap": None,
    }
    bind = load_bind()
    wt = Path(str(bind.get("worktree") or "")).expanduser() if bind.get("worktree") else None
    candidates: list[Path] = []
    if wt:
        candidates += [
            wt / "state/minilink/LATEST.json",
            wt / "state/mini/HEALTH.json",
            wt / ".agng/state/minilink/LATEST.json",
            wt / "receipts/minilink/LATEST.json",
        ]
    candidates += [
        HOME / "state/minilink/LATEST.json",
        HOME / "state/bridges/MINILINK.json",
        HOME / "state/mirror/BRIDGES.json",
        HOME / "state/mirror/EXPORT_RECEIPT.json",
        HOME / "state/mirror/PULL_RECEIPT.json",
    ]
    for p in candidates:
        data = _read_json(p)
        if not data:
            continue
        out["sources"].append(str(p))
        name = p.name.upper()
        if "EXPORT_RECEIPT" in name:
            sha = data.get("export_sha") or data.get("sha256") or data.get("sha")
            if sha and out["last_export_sha"] is None:
                out["last_export_sha"] = str(sha)
            at = data.get("exported_at") or data.get("at")
            if at and out["last_export_at"] is None:
                out["last_export_at"] = at
            if out["export_missing"] is None and "missing" in data:
                out["export_missing"] = list(data.get("missing") or [])
            # Export proves local packaging only, never the remote CopyToBox hop.
        elif "PULL_RECEIPT" in name:
            pulled = data.get("pulled_at") or data.get("at") or data.get("ok")
            if out["pull_receipt_at"] is None and pulled not in (True, False, None):
                out["pull_receipt_at"] = str(pulled)
                out["pull_receipt_path"] = str(p)
            sha = data.get("export_sha") or data.get("sha")
            if sha and out["last_export_sha"] is None:
                out["last_export_sha"] = str(sha)
        elif "BRIDGES" in name:
            mcp = data.get("mcp_json") if isinstance(data.get("mcp_json"), dict) else {}
            if out["connected"] is None and mcp.get("present"):
                out["connected"] = True
        if out["connected"] is None and "EXPORT_RECEIPT" not in name:
            for k in ("connected", "link_ok", "ok", "alive"):
                if k in data:
                    out["connected"] = bool(data[k])
                    break
        if out["last_export_sha"] is None:
            for k in ("last_export_sha", "export_sha", "sha", "last_sha"):
                if k in data and data[k]:
                    out["last_export_sha"] = str(data[k])
                    break
    from copy_evidence_v2 import read_copy_evidence

    evidence = read_copy_evidence(HOME)
    out["copy_evidence"] = evidence
    out["copy_to_box_last_ok"] = evidence["at"] if evidence["ok"] else None
    if evidence.get("path"):
        out["sources"].append(evidence["path"])
    tgz = Path.home() / "Desktop" / "GbotAR0-mirror.tgz"
    shard = Path.home() / "Desktop" / "GbotAR0-shard.tgz"
    if shard.is_file():
        out["sources"].append(str(shard))
        try:
            out["shard_tgz_mtime"] = datetime.fromtimestamp(
                shard.stat().st_mtime, tz=timezone.utc
            ).strftime("%Y-%m-%dT%H:%M:%SZ")
        except OSError:
            pass
    if tgz.is_file():
        out["sources"].append(str(tgz))
        try:
            out["mirror_tgz_mtime"] = datetime.fromtimestamp(
                tgz.stat().st_mtime, tz=timezone.utc
            ).strftime("%Y-%m-%dT%H:%M:%SZ")
        except OSError:
            pass
    live = list(_mini_panes_live(bind) or [])
    if out["connected"] is None:
        out["connected"] = bool(live)
        out["sources"].append("route-live:live_panes")
    try:
        from flap import classify_flap, persist_flap  # type: ignore

        flap = classify_flap(
            live_panes=live,
            connected=out.get("connected"),
            copy_to_box_last_ok=out.get("copy_to_box_last_ok"),
            last_export_sha=out.get("last_export_sha"),
            last_export_at=out.get("last_export_at"),
            export_missing=out.get("export_missing"),
        )
        persist_flap(HOME, flap)
        out["flap"] = flap
    except Exception as exc:  # pragma: no cover
        out["flap"] = {"state": "UNKNOWN", "error": str(exc)}
    # Pull receipt age next to export sha — stale mirror must be obvious.
    pull_at = out.get("pull_receipt_at")
    if pull_at:
        try:
            t = datetime.fromisoformat(str(pull_at).replace("Z", "+00:00"))
            if t.tzinfo is None:
                t = t.replace(tzinfo=timezone.utc)
            out["pull_receipt_age_s"] = int((datetime.now(timezone.utc) - t).total_seconds())
        except Exception:
            out["pull_receipt_age_s"] = None
    else:
        out["pull_receipt_at"] = None
        out["pull_receipt_absent"] = True
        # Age of export alone so Relay sees mirror lag without grepping.
        exp_at = out.get("last_export_at")
        if exp_at:
            try:
                t = datetime.fromisoformat(str(exp_at).replace("Z", "+00:00"))
                if t.tzinfo is None:
                    t = t.replace(tzinfo=timezone.utc)
                out["export_age_s"] = int((datetime.now(timezone.utc) - t).total_seconds())
            except Exception:
                out["export_age_s"] = None
        try:
            from mirror_receipt import mirror_stale_report  # type: ignore

            rep = mirror_stale_report(HOME)
            out["mirror_stale"] = bool(rep.get("stale"))
            out["mirror_flags"] = list(rep.get("flags") or [])
            if not (HOME / "state/mirror/PULL_RECEIPT.json").is_file():
                out["mirror_flags"] = list(
                    dict.fromkeys([*(out.get("mirror_flags") or []), "PULL_RECEIPT_ABSENT"])
                )
        except Exception:
            pass
    return out


def _wave_block() -> dict[str, Any]:
    data = _read_json(WAVE_PATH)
    file_open = bool(data) and str((data or {}).get("status") or "").upper() == "OPEN"
    assigns = (data or {}).get("assignments") if isinstance((data or {}).get("assignments"), list) else []
    stale = False
    muted = False
    successor = None
    age_s = None
    try:
        sys.path.insert(0, str(HOME / "lib/leverage"))
        from successor import (  # type: ignore
            discover_gate4_successor,
            successor_overlays_wave,
            wave_age_s,
            wave_is_stale,
        )

        age_s = wave_age_s(data)
        stale = bool(file_open and wave_is_stale(data))
        successor = discover_gate4_successor()
        muted = bool(file_open and successor and successor_overlays_wave(data, successor))
        if file_open and stale and not successor:
            muted = True
    except Exception:
        successor = None
    project_open = bool(file_open and not muted and not stale)
    return {
        "open": project_open,
        "file_open": file_open,
        "stale": stale,
        "muted": muted,
        "age_s": None if age_s is None else round(float(age_s), 1),
        "id": (data or {}).get("id"),
        "title": (data or {}).get("title"),
        "opened_at": (data or {}).get("opened_at"),
        "n": 0 if muted else len(assigns or []),
        "assignments": [] if muted else (assigns or []),
        "assignments_muted": assigns or [] if muted else [],
        "successor": successor,
        "project": (
            "successor"
            if muted and successor
            else ("stale" if muted or stale else ("wave" if project_open else "none"))
        ),
        "path": str(WAVE_PATH),
    }


def _is_glance_noise_row(row: dict[str, Any]) -> bool:
    st = str(row.get("state") or "")
    nxt = row.get("next_act")
    if nxt:
        return False
    return st == "PACKAGE_OR_SOURCE_PRESENT_NOT_GREEN" or st.startswith(
        "PACKAGE_OR_SOURCE_PRESENT_NOT_GREEN"
    )


def _measure_block(*, force: bool = False) -> dict[str, Any]:
    if force:
        payload = measure()
        write_measure(payload)
    else:
        payload = load_latest()
        if not payload:
            payload = measure()
            write_measure(payload)
    rows = payload.get("rows") if isinstance(payload.get("rows"), list) else []
    by_id = {str(r.get("id")): r for r in rows if isinstance(r, dict) and r.get("id")}
    focus: dict[str, Any] = {}
    omitted: list[str] = []
    for sid in FOCUS_IDS:
        r = by_id.get(sid)
        if not r:
            continue
        if _is_glance_noise_row(r):
            omitted.append(sid)
            continue
        focus[sid] = {
            "state": r.get("state"),
            "lane_10map": r.get("lane_10map"),
            "next_act": r.get("next_act"),
            "next_act_owner": r.get("next_act_owner"),
        }
    inbox = payload.get("inbox") if isinstance(payload.get("inbox"), dict) else {}
    try:
        ttl = int(load_bind().get("measure_ttl_seconds", 900))
    except Exception:
        ttl = 900
    age = 0.0 if force else latest_age_seconds()
    stale = (age is not None) and (not force) and (age > ttl)
    return {
        "measured_at": payload.get("measured_at"),
        "digest": payload.get("digest"),
        "reuse": payload.get("reuse"),
        "age_s": None if age is None else round(float(age), 1),
        "ttl_seconds": ttl,
        "stale": bool(stale),
        "focus": focus,
        "omitted_glance_noise": omitted,
        "inbox_summary": {
            "owner_inject_ready_total": inbox.get("owner_inject_ready_total"),
            "morn_ready_total": inbox.get("morn_ready_total"),
            "inject_ready_lanes": inbox.get("inject_ready_lanes"),
            "leftover_ready_scanned": inbox.get("leftover_ready_scanned"),
        },
    }


def _sector_reality_block(meas: dict[str, Any]) -> dict[str, Any]:
    """Honest: summon speed ≠ sector GREEN. Spotlight S12 / S13 / Gate4."""
    focus = meas.get("focus") if isinstance(meas.get("focus"), dict) else {}
    # Prefer full LATEST rows — focus may omit glance-noise / empty-next
    by_id: dict[str, Any] = {}
    latest = load_latest() or {}
    for r in latest.get("rows") or []:
        if isinstance(r, dict) and r.get("id"):
            by_id[str(r["id"])] = r
    spotlight_ids = ("S12", "S13", "S13A", "S13B")
    rows: list[dict[str, Any]] = []
    for sid in spotlight_ids:
        r = by_id.get(sid) or focus.get(sid) or {}
        if not isinstance(r, dict):
            r = {}
        absent = sid not in by_id and sid not in focus
        rows.append(
            {
                "id": sid,
                "state": r.get("state") or ("ABSENT_FROM_LATEST" if absent else "UNMEASURED"),
                "lane_10map": r.get("lane_10map"),
                "next_act": r.get("next_act"),
                "next_act_owner": r.get("next_act_owner"),
                "absent_from_latest": absent,
            }
        )
    s13 = next((x for x in rows if x["id"] == "S13"), {})
    s13_state = str(s13.get("state") or "").upper()
    permit_not_runtime = (
        s13_state.startswith("LIVE")
        and (
            "NOT_S13" in s13_state
            or "EXISTING_ROOT" in s13_state
            or "PROVISION" in s13_state
        )
    )
    gate4_blocked = bool(s13) and (
        "GATE 4" in str(s13.get("next_act") or "").upper()
        or "GATE4" in str(s13.get("next_act") or "").upper()
        or "BLOCKED" in str(s13.get("next_act") or "").upper()
        or "NOT_LIVE" in s13_state
        or permit_not_runtime
    )
    gate4 = {
        "id": "Gate4",
        "state": "BLOCKED" if gate4_blocked else "SEE_S13",
        "note": "Stamp LIVE ≠ runtime. Tool summon ≠ Gate4 lift. Appearing ≠ GREEN.",
        "refer": s13.get("next_act"),
        "s13_display": "LIVE_PERMIT_NOT_RUNTIME" if permit_not_runtime else None,
    }
    unchanged = True
    for r in rows:
        if r.get("id") not in ("S12", "S13"):
            continue
        st = str(r.get("state") or "").upper()
        if "NOT_GREEN" in st or "NOT_LIVE" in st:
            continue
        if st.endswith("_GREEN") or st == "GREEN" or st == "TRIAD_GREEN":
            # Held-green still counts as not a fresh tool-made green
            if "HELD" in st or "NO_REMINT" in st:
                continue
            unchanged = False
    return {
        "law": "Tool improved ≠ map greener. Measure digests still bind.",
        "unchanged": unchanged,
        "spotlight": rows,
        "gate4": gate4,
    }


def build_summon(*, force_measure: bool = False) -> dict[str, Any]:
    panes = _panes_block()
    last = _last_send_block()
    inbox = _inbox_block()
    mini = _mini_link_block()
    wave = _wave_block()
    meas = _measure_block(force=force_measure)
    bind = load_bind()
    try:
        from last_activity import reconcile_last_activity  # type: ignore

        activity = reconcile_last_activity(HOME, bind, last_send=last)
    except Exception as exc:  # pragma: no cover
        activity = {"present": False, "error": str(exc)}
    # Router-aware send gap: promote pane/inject_log into LAST_SEND + DeliveryReceipt.
    promote = None
    try:
        import sys as _sys
        _sys.path.insert(0, str(HOME / "lib"))
        from router.delivery import promote_observed_activity  # type: ignore

        promote = promote_observed_activity(activity)
        if promote:
            last = _last_send_block()
            activity = reconcile_last_activity(HOME, bind, last_send=last)
            activity["promoted_last_send"] = True
            activity["promoted_path"] = promote.get("path")
    except Exception as exc:  # pragma: no cover
        activity["promote_error"] = str(exc)
    sector_reality = _sector_reality_block(meas)
    try:
        from maps.critical import map_card as _map_card  # type: ignore

        cmap = _map_card()
        # Summon stays lean: ACTIVE ids + law; MASTER nested, not imposed.
        def _offices(row: dict) -> list[str]:
            seen: list[str] = []
            for g in row.get("gates") or []:
                if not isinstance(g, dict):
                    continue
                if g.get("status") in {"CLOSED", "REFERENCE"}:
                    continue
                office = g.get("office")
                if office and office not in seen:
                    seen.append(str(office))
            return seen

        cmap_slim = {
            "version": cmap.get("version"),
            "plane": cmap.get("plane"),
            "measure_against": cmap.get("measure_against"),
            "write_against": cmap.get("write_against"),
            "look_against": cmap.get("look_against"),
            "master_role": cmap.get("master_role"),
            "master_imposed": cmap.get("master_imposed"),
            "master_nested": cmap.get("master_nested"),
            "lane_owns_row": cmap.get("lane_owns_row"),
            "package_assigns_office": cmap.get("package_assigns_office"),
            "active_sector_ids": cmap.get("active_sector_ids"),
            "active": [
                {
                    "lane": r.get("lane") or r.get("custody"),
                    "custody": r.get("custody") or r.get("lane"),
                    "sector_id": r.get("sector_id"),
                    "sector": r.get("sector"),
                    "remaining": r.get("remaining"),
                    "total": r.get("total"),
                    "countable": r.get("countable"),
                    "offices": _offices(r),
                }
                for r in (cmap.get("active") or [])
                if isinstance(r, dict)
            ],
            "master_row_count": cmap.get("master_row_count"),
            "path": cmap.get("path"),
            "note": cmap.get("note"),
            "roster_loaded": True,
        }
    except Exception as exc:
        cmap_slim = {
            "plane": "ACTIVE",
            "master_imposed": False,
            "active_sector_ids": list(FOCUS_IDS),
            "note": f"roster load failed — using FOCUS_IDS fallback ({exc})",
            "roster_loaded": False,
        }

    
    # Post-act chase + triad currency + wave pane presence (Relay chase loop).
    chase = None
    triad_currency = None
    raw_dev_guard = None
    try:
        from chase import (  # type: ignore
            chase_wave_lanes,
            fill_triad_seqs_from_aen,
            triad_currency_from_measure,
        )

        live = list((panes or {}).get("live_panes") or [])
        chase = chase_wave_lanes(
            HOME,
            wave=wave,
            worktree=(panes or {}).get("worktree"),
            live_panes=live,
        )
        # Attach presence onto wave assignments for one-glance summon.
        if wave.get("open") and isinstance(chase, dict):
            by_lane = {
                str(x.get("lane")): x
                for x in (chase.get("lanes") or [])
                if isinstance(x, dict)
            }
            enriched = []
            for a in wave.get("assignments") or []:
                if not isinstance(a, dict):
                    continue
                meta = by_lane.get(str(a.get("lane")) or "") or {}
                enriched.append(
                    {
                        **a,
                        "presence": meta.get("presence"),
                        "live": meta.get("live"),
                        "pane_prefix": meta.get("pane_prefix"),
                    }
                )
            wave = {**wave, "assignments": enriched, "presence_from_chase": True}
        # Triad currency from measure LATEST rows (not a separate AEN dump).
        meas_for_triad = dict(meas or {})
        try:
            latest = load_latest() or {}
            meas_for_triad["rows"] = latest.get("rows") or []
        except Exception:
            pass
        triad_currency = triad_currency_from_measure(meas_for_triad)
        # WP5: one AEN status read → stamp last_seq on Mini roots.
        try:
            triad_currency = fill_triad_seqs_from_aen(bind, triad_currency)
        except Exception as exc:
            if isinstance(triad_currency, dict):
                triad_currency["seq_fill_error"] = str(exc)
        # WP1: pane mtime ahead of DeliveryReceipt ⇒ RAW_DEV_SEND_DETECTED
        try:
            import sys as _sys

            _sys.path.insert(0, str(HOME / "lib"))
            from router.raw_send_guard import (  # type: ignore
                detect_raw_dev_sends,
                write_guard_snapshot,
            )

            wt_path = Path(str((panes or {}).get("worktree") or "")).expanduser()
            panes_root = wt_path / ".agentastic" / "inbox"
            lanes = []
            if wave.get("open"):
                for a in wave.get("assignments") or []:
                    if isinstance(a, dict) and a.get("lane"):
                        lanes.append(str(a["lane"]))
            if not lanes:
                lanes = ["M-A0", "M-C0", "M-G0"]
            raw_dev_guard = detect_raw_dev_sends(
                tower=HOME, panes_root=panes_root, lanes=lanes
            )
            write_guard_snapshot(HOME, raw_dev_guard)
        except Exception as exc:
            raw_dev_guard = {"error": str(exc), "hit_count": 0, "hits": []}
    except Exception as exc:  # pragma: no cover
        chase = {"open": bool(wave.get("open")), "error": str(exc)}
        triad_currency = {"error": str(exc)}

    alerts: list[str] = []
    if meas.get("stale"):
        alerts.append(
            f"MEASURE_STALE: age_s={meas.get('age_s')} ttl={meas.get('ttl_seconds')} "
            "— sample ≠ now; `gbotar0 measure` to re-sample. Do not remint product. Do not invent GREEN."
        )
    live_triad = _live_triad_glance()
    alerts.extend(_triad_clock_alerts(live_triad, triad_currency if isinstance(triad_currency, dict) else None))
    if panes.get("wrong_worktree"):
        alerts.append("WRONG_WORKTREE: bind != route-live root — injects miss live panes")
    if not panes.get("live_panes"):
        alerts.append("NO_LIVE_PANES: cannot attest / inject to live surface")
    if last.get("present") and last.get("delivery") in (
        "DISK_QUEUED",
        "FAILED",
        "UNKNOWN",
        "PACKAGED",
        "BLOCKED",
    ):
        alerts.append(f"LAST_SEND={last.get('delivery')}")
    if not last.get("present"):
        alerts.append("LAST_SEND_MISSING")
    if activity.get("stale_router_last_send"):
        newest = activity.get("newest") or {}
        alerts.append(
            f"LAST_SEND_STALE: newer {newest.get('source')} @ {newest.get('at')} "
            f"(router LAST_SEND not refreshed by later dev send)"
        )
    flap = (mini.get("flap") or {}) if isinstance(mini, dict) else {}
    flap_state = flap.get("state")
    if flap_state in ("DISCONNECTED", "CU_FLAPPING", "COPY_FAIL"):
        alerts.append(f"MINI_FLAP={flap_state}")
        nxt = flap.get("next_act")
        if nxt:
            alerts.append(f"MINI_NEXT_ACT: {nxt}")
    elif mini.get("connected") is False:
        alerts.append("MINI_LINK_DISCONNECTED")
    if flap_state == "MACHINES_OK":
        alerts.append("MINI_FLAP=MACHINES_OK: ListMachines≠CopyToBox")
    if mini.get("copy_to_box_last_ok") is None and mini.get("last_export_sha"):
        alerts.append("COPY_TO_BOX_UNCONFIRMED: export_sha present, no pull/copy receipt")
    if mini.get("pull_receipt_absent") and mini.get("last_export_sha"):
        alerts.append(
            "PULL_RECEIPT_ABSENT: export present — mirror pull not recorded "
            f"(export_age_s={mini.get('export_age_s')})"
        )
    if wave.get("muted") and wave.get("successor"):
        succ = wave.get("successor") or {}
        alerts.append(
            "OWNER_GATE4_SUCCESSOR: "
            f"auth={(str(succ.get('auth_sha256') or '')[:12] or '—')} "
            f"commission={(str(succ.get('commission_sha256') or '')[:12] or '—')} "
            f"package={(str(succ.get('package_sha256') or '')[:12] or '—')} "
            "— stale wave muted"
        )
    elif wave.get("stale") or wave.get("muted"):
        alerts.append(
            f"OWNER_WAVE_STALE: {wave.get('id')} age_s={wave.get('age_s')} — "
            "re-affirm or close; do not drown Gate4 successor"
        )
    elif wave.get("open"):
        alerts.append(f"OWNER_WAVE_OPEN n={wave.get('n')}")
    if chase and chase.get("who_owes_n"):
        owes = ",".join(
            f"{x.get('lane')}:{x.get('reason')}" for x in (chase.get("who_owes") or [])[:8]
        )
        alerts.append(f"WHO_OWES_ER n={chase.get('who_owes_n')}: {owes}")
    elif chase and chase.get("open") and chase.get("execution_absent_n"):
        alerts.append(
            f"CHASE_EXECUTION_ABSENT n={chase.get('execution_absent_n')}/{chase.get('n')}"
        )
    if chase and chase.get("er_stale_n"):
        alerts.append(f"ER_STALE n={chase.get('er_stale_n')}")
    if chase and chase.get("unrecorded_n"):
        alerts.append(
            f"DELIVERY_UNRECORDED n={chase.get('unrecorded_n')} "
            "(run: gbotar0 route wave backfill-unrecorded OR route send)"
        )
    if raw_dev_guard and raw_dev_guard.get("hit_count"):
        lanes_hit = ",".join(
            str(h.get("lane")) for h in (raw_dev_guard.get("hits") or [])[:6]
        )
        alerts.append(f"RAW_DEV_SEND_DETECTED n={raw_dev_guard.get('hit_count')}: {lanes_hit}")
    if triad_currency and triad_currency.get("holdout"):
        alerts.append(
            "TRIAD_HOLDOUT: "
            + ",".join(triad_currency.get("holdout") or [])
            + " (measure sample; see MEASURE_STALE / TRIAD_LIVE)"
        )
    if not cmap_slim.get("roster_loaded"):
        alerts.append("ROSTER_FALLBACK")
    if sector_reality.get("unchanged"):
        alerts.append("SECTOR_REALITY_UNCHANGED: S12/S13/Gate4 not greener — tool ≠ GREEN")
    gate4 = sector_reality.get("gate4") if isinstance(sector_reality.get("gate4"), dict) else {}
    if str(gate4.get("state") or "").upper() == "BLOCKED":
        alerts.append("GATE4_BLOCKED: tool ≠ GREEN")

    inj_n = int(inbox.get("owner_inject_ready_total") or inbox.get("inject_ready_total") or 0)
    addr_n = int(inbox.get("addressed_fresh_24h_total") or 0)
    if addr_n > 0 and inj_n == 0:
        alerts.append("READY_NOT_INJECTABLE: addressed_fresh>0 ∧ inject_ready=0")

    wf = _wf_spine_block(Path(str(panes.get("worktree") or "")).expanduser() if panes.get("worktree") else None)
    if wf.get("lag"):
        alerts.append(
            f"WF_CP_LAG: sqlite_cp={wf.get('cp')} packet={wf.get('packet_label')} "
            f"state={wf.get('state')} path_match={wf.get('path_match')}"
        )
    if wf.get("capsule_empty_evidence"):
        alerts.append("CAPSULE_EMPTY_EVIDENCE: capsule success + evidence=[] + wo running")

    # Visible DO NOW pin (inject_ready ∪ LAST_SEND/activity ∪ fresh)
    do_now_pin: list[str] = []
    try:
        sys.path.insert(0, str(HOME / "lib/leverage"))
        from instruct import donow_pin as _donow_pin  # type: ignore

        do_now_pin = list(_donow_pin(HOME) or [])
    except Exception:
        do_now_pin = []

    return {
        "schema": "gbotar0.summon/1.4",
        "generated_at": _iso(),
        "alerts": alerts,
        "do_now_pin": do_now_pin,
        "critical_map": cmap_slim,
        "wave": wave,
        "measure": meas,
        "inbox": inbox,
        "panes": panes,
        "last_send": last,
        "last_activity": activity,
        "mini_link": mini,
        "sector_reality": sector_reality,
        "chase": chase,
        "triad_currency": triad_currency,
        "raw_dev_send_guard": raw_dev_guard,
        "wf": wf,
    }


def _who_owes_first_line(chase: dict[str, Any] | None) -> str:
    ch = chase or {}
    n = int(ch.get("who_owes_n") or 0)
    stale = int(ch.get("er_stale_n") or 0)
    unrec = int(ch.get("unrecorded_n") or 0)
    bits = [f"`{x.get('lane')}:{x.get('reason')} {x.get('delivery_age') or ''}`".rstrip() for x in (ch.get("who_owes") or [])[:8]]
    tail = (" · " + " · ".join(bits)) if bits else ""
    return f"who_owes={n} · er_stale={stale} · unrecorded={unrec}{tail}"


def render_summon_md(card: dict[str, Any]) -> str:
    lines = [
        "# GbotAR0 SUMMON",
        "",
        _who_owes_first_line(card.get("chase") if isinstance(card.get("chase"), dict) else {}),
        "",
        f"_generated: `{card.get('generated_at')}`_",
        "",
        "## Alerts",
    ]
    alerts = card.get("alerts") or []
    if alerts:
        for a in alerts:
            lines.append(f"- **{a}**")
    else:
        lines.append("- _(none)_")

    pin = card.get("do_now_pin") or []
    lines += ["", "## DO NOW pin", ""]
    if pin:
        for i, step in enumerate(pin, 1):
            lines.append(f"{i}. {step}")
    else:
        lines.append("- _(empty — no inject_ready / LAST_SEND / fresh incoming)_")
    lines.append("")
    lines.append("_pin law: inject_ready ∪ LAST_SEND ∪ fresh — not historical incoming_total_")

    cmap = card.get("critical_map") or {}
    lines += [
        "",
        "## Critical map (ACTIVE plane)",
        f"- plane: **{cmap.get('plane', 'ACTIVE')}** · {cmap.get('version', 'v5')} · master_imposed=`{cmap.get('master_imposed', False)}`",
        f"- measure/write/look against: **{cmap.get('measure_against', 'ACTIVE')}**",
        f"- roles: lane=custody · package=office · owner=close-right",
        f"- MASTER: `{cmap.get('master_role', 'REFERENCE_ONLY')}` nested=`{cmap.get('master_nested', True)}` "
        f"(n={cmap.get('master_row_count', 25)}) — accessible, not imposed",
        f"- ACTIVE ids: `{', '.join(cmap.get('active_sector_ids') or list(FOCUS_IDS))}`",
    ]
    for r in cmap.get("active") or []:
        if isinstance(r, dict):
            rem = r.get("remaining")
            total = r.get("total")
            rem_s = "proposal" if r.get("countable") is False else (
                f"{rem}/{total}" if rem is not None and total is not None else "—"
            )
            offs = ", ".join(r.get("offices") or []) or "—"
            lines.append(
                f"  - `{r.get('lane')}` custody → {r.get('sector') or r.get('sector_id')} "
                f"· rem `{rem_s}` · office `{offs}`"
            )
    if cmap.get("path"):
        lines.append(f"- roster: `{cmap.get('path')}`")
    if cmap.get("roster_loaded") is False:
        lines.append(f"- **ROSTER FALLBACK** — {cmap.get('note')}")
    elif cmap.get("note"):
        lines.append(f"- _note: {cmap.get('note')}_")

    reality = card.get("sector_reality") or {}
    lines += [
        "",
        "## Sector reality (tool ≠ GREEN)",
        f"- law: {reality.get('law')}",
        f"- unchanged spotlight: **{reality.get('unchanged')}**",
    ]
    for r in reality.get("spotlight") or []:
        if isinstance(r, dict):
            lines.append(
                f"- **{r.get('id')}** `{r.get('state')}` lane=`{r.get('lane_10map')}` "
                f"→ {r.get('next_act')}"
            )
    gate4 = reality.get("gate4") if isinstance(reality.get("gate4"), dict) else {}
    if gate4:
        lines.append(
            f"- **Gate4** `{gate4.get('state')}` — {gate4.get('note')} · refer: {gate4.get('refer')}"
        )

    wave = card.get("wave") or {}
    succ = wave.get("successor") if isinstance(wave.get("successor"), dict) else None
    lines += ["", "## Owner wave"]
    if succ and wave.get("muted"):
        lines.append(
            f"- **Gate4 successor overlays stale wave** `{wave.get('id')}` "
            f"(opened {wave.get('opened_at')} age_s={wave.get('age_s')})"
        )
        lines.append(
            f"- missing proof: auth `{(succ.get('auth_sha256') or '—')[:16]}` · "
            f"commission `{(succ.get('commission_sha256') or '—')[:16]}` · "
            f"package `{(succ.get('package_sha256') or '—')[:16]}`"
        )
        lines.append(f"- next: `{succ.get('next') or 'receipt_gap'}` / seat remasure — not the 11-lane table")
        lines.append(f"- auth: `{succ.get('auth_path')}`")
        lines.append(f"- commission: `{succ.get('commission_path')}`")
    elif wave.get("stale") or wave.get("muted"):
        lines.append(
            f"- **STALE OPEN** `{wave.get('id')}` — muted (age_s={wave.get('age_s')}). "
            "Re-affirm or close. PLAY may fall back to Gate4 successor."
        )
    elif wave.get("open"):
        lines.append(f"- **OPEN** `{wave.get('id')}` — {wave.get('title')} (n={wave.get('n')})")
        for a in wave.get("assignments") or []:
            if not isinstance(a, dict):
                continue
            secs = ", ".join(a.get("sectors") or []) or "—"
            note = f" — {a.get('note')}" if a.get("note") else ""
            presence = a.get("presence")
            live_mark = f" · {presence}" if presence else ""
            lines.append(f"  - `{a.get('lane')}` → {secs}{note}{live_mark}")
    else:
        lines.append("- _(no live Owner wave — PLAY may fall back to Gate4)_")

    panes = card.get("panes") or {}
    lines += [
        "",
        "## Agentastic surface",
        f"- worktree: `{panes.get('worktree')}` exists={panes.get('worktree_exists')}",
        f"- wrong_worktree: **{panes.get('wrong_worktree')}**",
        f"- live_panes: `{', '.join(panes.get('live_panes') or []) or '(none)'}`",
        f"- route_live: `{panes.get('route_live_path')}` present={panes.get('route_live_present')}",
    ]
    for r in panes.get("roles") or []:
        if isinstance(r, dict):
            lines.append(
                f"  - {r.get('role')} mini=`{r.get('mini')}` status=`{r.get('status')}` "
                f"present={r.get('present')} live={r.get('live')}"
            )

    last = card.get("last_send") or {}
    lines += [
        "",
        "## Last send (router)",
        f"- delivery: **{last.get('delivery')}** ok={last.get('ok')} present={last.get('present')}",
        f"- at: `{last.get('at')}` target=`{last.get('target')}` mode=`{last.get('mode')}`",
        f"- path: `{last.get('path')}`",
    ]
    if last.get("message_id"):
        lines.append(f"- message_id: `{last.get('message_id')}`")
    if last.get("json_path"):
        lines.append(f"- package: `{last.get('json_path')}`")
    if last.get("note"):
        lines.append(f"- note: {last.get('note')}")
    if last.get("backfilled"):
        lines.append("- _backfilled from outbox (packaged, not --commit)_")

    act = card.get("last_activity") or {}
    newest = act.get("newest") if isinstance(act.get("newest"), dict) else {}
    lines += [
        "",
        "## Last activity (reconciled)",
        f"- stale_router_last_send: **{act.get('stale_router_last_send')}**",
        f"- newest source: **{newest.get('source')}** delivery=`{newest.get('delivery')}` "
        f"at=`{newest.get('at')}`",
        f"- title: {newest.get('title') or '—'}",
        f"- path: `{newest.get('path') or act.get('path')}`",
        f"- law: {act.get('law')}",
    ]
    if act.get("stale_router_last_send"):
        lines.append(
            "- _Router LAST_SEND is behind pane/relay — pin newest activity for DO NOW_"
        )
    inbox = card.get("inbox") or {}
    lines += [
        "",
        "## Inbox (inject-ready + fresh)",
        f"- inject_ready_total: **{inbox.get('inject_ready_total')}** "
        f"(owner={inbox.get('owner_inject_ready_total')} morn={inbox.get('morn_ready_total')})",
        f"- lanes: `{', '.join(inbox.get('inject_ready_lanes') or []) or '—'}`",
        f"- fresh_24h: **{inbox.get('incoming_fresh_24h_total')}** "
        f"(today={inbox.get('incoming_fresh_today_total')}; "
        f"lanes=`{', '.join(inbox.get('fresh_incoming_lanes') or []) or '—'}`)",
        f"- incoming_total (pile; not DO NOW): {inbox.get('incoming_total')}",
        f"- leftover_ready_scanned: {inbox.get('leftover_ready_scanned')} "
        f"({inbox.get('historical_ready_note')})",
    ]
    if inbox.get("historical_ready_total") is not None:
        lines.append(f"- historical_ready_total (stale): {inbox.get('historical_ready_total')}")

    mini = card.get("mini_link") or {}
    flap = mini.get("flap") or {}
    lines += [
        "",
        "## Mini-link / flap",
        f"- flap: **{flap.get('state', 'UNKNOWN')}**",
        f"- reasons: {'; '.join(flap.get('reasons') or []) or '—'}",
        f"- next_act: {flap.get('next_act') or '—'}",
        f"- connected: **{mini.get('connected')}**",
        f"- CopyToBox last_ok: `{mini.get('copy_to_box_last_ok')}` aged={flap.get('copy_aged')}",
        f"- last_export_sha: `{mini.get('last_export_sha')}`",
        f"- last_export_at: `{mini.get('last_export_at')}`",
        f"- pull_receipt_at: `{mini.get('pull_receipt_at')}` age_s={mini.get('pull_receipt_age_s')}",
        f"- law: {flap.get('law') or 'ListMachines ≠ CopyToBox'}",
    ]


    triad = card.get("triad_currency") or {}
    lines += ["", "## Triad currency (Mini glance)"]
    if triad.get("error"):
        lines.append(f"- error: {triad.get('error')}")
    else:
        lines.append(
            f"- all_current: **{triad.get('all_current')}** holdout=`{', '.join(triad.get('holdout') or []) or '—'}`"
        )
        for r in triad.get("roots") or []:
            if not isinstance(r, dict):
                continue
            lines.append(
                f"  - `{r.get('root_id')}` current={r.get('current_at_audit_time')} "
                f"last=`{r.get('last_attested_at') or '—'}` seq=`{r.get('last_seq')}`"
            )
        if triad.get("law"):
            lines.append(f"- _law: {triad.get('law')}_")

    chase = card.get("chase") or {}
    lines += ["", "## Execution chase (Owner-wave)"]
    lines.append(f"- {_who_owes_first_line(chase)}")
    if not chase.get("open") and not chase.get("lanes") and not chase.get("who_owes_n"):
        lines.append("- _(no OPEN wave — standing who_owes=0)_")
    else:
        lines.append(
            f"- wave `{chase.get('wave_id')}` · ER absent "
            f"**{chase.get('execution_absent_n')}/{chase.get('n')}** · "
            f"who_owes=**{chase.get('who_owes_n') or 0}** · "
            f"unrecorded={chase.get('unrecorded_n') or 0} · "
            f"ER_STALE={chase.get('er_stale_n') or 0}"
        )
        who = chase.get("who_owes") or []
        if who:
            lines.append(
                "- **who owes ExecutionReceipt:** "
                + ", ".join(f"`{x.get('lane')}`({x.get('reason')})" for x in who)
            )
        for x in chase.get("lanes") or []:
            if not isinstance(x, dict):
                continue
            er = x.get("execution_receipt") if isinstance(x.get("execution_receipt"), dict) else {}
            er_lc = x.get("execution_lifecycle") or er.get("lifecycle") or (
                "PRESENT" if x.get("execution_present") else (er.get("note") or "ABSENT")
            )
            inj = x.get("last_inject_sha") or x.get("last_message_id") or "UNRECORDED"
            ack_src = x.get("ack_source") or "—"
            stale = " ER_STALE" if x.get("er_stale") else ""
            lines.append(
                f"  - `{x.get('lane')}` {x.get('presence')} · inject=`{inj}` "
                f"seen={x.get('seen')} ack={x.get('ack')}({ack_src}) · "
                f"ER={er_lc}{stale} · age={x.get('delivery_age')}"
            )
        if chase.get("law"):
            lines.append(f"- _law: {chase.get('law')}_")

    meas = card.get("measure") or {}
    lines += [
        "",
        "## Measure focus",
        f"- measured_at: `{meas.get('measured_at')}` reuse={meas.get('reuse')}",
    ]
    omitted = meas.get("omitted_glance_noise") or []
    if omitted:
        lines.append(f"- _omitted empty-Next glance-noise: {', '.join(omitted)}_")
    for sid, row in (meas.get("focus") or {}).items():
        if isinstance(row, dict):
            lines.append(
                f"- **{sid}** `{row.get('state')}` lane=`{row.get('lane_10map')}` "
                f"→ {row.get('next_act')}"
            )

    lines += [
        "",
        "---",
        "_summon = measure + DO NOW pin + chase + triad currency + inbox + panes + last-send + mini-flap + Owner-wave_",
        "",
    ]
    return "\n".join(lines)


def write_summon(*, force_measure: bool = False, lane: str | None = None) -> dict[str, Any]:
    card = build_summon(force_measure=force_measure)
    SUMMON_DIR.mkdir(parents=True, exist_ok=True)
    SUMMON_JSON.write_text(json.dumps(card, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    SUMMON_MD.write_text(render_summon_md(card), encoding="utf-8")
    slim = project_slim(card, lane=lane)
    SUMMON_SLIM_JSON.write_text(json.dumps(slim, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    SUMMON_SLIM_MD.write_text(render_summon_slim_md(slim), encoding="utf-8")
    return card


def inbox_now_line(inbox: dict[str, Any] | None = None, last_send: dict[str, Any] | None = None) -> str:
    """First-line inbox: inject ∪ addressed_fresh ∪ LAST_SEND. Never incoming_total."""
    ib = inbox if isinstance(inbox, dict) else {}
    last = last_send if isinstance(last_send, dict) else {}
    inj = ib.get("owner_inject_ready_total")
    if inj is None:
        inj = ib.get("inject_ready_total") or 0
    addr = ib.get("addressed_fresh_24h_total") or 0
    delivery = last.get("delivery") or "MISSING"
    return f"now inject={inj} addressed_fresh={addr} last_send={delivery}"


def _sha256_json(obj: Any) -> str:
    import hashlib

    blob = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode()
    return hashlib.sha256(blob).hexdigest()


def _last_copy_ok_age_s(mini: dict[str, Any]) -> int | None:
    from flap import _parse_when  # type: ignore

    when = _parse_when(mini.get("copy_to_box_last_ok")) or _parse_when(mini.get("last_export_at"))
    if not when:
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return max(0, int((datetime.now(timezone.utc) - when).total_seconds()))


def _wf_spine_block(worktree: Path | None) -> dict[str, Any]:
    """sqlite CP is SoT. Packet CRITICAL_PATH is packet_label, not CP."""
    out: dict[str, Any] = {
        "cp": None,
        "state": None,
        "receipt": "∅",
        "packet_label": None,
        "path_match": True,
        "capsule_empty_evidence": False,
        "lag": False,
    }
    try:
        # kernel.py uses `from db import` (lib/wf/db.py). Importing `wf.kernel`
        # with only lib/ on sys.path raises `No module named 'db'` and falsely
        # reports path_match=False while sqlite CP already matches the packet.
        wf_dir = _LIB / "wf"
        if str(wf_dir) not in sys.path:
            sys.path.insert(0, str(wf_dir))
        if str(_LIB) not in sys.path:
            sys.path.insert(0, str(_LIB))
        from kernel import status as wf_status  # type: ignore

        st = wf_status() or {}
        out["cp"] = st.get("cp")
        row = st.get("cp_row") or {}
        if isinstance(row, dict):
            out["state"] = row.get("state")
    except Exception as exc:  # pragma: no cover
        out["error"] = str(exc)

    wt = worktree
    if wt is None or not (isinstance(wt, Path) and wt.is_dir()):
        bind = load_bind()
        raw = str(bind.get("worktree") or "")
        wt = Path(raw).expanduser() if raw else None
    if wt and wt.is_dir():
        cp_path = wt / ".wf" / "CRITICAL_PATH"
        rec_path = wt / ".wf" / "RECEIPT"
        cap_path = wt / ".wf" / "capsule.json"
        if cp_path.is_file():
            out["packet_label"] = cp_path.read_text(encoding="utf-8").strip() or None
        if rec_path.is_file():
            rec = rec_path.read_text(encoding="utf-8").strip() or None
            out["receipt"] = rec or "∅"
        if cap_path.is_file():
            try:
                cap = json.loads(cap_path.read_text(encoding="utf-8"))
            except Exception:
                cap = None
            if isinstance(cap, dict):
                ev = cap.get("evidence")
                status = str(cap.get("status") or "")
                success = status.lower() in ("success", "ok", "true") or cap.get("ok") is True
                if success and ev in ([], None) and out.get("state") == "running":
                    out["capsule_empty_evidence"] = True

    packet = out.get("packet_label")
    cp = out.get("cp")
    if packet and cp:
        out["path_match"] = packet == cp
    elif packet or cp:
        out["path_match"] = False
    else:
        out["path_match"] = True
    state = out.get("state")
    out["lag"] = (not out["path_match"]) or (
        state in ("running", "delivered") and bool(packet) and bool(cp) and packet != cp
    )
    return out


def _live_triad_glance() -> dict[str, Any] | None:
    """LOOK only. Live triad-status ≠ measure S02 current_at_audit_time."""
    try:
        from router.triad_fire import triad_status  # type: ignore

        rec = triad_status()
        return rec if isinstance(rec, dict) else None
    except Exception:
        return None


def _triad_clock_alerts(
    live_triad: dict[str, Any] | None,
    triad_currency: dict[str, Any] | None,
) -> list[str]:
    """Two clocks. Live GREEN vs sample holdout is a split — do not drop the sample."""
    if not isinstance(live_triad, dict) or not isinstance(triad_currency, dict):
        return []
    if triad_currency.get("error"):
        return []
    live_hold = [str(x) for x in (live_triad.get("holdout") or [])]
    measure_hold = [str(x) for x in (triad_currency.get("holdout") or [])]
    live_green = live_triad.get("green") is True
    measure_all = triad_currency.get("all_current") is True
    if live_green != measure_all or set(live_hold) != set(measure_hold):
        live_label = ",".join(live_hold) if live_hold else ("GREEN" if live_green else "—")
        return [
            f"TRIAD_CLOCK_SPLIT: measure holdout={','.join(measure_hold) or '—'} "
            f"live={live_label} — do not fire from the sample"
        ]
    if measure_hold and live_triad.get("ok") and live_triad.get("green") is False:
        attested = []
        mini = live_triad.get("mini") if isinstance(live_triad.get("mini"), dict) else {}
        for mid, rec in mini.items():
            if isinstance(rec, dict) and str(rec.get("status") or "").upper() == "ATTESTED":
                attested.append(mid)
        if attested:
            return [
                "TRIAD_LIVE: NOT_GREEN · ATTESTED="
                + ",".join(attested)
                + " · current=false — ATTESTED ≠ Mini GREEN ≠ product GREEN"
            ]
    return []


def _s13_display(card: dict[str, Any]) -> str | None:
    reality = card.get("sector_reality") if isinstance(card.get("sector_reality"), dict) else {}
    gate4 = reality.get("gate4") if isinstance(reality.get("gate4"), dict) else {}
    if gate4.get("s13_display"):
        return str(gate4.get("s13_display"))
    for row in reality.get("spotlight") or []:
        if isinstance(row, dict) and row.get("id") == "S13":
            st = str(row.get("state") or "")
            if st.upper().startswith("LIVE"):
                return "LIVE_PERMIT_NOT_RUNTIME"
            return st or None
    return None


_ACT_BLOCK_CODES = {
    "MEASURE_STALE",
    "TRIAD_CLOCK_SPLIT",
    "TRIAD_LIVE",
    "TRIAD_HOLDOUT",
    "SECTOR_REALITY_UNCHANGED",
    "GATE4_BLOCKED",
    "READY_NOT_INJECTABLE",
    "WF_CP_LAG",
    "CAPSULE_EMPTY_EVIDENCE",
    "WHO_OWES_ER",
    "ER_STALE",
    "ANDON_MEASURE_LIE",
    "ANDON_WRONG_SECTOR",
    "ANDON_ER_STALE",
    "NO_LIVE_PANES",
    "WRONG_WORKTREE",
    "MINI_LINK_DISCONNECTED",
}


def _alert_code(raw: str) -> str:
    head = raw.split(":", 1)[0].split("=", 1)[0].strip()
    return head.split()[0] if head else raw


def _strip_code_prefix(code: str, raw: str) -> str:
    if raw.startswith(code):
        rest = raw[len(code) :].lstrip(" :=")
        return rest or raw
    return raw


def _alert_blocks_act(code: str, raw: str, card: dict[str, Any]) -> bool:
    if code in _ACT_BLOCK_CODES:
        return True
    if code == "MINI_FLAP":
        raw_state = ""
        if "=" in raw:
            raw_state = raw.split("=", 1)[1].split(":", 1)[0].split()[0]
        mini = card.get("mini_link") or {}
        flap = mini.get("flap") or {}
        state = raw_state or flap.get("state")
        if state in ("DISCONNECTED", "CU_FLAPPING", "COPY_FAIL"):
            return True
        try:
            from flap import project_pulse  # type: ignore

            return project_pulse(flap) in ("FLAPPING", "OFFLINE")
        except Exception:
            return True
    if code == "LAST_SEND":
        return any(tok in raw for tok in ("FAILED", "BLOCKED"))
    return False


def _as_alert(raw: Any, card: dict[str, Any]) -> dict[str, Any] | None:
    if isinstance(raw, dict) and raw.get("code"):
        return {
            "code": raw.get("code"),
            "detail": raw.get("detail") or raw.get("code"),
            "blocks_act": bool(raw.get("blocks_act")),
        }
    if not isinstance(raw, str) or not raw:
        return None
    code = _alert_code(raw)
    return {
        "code": code,
        "detail": _strip_code_prefix(code, raw),
        "blocks_act": _alert_blocks_act(code, raw, card),
    }


def _lane_matches(text: str, lane: str) -> bool:
    key = lane.strip()
    if not key:
        return True
    upper = text.upper()
    variants = {key.upper(), key.upper().lstrip("M-")}
    if not key.upper().startswith("M-"):
        variants.add(f"M-{key.upper()}")
    return any(v in upper for v in variants if v)


def _one_do_not(card: dict[str, Any], slim_alerts: list[dict[str, Any]]) -> str:
    if slim_alerts:
        return f"do not proceed past {slim_alerts[0].get('code')} — do not invent GREEN"
    last = (card.get("last_send") or {}).get("delivery")
    if last in ("FAILED", "BLOCKED"):
        return "do not tight-resend a failed/blocked card"
    return "do not treat incoming_total as DO NOW; do not invent GREEN; do not tight-resend a typed card"


def project_slim(card: dict[str, Any], *, lane: str | None = None) -> dict[str, Any]:
    """Projection of build_summon. Does not re-measure."""
    from flap import project_pulse  # type: ignore

    mini = card.get("mini_link") if isinstance(card.get("mini_link"), dict) else {}
    flap = mini.get("flap") if isinstance(mini.get("flap"), dict) else {}
    panes = card.get("panes") if isinstance(card.get("panes"), dict) else {}
    inbox = card.get("inbox") if isinstance(card.get("inbox"), dict) else {}
    last = card.get("last_send") if isinstance(card.get("last_send"), dict) else {}
    meas = card.get("measure") if isinstance(card.get("measure"), dict) else {}
    wf = card.get("wf") if isinstance(card.get("wf"), dict) else _wf_spine_block(
        Path(str(panes.get("worktree") or "")).expanduser() if panes.get("worktree") else None
    )

    alerts: list[dict[str, Any]] = []
    for raw in card.get("alerts") or []:
        obj = _as_alert(raw, card)
        if obj and obj.get("blocks_act"):
            alerts.append(obj)

    pin = [str(p) for p in (card.get("do_now_pin") or []) if p]
    if lane:
        scoped = [p for p in pin if _lane_matches(p, lane)]
        pin = scoped
    do_now = pin[0] if pin else None
    wave = card.get("wave") if isinstance(card.get("wave"), dict) else {}
    succ = wave.get("successor") if isinstance(wave.get("successor"), dict) else None
    if succ and (wave.get("muted") or wave.get("stale")):
        do_now = (
            f"Gate4 successor gap: auth={(str(succ.get('auth_sha256') or '')[:12] or '—')} "
            f"commission={(str(succ.get('commission_sha256') or '')[:12] or '—')} "
            f"package={(str(succ.get('package_sha256') or '')[:12] or '—')} — "
            f"receipt_gap / remasure /header · stale wave `{wave.get('id')}` muted"
        )

    digest = meas.get("digest")
    measured_at = meas.get("measured_at")
    measure_age_s = meas.get("age_s")
    measure_stale = bool(meas.get("stale"))
    measure_sha = _sha256_json(card)
    last_path = last.get("path") or str(LAST_SEND)
    last_sha = None
    try:
        p = Path(last_path)
        if p.is_file():
            import hashlib

            last_sha = hashlib.sha256(p.read_bytes()).hexdigest()
    except Exception:
        last_sha = None

    return {
        "schema": SLIM_SCHEMA,
        "ok": True,
        "mode": "slim",
        "generated_at": card.get("generated_at"),
        "digest": digest,
        "measured_at": measured_at,
        "measure_age_s": measure_age_s,
        "measure_stale": measure_stale,
        "measure_sha": measure_sha,
        "s13": _s13_display(card),
        "cite": {
            "digest": digest,
            "measured_at": measured_at,
            "measure_age_s": measure_age_s,
            "measure_stale": measure_stale,
            "measure_sha": measure_sha,
        },
        "lane": lane,
        "host": {
            "pulse": project_pulse(flap),
            "raw_state": flap.get("state") or "UNKNOWN",
            "last_copy_ok_age_s": _last_copy_ok_age_s(mini),
            "live_panes": len(panes.get("live_panes") or []),
        },
        "alerts": alerts,
        "inbox_now": {
            "inject_ready": int(inbox.get("owner_inject_ready_total") or inbox.get("inject_ready_total") or 0),
            "addressed_fresh": int(inbox.get("addressed_fresh_24h_total") or 0),
            "last_send": {
                "delivery": last.get("delivery") or "MISSING",
                "path": last_path,
                "sha256": last_sha,
            },
        },
        "wf": {
            "cp": wf.get("cp"),
            "state": wf.get("state"),
            "receipt": wf.get("receipt") or "∅",
            "packet_label": wf.get("packet_label"),
            "path_match": bool(wf.get("path_match")),
        },
        "do_now": do_now,
        "do_not": _one_do_not(card, alerts),
        "wave_project": wave.get("project"),
        "successor": (
            {
                "auth_sha256": succ.get("auth_sha256"),
                "commission_sha256": succ.get("commission_sha256"),
                "package_sha256": succ.get("package_sha256"),
                "next": succ.get("next") or "receipt_gap",
            }
            if succ
            else None
        ),
        "full": "gbotar0 summon --full",
    }


def render_summon_slim_md(slim: dict[str, Any]) -> str:
    inbox = slim.get("inbox_now") or {}
    last = inbox.get("last_send") if isinstance(inbox.get("last_send"), dict) else {}
    host = slim.get("host") or {}
    wf = slim.get("wf") or {}
    lines = [
        "# SUMMON slim",
        "",
        f"now inject={inbox.get('inject_ready', 0)} "
        f"addressed_fresh={inbox.get('addressed_fresh', 0)} "
        f"last_send={last.get('delivery') or 'MISSING'}",
        f"host: pulse={host.get('pulse')} raw={host.get('raw_state')} "
        f"last_copy_ok_age_s={host.get('last_copy_ok_age_s')} live_panes={host.get('live_panes')}",
        f"wf: cp={wf.get('cp') or '∅'} state={wf.get('state') or '∅'} "
        f"receipt={wf.get('receipt') or '∅'} packet={wf.get('packet_label') or '∅'} "
        f"path_match={wf.get('path_match')}",
        f"s13: {slim.get('s13') or '—'} — stamp ≠ runtime",
        "alerts:",
    ]
    alerts = slim.get("alerts") or []
    if alerts:
        for a in alerts:
            if isinstance(a, dict):
                lines.append(f"- {a.get('code')}: {a.get('detail')}")
            else:
                lines.append(f"- {a}")
    else:
        lines.append("- _(none)_")
    lines += [
        f"do now: {slim.get('do_now') or '—'}",
        f"do not: {slim.get('do_not') or '—'}",
        (
            f"successor: auth={(str((slim.get('successor') or {}).get('auth_sha256') or '')[:12] or '—')} "
            f"commission={(str((slim.get('successor') or {}).get('commission_sha256') or '')[:12] or '—')} "
            f"package={(str((slim.get('successor') or {}).get('package_sha256') or '')[:12] or '—')}"
            if slim.get("successor")
            else "successor: —"
        ),
        f"cite: digest={slim.get('digest')} measured_at={slim.get('measured_at')} "
        f"stale={slim.get('measure_stale')} age_s={slim.get('measure_age_s')} "
        f"measure_sha={slim.get('measure_sha')}",
        f"full: {slim.get('full') or 'gbotar0 summon --full'}",
        "",
    ]
    return "\n".join(lines)


def host_pulse_card(card: dict[str, Any] | None = None) -> dict[str, Any]:
    """Same host object as summon --slim. LOOK only — not a second preflight."""
    src = card or build_summon()
    slim = project_slim(src)
    host = dict(slim.get("host") or {})
    return {
        "schema": "gbotar0.host-pulse/1.0",
        "ok": True,
        **host,
        "law": "ListMachines ≠ CopyToBox. Pulse projects the flap FSM; raw_state stays.",
        "summon_digest": slim.get("digest"),
    }


__all__ = [
    "build_summon",
    "write_summon",
    "render_summon_md",
    "render_summon_slim_md",
    "project_slim",
    "inbox_now_line",
    "host_pulse_card",
    "SUMMON_JSON",
    "SUMMON_MD",
    "SUMMON_SLIM_JSON",
    "SUMMON_SLIM_MD",
    "LAST_SEND",
    "SLIM_SCHEMA",
]
