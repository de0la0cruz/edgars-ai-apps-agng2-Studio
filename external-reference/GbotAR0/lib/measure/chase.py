"""Post-act chase: DeliveryReceipt → ack/seen → ExecutionReceipt per Owner-wave lane.

INJECTED ≠ DONE. This is the Relay job after fan-out — not another status dialect.
CHASE_95: typed ER lifecycle, UNRECORDED injects, who_owes glance, ER_STALE.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from router.delivery_evidence import effective_delivery, typed_confirmed

HEADER_RE = re.compile(r"^##\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\s*$", re.M)
LANE_RE = re.compile(r"^M-([ACG])(\d+)$", re.I)
NOTE_AT_RE = re.compile(
    r"(M-[ACG]0).*?(\d{4}-\d{2}-\d{2}T[\d:.]+Z)",
    re.I,
)
ACK_TYPED_RE = re.compile(
    r"^\s*ACK\s+(?P<mid>IR\.[A-Za-z0-9_.-]+)\b|"
    r"\bACK\s+(?P<mid2>IR\.[A-Za-z0-9_.-]+)\b",
    re.I | re.M,
)

# Delivery age (s) with no ER ⇒ ER_STALE
ER_STALE_AFTER_S = 900

# Typed terminals close the receipt write. BLOCKED is a lawful close
# (e.g. parent S14.2 unmeasured) — not a missing ER.
_ER_IN_FLIGHT = frozenset({"RECEIVED", "EXECUTING", "WAITING"})
_ER_TERMINAL = frozenset({"BLOCKED", "TERMINAL_PASS", "TERMINAL_FAIL"})


def _owes_er(delivery_status: str, er_lc: str | None) -> tuple[bool, str | None]:
    """Who still owes an ExecutionReceipt write — not who is blocked on a parent."""
    if delivery_status == "RECORDED" and er_lc in ("ABSENT", None):
        return True, "ER_ABSENT"
    # RECEIVED closes the acknowledgement write, not the product work.
    # Execution pending is reported separately, never manufactured ER debt.
    if er_lc in _ER_TERMINAL:
        return False, None
    return False, None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_iso(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        t = str(s).strip()
        if t.endswith("Z"):
            return datetime.fromisoformat(t.replace("Z", "+00:00"))
        return datetime.fromisoformat(t)
    except ValueError:
        return None


def _age_s(at: str | None, now: datetime | None = None) -> int | None:
    dt = _parse_iso(at)
    if not dt:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return max(0, int(((now or _now()) - dt).total_seconds()))


def _age_human(seconds: int | None) -> str:
    if seconds is None:
        return "—"
    if seconds < 60:
        return f"{seconds}s"
    if seconds < 3600:
        return f"{seconds // 60}m"
    if seconds < 86400:
        return f"{seconds // 3600}h"
    return f"{seconds // 86400}d"


def _load_roster(home: Path) -> dict[str, dict[str, Any]]:
    for rel in (
        "docs/lanes/ROSTER.MiniAir.v1.json",
        "docs/lanes/ROSTER.MiniAir.v1.json",
    ):
        p = home / rel
        if not p.is_file():
            continue
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        out: dict[str, dict[str, Any]] = {}
        for key in ("vocal_mini", "extended_mini"):
            for row in data.get(key) or []:
                if isinstance(row, dict) and row.get("id"):
                    out[str(row["id"])] = row
        if out:
            return out
    return {}


def _lane_to_mini(lane: str) -> str:
    s = lane.strip()
    return s.upper() if s.upper().startswith("M-") else f"M-{s.upper()}"


def _lane_role(lane: str) -> str | None:
    m = LANE_RE.match(lane.strip())
    if not m:
        return None
    return f"{m.group(1).upper()}{m.group(2)}"


def _latest_delivery_for_lane(
    home: Path, lane: str, pane_prefix: str | None
) -> dict[str, Any] | None:
    by_target = home / "state/router/receipts/by_target"
    receipts = home / "state/router/receipts"
    role = _lane_role(lane)
    mini = _lane_to_mini(lane)
    keys = [mini, role or "", lane]
    if pane_prefix:
        keys.append(pane_prefix[:8])

    if by_target.is_dir():
        for k in keys:
            if not k:
                continue
            safe = re.sub(r"[^\w.-]+", "_", k)
            p = by_target / f"{safe}.latest.json"
            if not p.is_file():
                continue
            try:
                latest = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            dpath = latest.get("delivery_path")
            if dpath and Path(dpath).is_file():
                try:
                    rec = json.loads(Path(dpath).read_text(encoding="utf-8"))
                    rec["_latest_pointer"] = str(p)
                    rec["inject_sha"] = latest.get("inject_sha") or rec.get("inject_sha")
                    rec["delivery_path"] = str(dpath)
                    return effective_delivery(rec)
                except Exception:
                    pass
            return effective_delivery(latest)

    if not receipts.is_dir():
        return None
    best: dict[str, Any] | None = None
    best_at: datetime | None = None
    for p in receipts.glob("*.delivery.json"):
        try:
            rec = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        to = str(rec.get("to_lane") or "")
        pane = str(rec.get("pane") or "")
        hit = False
        if role and to.upper() in {role, mini, lane.upper()}:
            hit = True
        if pane_prefix and pane.upper().startswith(pane_prefix.upper()):
            hit = True
        if mini.replace("-", "") in to.upper().replace("-", ""):
            hit = True
        if not hit:
            continue
        at = _parse_iso(rec.get("at") or rec.get("delivered_at"))
        if best is None or (at and (best_at is None or at > best_at)):
            best = {**rec, "delivery_path": str(p)}
            best_at = at
    return effective_delivery(best) if best else None


def _execution_receipt(
    home: Path, wt: Path | None, delivery: dict[str, Any] | None
) -> dict[str, Any]:
    """Prefer typed *.execution.json; fall back to CJ pointer (null = smoking gun)."""
    msg_id = (delivery or {}).get("message_id")
    # Prefer tower helper when importable.
    try:
        import sys

        lib = str(home / "lib")
        if lib not in sys.path:
            sys.path.insert(0, lib)
        from router.execution import load_execution_receipt  # type: ignore

        typed = load_execution_receipt(msg_id)
        if typed and typed.get("message_id") == msg_id:
            age = _age_s(typed.get("at"))
            return {
                "present": True,
                "path": typed.get("path"),
                "lifecycle": typed.get("lifecycle"),
                "at": typed.get("at"),
                "age": _age_human(age),
                "age_s": age,
                "note": typed.get("note"),
                "source": "execution_receipt",
            }
    except Exception:
        pass

    candidates: list[Path] = []
    if msg_id:
        safe = re.sub(r"[^\w.-]+", "_", str(msg_id))
        candidates += [
            home / "state/router/receipts" / f"{safe}.execution.json",
            home / "state/router/receipts" / f"{safe}.ExecutionReceipt.json",
        ]
    if wt and msg_id:
        joins = wt / ".agng" / "joins"
        if joins.is_dir():
            candidates.extend(joins.rglob(f"*{msg_id}*.json"))
            # Also scan recent CJs for this lane without message_id in name
            for p in sorted(joins.glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True)[
                :40
            ]:
                candidates.append(p)

    seen: set[str] = set()
    for p in candidates:
        sp = str(p)
        if sp in seen or not p.is_file():
            continue
        seen.add(sp)
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        # Typed ER file
        if "lifecycle" in data and data.get("message_id") == msg_id and "execution" in p.name.lower():
            age = _age_s(data.get("at"))
            return {
                "present": True,
                "path": str(p),
                "lifecycle": data.get("lifecycle"),
                "at": data.get("at"),
                "age": _age_human(age),
                "age_s": age,
                "note": data.get("note"),
                "source": "receipt_file",
            }
        er = data.get("execution_receipt")
        if er:
            er_path = Path(str(er))
            if er_path.is_file():
                try:
                    er_data = json.loads(er_path.read_text(encoding="utf-8"))
                except Exception:
                    er_data = {}
                if not isinstance(er_data, dict) or er_data.get("message_id") != msg_id:
                    continue
                age = _age_s((er_data or {}).get("at") if isinstance(er_data, dict) else None)
                return {
                    "present": True,
                    "path": str(er_path),
                    "lifecycle": (er_data or {}).get("lifecycle")
                    if isinstance(er_data, dict)
                    else None,
                    "at": (er_data or {}).get("at") if isinstance(er_data, dict) else None,
                    "age": _age_human(age),
                    "age_s": age,
                    "source": "correspondence_join",
                    "cj_path": str(p),
                }
            return {
                "present": False,
                "path": str(er),
                "lifecycle": "ABSENT",
                "source": "correspondence_join",
                "cj_path": str(p),
                "note": "CJ points at missing ER path",
            }
        if "execution_receipt" in data and data.get("execution_receipt") is None:
            # Only treat as smoking gun when CJ message_id matches delivery
            cj_mid = data.get("message_id") or data.get("MESSAGE_ID")
            if msg_id and cj_mid and str(cj_mid) != str(msg_id):
                continue
            return {
                "present": False,
                "path": None,
                "lifecycle": "ABSENT",
                "cj_path": str(p),
                "cj_lifecycle": data.get("lifecycle"),
                "source": "correspondence_join",
                "note": "CJ present; execution_receipt=null",
            }
    return {
        "present": False,
        "path": None,
        "lifecycle": "ABSENT",
        "source": None,
        "note": "ABSENT",
    }


def _ack_seen(
    wt: Path | None,
    pane_prefix: str | None,
    delivery_at: str | None,
    message_id: str | None = None,
) -> dict[str, Any]:
    """Prefer typed: pane contains message_id ⇒ seen; ACK <message_id> or ER ⇒ ack."""
    if not wt or not pane_prefix:
        return {
            "seen": None,
            "ack": None,
            "ack_source": None,
            "note": "no pane/inbox to probe",
        }
    inbox_dir = None
    for rel in (".agentastic/inbox", ".agentastic/inbox"):
        cand = wt / rel
        if cand.is_dir():
            inbox_dir = cand
            break
    if inbox_dir is None:
        return {
            "seen": False,
            "ack": False,
            "ack_source": None,
            "note": "inbox dir ABSENT",
        }
    hits = [
        p
        for p in inbox_dir.glob("*.md")
        if p.stem.upper().startswith(pane_prefix.upper())
    ]
    if not hits:
        return {
            "seen": False,
            "ack": False,
            "ack_source": None,
            "note": "inbox file ABSENT for pane",
        }
    path = max(hits, key=lambda p: p.stat().st_mtime)
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return {
            "seen": None,
            "ack": None,
            "path": str(path),
            "ack_source": None,
            "note": "inbox unreadable",
        }

    mid = str(message_id) if message_id else None
    typed_seen = bool(mid and mid in text)
    typed_ack = False
    if mid:
        for m in ACK_TYPED_RE.finditer(text):
            got = m.group("mid") or m.group("mid2")
            if got == mid:
                typed_ack = True
                break
        if re.search(rf"(?im)\bACK\s+{re.escape(mid)}\b", text):
            typed_ack = True

    if typed_seen or typed_ack:
        return {
            "seen": None,
            "inbox_contains_message": typed_seen,
            "ack": typed_ack,
            "path": str(path),
            "ack_source": "typed",
            "note": "inbox contains card, not TTY observation; exact ACK <message_id> is acknowledgement only",
        }

    # Heuristic fallback (header ≥ delivery)
    headers = list(HEADER_RE.finditer(text))
    last_hdr = headers[-1].group(1) if headers else None
    del_dt = _parse_iso(delivery_at)
    last_dt = _parse_iso(last_hdr)
    seen = bool(del_dt and last_dt and last_dt >= del_dt)
    ack = False
    if headers and seen:
        chunk = text[headers[-1].end() : headers[-1].end() + 600].upper()
        ack = any(tok in chunk for tok in ("ACK", "RECEIVED", "EXECUTIONRECEIPT", "DONE"))
    return {
        "seen": None,
        "ack": False,
        "heuristic_seen": seen,
        "heuristic_ack": ack,
        "path": str(path),
        "last_header_at": last_hdr,
        "ack_source": None,
        "note": "inbox timestamp/activity is not exact-card observation or acknowledgement",
    }


def chase_wave_lanes(
    home: Path,
    *,
    wave: dict[str, Any] | None,
    worktree: str | None,
    live_panes: list[str] | None = None,
    er_stale_after_s: int = ER_STALE_AFTER_S,
) -> dict[str, Any]:
    """Per OPEN Owner-wave lane: last inject sha, ack/seen, ExecutionReceipt, age."""
    live = set(live_panes or [])
    open_wave = bool(wave and wave.get("open"))
    assigns: list[Any] = []
    wave_id = None
    if open_wave:
        assigns = wave.get("assignments") if isinstance(wave.get("assignments"), list) else []
        wave_id = wave.get("id")
    else:
        standing_p = home / "config" / "instructions" / "WAVE.STANDING.json"
        if standing_p.is_file():
            try:
                standing = json.loads(standing_p.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                standing = {}
            raw = standing.get("assignments") if isinstance(standing.get("assignments"), list) else []
            assigns = []
            for a in raw:
                if not isinstance(a, dict):
                    continue
                row = dict(a)
                if not row.get("sectors") and row.get("sector"):
                    row["sectors"] = [row.get("sector")]
                assigns.append(row)
            wave_id = standing.get("id") or "STANDING"
    wt = Path(worktree).expanduser() if worktree else None
    roster = _load_roster(home)
    lanes_out: list[dict[str, Any]] = []
    for a in assigns:
        if not isinstance(a, dict):
            continue
        lane = str(a.get("lane") or "")
        mini = _lane_to_mini(lane)
        rost = roster.get(mini) or roster.get(lane) or {}
        pane_prefix = str(rost.get("pane") or "")[:8] or None
        delivery = _latest_delivery_for_lane(home, lane, pane_prefix)
        er = _execution_receipt(home, wt, delivery)
        at = (delivery or {}).get("at") or (delivery or {}).get("delivered_at")
        msg_id = (delivery or {}).get("message_id")
        ack = _ack_seen(wt, pane_prefix, at, msg_id)
        # Typed ER also counts as ack
        if er.get("present") and er.get("lifecycle") not in (None, "ABSENT"):
            if not ack.get("ack"):
                ack = {
                    **ack,
                    "ack": True,
                    "ack_source": "execution_receipt",
                    "note": "ExecutionReceipt present ⇒ ack",
                }
        age = _age_s(at)
        inject_sha = (delivery or {}).get("inject_sha")
        lifecycle_del = (delivery or {}).get("lifecycle")
        unrecorded = (
            inject_sha == "UNRECORDED"
            or lifecycle_del == "DELIVERY_UNRECORDED"
            or (isinstance(msg_id, str) and msg_id.startswith("UNRECORDED."))
        )
        if not delivery:
            inject_sha = None
            msg_id = None
            delivery_status = "ABSENT"
        elif unrecorded:
            delivery_status = "DELIVERY_UNRECORDED"
        elif typed_confirmed(delivery):
            delivery_status = "RECORDED"
        else:
            delivery_status = effective_delivery(delivery)["lifecycle"]

        pane_live = mini in live
        inbox_present = False
        if wt and pane_prefix:
            for rel in (".agentastic/inbox", ".agentastic/inbox"):
                root = wt / rel
                if root.is_dir() and any(
                    p.stem.upper().startswith(pane_prefix.upper()) for p in root.glob("*.md")
                ):
                    inbox_present = True
                    break
        if pane_live:
            presence = "LIVE"
        elif inbox_present:
            presence = "INBOX_ONLY"
        else:
            presence = "MISSING"

        er_lc = er.get("lifecycle") or ("ABSENT" if not er.get("present") else "UNKNOWN")
        er_stale = False
        if (
            delivery_status == "RECORDED"
            and not er.get("present")
            and age is not None
            and age > er_stale_after_s
        ):
            er_stale = True
            er = {**er, "alert": "ER_STALE", "note": er.get("note") or f"ER absent >{er_stale_after_s}s"}

        owes, owe_reason = _owes_er(delivery_status, er_lc)

        lanes_out.append(
            {
                "lane": lane,
                "mini": mini,
                "sectors": a.get("sectors") or [],
                "note": a.get("note"),
                "pane_prefix": pane_prefix,
                "presence": presence,
                "live": pane_live,
                "last_inject_sha": inject_sha if delivery else "UNRECORDED",
                "last_message_id": msg_id if delivery else "UNRECORDED",
                "delivery_status": delivery_status if delivery else "DELIVERY_UNRECORDED",
                "delivery_at": at,
                "delivery_age": _age_human(age),
                "delivery_age_s": age,
                "delivery_path": (delivery or {}).get("delivery_path"),
                "ack": ack.get("ack"),
                "seen": (delivery or {}).get("observed"),
                "observation_status": (delivery or {}).get("observation_status"),
                "ack_source": ack.get("ack_source"),
                "ack_note": ack.get("note"),
                "execution_receipt": er,
                "execution_lifecycle": er_lc,
                "execution_present": bool(er.get("present")),
                "execution_pending": er_lc in _ER_IN_FLIGHT,
                "router_backlog": bool(delivery) and not typed_confirmed(delivery),
                "er_stale": er_stale,
                "owes_er": owes,
                "owe_reason": owe_reason,
            }
        )

    missing_er = sum(1 for x in lanes_out if not x.get("execution_present"))
    who_owes = [
        {"lane": x["lane"], "reason": x.get("owe_reason"), "delivery_age": x.get("delivery_age")}
        for x in lanes_out
        if x.get("owes_er")
    ]
    er_stale_n = sum(1 for x in lanes_out if x.get("er_stale"))
    unrecorded_n = sum(
        1 for x in lanes_out if x.get("delivery_status") == "DELIVERY_UNRECORDED"
    )
    return {
        "schema": "gbotar0.chase/1.1",
        "open": open_wave,
        "standing": not open_wave,
        "wave_id": wave_id,
        "n": len(lanes_out),
        "lanes": lanes_out,
        "execution_absent_n": missing_er,
        "er_stale_n": er_stale_n,
        "unrecorded_n": unrecorded_n,
        "who_owes": who_owes,
        "who_owes_n": len(who_owes),
        "execution_pending_n": sum(x["execution_pending"] for x in lanes_out),
        "router_backlog_n": sum(x["router_backlog"] for x in lanes_out),
        "er_stale_after_s": er_stale_after_s,
        "law": "STANDING + OPEN; DeliveryReceipt ≠ ExecutionReceipt; INJECTED ≠ DONE",
    }


def triad_currency_from_measure(measure: dict[str, Any] | None) -> dict[str, Any]:
    """Compact Mini M-A0/C0/G0 current_at_audit_time + last attested + seq."""
    roots = ("M-A0", "M-C0", "M-G0")
    pred_for = {
        "M-A0": "m_a0_current",
        "M-C0": "m_c0_current",
        "M-G0": "m_g0_current",
    }
    extracted = (measure or {}).get("triad_currency") if isinstance(measure, dict) else None
    if isinstance(extracted, dict) and extracted.get("roots"):
        return extracted

    by_id: dict[str, dict[str, Any]] = {
        rid: {
            "root_id": rid,
            "current_at_audit_time": None,
            "last_attested_at": None,
            "last_seq": None,
        }
        for rid in roots
    }
    preds: list[dict[str, Any]] = []
    raw_rows = (measure or {}).get("rows") if isinstance(measure, dict) else None
    if isinstance(raw_rows, list):
        for r in raw_rows:
            if isinstance(r, dict) and r.get("id") in ("S02", "S2"):
                preds = list(r.get("predicates") or [])
                break
    if not preds and isinstance(measure, dict):
        for key in ("predicates", "s02_predicates"):
            if isinstance(measure.get(key), list):
                preds = list(measure[key])
                break

    for p in preds:
        if not isinstance(p, dict):
            continue
        name = str(p.get("name") or "")
        for rid, pname in pred_for.items():
            if name != pname:
                continue
            val = p.get("value")
            if val in (True, "true", "TRUE", "1", 1):
                by_id[rid]["current_at_audit_time"] = True
            elif val in (False, "false", "FALSE", "0", 0):
                by_id[rid]["current_at_audit_time"] = False
            note = str(p.get("note") or "")
            m = NOTE_AT_RE.search(note)
            if m:
                by_id[rid]["last_attested_at"] = m.group(2).rstrip(",")
            # Prefer structured detail
            detail = p.get("detail")
            if isinstance(detail, str) and detail.strip().startswith("{"):
                try:
                    obj = json.loads(detail)
                    if isinstance(obj, dict):
                        if obj.get("last_attested_at"):
                            by_id[rid]["last_attested_at"] = obj.get("last_attested_at")
                        if obj.get("last_seq") is not None:
                            by_id[rid]["last_seq"] = obj.get("last_seq")
                        elif obj.get("seq") is not None:
                            by_id[rid]["last_seq"] = obj.get("seq")
                except Exception:
                    pass
            elif isinstance(detail, dict):
                if detail.get("last_attested_at"):
                    by_id[rid]["last_attested_at"] = detail.get("last_attested_at")
                if detail.get("last_seq") is not None:
                    by_id[rid]["last_seq"] = detail.get("last_seq")
        if name in ("triad_status", "triad_state"):
            detail = p.get("detail")
            blob = None
            if isinstance(detail, dict):
                blob = detail
            elif isinstance(detail, str) and ("recent_events" in detail or '"seq"' in detail or '"roots"' in detail):
                try:
                    i = detail.find("{")
                    if i >= 0:
                        blob = json.JSONDecoder().raw_decode(detail[i:])[0]
                except Exception:
                    blob = None
            if isinstance(blob, dict):
                # Roots array with seq
                for r in blob.get("roots") or []:
                    if not isinstance(r, dict):
                        continue
                    rid = r.get("root_id")
                    if rid in by_id:
                        if r.get("last_seq") is not None:
                            by_id[rid]["last_seq"] = r.get("last_seq")
                        elif r.get("seq") is not None:
                            by_id[rid]["last_seq"] = r.get("seq")
                        if r.get("last_attested_at"):
                            by_id[rid]["last_attested_at"] = r.get("last_attested_at")
                events = blob.get("recent_events") or []
                for rid in roots:
                    seqs = [
                        e.get("seq")
                        for e in events
                        if isinstance(e, dict)
                        and (
                            e.get("actor") == rid
                            or e.get("subject_id") == rid
                            or e.get("root_id") == rid
                        )
                        and e.get("seq") is not None
                    ]
                    if seqs and by_id[rid].get("last_seq") is None:
                        by_id[rid]["last_seq"] = max(seqs)

    holdout = [
        rid for rid, rec in by_id.items() if rec.get("current_at_audit_time") is False
    ]
    roots_out = [dict(by_id[r]) for r in roots]
    all_current = all(by_id[r].get("current_at_audit_time") is True for r in roots)
    return {
        "schema": "gbotar0.triad_currency/1.1",
        "roots": roots_out,
        "all_current": all_current,
        "holdout": holdout,
        "law": "Mini current_at_audit_time — glance, not a separate AEN dump",
    }

def apply_aen_seq_stamps(
    triad: dict[str, Any],
    seats: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Stamp last_seq / last_attested_at / ruling. Do not overwrite sample current.

    Live Mini current is a separate clock (`triad-status` glance). Mixing it into
    the measure sample made TRIAD_CLOCK_SPLIT silent when Mini was GREEN.
    """
    if not isinstance(triad, dict) or triad.get("error"):
        return triad
    by: dict[str, dict[str, Any]] = {}
    for row in triad.get("roots") or []:
        if isinstance(row, dict) and row.get("root_id"):
            by[str(row["root_id"])] = dict(row)
    for mid, seat in (seats or {}).items():
        if mid not in by or not isinstance(seat, dict):
            continue
        # Sample current stays. Fill only when the measure row had no ruling.
        if by[mid].get("current_at_audit_time") is None and seat.get("current") is not None:
            by[mid]["current_at_audit_time"] = bool(seat.get("current"))
        if seat.get("last_attested_at"):
            by[mid]["last_attested_at"] = seat.get("last_attested_at")
        if seat.get("seq") is not None:
            by[mid]["last_seq"] = seat.get("seq")
        if seat.get("ruling") is not None:
            by[mid]["ruling"] = seat.get("ruling")
    order = ("M-A0", "M-C0", "M-G0")
    roots_out = [by[r] for r in order if r in by] or list(by.values())
    holdout = [
        rid for rid, rec in by.items() if rec.get("current_at_audit_time") is False
    ]
    return {
        **triad,
        "roots": roots_out,
        "holdout": holdout,
        "all_current": all(by.get(r, {}).get("current_at_audit_time") is True for r in order),
        "seq_note": "seq/attested from AEN; current_at_audit_time stays the measure sample",
    }


