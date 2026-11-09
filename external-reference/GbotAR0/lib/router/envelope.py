"""Layer A+B+C — typed Instruction Envelope compiler. Identity is mandatory."""
from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME
from .registry import load_registry, normalize_lane

TOWER_FROM = {
    "FROM": "GbotAR0",
    "FROM_LANE": "TOWER",
    "FROM_HOST": "TOWER",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sha256_file(path: Path) -> str | None:
    if not path.is_file():
        return None
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def compile_envelope(
    resolved: dict[str, Any],
    *,
    subject: str | None = None,
    purpose: str | None = None,
    current_state: str | None = None,
    objective: str | None = None,
    body: str | None = None,
    predicates: list[dict] | None = None,
    dependencies: list[dict] | None = None,
    authorized: list[str] | None = None,
    prohibited: list[str] | None = None,
    done_when: list[str] | None = None,
    return_to: str = "GbotAR0 measure + receipt",
    from_identity: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Compose A+B+C. Missing FROM/TO is a hard fail (anonymous injects are dangerous)."""
    succ = resolved.get("successor") or {}
    lane = resolved.get("lane") or {}
    if not lane:
        raise ValueError("cannot compile envelope without resolved lane")

    sender = dict(TOWER_FROM)
    if from_identity:
        sender.update(from_identity)
    for k in ("FROM", "FROM_LANE", "FROM_HOST"):
        if not sender.get(k):
            raise ValueError(f"identity mandatory: missing {k}")

    to_lane = normalize_lane(lane.get("lane_id")) or ""
    to_host = lane.get("host") or resolved.get("host") or "MINI"
    to_name = f"{lane.get('mini_alias') or to_lane} ({lane.get('agent')})"
    if not to_lane or not to_host:
        raise ValueError("identity mandatory: missing TO_LANE / TO_HOST")

    pkg = succ.get("package_ref")
    pkg_sha = succ.get("package_sha256")
    if pkg and not pkg_sha:
        p = Path(pkg)
        if not p.is_absolute():
            wt = Path((load_registry().get("worktree") or ""))
            p = wt / pkg if wt.exists() else HOME / pkg
        pkg_sha = _sha256_file(p)

    msg_id = f"IR.{to_lane}.{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}.{uuid.uuid4().hex[:8]}"
    pred_id = succ.get("predicate_id") or succ.get("id") or "UNNAMED"

    env: dict[str, Any] = {
        "MESSAGE_ID": msg_id,
        "FROM": sender["FROM"],
        "FROM_LANE": sender["FROM_LANE"],
        "FROM_HOST": sender["FROM_HOST"],
        "TO": to_name,
        "TO_LANE": to_lane,
        "TO_HOST": to_host,
        "MESSAGE_CLASS": succ.get("message_class") or "WORK_ORDER",
        "EFFECT_CLASS": succ.get("effect_class") or "WRITE_FORWARD",
        "SUBJECT": subject or f"{pred_id} · {succ.get('action')}",
        "PURPOSE": purpose or succ.get("action") or "EXECUTE_SUCCESSOR",
        "CURRENT_STATE": current_state or succ.get("state") or "BLOCKED",
        "OBJECTIVE": objective or succ.get("action") or "close named predicate",
        "PREDICATES": predicates or [{"id": pred_id, "state": succ.get("state")}],
        "DEPENDENCIES": dependencies or [],
        "AUTHORIZED_ACTIONS": authorized
        or [
            succ.get("action") or "VERIFY_AND_CLOSE_GATE",
            "WRITE_RECEIPT",
            "RETURN_STATUS",
        ],
        "PROHIBITED_ACTIONS": prohibited
        or [
            "STAMP_LIVE",
            "REMINT_S12A",
            "START_PATH1",
            "LIFT_HOLD",
            "INVENT_OWNER_HOP",
        ],
        "DONE_WHEN": done_when
        or [
            f"predicate {pred_id} re-measures PASS or precise BLOCKER named",
            "DeliveryReceipt + ExecutionReceipt on disk",
        ],
        "RETURN": return_to,
        "REFERENCE": {"path": pkg, "sha256": pkg_sha} if pkg else None,
        "ROUTE": {
            "host": to_host,
            "lane_id": to_lane,
            "agent": lane.get("agent"),
            "agentastic_pane": lane.get("agentastic_pane"),
            "terminal_session_id": lane.get("terminal_session_id"),
            "inbox": lane.get("inbox"),
            "injection_route": lane.get("injection_route"),
            "join": resolved.get("join"),
        },
        "SUCCESSOR_ID": succ.get("id"),
        "LIFECYCLE": "READY_TO_INJECT",
        "BODY": body,
        "compiled_at": _now_iso(),
        "sop": [
            "1. Sender identifies self (lane + host + role).",
            "2. Recipient identified (lane + host + role).",
            "3. Purpose class.",
            "4. Goal / DONE_WHEN.",
            "5. Predicates, successors, needs, accomplished objectives.",
            "6. Compact body + package ref (referential by default).",
        ],
    }
    return env


def render_tty(envelope: dict[str, Any]) -> str:
    """Compact TTY body for `dev send` / inject script — identity first."""
    lines = [
        f"# INSTRUCTION {envelope.get('MESSAGE_ID')}",
        f"FROM: {envelope.get('FROM')} / {envelope.get('FROM_LANE')} / {envelope.get('FROM_HOST')}",
        f"TO: {envelope.get('TO')} / {envelope.get('TO_LANE')} / {envelope.get('TO_HOST')}",
        f"MESSAGE_CLASS: {envelope.get('MESSAGE_CLASS')} · EFFECT: {envelope.get('EFFECT_CLASS')}",
        f"SUBJECT: {envelope.get('SUBJECT')}",
        f"PURPOSE: {envelope.get('PURPOSE')}",
        f"CURRENT_STATE: {envelope.get('CURRENT_STATE')}",
        f"OBJECTIVE: {envelope.get('OBJECTIVE')}",
        "",
        "## DONE_WHEN",
    ]
    for d in envelope.get("DONE_WHEN") or []:
        lines.append(f"- {d}")
    lines += ["", "## AUTHORIZED"]
    for a in envelope.get("AUTHORIZED_ACTIONS") or []:
        lines.append(f"- {a}")
    lines += ["", "## PROHIBITED"]
    for p in envelope.get("PROHIBITED_ACTIONS") or []:
        lines.append(f"- {p}")
    ref = envelope.get("REFERENCE") or {}
    if ref.get("path"):
        lines += ["", f"REFERENCE: {ref.get('path')}@sha256={ref.get('sha256') or 'ABSENT'}"]
    route = envelope.get("ROUTE") or {}
    if route:
        lines += [
            "",
            f"ROUTE: pane={route.get('agentastic_pane')} session={route.get('terminal_session_id')} inbox={route.get('inbox')}",
        ]
    if envelope.get("BODY"):
        lines += ["", "## BODY", str(envelope["BODY"])]
    lines += ["", f"RETURN: {envelope.get('RETURN')}", ""]
    return "\n".join(lines)
