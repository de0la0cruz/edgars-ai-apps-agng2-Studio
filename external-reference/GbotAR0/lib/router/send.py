"""Router-aware raw send — wraps `dev send` so LAST_SEND + DeliveryReceipt always refresh."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import HOME
from .delivery import record_delivery, write_outbox_tty
from .registry import load_registry, load_route_live

from .panes import ALIASES as VOCAL_ALIASES
from .panes import lane_for_pane, resolve_vocal

ROLE_ALIASES = {
    **VOCAL_ALIASES,
    "A0": "A0",
    "C0": "C0",
    "G0": "G0",
    "M-A0": "A0",
    "M-C0": "C0",
    "M-G0": "G0",
    "MA0": "A0",
    "MC0": "C0",
    "MG0": "G0",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _route_live_path() -> Path | None:
    reg = load_registry()
    script = Path(str(reg.get("inject_script") or ""))
    if script.is_file():
        # .../.agentastic/routing/inject-....sh → .../.agentastic/.state/route-live-LATEST.json
        cand = script.parent.parent / ".state" / "route-live-LATEST.json"
        if cand.is_file():
            return cand
    bind = HOME / "config/worktree.bind.json"
    if bind.is_file():
        try:
            wt = Path(json.loads(bind.read_text(encoding="utf-8"))["worktree"])
        except Exception:
            wt = None
        if wt:
            for rel in (
                ".agentastic/.state/route-live-LATEST.json",
                ".agentastic/.state/route-live-LATEST.json",
            ):
                p = wt / rel
                if p.is_file():
                    return p
    return None


def _send_pane(value: Any) -> str | None:
    """Terminal UUID, or a legacy pane name. A workspace URI is not a pane."""
    from .mini_green import as_terminal_pane

    term = as_terminal_pane(value)
    if term:
        return term
    text = str(value or "").strip()
    if not text or "agentastic://" in text.lower():
        return None
    return text


def resolve_pane(target: str) -> dict[str, Any]:
    """Resolve role/mini/pane-id → {role, pane, mini}."""
    t = target.strip()
    vocal = resolve_vocal(t, probe=True)
    if vocal.get("ok") and vocal.get("pane"):
        return {
            "role": vocal.get("lane"),
            "mini": vocal.get("mini"),
            "pane": vocal.get("pane"),
            "route_live": vocal.get("source"),
        }
    if vocal.get("lane"):
        # Do not bypass a failed live check by rereading the same stale cache.
        return {"role": vocal.get("lane"), "mini": vocal.get("mini"), "pane": None,
                "block_reason": vocal.get("block_reason"), "route_live": vocal.get("source")}
    role = ROLE_ALIASES.get(t.upper()) or ROLE_ALIASES.get(t)
    live_path = _route_live_path()
    live: dict[str, Any] = {}
    if live_path and live_path.is_file():
        try:
            live = json.loads(live_path.read_text(encoding="utf-8"))
        except Exception:
            live = {}
    roles = live.get("roles") if isinstance(live.get("roles"), dict) else {}
    if role and role in roles:
        r = roles[role] if isinstance(roles[role], dict) else {}
        return {
            "role": role,
            "mini": r.get("mini") or f"M-{role}",
            "pane": _send_pane(r.get("terminal_id") or r.get("pane")),
            "route_live": str(live_path) if live_path else None,
        }
    # Bare pane / terminal id — recover the vocal lane. Never default to X here.
    # A workspace URI matching this shape is not a pane.
    if len(t) >= 8 and "-" in t:
        pane = _send_pane(t)
        found = lane_for_pane(pane or t, live=live if live else None)
        return {
            "role": found,
            "mini": f"M-{found}" if found else None,
            "pane": pane,
            "route_live": str(live_path) if live_path else None,
        }
    # Try registry lane
    reg = load_registry()
    lanes = reg.get("lanes") if isinstance(reg.get("lanes"), dict) else {}
    key = (role or t).upper()
    if key in lanes:
        lane = lanes[key]
        return {
            "role": key,
            "mini": lane.get("mini_alias"),
            "pane": _send_pane(lane.get("agentastic_pane")),
            "route_live": str(live_path) if live_path else None,
        }
    return {"role": role, "mini": None, "pane": _send_pane(t), "route_live": str(live_path) if live_path else None}


def _dev_bin() -> str | None:
    """Prefer ~/.local/bin/dev. Cursor shims write a spool the live CLI never sees."""
    local = Path.home() / ".local/bin/dev"
    if local.is_file() and os.access(local, os.X_OK):
        return str(local)
    return shutil.which("dev")


def _send_argv(pane: str, text: str) -> list[str]:
    """`dev [--instance ID] send PANE TEXT`. Instance is on `dev`, not on `send`."""
    dev = _dev_bin()
    if not dev:
        return []
    live = load_route_live() or {}
    inst = str(live.get("instance") or "").strip()
    if inst:
        return [dev, "--instance", inst, "send", str(pane), text]
    return [dev, "send", str(pane), text]


def send_raw(
    target: str,
    text: str,
    *,
    record: bool = True,
    message_id: str | None = None,
    to_lane: str | None = None,
    ir_capsule: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Positional `dev send PANE TEXT`. Refreshes LAST_SEND + DeliveryReceipt on success/fail.

    Card identity must survive the land. Do not mint IR.X.*.raw when the lane is known.
    """
    from .send_health import preflight
    resolved = preflight(target, _dev_bin(), primary_required=True) if ir_capsule is not None else preflight(target, _dev_bin())
    pane = resolved.get("pane")
    if not pane:
        return {
            "ok": False,
            "error": resolved.get("code", "E3_INSTANCE_REBOUND"),
            "resolved": resolved,
        }
    if to_lane and ROLE_ALIASES.get(to_lane.upper(), to_lane.upper()) != resolved.get("role"):
        return {"ok": False, "error": "LANE_SUBJECT_MISMATCH", "resolved": resolved}
    argv = [resolved["dev"], "--instance", resolved["instance"], "send", str(pane), text]
    if not argv:
        return {"ok": False, "error": "`dev` not on PATH", "resolved": resolved}

    capsule_claim = None
    if ir_capsule is not None:
        from ir_capsule.transport import guard, claim
        try:
            guard(ir_capsule, text, resolved.get("role"), message_id, home=HOME)
            from ir_capsule import core
            core.write_once(core.local_path(HOME, ir_capsule["ttyPath"]), text.encode("utf-8"))
            capsule_claim = claim(ir_capsule, message_id, home=HOME)
        except (OSError, ValueError, TypeError, KeyError) as exc:
            return {"ok": False, "error": str(exc), "automaticRetry": False, "resolved": resolved}
    proc = subprocess.run(argv, capture_output=True, text=True, check=False)
    at = _now_iso()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    role = (to_lane or resolved.get("role") or lane_for_pane(str(pane)) or "").strip().upper() or None
    if role == "X":
        role = None
    msg_id = (message_id or "").strip() or (f"IR.{role}.{stamp}.raw" if role else f"IR.X.{stamp}.raw")
    inbox_ok = proc.returncode == 0
    delivery = {
        "message_id": msg_id,
        "to_lane": role or "X",
        "pane": pane,
        "rc": proc.returncode,
        "stdout": (proc.stdout or "")[-2000:],
        "stderr": (proc.stderr or "")[-2000:],
        "at": at,
        "lifecycle": "SPOOL_ONLY" if inbox_ok else "TERMINAL_FAIL",
        "note": (
            "sent-to-inbox ≠ on-TTY — run tty-inject"
            if inbox_ok
            else "inbox write failed"
        ),
        "spool": True,
        "cli_confirmed": False,
        "sent_to_lane": False,
        "argv": argv,
        "dev_send_law": "dev send PANE text (positional; no --)",
        "source": "gbotar0.route.send",
        "mode": "agentastic",
        "title": text.strip().splitlines()[0][:160] if text.strip() else None,
    }
    try:
        tty_path = Path(ir_capsule["ttyPath"]) if ir_capsule is not None else write_outbox_tty(msg_id, text)
        delivery["tty_path"] = str(tty_path)
    except ValueError:
        delivery["tty_path"] = None
    out: dict[str, Any] = {
        "ok": proc.returncode == 0,
        "argv": argv,
        "resolved": resolved,
        "rc": proc.returncode,
        "message_id": msg_id,
        "to_lane": role or "X",
        "spool": True,
        "cli_confirmed": False,
        "sent_to_lane": False,
        "lifecycle": delivery["lifecycle"],
        "sentence": (
            "sent-to-inbox ≠ on-TTY — run tty-inject"
            if inbox_ok
            else "inbox write failed"
        ),
        "next_verb": "tty-inject" if inbox_ok else "STOP",
    }
    if ir_capsule is not None:
        delivery["irCapsule"] = ir_capsule
        delivery["irSendClaim"] = capsule_claim
        out["irCapsule"] = ir_capsule
        out["irSendClaim"] = capsule_claim
    if record:
        payload = record_delivery(delivery)
        out["last_send"] = payload
        out["delivery_path"] = payload.get("delivery_path")
    return out


__all__ = ["send_raw", "resolve_pane", "ROLE_ALIASES"]