def fill_triad_seqs_from_aen(bind: dict[str, Any], triad: dict[str, Any]) -> dict[str, Any]:
    """One AEN status read → stamp last_seq / last_attested_at. Sample current stays."""
    if not isinstance(triad, dict) or triad.get("error"):
        return triad
    wt = bind.get("worktree") if isinstance(bind, dict) else None
    if not wt:
        return triad
    cli = Path(str(wt)) / "WORKFLOWS/aen-triad-mcp-workflow/src/cli.js"
    if not cli.is_file():
        return {**triad, "seq_source": None, "seq_note": "AEN cli ABSENT"}
    import subprocess

    try:
        r = subprocess.run(
            ["env", "-u", "AEN_ROOT_ID", "node", str(cli), "status"],
            cwd=str(wt),
            capture_output=True,
            text=True,
            timeout=20,
        )
        raw = ((r.stdout or "") + "\n" + (r.stderr or "")).strip()
    except Exception as exc:
        return {**triad, "seq_source": None, "seq_note": f"AEN status fail: {exc}"}
    blob = None
    try:
        i = raw.find("{")
        if i >= 0:
            blob = json.JSONDecoder().raw_decode(raw[i:])[0]
    except Exception:
        blob = None
    if not isinstance(blob, dict):
        return {**triad, "seq_source": None, "seq_note": "AEN status unparsed"}

    roots_blob = blob.get("roots")
    if not roots_blob:
        roots_blob = (blob.get("triad") or {}).get("roots")
    lib = Path(__file__).resolve().parents[1]
    if str(lib) not in sys.path:
        sys.path.insert(0, str(lib))
    from router.mini_green import MINI, parse_mini_roots  # type: ignore

    parsed = parse_mini_roots([r for r in (roots_blob or []) if isinstance(r, dict)])
    seats = dict(parsed.get("mini") or {})
    filled = apply_aen_seq_stamps(triad, seats)
    by = {
        str(row["root_id"]): dict(row)
        for row in (filled.get("roots") or [])
        if isinstance(row, dict) and row.get("root_id")
    }

    for r in roots_blob or []:
        if not isinstance(r, dict):
            continue
        rid = str(r.get("root_id") or "")
        if rid not in by:
            continue
        if by[rid].get("current_at_audit_time") is None and r.get("current_at_audit_time") is not None:
            by[rid]["current_at_audit_time"] = bool(r.get("current_at_audit_time"))
        if not by[rid].get("last_attested_at") and r.get("last_attested_at"):
            by[rid]["last_attested_at"] = r.get("last_attested_at")
        seq = r.get("last_seq")
        if seq is None:
            seq = r.get("seq")
        if seq is None:
            seq = r.get("attested_seq")
        if seq is not None and by[rid].get("last_seq") is None:
            by[rid]["last_seq"] = seq

    # recent_events fallback
    events = blob.get("recent_events") or (blob.get("triad") or {}).get("recent_events") or []
    aen_for = {mid: lid for lid, mid in MINI.items()}
    for rid in list(by.keys()):
        if by[rid].get("last_seq") is not None:
            continue
        aliases = {rid, aen_for.get(rid, "")}
        seqs = [
            e.get("seq")
            for e in events
            if isinstance(e, dict)
            and e.get("seq") is not None
            and (
                e.get("actor") in aliases
                or e.get("subject_id") in aliases
                or e.get("root_id") in aliases
            )
        ]
        if seqs:
            by[rid]["last_seq"] = max(seqs)

    order = ("M-A0", "M-C0", "M-G0")
    roots_out = [by[r] for r in order if r in by] or list(by.values())
    holdout = [
        rid for rid, rec in by.items() if rec.get("current_at_audit_time") is False
    ]
    return {
        **filled,
        "roots": roots_out,
        "holdout": holdout,
        "all_current": all(by.get(r, {}).get("current_at_audit_time") is True for r in order),
        "seq_source": "aen_status",
        "seq_note": "seq/attested from AEN; current_at_audit_time stays the measure sample",
    }


