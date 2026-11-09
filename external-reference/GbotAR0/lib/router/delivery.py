"""Router-aware delivery recording — every live inject refreshes LAST_SEND + per-target receipt.

INJECTED ≠ DONE. DeliveryReceipt ≠ ExecutionReceipt.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME
from .delivery_evidence import effective_delivery, typed_confirmed

OUTBOX = HOME / "state/router/outbox"
RECEIPTS = HOME / "state/router/receipts"
LAST_SEND = HOME / "state/router/LAST_SEND.json"
BY_TARGET = RECEIPTS / "by_target"

_MSG_ID_RE = re.compile(r"^IR\.[A-Za-z0-9_.-]+$")
_CARD_ID_RE = re.compile(r"message_id=(IR\.[ACG][0-9]\.\d{8}T\d{6}Z\.card)")
_LANE_LINE_RE = re.compile(r"(?:^|\n)lane=([ACG][0-9])(?:\n|$)")
_INSTR_RE = re.compile(r"(?:^|\n)INSTRUCTION\s+([A-Z0-9_-]+)")
_REBOUND = False


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _classify_delivery(
    delivery: dict[str, Any],
    *,
    force_delivery: str | None = None,
) -> tuple[str, bool | None]:
    """Status vocab (summon-facing): OK | DISK_QUEUED | FAILED | PACKAGED | BLOCKED | OBSERVED."""
    if force_delivery:
        if force_delivery == "OK":
            return force_delivery, True
        if force_delivery in ("PACKAGED", "BLOCKED", "OBSERVED"):
            return force_delivery, None if force_delivery != "OBSERVED" else True
        return force_delivery, False

    stdout = str(delivery.get("stdout") or "")
    stderr = str(delivery.get("stderr") or "")
    blob = (stdout + "\n" + stderr).lower()
    compact = blob.replace(" ", "")
    rc = delivery.get("rc") if "rc" in delivery else delivery.get("returncode")
    explicit_ok = "ok:true" in compact or '"ok":true' in compact or "'ok':true" in compact
    queued = any(
        x in blob
        for x in (
            "disk.queue",
            "disk_queue",
            "disk-queued",
            "queued to disk",
            "queue_path",
            "wrote queue",
        )
    )
    failed = rc not in (0, "0", None) or (
        ("error" in blob or "fail" in blob) and not explicit_ok
    )
    if explicit_ok and rc in (0, "0", None):
        return "OK", True
    if queued and not explicit_ok:
        return "DISK_QUEUED", False
    if rc in (0, "0") and not failed:
        return "OK", True
    return "FAILED", False


def write_outbox_tty(message_id: str, text: str, *, outbox: Path | None = None) -> Path:
    """Land the exact send body where tty-inject looks. Same card. Do not mint a new IR."""
    mid = (message_id or "").strip()
    if not mid or not _MSG_ID_RE.match(mid):
        raise ValueError(f"refuse to write TTY for invalid message_id={message_id!r}")
    dest = Path(outbox) if outbox else OUTBOX
    dest.mkdir(parents=True, exist_ok=True)
    path = dest / f"{mid}.tty.txt"
    path.write_text(text if isinstance(text, str) else str(text), encoding="utf-8")
    return path


def tty_body_from_send_argv(delivery: dict[str, Any]) -> str:
    """Recover the send body from a route.send DeliveryReceipt. Never from tty_inject stubs."""
    if not isinstance(delivery, dict):
        return ""
    source = str(delivery.get("source") or "")
    if source == "gbotar0.tty_inject":
        return ""
    argv = delivery.get("argv")
    if not isinstance(argv, list) or "send" not in argv:
        return ""
    i = argv.index("send")
    if i + 2 >= len(argv):
        return ""
    body = argv[i + 2]
    return body if isinstance(body, str) and body.strip() else ""


def _target_key(to_lane: str | None, pane: str | None) -> str:
    raw = (to_lane or pane or "UNKNOWN").strip()
    return re.sub(r"[^\w.-]+", "_", raw)[:80] or "UNKNOWN"


def _inject_sha(delivery: dict[str, Any], rec_path: Path | None = None) -> str | None:
    for key in ("inject_sha", "sha256", "package_sha256"):
        if delivery.get(key):
            return str(delivery[key])
    for p in (
        delivery.get("tty_path"),
        delivery.get("json_path"),
        str(rec_path) if rec_path else None,
    ):
        if not p:
            continue
        path = Path(p)
        if path.is_file():
            h = hashlib.sha256(path.read_bytes()).hexdigest()
            return "sha256:" + h[:16]
    mid = delivery.get("message_id")
    if mid:
        return "msg:" + str(mid)
    return None


def parse_card_identity(text: str | None) -> dict[str, str | None]:
    """Pull card message_id + lane out of a TTY body (or argv tail)."""
    blob = text or ""
    mid = None
    m = _CARD_ID_RE.search(blob)
    if m:
        mid = m.group(1)
    lane = None
    lm = _LANE_LINE_RE.search(blob)
    if lm:
        lane = lm.group(1)
    if mid and not lane:
        parts = mid.split(".")
        if len(parts) >= 2:
            lane = parts[1]
    instr = None
    im = _INSTR_RE.search(blob)
    if im:
        instr = im.group(1)
    return {"message_id": mid, "lane": lane, "instruction": instr}


def rebind_split_deliveries(*, receipts: Path | None = None) -> dict[str, Any]:
    """IR.X.*.raw lands that carry a card TTY become IR.{LANE}.{stamp}.card + by_target/{LANE}."""
    root = Path(receipts or RECEIPTS)
    by = root / "by_target"
    by.mkdir(parents=True, exist_ok=True)
    rebound: list[dict[str, str]] = []
    for path in sorted(root.glob("IR.X.*.raw.delivery.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            continue
        if not isinstance(data, dict):
            continue
        argv = data.get("argv") or []
        blob = str(argv[-1]) if argv else str(data.get("title") or "")
        ident = parse_card_identity(blob)
        card_id = ident.get("message_id")
        lane = ident.get("lane")
        if not card_id or not lane:
            continue
        dest = root / f"{card_id}.delivery.json"
        if dest.is_file():
            try:
                existing = json.loads(dest.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                existing = {}
            if not isinstance(existing, dict):
                existing = {}
            dest_at = str(existing.get("at") or "")
            raw_at = str(data.get("at") or "")
            if (
                existing.get("cli_confirmed")
                or existing.get("already_typed")
                or existing.get("write_typed")
                or str(existing.get("source") or "") == "gbotar0.tty_inject"
                or (dest_at and raw_at and dest_at > raw_at)
            ):
                rebound.append(
                    {
                        "from": str(path),
                        "to": str(dest),
                        "lane": str(lane),
                        "message_id": str(card_id),
                        "skipped": "confirm-kept",
                    }
                )
                continue
        rec = {
            **data,
            "message_id": card_id,
            "to_lane": lane,
            "raw_message_id": data.get("message_id"),
            "rebound_from": str(path),
        }
        dest.write_text(json.dumps(rec, indent=2) + "\n", encoding="utf-8")
        latest_path = by / f"{lane}.latest.json"
        prev_at = ""
        if latest_path.is_file():
            try:
                prev_at = str(json.loads(latest_path.read_text(encoding="utf-8")).get("at") or "")
            except (json.JSONDecodeError, OSError):
                prev_at = ""
        at = str(data.get("at") or "")
        if at >= prev_at:
            latest = {
                "schema": "gbotar0.delivery_target_latest/1.0",
                "target_key": lane,
                "to_lane": lane,
                "pane": data.get("pane"),
                "message_id": card_id,
                "at": at,
                "delivery": data.get("delivery") or "OK",
                "delivery_path": str(dest),
                "inject_sha": _inject_sha(rec, dest),
                "lifecycle": rec.get("lifecycle") or "SPOOL_ONLY",
                "rebound": True,
            }
            latest_path.write_text(json.dumps(latest, indent=2) + "\n", encoding="utf-8")
        rebound.append({"from": str(path), "to": str(dest), "lane": lane, "message_id": card_id})
    return {"ok": True, "n": len(rebound), "rebound": rebound}


def ensure_rebound() -> dict[str, Any] | None:
    """One scan per process. Historical IR.X lands become lane-keyed."""
    global _REBOUND
    if _REBOUND:
        return None
    _REBOUND = True
    return rebind_split_deliveries()


def record_delivery(
    delivery: dict[str, Any],
    *,
    env: dict[str, Any] | None = None,
    force_delivery: str | None = None,
    write_receipt: bool = True,
) -> dict[str, Any]:
    """Write LAST_SEND.json and optional per-target DeliveryReceipt. Returns LAST_SEND payload."""
    delivery_status, ok = _classify_delivery(delivery, force_delivery=force_delivery)
    # Command success and caller labels cannot prove prompt delivery.
    delivery = effective_delivery(delivery)
    at = delivery.get("at") or _now_iso()
    msg_id = delivery.get("message_id")
    to_lane = delivery.get("to_lane") or (env or {}).get("TO_LANE")
    pane = delivery.get("pane")
    stdout = str(delivery.get("stdout") or "")
    stderr = str(delivery.get("stderr") or "")
    rc = delivery.get("rc") if "rc" in delivery else delivery.get("returncode")

    rec_path: Path | None = None
    if write_receipt and delivery_status not in ("PACKAGED", "BLOCKED"):
        RECEIPTS.mkdir(parents=True, exist_ok=True)
        BY_TARGET.mkdir(parents=True, exist_ok=True)
        if not msg_id:
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            lane = to_lane or "X"
            msg_id = f"IR.{lane}.{stamp}.obs"
        safe_id = str(msg_id).replace("/", "_")
        receipt = {
            "schema": "gbotar0.delivery_receipt/1.0",
            "message_id": msg_id,
            "successor_id": delivery.get("successor_id"),
            "to_lane": to_lane,
            "pane": pane,
            "rc": rc,
            "stdout": stdout[-2000:],
            "stderr": stderr[-2000:],
            "at": at,
            "lifecycle": delivery.get("lifecycle")
            or (
                "INJECTED"
                if delivery.get("cli_confirmed")
                else ("SPOOL_ONLY" if delivery_status == "OK" else delivery_status)
            ),
            "note": delivery.get("note")
            or (
                "INJECTED ≠ DONE · typed ≠ done — TTY type is not ExecutionReceipt"
                if delivery.get("cli_confirmed")
                else "unconfirmed TTY is STOP — reconcile router backlog; no ER debt or automatic resend"
            ),
            "spool": bool(delivery.get("spool", True)),
            "cli_confirmed": bool(delivery.get("cli_confirmed", False)),
            "argv": delivery.get("argv"),
            "dev_send_law": delivery.get("dev_send_law")
            or "dev send PANE text (positional; no --)",
            "source": delivery.get("source") or "router",
            "observed": delivery.get("observed"),
            "title": delivery.get("title"),
            "path": delivery.get("path"),
        }
        for key in (
            "tty_typed",
            "also_inbox",
            "needles",
            "tail_hit",
            "prior_spool",
            "tty_path",
            "instruction",
            "already_typed",
            "irCapsule",
            "irDeliveryState",
            "irTypeAdmission",
            "irLiveRoute",
            "executionProven",
            "irSendClaim",
            "tail_observation",
            "reported_lifecycle",
            "reported_observed",
            "observation_status",
            "delivery_confirmed",
            "er_write_eligible",
            "reconciliation_required",
            "auto_resend_allowed",
        ):
            if key in delivery:
                receipt[key] = delivery[key]
        rec_path = RECEIPTS / f"{safe_id}.delivery.json"
        rec_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        # Latest pointer per target — chase reads this first.
        tkey = _target_key(str(to_lane) if to_lane else None, str(pane) if pane else None)
        latest = {
            "schema": "gbotar0.delivery_target_latest/1.0",
            "target_key": tkey,
            "to_lane": to_lane,
            "pane": pane,
            "message_id": msg_id,
            "at": at,
            "delivery": delivery_status,
            "delivery_path": str(rec_path),
            "inject_sha": _inject_sha(receipt, rec_path),
            "lifecycle": receipt["lifecycle"],
        }
        (BY_TARGET / f"{tkey}.latest.json").write_text(
            json.dumps(latest, indent=2) + "\n", encoding="utf-8"
        )
        delivery = {**delivery, "delivery_path": str(rec_path), "message_id": msg_id}

    payload = {
        "schema": "gbotar0.last_send/1.0",
        "at": at,
        "ok": ok if delivery_status != "OBSERVED" else True,
        "delivery": delivery_status if delivery_status != "OBSERVED" else "OK",
        "queued": delivery_status == "DISK_QUEUED",
        "disk_queued": delivery_status == "DISK_QUEUED",
        "rc": rc,
        "message_id": delivery.get("message_id") or msg_id,
        "target": pane or to_lane,
        "to_lane": to_lane,
        "pane": pane,
        "mode": delivery.get("mode") or "agentastic",
        "lifecycle": delivery.get("lifecycle"),
        "stdout_tail": stdout[-800:],
        "stderr_tail": stderr[-400:],
        "delivery_path": delivery.get("delivery_path") or (str(rec_path) if rec_path else None),
        "json_path": delivery.get("json_path"),
        "tty_path": delivery.get("tty_path"),
        "note": delivery.get("note"),
        "argv": delivery.get("argv"),
        "dev_send_law": "dev send PANE text (positional; no --)",
        "source": delivery.get("source") or "router",
        "observed": delivery.get("observed"),
        "inject_sha": _inject_sha(delivery, rec_path),
        "title": delivery.get("title"),
        "spool": bool(delivery.get("spool", delivery.get("observed", True))),
        "cli_confirmed": bool(delivery.get("cli_confirmed", False)),
        "tty_typed": delivery.get("tty_typed") is True,
        "tail_observation": delivery.get("tail_observation"),
        "observation_status": delivery.get("observation_status"),
    }
    if env:
        payload["subject"] = env.get("SUBJECT")
    if delivery.get("promoted_from"):
        payload["promoted_from"] = delivery["promoted_from"]

    # A named fan owes a distinct ER watch. Never replay delivery if enrollment
    # fails, and never treat a transport receipt as terminal product evidence.
    if rec_path and str(msg_id).startswith("IR.") and to_lane and typed_confirmed(delivery):
        if rec_path.parent == HOME / "state/router/receipts":
            try:
                from lean.front_run import enroll_delivery
                payload["leanWatch"] = enroll_delivery({**delivery, "message_id": msg_id, "to_lane": to_lane}, rec_path)
            except (OSError, ValueError, TypeError) as exc:
                payload["leanWatch"] = {"ok": False, "reason": str(exc), "doNotResend": True}
        else:
            payload["leanWatch"] = {"ok": False, "reason": "WATCH_SCOPE_UNBOUND", "doNotResend": True}

    LAST_SEND.parent.mkdir(parents=True, exist_ok=True)
    LAST_SEND.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    payload["path"] = str(LAST_SEND)
    return payload


def delivery_receipt_path(tower: Path, message_id: str) -> Path:
    safe = str(message_id).replace("/", "_")
    return Path(tower) / "state/router/receipts" / f"{safe}.delivery.json"


def load_latest_for_target(tower: Path, lane: str) -> dict[str, Any] | None:
    """Load by_target/<key>.latest.json for a lane (M-C0 / C0 / pane prefix)."""
    by_target = Path(tower) / "state/router/receipts/by_target"
    if not by_target.is_dir():
        return None
    raw = str(lane or "").strip()
    keys: list[str] = []
    if raw:
        keys.append(raw)
        up = raw.upper()
        keys.append(up)
        if up.startswith("M-") and len(up) > 2:
            keys.append(up[2:])  # M-C0 → C0
        elif re.match(r"^[ACG]\d+$", up):
            keys.append(f"M-{up}")
    for k in keys:
        safe = re.sub(r"[^\w.-]+", "_", k)
        p = by_target / f"{safe}.latest.json"
        if not p.is_file():
            continue
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if isinstance(data, dict):
            # Normalize delivered_at for chase/guard consumers.
            if "delivered_at" not in data and data.get("at"):
                data = {**data, "delivered_at": data.get("at")}
            return data
    return None


def mark_delivery_unrecorded(
    *,
    to_lane: str,
    pane: str | None = None,
    wave_id: str | None = None,
    note: str | None = None,
) -> dict[str, Any]:
    """Explicit DELIVERY_UNRECORDED pointer — better than chase showing `—`."""
    at = _now_iso()
    msg_id = f"UNRECORDED.{_target_key(to_lane, pane)}.{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}"
    RECEIPTS.mkdir(parents=True, exist_ok=True)
    BY_TARGET.mkdir(parents=True, exist_ok=True)
    receipt = {
        "schema": "gbotar0.delivery_receipt/1.0",
        "message_id": msg_id,
        "to_lane": to_lane,
        "pane": pane,
        "at": at,
        "delivered_at": at,
        "lifecycle": "DELIVERY_UNRECORDED",
        "inject_sha": "UNRECORDED",
        "note": note
        or (
            f"Explicit UNRECORDED — fan-out predates route send recording"
            + (f" (wave={wave_id})" if wave_id else "")
        ),
        "source": "backfill_unrecorded",
    }
    rec_path = RECEIPTS / f"{msg_id.replace('/', '_')}.delivery.json"
    rec_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    tkey = _target_key(to_lane, pane)
    latest = {
        "schema": "gbotar0.delivery_target_latest/1.0",
        "target_key": tkey,
        "to_lane": to_lane,
        "pane": pane,
        "message_id": msg_id,
        "at": at,
        "delivered_at": at,
        "delivery": "DELIVERY_UNRECORDED",
        "delivery_path": str(rec_path),
        "inject_sha": "UNRECORDED",
        "lifecycle": "DELIVERY_UNRECORDED",
        "wave_id": wave_id,
    }
    (BY_TARGET / f"{tkey}.latest.json").write_text(
        json.dumps(latest, indent=2) + "\n", encoding="utf-8"
    )
    return latest


def promote_observed_activity(activity: dict[str, Any]) -> dict[str, Any] | None:
    """When pane/inject_log outruns LAST_SEND, promote into LAST_SEND + DeliveryReceipt.

    Relay packets are not injects — do not promote those as LAST_SEND.
    """
    if not activity.get("stale_router_last_send"):
        return None
    newest = activity.get("newest") if isinstance(activity.get("newest"), dict) else None
    if not newest:
        return None
    source = str(newest.get("source") or "")
    # Accept both naming eras used across measure planes.
    if source not in {
        "agentastic_pane",
        "pane_activity",
        "inject_log",
        "inject_log_activity",
    }:
        return None

    delivery = {
        "at": newest.get("at") or _now_iso(),
        "message_id": newest.get("message_id"),
        "to_lane": newest.get("to_lane")
        or newest.get("role")
        or newest.get("mini"),
        "pane": newest.get("pane"),
        "lifecycle": "OBSERVED",
        "note": (
            f"Promoted from {source} — pane/inbox mtime is not a CLI prompt. "
            "spool ≠ CLI · INJECTED ≠ DONE."
        ),
        "stdout": "",
        "stderr": "",
        "rc": 0,
        "source": source,
        "observed": True,
        "spool": True,
        "cli_confirmed": False,
        "title": newest.get("title"),
        "path": newest.get("path"),
        "mode": "agentastic",
        "promoted_from": source,
        "ok": True,
    }
    return record_delivery(delivery, force_delivery="OK", write_receipt=True)


__all__ = [
    "LAST_SEND",
    "RECEIPTS",
    "BY_TARGET",
    "record_delivery",
    "write_outbox_tty",
    "tty_body_from_send_argv",
    "OUTBOX",
    "promote_observed_activity",
    "delivery_receipt_path",
    "load_latest_for_target",
    "mark_delivery_unrecorded",
    "parse_card_identity",
    "rebind_split_deliveries",
    "ensure_rebound",
]
