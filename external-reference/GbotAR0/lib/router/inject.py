"""Pre-inject gate + Agentastic adapter. INJECTED ≠ DONE."""
from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME
from .argv import inject_script_argv
from .delivery import record_delivery
from .envelope import compile_envelope, render_tty
from .registry import load_registry
from .resolve import resolve_successor

OUTBOX = HOME / "state/router/outbox"
RECEIPTS = HOME / "state/router/receipts"
LAST_SEND = HOME / "state/router/LAST_SEND.json"


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def preflight(resolved: dict[str, Any]) -> dict[str, Any]:
    """Emit READY_TO_INJECT or a precise block reason. Blocks the button, not advice."""
    checks = {
        "recipient_current": False,
        "session_alive": False,
        "capability": False,
        "custody_conflict": False,  # True means conflict detected
        "predecessors": True,  # default pass unless caller marks blocked
        "owner_authority": True,
        "duplicate": False,
    }
    reasons: list[str] = []
    status = resolved.get("route_status")
    if status == "OWNER_REQUIRED":
        reasons.append("OWNER_REQUIRED")
    elif status == "ROUTE_STALE":
        reasons.append("ROUTE_STALE")
    elif status == "UNROUTED":
        reasons.append("UNROUTED")
    elif status == "RECIPIENT_OFFLINE":
        reasons.append("RECIPIENT_OFFLINE")
    elif status == "BLOCKED_PREDECESSOR":
        checks["predecessors"] = False
        reasons.append("BLOCKED_PREDECESSOR")
    elif status != "READY_TO_INJECT":
        reasons.append(resolved.get("block_reason") or status or "UNROUTED")

    sess = (resolved.get("preflight") or {}).get("session") or {}
    if sess.get("alive"):
        checks["session_alive"] = True
        checks["recipient_current"] = True
    elif status == "READY_TO_INJECT":
        checks["session_alive"] = True
        checks["recipient_current"] = True

    if (resolved.get("preflight") or {}).get("capability") or resolved.get("lane"):
        checks["capability"] = True

    # duplicate: same SUCCESSOR_ID already INJECTED without terminal
    succ_id = (resolved.get("successor") or {}).get("id")
    if succ_id and RECEIPTS.exists():
        for p in RECEIPTS.glob("*.json"):
            try:
                rec = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            if rec.get("successor_id") == succ_id and rec.get("lifecycle") in {
                "INJECTED", "RECEIVED", "ACCEPTED", "EXECUTING"
            }:
                checks["duplicate"] = True
                reasons.append("DUPLICATE")
                break

    ready = (
        status == "READY_TO_INJECT"
        and checks["session_alive"]
        and checks["recipient_current"]
        and checks["capability"]
        and checks["predecessors"]
        and not checks["custody_conflict"]
        and not checks["duplicate"]
        and not reasons
    )
    return {
        "ready": ready,
        "route_status": "READY_TO_INJECT" if ready else (reasons[0] if reasons else status),
        "block_reasons": reasons,
        "checks": checks,
    }


def render_route_card(resolved: dict[str, Any], pf: dict[str, Any] | None = None) -> str:
    succ = resolved.get("successor") or {}
    lane = resolved.get("lane") or {}
    pf = pf or preflight(resolved)
    lines = [
        f"{succ.get('predicate_id') or succ.get('id') or '—'} · {succ.get('action') or '—'}",
        f"state: {succ.get('state') or '—'} · route: {pf.get('route_status')}",
        f"Owner: {lane.get('lane_id') or '—'} · Host: {resolved.get('host')} · Agent: {lane.get('agent') or '—'}",
        f"Pane: {lane.get('agentastic_pane') or '—'} · Session: {lane.get('terminal_session_id') or '—'}",
        f"Effect: {succ.get('effect_class')} · Message: {succ.get('message_class')}",
    ]
    if resolved.get("join"):
        lines.append(f"Join: {resolved['join']}")
    if pf.get("ready"):
        lines.append("Authority: READY_TO_INJECT · Collision: NONE")
        lines.append("[Inspect] [Build Instruction] [Inject] [Copy] [Hold]")
    else:
        reasons = ", ".join(pf.get("block_reasons") or [pf.get("route_status") or "BLOCKED"])
        lines.append(f"Inject DISABLED — {reasons}")
    return "\n".join(lines)