def _close_look(message_id: str) -> dict[str, Any] | None:
    """Land is the close look. Debt keys off that next_verb, not the owe table."""
    mid = (message_id or "").strip()
    if not mid.startswith("IR."):
        return None
    try:
        from router.land import land
    except Exception:
        try:
            sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
            from router.land import land  # type: ignore
        except Exception:
            return None
    try:
        rec = land(mid)
    except Exception:
        return None
    if not isinstance(rec, dict):
        return None
    if rec.get("stop_reason") in {"NAME_AN_ID", "NO_DELIVERY"} and not rec.get("er_present"):
        return None
    return rec


UNRECORDED_ARCHIVE_AFTER_S = 86400


def _debt_archived(row: dict[str, Any], *, open_wave: bool) -> bool:
    delivery = str(row.get("delivery") or "")
    nxt = str(row.get("next") or "")
    if delivery != "DELIVERY_UNRECORDED" and nxt != "backfill-unrecorded":
        return False
    if not open_wave:
        return True
    age = row.get("age_s")
    try:
        return age is not None and float(age) > UNRECORDED_ARCHIVE_AFTER_S
    except (TypeError, ValueError):
        return False


def route_debt(
    *,
    lane: str | None = None,
    home: Path | None = None,
    wave: dict[str, Any] | None = None,
    worktree: str | None = None,
    archive: bool = False,
) -> dict[str, Any]:
    """LOOK live debt. Aged UNRECORDED is archive unless --archive."""
    from engine import HOME, load_bind  # type: ignore

    root = home or HOME
    wt = worktree
    wv = wave
    if wv is None:
        try:
            sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "leverage"))
            from wave import load_wave  # type: ignore

            wv = load_wave()
        except Exception:
            wv = None
    if wt is None:
        try:
            wt = str((load_bind() or {}).get("worktree") or "") or None
        except Exception:
            wt = None
    chase = chase_wave_lanes(root, wave=wv, worktree=wt)
    want = (lane or "").strip().upper()
    rows: list[dict[str, Any]] = []
    for x in chase.get("lanes") or []:
        if not isinstance(x, dict):
            continue
        lid = str(x.get("lane") or "")
        mini = str(x.get("mini") or "")
        if want and want not in {lid.upper(), mini.upper(), lid.upper().lstrip("M-")}:
            if f"M-{want}" not in {lid.upper(), mini.upper()}:
                continue
        delivery = str(x.get("delivery_status") or "")
        er = str(x.get("execution_lifecycle") or "ABSENT")
        owes = bool(x.get("owes_er"))
        ack = bool(x.get("ack"))
        nxt = "STOP"
        if delivery == "DELIVERY_UNRECORDED":
            nxt = "STOP"
        elif er in {"RECEIVED", "EXECUTING", "WAITING"} or er in _ER_TERMINAL:
            nxt = "STOP"
        elif owes or (ack and er in ("ABSENT", "QUEUED")):
            nxt = "write-inject"
        mid = str(x.get("last_message_id") or "")
        close = _close_look(mid)
        if close:
            nxt = str(close.get("next_verb") or nxt)
            er = str(close.get("er_lifecycle") or close.get("lifecycle") or er)
        rows.append(
            {
                "card": x.get("last_message_id") or "—",
                "lane": lid or mini,
                "land_ack": ack,
                "er": er,
                "age_s": x.get("delivery_age_s"),
                "next": nxt,
                "delivery": delivery,
                "close": close.get("sentence") if close else None,
            }
        )
    open_wave = bool(chase.get("open"))
    archived = [r for r in rows if _debt_archived(r, open_wave=open_wave)]
    live = [r for r in rows if r not in archived]
    shown = rows if archive else live
    top = None
    for r in live:
        er = str(r.get("er") or "ABSENT")
        if er in {"RECEIVED", "EXECUTING", "WAITING"} or er in _ER_TERMINAL:
            r["next"] = "STOP"
        if top is None and str(r.get("next")) in {"write-inject", "tty-inject", "lane-send"}:
            top = r
    if top is None and live:
        top = live[0]
    try:
        from router.decision import decision, sentence_of
    except Exception:
        from decision import decision, sentence_of  # type: ignore

    if top:
        er = str(top.get("er") or "ABSENT")
        nxt = str(top.get("next") or "STOP")
        if nxt == "backfill-unrecorded":
            nxt = "STOP"
        if er == "RECEIVED":
            nxt = "STOP"
            stop = "RECEIVED_NOT_DONE"
        elif nxt == "STOP":
            if er in _ER_IN_FLIGHT:
                stop = f"ER_{er}"
            elif er in _ER_TERMINAL:
                stop = er
            else:
                stop = "NO_LIVE_DEBT"
        else:
            stop = None
        card = decision(
            identity=str(top.get("card") or "—"),
            provenance="route-debt",
            lifecycle=er,
            next_verb=nxt,
            stop_reason=stop,
            lane=top.get("lane"),
            evidence={"rows": shown} if archive else {"live": top},
        )
    else:
        card = decision(
            identity=None,
            provenance="route-debt",
            lifecycle=None,
            next_verb="STOP",
            stop_reason="NO_LIVE_DEBT",
            evidence={"rows": shown} if archive else {"archive_n": len(archived)},
        )
    card["sentence"] = sentence_of(card)
    card["open"] = open_wave
    card["wave_id"] = chase.get("wave_id")
    card["n"] = len(shown)
    card["live_n"] = len(live)
    card["archive_n"] = len(archived)
    card["archive"] = archive
    card["rows"] = shown
    card["note"] = "live row is the sentence. aged UNRECORDED behind --archive. INJECTED ≠ DONE."
    return card


__all__ = [
    "chase_wave_lanes",
    "route_debt",
    "triad_currency_from_measure",
    "apply_aen_seq_stamps",
    "fill_triad_seqs_from_aen",
    "ER_STALE_AFTER_S",
]
