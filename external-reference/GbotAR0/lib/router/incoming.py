"""Incoming addressee glance + thin pointers. Not an actuator.

LOOK: who / what was addressed.
IR TTY | WF packet: the act.
ExecutionReceipt: movement.
Pane spool: land-ack, never a clock.

incoming ≠ send · incoming ≠ unpark · incoming ≠ wf inject.
Do not import send, lane_send, unpark, or kernel.inject.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from . import HOME
from .panes import normalize_vocal

ET = ZoneInfo("America/Detroit")
FRESH_HOURS = 24
VOCAL = ("A0", "C0", "G0", "A1", "A3", "C1", "C2", "G1", "G4")
S25_SEATS = ("C0", "A0", "G0", "A1", "C1", "G1")
SLACK_GLANCE = ("AX", "GX")
SINK = {
    "A0": "a0",
    "A1": "a1",
    "A3": "a3",
    "C0": "c0",
    "C1": "c1",
    "C2": "c2",
    "G0": "g0",
    "G1": "g1",
    "G4": "g4",
    "AX": "ax",
    "GX": "gx",
}
TOWER_ROLES = frozenset({"GBOTAR0", "OWNER", "RELAY", "CAPP0"})
LAW = "pointer not body · spool ≠ CLI · incoming ≠ actuator"
WF_LAW = "cite ≠ running · stored ≠ injected · incoming ≠ actuator · do not retarget unpark"

# Refuse encoder: these names must never appear as imports in this file.
_FORBIDDEN_IMPORTS = frozenset({"send_raw", "lane_send", "unpark", "inject", "do_unpark"})


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now_utc().strftime("%Y-%m-%dT%H:%M:%SZ")


def _stamp() -> str:
    return _now_utc().strftime("%Y%m%dT%H%M%SZ")


def bound_worktree(*, worktree: Path | str | None = None) -> Path | None:
    if worktree:
        p = Path(worktree)
        return p if p.is_dir() else None
    bind = HOME / "config/worktree.bind.json"
    if bind.is_file():
        try:
            raw = json.loads(bind.read_text(encoding="utf-8")).get("worktree")
        except (json.JSONDecodeError, OSError):
            raw = None
        if raw:
            p = Path(str(raw))
            if p.is_dir():
                return p
    env = os.environ.get("GBOTAR0_WORKTREE")
    if env:
        p = Path(env)
        if p.is_dir():
            return p
    return None


def normalize_addressee(raw: str | None) -> str | None:
    """to[] token → vocal lane. Tower roles and unknown → None."""
    if not raw:
        return None
    key = str(raw).strip()
    if "/" in key:
        key = key.rsplit("/", 1)[-1]
    key = key.strip().upper().replace("_", "-")
    if key in TOWER_ROLES:
        return None
    vocal = normalize_vocal(key)
    if vocal:
        return vocal
    if key in {"AX", "M-AX", "MAX"}:
        return "AX"
    if key in {"GX", "M-GX", "MGX"}:
        return "GX"
    return None


def dest_seats(obj: dict[str, Any] | None) -> list[str]:
    """Seated dests from to[] only. office / lane_id is issuer, not dest."""
    if not obj or not isinstance(obj, dict):
        return []
    raw = obj.get("to")
    items = raw if isinstance(raw, list) else [raw] if raw else []
    out: list[str] = []
    for item in items:
        n = normalize_addressee(str(item) if item is not None else None)
        if n and n in SINK and n not in out:
            out.append(n)
    return out


def addressed_to(obj: dict[str, Any] | None, lane: str) -> bool:
    want = normalize_addressee(lane) or str(lane).strip().upper()
    return want in dest_seats(obj)


def classify_kind(obj: dict[str, Any] | None) -> str:
    if not obj or not isinstance(obj, dict):
        return "lane-mail"
    dc = str(obj.get("documentClass") or "")
    schema = str(obj.get("schema") or "")
    if dc.startswith("IR_LAND") or (
        schema == "gbotar0.incoming.pointer/1.0" and dc == "IR_LAND_POINTER"
    ):
        return "ir-pointer"
    if dc == "WF_PACKET_CITE":
        return "wf-cite"
    if "INBOX_INDEX" in dc:
        return "index-pointer"
    return "lane-mail"


def _is_payload(p: Path) -> bool:
    if not p.is_file():
        return False
    if p.name.startswith(".") or p.name.endswith(".sha256") or p.name.endswith(".ready"):
        return False
    return True


def _visible_payloads(path: Path) -> list[Path]:
    seen: dict[str, Path] = {}
    incoming = path / "incoming"
    if incoming.is_dir():
        for p in incoming.iterdir():
            if _is_payload(p):
                seen[p.name] = p
    if path.is_dir():
        for p in path.iterdir():
            if p.is_dir() or not _is_payload(p) or p.name in seen:
                continue
            seen[p.name] = p
    return list(seen.values())


def _read_obj(path: Path) -> dict[str, Any] | None:
    if path.suffix.lower() not in {".json"}:
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None
    return data if isinstance(data, dict) else None


def _card_of(obj: dict[str, Any]) -> str | None:
    card = obj.get("card")
    if isinstance(card, dict):
        return str(card.get("id") or card.get("card") or card.get("name") or "") or None
    if card:
        return str(card)
    mid = obj.get("message_id")
    if isinstance(mid, str) and mid.startswith("IR."):
        parts = mid.split(".")
        if len(parts) >= 2:
            return parts[1]
    return None


def _issued_by(obj: dict[str, Any]) -> str | None:
    raw = obj.get("issuedBy") or obj.get("issued_by")
    if not raw:
        return None
    return normalize_addressee(str(raw)) or str(raw)


def scan_lane(
    lane: str,
    *,
    worktree: Path | str | None = None,
    hours: int = FRESH_HOURS,
) -> dict[str, Any]:
    """LOOK: fresh-24h artifacts whose to[] contains this lane. No write."""
    lid = normalize_addressee(lane) or str(lane).strip().upper()
    sink = SINK.get(lid) or lid.lower()
    wt = bound_worktree(worktree=worktree)
    root = (wt / ".agng" / "inbox" / sink) if wt else None
    rec: dict[str, Any] = {
        "ok": True,
        "look": True,
        "lane": lid,
        "sink": sink,
        "present": bool(root and root.is_dir()),
        "n_fresh": 0,
        "n_visible": 0,
        "issued_by": [],
        "kinds": [],
        "cards": [],
        "newest": None,
        "worktree": str(wt) if wt else None,
        "path": str(root) if root else None,
        "note": "incoming ≠ actuator · addressed ≠ in flight",
    }
    if not root or not root.is_dir():
        rec["n_visible"] = 0
        # Still scan other sinks for mail addressed here.
    cutoff = datetime.now(ET) - timedelta(hours=hours)
    issued: list[str] = []
    kinds: list[str] = []
    cards: list[str] = []
    newest: dict[str, Any] | None = None
    newest_m = -1.0
    own_files = _visible_payloads(root) if root and root.is_dir() else []
    rec["n_visible"] = len(own_files)
    files: list[Path] = []
    seen_names: set[str] = set()
    inbox = (wt / ".agng" / "inbox") if wt else None
    scan_sinks = [SINK[s] for s in (*S25_SEATS, *VOCAL) if s in SINK]
    # dest sink first so a fanned copy wins the name
    ordered = []
    if sink in scan_sinks:
        ordered.append(sink)
    for s in scan_sinks:
        if s not in ordered:
            ordered.append(s)
    if inbox and inbox.is_dir():
        for sn in ordered:
            pth = inbox / sn
            if not pth.is_dir():
                continue
            for p in _visible_payloads(pth):
                if p.name in seen_names:
                    continue
                seen_names.add(p.name)
                files.append(p)
    else:
        files = own_files
    rec["scanned_sinks"] = ordered
    rec["cross_sink"] = True
    for p in files:
        try:
            m = p.stat().st_mtime
            mdt = datetime.fromtimestamp(m, ET)
        except (OSError, OverflowError, ValueError):
            continue
        if mdt < cutoff:
            continue
        obj = _read_obj(p) or {}
        if obj and not addressed_to(obj, lid):
            continue
        if not obj:
            # Non-JSON in the lane sink is visible mail but not addressed (no to[]).
            continue
        rec["n_fresh"] += 1
        kind = classify_kind(obj)
        kinds.append(kind)
        ib = _issued_by(obj)
        if ib:
            issued.append(ib)
        card = _card_of(obj)
        if card:
            cards.append(str(card).upper())
        standing = obj.get("standing_card")
        if standing:
            cards.append(str(standing).upper())
        name_u = p.name.upper()
        dc_u = str(obj.get("documentClass") or "").upper()
        if "ATTEST" in name_u or "ATTEST" in dc_u:
            cards.append("ATTEST")
        if "BUILD" in name_u or "BUILD" in dc_u:
            cards.append("BUILD")
        if m > newest_m:
            newest_m = m
            digest = None
            sidecar = Path(str(p) + ".sha256")
            if sidecar.is_file():
                digest = sidecar.read_text(encoding="utf-8").split()[0].strip()
            newest = {
                "name": p.name,
                "path": str(p),
                "depth": "incoming/" if p.parent.name == "incoming" else "<lane>/",
                "issuedBy": ib,
                "issuedAt": obj.get("issuedAtUtc") or obj.get("issuedAt") or mdt.isoformat(timespec="seconds"),
                "documentClass": obj.get("documentClass"),
                "kind": kind,
                "card": card,
                "message_id": obj.get("message_id") or (obj.get("card") or {}).get("message_id")
                if isinstance(obj.get("card"), dict)
                else obj.get("message_id"),
                "wo_id": obj.get("wo_id"),
                "to": obj.get("to"),
                "digest": digest,
            }
    rec["issued_by"] = sorted(set(issued))
    rec["kinds"] = sorted(set(kinds))
    rec["cards"] = sorted(set(cards))
    rec["newest"] = newest
    rec["present"] = True
    return rec


def scan_all(*, worktree: Path | str | None = None, hours: int = FRESH_HOURS) -> dict[str, Any]:
    lanes = {lid: scan_lane(lid, worktree=worktree, hours=hours) for lid in VOCAL}
    slack = {lid: scan_lane(lid, worktree=worktree, hours=hours) for lid in SLACK_GLANCE}
    addressed = [lid for lid, row in lanes.items() if (row.get("n_fresh") or 0) > 0]
    return {
        "ok": True,
        "look": True,
        "schema": "gbotar0.incoming.scan/1.0",
        "hours": hours,
        "lanes": lanes,
        "slack": slack,
        "addressed_lanes": addressed,
        "note": "incoming ≠ actuator · addressed ≠ in flight",
        "at": _now_iso(),
    }


def load_newest_addressed(
    lane: str,
    *,
    worktree: Path | str | None = None,
) -> dict[str, Any]:
    row = scan_lane(lane, worktree=worktree)
    newest = row.get("newest") if isinstance(row.get("newest"), dict) else None
    return {
        "present": bool(row.get("n_fresh")),
        "n_fresh": row.get("n_fresh") or 0,
        "newest": newest,
        "issued_by": list(row.get("issued_by") or []),
        "kinds": list(row.get("kinds") or []),
        "cards": list(row.get("cards") or []),
        "card": (newest or {}).get("card"),
        "message_id": (newest or {}).get("message_id"),
        "wo_id": (newest or {}).get("wo_id"),
        "path": (newest or {}).get("path"),
        "digest": (newest or {}).get("digest"),
    }


def owner_sentence(row: dict[str, Any] | None) -> str:
    row = row or {}
    lane = row.get("lane") or "?"
    n = int(row.get("n_fresh") or 0)
    issued = ",".join(row.get("issued_by") or []) or "—"
    kinds = ",".join(row.get("kinds") or []) or "—"
    cards = [str(c).upper() for c in (row.get("cards") or [])]
    card_s = ",".join(cards) or "—"
    build = "none BUILD" if "BUILD" not in cards else "includes BUILD"
    newest = row.get("newest") if isinstance(row.get("newest"), dict) else {}
    name = newest.get("name") or "—"
    when = newest.get("issuedAt") or "—"
    kind = newest.get("kind") or "—"
    return (
        f"{lane}: {n} fresh addressed · issuedBy {issued} · kinds {kinds} · "
        f"cards {card_s} · {build} · newest {name} ({kind}) @ {when}"
    )


def look_incoming_archive(*, worktree: Path | str | None = None, hours: int = FRESH_HOURS) -> dict[str, Any]:
    """LOOK: incoming_total + aged IR pointers. Not DO NOW. Never archives."""
    wt = bound_worktree(worktree=worktree)
    incoming_total = 0
    aged: list[dict[str, Any]] = []
    now = datetime.now(ET)
    cutoff = now - timedelta(hours=hours)
    for lid in (*VOCAL, *SLACK_GLANCE):
        sink = SINK.get(lid) or lid.lower()
        root = (wt / ".agng" / "inbox" / sink) if wt else None
        if not root or not root.is_dir():
            continue
        for p in _visible_payloads(root):
            incoming_total += 1
            try:
                mdt = datetime.fromtimestamp(p.stat().st_mtime, ET)
            except (OSError, OverflowError, ValueError):
                continue
            if mdt >= cutoff:
                continue
            obj = _read_obj(p) or {}
            kind = classify_kind(obj) if obj else "lane-mail"
            name_u = p.name.upper()
            if kind != "ir-pointer" and "IR." not in name_u and "IR_LAND" not in name_u:
                continue
            aged.append(
                {
                    "lane": lid,
                    "name": p.name,
                    "path": str(p),
                    "age_s": max(0, int((now - mdt).total_seconds())),
                    "kind": kind,
                }
            )
    aged.sort(key=lambda x: int(x.get("age_s") or 0), reverse=True)
    return {
        "ok": True,
        "look": True,
        "schema": "gbotar0.incoming.archive/1.0",
        "incoming_total": incoming_total,
        "aged_n": len(aged),
        "aged": aged[:50],
        "note": (
            "LOOK only. incoming_total is not DO NOW. "
            "Auto-archive later must not bury open owed-ER cards."
        ),
        "do": "gbotar0 incoming --archive",
        "at": _now_iso(),
    }


def look_incoming(key: str = "", *, worktree: Path | str | None = None) -> dict[str, Any]:
    """LOOK command body. Never sends."""
    raw = (key or "").strip()
    wt = bound_worktree(worktree=worktree)
    if raw:
        row = scan_lane(raw, worktree=wt)
        query = _worktree_query(row.get("lane") or raw, wt)
        return {
            "ok": True,
            "look": True,
            "schema": "gbotar0.incoming.look/1.0",
            "lane": row.get("lane"),
            "scan": row,
            "sentence": owner_sentence(row),
            "query": query,
            "note": "incoming ≠ actuator · addressed ≠ in flight",
            "at": _now_iso(),
        }
    all_rows = scan_all(worktree=wt)
    sentences = [
        owner_sentence(all_rows["lanes"][lid])
        for lid in VOCAL
        if (all_rows["lanes"][lid].get("n_fresh") or 0) > 0
    ]
    return {
        "ok": True,
        "look": True,
        "schema": "gbotar0.incoming.look/1.0",
        "scan": all_rows,
        "sentences": sentences,
        "note": "incoming ≠ actuator · addressed ≠ in flight",
        "at": _now_iso(),
    }


def _worktree_query(lane: str, worktree: Path | None) -> dict[str, Any]:
    if not worktree:
        return {"ok": False, "skipped": True, "reason": "no worktree"}
    tool = worktree / ".agng" / "bin" / "inbox"
    if not tool.is_file():
        return {"ok": False, "skipped": True, "reason": "no .agng/bin/inbox"}
    dest = f"M-{normalize_addressee(lane) or lane}"
    try:
        proc = subprocess.run(
            [str(tool), "query", "--to", dest],
            capture_output=True,
            text=True,
            timeout=12,
            check=False,
            cwd=str(worktree),
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"ok": False, "skipped": True, "reason": str(exc)}
    return {
        "ok": proc.returncode == 0,
        "skipped": False,
        "rc": proc.returncode,
        "stdout_tail": (proc.stdout or "")[-2000:],
        "to": dest,
    }


def _sha256_file(path: Path) -> str | None:
    if not path.is_file():
        return None
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def _write_pointer(dest_dir: Path, name: str, payload: dict[str, Any]) -> dict[str, Any]:
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / name
    body = json.dumps(payload, indent=2) + "\n"
    dest.write_text(body, encoding="utf-8")
    digest = hashlib.sha256(body.encode("utf-8")).hexdigest()
    (dest_dir / f"{name}.sha256").write_text(f"{digest}  {name}\n", encoding="utf-8")
    return {"ok": True, "path": str(dest), "digest": digest, "name": name}


def fan_ir_pointer(
    *,
    lane: str,
    message_id: str,
    card: str | None = None,
    standing_card: str | None = None,
    wave_id: str | None = None,
    tty_path: str | None = None,
    delivery_path: str | None = None,
    spool_path: str | None = None,
    worktree: Path | str | None = None,
    home: Path | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Append one IR_LAND_POINTER. Never send. Never copy the TTY body."""
    lid = normalize_addressee(lane)
    if not lid or lid not in SINK:
        return {"ok": False, "error": f"unrouted lane={lane!r}", "wrote": False}
    if dry_run:
        return {"ok": True, "dry_run": True, "wrote": False, "lane": lid, "message_id": message_id}
    wt = bound_worktree(worktree=worktree)
    if not wt:
        return {"ok": False, "error": "no bound worktree", "wrote": False}
    stamp = _stamp()
    name = f"GBOTAR0_IR_{lid}_{stamp}_POINTER.v1.json"
    tty = Path(tty_path) if tty_path else None
    digest = _sha256_file(tty) if tty else None
    payload = {
        "schema": "gbotar0.incoming.pointer/1.0",
        "documentClass": "IR_LAND_POINTER",
        "issuedBy": "GbotAR0",
        "to": [f"M-{lid}"],
        "issuedAtUtc": _now_iso(),
        "pointer": True,
        "fansCopyOfBody": False,
        "cli_confirmed": False,
        "spool": True,
        "lane": lid,
        "card": card,
        "standing_card": standing_card,
        "message_id": message_id,
        "wave_id": wave_id or "STANDING",
        "tty_path": tty_path,
        "delivery_path": delivery_path,
        "spool_path": spool_path,
        "pointsTo": {
            "path": tty_path,
            "digest": digest,
            "plane": "mini-outbox",
        },
        "law": LAW,
        "query": f".agng/bin/inbox query --to M-{lid}",
    }
    dest_dir = wt / ".agng" / "inbox" / SINK[lid] / "incoming"
    rec = _write_pointer(dest_dir, name, payload)
    rec.update({"wrote": True, "lane": lid, "message_id": message_id, "documentClass": "IR_LAND_POINTER"})
    return rec