def _write_last_send(
    delivery: dict[str, Any],
    *,
    env: dict[str, Any] | None = None,
    force_delivery: str | None = None,
) -> dict[str, Any]:
    """Delegate to router.delivery.record_delivery — LAST_SEND + per-target receipt."""
    write_receipt = force_delivery not in ("PACKAGED", "BLOCKED")
    # Map legacy keys
    payload = {
        **delivery,
        "to_lane": delivery.get("to_lane") or delivery.get("to_lane"),
        "pane": delivery.get("pane") or delivery.get("pane"),
        "message_id": delivery.get("message_id") or delivery.get("message_id"),
        "lifecycle": delivery.get("lifecycle") or delivery.get("lifecycle"),
    }
    return record_delivery(
        payload,
        env=env,
        force_delivery=force_delivery,
        write_receipt=write_receipt,
    )


def inject_successor(
    successor: dict[str, Any],
    *,
    commit: bool = False,
    body: str | None = None,
    subject: str | None = None,
    update_registry: bool = True,
) -> dict[str, Any]:
    """
    Resolve → verify → compile → (optional) inject via Agentastic script.
    commit=False → dry-run: write READY_TO_INJECT package only.
    Agentastic send success = INJECTED only. Terminal pass comes from receipt + re-measure.
    """
    OUTBOX.mkdir(parents=True, exist_ok=True)
    RECEIPTS.mkdir(parents=True, exist_ok=True)

    resolved = resolve_successor(successor, verify=True, update_registry=update_registry)
    pf = preflight(resolved)
    result: dict[str, Any] = {
        "schema": "gbotar0.injection/1.0",
        "resolved": resolved,
        "preflight": pf,
        "envelope": None,
        "tty_path": None,
        "json_path": None,
        "delivery": None,
        "lifecycle": "IDENTIFIED",
        "commit": commit,
    }
    if not pf.get("ready"):
        result["lifecycle"] = "BLOCKED"
        result["block_reason"] = pf.get("route_status")
        _write_last_send(
            {
                "at": _now_iso(),
                "to_lane": (resolved.get("lane") or {}).get("id")
                or (resolved.get("lane") or {}).get("lane_id"),
                "pane": (resolved.get("lane") or {}).get("agentastic_pane"),
                "lifecycle": "BLOCKED",
                "note": str(result["block_reason"]),
                "stdout": "",
                "stderr": str(result["block_reason"]),
            },
            force_delivery="BLOCKED",
        )
        result["last_send_path"] = str(LAST_SEND)
        try:
            from .join import emit_from_inject

            result["correspondence_join"] = emit_from_inject(result=result, commit=False)
        except Exception as exc:  # pragma: no cover — join must not block inject
            result["correspondence_join_error"] = str(exc)
        return result

    env = compile_envelope(resolved, body=body, subject=subject)
    resolved["envelope"] = env
    result["envelope"] = env
    result["lifecycle"] = "READY_TO_INJECT"

    msg_id = env["MESSAGE_ID"]
    json_path = OUTBOX / f"{msg_id}.json"
    tty_path = OUTBOX / f"{msg_id}.tty.txt"
    payload = {
        "resolved": resolved,
        "preflight": pf,
        "envelope": env,
        "card": render_route_card(resolved, pf),
    }
    json_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    tty_path.write_text(render_tty(env), encoding="utf-8")
    result["json_path"] = str(json_path)
    result["tty_path"] = str(tty_path)

    if not commit:
        result["note"] = "dry-run: package written; INJECTED only with --commit"
        _write_last_send(
            {
                "at": _now_iso(),
                "message_id": msg_id,
                "to_lane": env.get("TO_LANE"),
                "pane": (resolved.get("lane") or {}).get("agentastic_pane"),
                "lifecycle": "READY_TO_INJECT",
                "json_path": str(json_path),
                "tty_path": str(tty_path),
                "note": result["note"],
                "stdout": "",
                "stderr": "",
            },
            env=env,
            force_delivery="PACKAGED",
        )
        result["last_send_path"] = str(LAST_SEND)
        try:
            from .join import emit_from_inject

            result["correspondence_join"] = emit_from_inject(result=result, commit=False)
        except Exception as exc:  # pragma: no cover
            result["correspondence_join_error"] = str(exc)
        return result

    reg = load_registry()
    script = Path(reg.get("inject_script") or "")
    role = env["TO_LANE"]
    if not script.is_file():
        result["lifecycle"] = "BLOCKED"
        result["block_reason"] = "inject script ABSENT"
        _write_last_send(
            {
                "at": _now_iso(),
                "message_id": msg_id,
                "to_lane": role,
                "pane": (resolved.get("lane") or {}).get("agentastic_pane"),
                "lifecycle": "BLOCKED",
                "json_path": str(json_path),
                "tty_path": str(tty_path),
                "note": "inject script ABSENT",
                "stdout": "",
                "stderr": "inject script ABSENT",
                "rc": None,
            },
            env=env,
            force_delivery="BLOCKED",
        )
        result["last_send_path"] = str(LAST_SEND)
        try:
            from .join import emit_from_inject

            result["correspondence_join"] = emit_from_inject(result=result, commit=True)
        except Exception as exc:  # pragma: no cover
            result["correspondence_join_error"] = str(exc)
        return result

    argv = inject_script_argv(script, role, tty_path)
    proc = subprocess.run(
        argv,
        capture_output=True,
        text=True,
        check=False,
    )
    delivery = {
        "schema": "gbotar0.delivery_receipt/1.0",
        "message_id": msg_id,
        "successor_id": successor.get("id"),
        "to_lane": role,
        "pane": (resolved.get("lane") or {}).get("agentastic_pane"),
        "rc": proc.returncode,
        "stdout": (proc.stdout or "")[-2000:],
        "stderr": (proc.stderr or "")[-2000:],
        "at": _now_iso(),
        "lifecycle": "INJECTED" if proc.returncode == 0 else "TERMINAL_FAIL",
        "note": "INJECTED ≠ DONE · spool ≠ CLI — inbox write is not a prompt",
        "spool": True,
        "cli_confirmed": False,
        "argv": argv,
        "dev_send_law": "script → `dev send $tid $MSG` positional; user flags never forwarded",
    }
    rec_path = RECEIPTS / f"{msg_id}.delivery.json"
    rec_path.write_text(json.dumps(delivery, indent=2) + "\n", encoding="utf-8")
    delivery_for_surface = {**delivery, "delivery_path": str(rec_path)}
    _write_last_send(delivery_for_surface, env=env)
    result["last_send_path"] = str(LAST_SEND)
    result["delivery"] = delivery
    result["delivery_path"] = str(rec_path)
    result["lifecycle"] = delivery["lifecycle"]
    env["LIFECYCLE"] = delivery["lifecycle"]
    json_path.write_text(json.dumps({**payload, "delivery": delivery}, indent=2) + "\n", encoding="utf-8")
    try:
        from .join import emit_from_inject

        result["correspondence_join"] = emit_from_inject(result=result, commit=True)
    except Exception as exc:  # pragma: no cover
        result["correspondence_join_error"] = str(exc)
    if delivery.get("lifecycle") == "INJECTED" and role and msg_id:
        try:
            from .incoming import fan_ir_pointer

            result["incoming_pointer"] = fan_ir_pointer(
                lane=str(role),
                message_id=str(msg_id),
                tty_path=str(tty_path),
            )
        except Exception as exc:  # pragma: no cover
            result["incoming_pointer_error"] = str(exc)
    return result