def fan_wf_cite(
    *,
    lane: str | None,
    wo_id: str,
    receipt: str,
    worktree: Path | str | None = None,
    wo_path: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Cite a WF packet in the addressee index. Never unpark. Never inject."""
    lid = normalize_addressee(lane) if lane else None
    if not lid or lid not in SINK:
        return {"ok": False, "error": f"unrouted lane={lane!r}", "wrote": False}
    if dry_run:
        return {"ok": True, "dry_run": True, "wrote": False, "lane": lid, "wo_id": wo_id}
    wt = bound_worktree(worktree=worktree)
    if not wt:
        return {"ok": False, "error": "no bound worktree", "wrote": False}
    rel = wo_path or ".wf/WORK_ORDER.md"
    digest = _sha256_file(wt / rel)
    stamp = _stamp()
    safe_wo = "".join(c if c.isalnum() or c in "-_" else "_" for c in wo_id)
    name = f"GBOTAR0_WF_{safe_wo}_{stamp}_CITE.v1.json"
    payload = {
        "schema": "gbotar0.incoming.pointer/1.0",
        "documentClass": "WF_PACKET_CITE",
        "issuedBy": "GbotAR0",
        "to": [f"M-{lid}"],
        "issuedAtUtc": _now_iso(),
        "pointer": True,
        "fansCopyOfBody": False,
        "cli_confirmed": False,
        "unpark": False,
        "lane": lid,
        "wo_id": wo_id,
        "receipt": receipt,
        "pointsTo": {"path": rel, "digest": digest, "plane": "wf-disk"},
        "law": WF_LAW,
        "query": f".agng/bin/inbox query --to M-{lid}",
    }
    dest_dir = wt / ".agng" / "inbox" / SINK[lid] / "incoming"
    rec = _write_pointer(dest_dir, name, payload)
    rec.update({"wrote": True, "lane": lid, "wo_id": wo_id, "documentClass": "WF_PACKET_CITE"})
    return rec


def fan_lane_mail(
    *,
    to: str | list[str],
    issued_by: str,
    name: str,
    payload: dict[str, Any] | None = None,
    worktree: Path | str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Write one present pointer to the dest incoming/. Requires seated to[]. Never send."""
    dests = dest_seats({"to": to if isinstance(to, list) else [to]})
    if not dests:
        return {"ok": False, "error": "NO_SEATED_DEST — to[] required", "wrote": False}
    if len(dests) > 1:
        return {"ok": False, "error": "ONE_ADDRESSEE — refuse multi-seat fan", "wrote": False}
    lid = dests[0]
    if dry_run:
        return {"ok": True, "dry_run": True, "wrote": False, "lane": lid}
    wt = bound_worktree(worktree=worktree)
    if not wt:
        return {"ok": False, "error": "no bound worktree", "wrote": False}
    body = dict(payload or {})
    body["to"] = [f"M-{lid}"]
    body.setdefault("issuedBy", issued_by)
    body.setdefault("issuedAtUtc", _now_iso())
    body.setdefault("schema", "gbotar0.incoming.lane-mail/1.0")
    body.setdefault("pointer", True)
    body.setdefault("fansCopyOfBody", False)
    body["law"] = "to[] required · dest sink · pointer not body · incoming ≠ actuator"
    dest_dir = wt / ".agng" / "inbox" / SINK[lid] / "incoming"
    rec = _write_pointer(dest_dir, name, body)
    rec.update({"wrote": True, "lane": lid, "documentClass": body.get("documentClass") or "LANE_MAIL"})
    return rec


def fan_repair_to_dest(
    *,
    worktree: Path | str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Copy (not move) incoming JSON with seated to[] into the dest sink if missing.

    Does not invent to[]. Does not drain. Does not rewrite bodies.
    """
    wt = bound_worktree(worktree=worktree)
    if not wt:
        return {"ok": False, "error": "no bound worktree", "wrote": False}
    inbox = wt / ".agng" / "inbox"
    copied = 0
    skipped = 0
    missing_to = 0
    errors: list[str] = []
    for seat in S25_SEATS:
        src_dir = inbox / SINK[seat] / "incoming"
        if not src_dir.is_dir():
            continue
        for p in src_dir.iterdir():
            if not _is_payload(p) or p.suffix.lower() != ".json":
                continue
            obj = _read_obj(p)
            dests = dest_seats(obj)
            if not dests:
                missing_to += 1
                continue
            for dest in dests:
                if dest == seat:
                    skipped += 1
                    continue
                dest_dir = inbox / SINK[dest] / "incoming"
                dest_path = dest_dir / p.name
                if dest_path.is_file():
                    skipped += 1
                    continue
                if dry_run:
                    copied += 1
                    continue
                try:
                    dest_dir.mkdir(parents=True, exist_ok=True)
                    dest_path.write_bytes(p.read_bytes())
                    try:
                        st = p.stat()
                        os.utime(dest_path, (st.st_atime, st.st_mtime))
                    except OSError:
                        pass
                    side = Path(str(p) + ".sha256")
                    if side.is_file():
                        (dest_dir / side.name).write_bytes(side.read_bytes())
                    elif dest_path.is_file():
                        digest = hashlib.sha256(dest_path.read_bytes()).hexdigest()
                        (dest_dir / f"{p.name}.sha256").write_text(
                            f"{digest}  {p.name}\n", encoding="utf-8"
                        )
                    copied += 1
                except OSError as exc:
                    errors.append(f"{p.name}->{dest}: {exc}")
    return {
        "ok": not errors,
        "look": False,
        "repair": True,
        "copied": copied,
        "skipped": skipped,
        "missing_to": missing_to,
        "dry_run": dry_run,
        "errors": errors,
        "note": "copy not drain · no invented to[] · incoming ≠ actuator",
    }


def source_refuses_actuator() -> bool:
    """True when this file does not import send/unpark/inject."""
    lines = [
        ln.strip()
        for ln in Path(__file__).read_text(encoding="utf-8").splitlines()
        if ln.strip().startswith(("import ", "from "))
    ]
    blob = "\n".join(lines)
    for name in _FORBIDDEN_IMPORTS:
        if f"import {name}" in blob or f"from .{name}" in blob or f"from router.{name}" in blob:
            return False
    if "from unpark" in blob or "from router.send" in blob or "from router.lane_send" in blob:
        return False
    if "from kernel import inject" in blob or "from wf.kernel import inject" in blob:
        return False
    return True


__all__ = [
    "SINK",
    "S25_SEATS",
    "VOCAL",
    "addressed_to",
    "bound_worktree",
    "classify_kind",
    "dest_seats",
    "fan_ir_pointer",
    "fan_lane_mail",
    "fan_repair_to_dest",
    "fan_wf_cite",
    "load_newest_addressed",
    "look_incoming",
    "look_incoming_archive",
    "normalize_addressee",
    "owner_sentence",
    "scan_all",
    "scan_lane",
    "source_refuses_actuator",
]
