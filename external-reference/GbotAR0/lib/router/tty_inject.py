"""TTY-type hop: existing outbox → agent.send(also_inbox=false) → tail confirm.

Owner-gated IR act. Same message_id. Do not mint a new card.
`dev send` is inbox-only on this instance. This hop types the already-coded TTY.
INJECTED ≠ DONE. typed ≠ moving. typed ≠ unsent. typed ≠ ExecutionReceipt.

Never imports unpark / do_unpark / kernel.inject / send_raw.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import socket
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from . import HOME
from .delivery import BY_TARGET, OUTBOX, record_delivery, tty_body_from_send_argv, write_outbox_tty
from .panes import resolve_vocal
from .proof import load_delivery
from .registry import load_route_live

LAW = "typed ≠ done · same card · also_inbox=false · tail confirms or stay spool"
_FORBIDDEN_IMPORTS = frozenset({"unpark", "do_unpark", "send_raw", "lane_send"})
_INSTR_RE = re.compile(r"(?m)^INSTRUCTION\s+\S+")
REGISTRY_DIR = Path.home() / "Library/Application Support/Agentastic.dev/instances"
SOCKET_DIR = Path.home() / ".agentastic/sockets"
RpcFn = Callable[[str, dict[str, Any]], dict[str, Any]]


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


_SHA_RE = re.compile(r"\b[0-9a-f]{64}\b")


def needles_for(message_id: str | None, tty: str) -> list[str]:
    out: list[str] = []
    mid = (message_id or "").strip()
    if mid:
        out.append(mid)
    m = _INSTR_RE.search(tty or "")
    if m:
        line = m.group(0).strip()
        if line not in out:
            out.append(line)
    first = next((ln.strip() for ln in (tty or "").splitlines() if ln.strip()), "")
    if first and first not in out:
        out.append(first[:160])
    sha = _SHA_RE.search(tty or "")
    if sha and sha.group(0) not in out:
        out.append(sha.group(0))
    return out


def tail_hits(tail: str, needles: list[str]) -> list[str]:
    blob = tail or ""
    return [n for n in needles if n and n in blob]


def tail_confirms(
    tail: str,
    needles: list[str],
    *,
    message_id: str | None = None,
    typed_body: str | None = None,
) -> bool:
    """Confirm the typed bytes. Mid is required only when it was in those bytes."""
    blob = tail or ""
    mid = (message_id or "").strip()
    body = typed_body if typed_body is not None else ""
    if mid and mid in body:
        return mid in blob
    payload = [n for n in needles if n and n != mid]
    hits = tail_hits(blob, payload)
    if mid and mid in blob:
        return True
    sha_hits = [n for n in hits if _SHA_RE.fullmatch(n)]
    if sha_hits:
        return True
    return len(hits) >= 2 if len(payload) >= 2 else bool(hits)


def resolve_socket(*, instance: str | None = None, strict_instance: bool = False) -> Path | None:
    """Prefer live socket. Empty AGENTASTIC_SOCKET_PATH must not become Path('.')."""
    inst = (instance or "").strip()
    if not inst:
        live = load_route_live() or {}
        inst = str(live.get("instance") or live.get("pid") or "").strip()
    raw_env = str(os.environ.get("AGENTASTIC_SOCKET_PATH") or "").strip()
    sock_env = Path(raw_env) if raw_env else None

    def _ok(path: Path | None) -> Path | None:
        if path is None:
            return None
        try:
            if path.exists() and path.is_socket():
                return path
        except OSError:
            return None
        return None

    if inst:
        hit = _ok(SOCKET_DIR / f"agentastic-{inst}.sock")
        if hit:
            return hit
        meta = REGISTRY_DIR / f"{inst}.json"
        if meta.is_file():
            try:
                data = json.loads(meta.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                data = {}
            hit = _ok(Path(str(data.get("socket") or "")))
            if hit:
                return hit
    if strict_instance:
        return None
    # primary.json pid — current Agentastic process (stale route-live instance is common)
    primary = REGISTRY_DIR / "primary.json"
    if primary.is_file():
        try:
            data = json.loads(primary.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            data = {}
        pid = str(data.get("pid") or "").strip()
        if pid:
            hit = _ok(SOCKET_DIR / f"agentastic-{pid}.sock")
            if hit:
                return hit
            meta = REGISTRY_DIR / f"{pid}.json"
            if meta.is_file():
                try:
                    meta_data = json.loads(meta.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    meta_data = {}
                hit = _ok(Path(str(meta_data.get("socket") or "")))
                if hit:
                    return hit
    return _ok(sock_env)


def rpc(sock: str | Path, method: str, params: dict[str, Any] | None = None, *, timeout: float = 8.0) -> dict[str, Any]:
    """JSON-RPC over the Agentastic instance socket. Matches `dev` framing (no jsonrpc key)."""
    payload = json.dumps({"id": str(uuid.uuid4()), "method": method, "params": params or {}})
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        s.connect(str(sock))
        s.sendall((payload + "\n").encode())
        buf = b""
        while True:
            chunk = s.recv(65536)
            if not chunk:
                break
            buf += chunk
            if b"\n" in buf:
                break
    except (TimeoutError, socket.timeout, OSError) as exc:
        return {"ok": False, "error": {"message": f"rpc timeout/io: {exc}"}}
    finally:
        s.close()
    if not buf.strip():
        return {"ok": False, "error": {"message": "empty rpc reply"}}
    try:
        data = json.loads(buf.decode(errors="replace"))
    except json.JSONDecodeError as exc:
        return {"ok": False, "error": {"message": f"bad rpc json: {exc}"}, "raw": buf[:400].decode(errors="replace")}
    return data if isinstance(data, dict) else {"ok": False, "error": {"message": "rpc not an object"}}


def _tail_text(result: dict[str, Any]) -> str:
    body = result.get("result") if isinstance(result.get("result"), dict) else result
    lines = (body or {}).get("lines") if isinstance(body, dict) else None
    if isinstance(lines, list):
        return "\n".join(str(x) for x in lines)
    return str((body or {}).get("text") or "")


def _rpc_ok(reply: dict[str, Any]) -> bool:
    """A successful RPC envelope must not hide an application-level failure."""
    body = reply.get("result")
    return (
        reply.get("ok") is True and not reply.get("error")
        and not (isinstance(body, dict) and
                 (body.get("ok") is False or body.get("error")))
    )


def _latest(lane: str) -> dict[str, Any]:
    """LOOK the standing land. Do not import lane_send."""
    for key in (lane, f"M-{lane}", (lane or "").upper()):
        if not key:
            continue
        p = BY_TARGET / f"{key}.latest.json"
        if not p.is_file():
            continue
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(data, dict):
            continue
        mid = data.get("message_id")
        full = load_delivery(str(mid) if mid else None) or {}
        return {**data, **full, "message_id": mid or full.get("message_id")}
    return {}


def _load_tty(message_id: str, delivery: dict[str, Any], *, strict_named: bool = False) -> tuple[str, Path | None]:
    if strict_named:
        from ir_capsule import core
        # Preserve the older router ID grammar; compiler IDs are stricter.
        if not re.fullmatch(r"IR\.[A-Za-z0-9_.-]+", message_id):
            return "", None
        try:
            path = core.safe_path(HOME, f"state/router/outbox/{message_id}.tty.txt")
            return core.read_file(path, 12288).decode("utf-8"), path
        except (OSError, ValueError, UnicodeError):
            return "", None
    raw = delivery.get("tty_path")
    paths: list[Path] = []
    if raw:
        paths.append(Path(str(raw)))
    if message_id:
        paths.append(OUTBOX / f"{message_id}.tty.txt")
        paths.append(HOME / "state/router/outbox" / f"{message_id}.tty.txt")
    seen: set[str] = set()
    for p in paths:
        key = str(p)
        if key in seen:
            continue
        seen.add(key)
        if p.is_file():
            return p.read_text(encoding="utf-8"), p
    recovered = tty_body_from_send_argv(delivery)
    if recovered and message_id:
        try:
            path = write_outbox_tty(message_id, recovered)
        except ValueError:
            return "", None
        return recovered, path
    return "", None


def list_spool_lanes(lanes: list[str] | None = None) -> list[str]:
    """Vocal lanes whose latest land is an inbox write, not a typed TTY."""
    from .instructions import VOCAL
    from .panes import normalize_vocal
    from .proof import delivery_typed, is_spool_delivery, load_delivery

    want: list[str] = []
    raw = lanes if lanes is not None else list(VOCAL)
    for item in raw:
        lid = normalize_vocal(item) or str(item or "").strip().upper()
        if not lid or lid in want:
            continue
        want.append(lid)
    out: list[str] = []
    for lid in want:
        rec = _latest(lid)
        mid = rec.get("message_id")
        if not mid:
            continue
        full = load_delivery(str(mid)) or rec
        if delivery_typed(full, mid) or full.get("lifecycle") == "EFFECT_UNKNOWN":
            continue
        if is_spool_delivery(full) or full.get("spool") or rec.get("spool"):
            out.append(lid)
    return out


def fire_spool(
    lanes: list[str] | None = None,
    *,
    commit: bool = True,
    message_id: str | None = None,
    inject: Callable[..., dict[str, Any]] | None = None,
    rpc_fn: RpcFn | None = None,
    sleep: Callable[[float], None] | None = None,
    socket_path: Path | str | None = None,
) -> dict[str, Any]:
    """Type the existing outbox TTY on every current spool lane. Same card.

    Spool delivers. This hop moves the agent. typed ≠ ExecutionReceipt.
    Do not mint a card. Do not tight-resend a failed confirm in the same beat.
    Named message_id types that card only — not standing spool.
    """
    from .panes import normalize_vocal
    from .proof import load_delivery

    mid = (message_id or "").strip()
    typer = inject or tty_inject
    results: list[dict[str, Any]] = []
    if mid:
        delivery = load_delivery(mid) or {}
        lid = str(delivery.get("to_lane") or delivery.get("lane") or (lanes or [""])[0] or "").strip()
        if lid:
            rec = typer(
                lid,
                commit=commit,
                message_id=mid,
                rpc_fn=rpc_fn,
                sleep=sleep,
                socket_path=socket_path,
            )
            results.append(rec)
        want = [lid] if lid else []
    else:
        want = list_spool_lanes(lanes)
        for lid in want:
            rec = typer(
                lid,
                commit=commit,
                rpc_fn=rpc_fn,
                sleep=sleep,
                socket_path=socket_path,
            )
            results.append(rec)
    typed = [str(r.get("lane") or "") for r in results if r.get("cli_confirmed")]
    still = [
        str(r.get("lane") or "")
        for r in results
        if r.get("spool") and not r.get("cli_confirmed")
    ]
    blocked = [str(r.get("lane") or "") for r in results if r.get("lifecycle") == "BLOCKED"]
    asked = [normalize_vocal(x) or str(x).strip().upper() for x in (lanes or [])]
    skipped = [x for x in asked if x and x not in want]
    return {
        "schema": "gbotar0.fire_spool/1.0",
        "ok": not blocked and not still,
        "commit": commit,
        "n": len(results),
        "typed": [x for x in typed if x],
        "still_spool": [x for x in still if x],
        "blocked": [x for x in blocked if x],
        "skipped": skipped,
        "empty": not want,
        "lanes": results,
        "note": LAW,
        "law": "spool delivers · tty-inject types · ExecutionReceipt proves",
    }


def source_refuses_unpark() -> bool:
    """True when this file does not import unpark / send_raw / kernel.inject."""
    lines = [
        ln.strip()
        for ln in Path(__file__).read_text(encoding="utf-8").splitlines()
        if ln.strip().startswith(("import ", "from "))
    ]
    blob = "\n".join(lines)
    for name in _FORBIDDEN_IMPORTS:
        if f"import {name}" in blob or f"from .{name}" in blob or f"from router.{name}" in blob:
            return False
    if "from unpark" in blob or "from router.send" in blob:
        return False
    if "from kernel import inject" in blob or "from wf.kernel import inject" in blob:
        return False
    return True


def capsule_live_route(lane):
    """Fresh primary/terminal identity; no cache promotion or root rebinding."""
    import shutil
    from .send_health import preflight
    local = Path.home() / ".local/bin/dev"
    dev = str(local) if local.is_file() and os.access(local, os.X_OK) else shutil.which("dev")
    found = preflight(lane, dev, primary_required=True)
    if not found.get("ok"):
        raise ValueError("E3_INSTANCE_REBOUND:" + str(found.get("block_reason")))
    sock = resolve_socket(instance=found["instance"], strict_instance=True)
    if sock is None:
        raise ValueError("PRIMARY_SOCKET_UNAVAILABLE")
    return {"pane": found["pane"], "instance": found["instance"], "socket": str(sock)}


def tty_inject(
    lane: str,
    *,
    commit: bool = True,
    confirm_only: bool = False,
    message_id: str | None = None,
    rpc_fn: RpcFn | None = None,
    sleep: Callable[[float], None] | None = None,
    socket_path: Path | str | None = None,
) -> dict[str, Any]:
    """Type the existing outbox TTY into the live pane. Same card. Tail must prove it."""
    resolved = resolve_vocal(lane)
    dest = str(resolved.get("lane") or (lane or "").strip().upper())
    pane = str(resolved.get("pane") or "")
    # Explicit identity must never inherit lane.latest's path, pane or metadata.
    receipt = {} if message_id else _latest(dest or lane)
    mid = (message_id or receipt.get("message_id") or "").strip()
    full = load_delivery(mid) or receipt
    tty, tty_path = _load_tty(mid, {**full, **receipt}, strict_named=bool(message_id))
    needles = needles_for(mid, tty)
    base: dict[str, Any] = {
        "ok": False,
        "schema": "gbotar0.tty_inject/1.0",
        "look": not commit,
        "lane": dest or lane,
        "pane": pane or full.get("pane") or receipt.get("pane"),
        "message_id": mid or None,
        "tty_path": str(tty_path) if tty_path else None,
        "needles": needles,
        "also_inbox": False,
        "spool": True,
        "cli_confirmed": False,
        "tty_typed": False,
        "already_typed": False,
        "dry_run": not commit,
        "note": LAW,
        "law": "INJECTED ≠ DONE · typed ≠ ExecutionReceipt",
    }
    if not mid:
        base["reason"] = "no DeliveryReceipt — do not invent a card"
        base["lifecycle"] = "BLOCKED"
        return base
    if not tty:
        base["reason"] = f"outbox TTY missing for {mid} — do not mint a new card"
        base["lifecycle"] = "BLOCKED"
        return base
    # Recovery also reads the immutable capsule send claim: a later delivery
    # projection must not silently drop the capsule's validation boundary.
    from ir_capsule.transport import saved_binding
    try:
        capsule_binding = full.get("irCapsule") or saved_binding(mid, home=HOME)
    except (OSError, ValueError, TypeError, KeyError) as exc:
        base.update(reason=str(exc), lifecycle="BLOCKED", stop_reason="IR_CAPSULE_INVALID")
        return base
    if capsule_binding is not None:
        from ir_capsule.transport import guard
        try:
            guard(capsule_binding, tty, dest, mid, home=HOME)
            if str(tty_path) != capsule_binding["ttyPath"]:
                raise ValueError("NAMED_OUTBOX_PATH_MISMATCH")
            full = {**full, "irCapsule": capsule_binding}
        except (OSError, ValueError, TypeError, KeyError) as exc:
            base.update(reason=str(exc), lifecycle="BLOCKED", stop_reason="IR_CAPSULE_INVALID")
            return base
    live_type_route = None
    if capsule_binding is not None and (commit or confirm_only):
        try:
            live_type_route = capsule_live_route(dest)
            base.update(pane=live_type_route["pane"], liveRoute=live_type_route)
            if socket_path is not None and str(socket_path) != live_type_route["socket"]:
                raise ValueError("PRIMARY_SOCKET_OVERRIDE_REFUSED")
        except (OSError, ValueError, TypeError, KeyError) as exc:
            base.update(reason=str(exc), lifecycle="BLOCKED", stop_reason="E3_INSTANCE_REBOUND")
            return base
    if not base["pane"]:
        base["reason"] = resolved.get("block_reason") or "pane not live"
        base["lifecycle"] = "BLOCKED"
        base["stop_reason"] = "PANE_UNKNOWN"
        return base
    from .mini_green import as_terminal_pane

    pane_term = as_terminal_pane(base["pane"])
    if not pane_term:
        base["pane"] = None
        base["reason"] = "PANE_UNKNOWN — pane_key fail closed (terminal UUID required)"
        base["lifecycle"] = "BLOCKED"
        base["stop_reason"] = "PANE_UNKNOWN"
        base["repair"] = "gbotar0 mcp-pane-reload"
        return base
    base["pane"] = pane_term
    if not commit and not confirm_only:
        base["ok"] = True
        base["reason"] = "dry-run — no RPC; same card; also_inbox=false would type this TTY"
        base["lifecycle"] = "READY_TO_INJECT"
        return base

    sock = (Path(live_type_route["socket"]) if live_type_route else
            Path(socket_path) if socket_path else resolve_socket())
    if not sock or not Path(sock).exists():
        base["reason"] = "Agentastic socket missing — cannot type"
        base["lifecycle"] = "BLOCKED"
        return base

    call = rpc_fn or (lambda method, params, _sock=str(sock): rpc(_sock, method, params))
    wait = sleep or time.sleep
    pane_id = str(base["pane"])

    pre = call("terminal.tail", {"terminal_id": pane_id, "lines": 80})
    pre_text = _tail_text(pre)
    from ir_capsule.transport import exact_tail
    confirms = (lambda body: exact_tail(body, tty)) if capsule_binding is not None else (
        lambda body: tail_confirms(body, needles, message_id=mid, typed_body=tty))
    if not pre.get("error") and confirms(pre_text):
        hits = tail_hits(pre_text, needles)
        rec = _commit_receipt(
            lane=dest,
            pane=pane_id,
            message_id=mid,
            tty=tty,
            tty_path=tty_path,
            needles=needles,
            hits=hits,
            confirmed=True,
            already=True,
            send_result={"skipped": True, "reason": "already on TTY"},
            prior=full,
            tail_text=pre_text,
        )
        rec.update(
            {
                "ok": True,
                "already_typed": True,
                "reason": "already on TTY — did not re-type; wait ExecutionReceipt",
                "lifecycle": "TYPED_ON_TAIL" if capsule_binding is not None else "INJECTED",
                "pre_tail_hit": hits,
            }
        )
        return rec

    if confirm_only:
        base["reason"] = "confirm-only — payload not on tail; did not send"
        base["lifecycle"] = "EFFECT_UNKNOWN" if full.get("irSendClaim") else "SPOOL_ONLY"
        base["tail_hit"] = tail_hits(pre_text, needles)
        base["pre_error"] = (pre or {}).get("error")
        return base

    if (pre or {}).get("error"):
        base["reason"] = f"tail RPC failed — did not send · {pre.get('error')}"
        base["lifecycle"] = "BLOCKED"
        return base

    from .delivery_evidence import typed_confirmed
    if full.get("lifecycle") == "EFFECT_UNKNOWN" or typed_confirmed(full):
        base.update(reason="PRIOR_EFFECT_REQUIRES_RECONCILIATION_NO_RESEND",
                    lifecycle="EFFECT_UNKNOWN", stop_reason="PRIOR_EFFECT_UNKNOWN")
        return base

    if capsule_binding is not None:
        from ir_capsule.transport import guard, claim_tty, type_admission
        try:
            guard(capsule_binding, tty, dest, mid, home=HOME)
            if capsule_live_route(dest) != live_type_route:
                raise ValueError("E3_INSTANCE_REBOUND_DURING_TYPE")
            base["typeAdmission"] = type_admission(capsule_binding, dest, mid)
            claim_tty(capsule_binding, mid, home=HOME)
        except (OSError, ValueError, TypeError, KeyError) as exc:
            base.update(reason=str(exc), lifecycle="BLOCKED", stop_reason="IR_CAPSULE_INVALID")
            return base
    try:
        focus = call("terminal.focus", {"terminal_id": pane_id})
    except (OSError, TimeoutError, ValueError) as exc:
        focus = {"ok": False, "error": {"message": type(exc).__name__}}
    if not _rpc_ok(focus):
        # Editor-backed panes can be listed/tailable while terminal.focus rejects
        # them. Never follow that failure with a blind send (legacy or capsule).
        base.update(reason="FOCUS_FAILED_NO_SEND_RECONCILE_CLAIM" if capsule_binding is not None
                    else "FOCUS_FAILED_NO_SEND", lifecycle="BLOCKED",
                    stop_reason="FOCUS_FAILED", focus_ok=False, focus=focus,
                    send_ok=False, send_attempted=False)
        return base
    if capsule_binding is not None:
        from ir_capsule.transport import window_admission
        try:
            # Focus/health calls can take time: never type using an earlier floor.
            base["typeAdmission"]["secs_remaining_at_type"] = window_admission(capsule_binding)
            full = {**full, "irTypeAdmission": base["typeAdmission"], "irLiveRoute": live_type_route}
        except (ValueError, TypeError) as exc:
            base.update(reason=str(exc), lifecycle="BLOCKED", stop_reason="ADMISSION_WINDOW_HOLD")
            return base
    try:
        send = call(
            "agent.send",
            {"terminal_id": pane_id, "text": tty, "newline": True, "also_inbox": False},
        )
    except (OSError, TimeoutError, ValueError) as exc:
        send = {"ok": False, "error": type(exc).__name__}
    send_ok = _rpc_ok(send)
    if send_ok:
        wait(0.4)
    try:
        post = call("terminal.tail", {"terminal_id": pane_id, "lines": 120})
    except (OSError, TimeoutError, ValueError) as exc:
        post = {"error": type(exc).__name__}
    post_text = _tail_text(post)
    hits = tail_hits(post_text, needles)
    confirmed = bool(send_ok) and not post.get("error") and confirms(post_text)
    rec = _commit_receipt(
        lane=dest,
        pane=pane_id,
        message_id=mid,
        tty=tty,
        tty_path=tty_path,
        needles=needles,
        hits=hits,
        confirmed=confirmed,
        already=False,
        send_result=send,
        prior=full,
        focus=focus,
        tail_text=post_text if confirmed else None,
    )
    rec.update(
        {
            "ok": confirmed,
            "already_typed": False,
            "focus_ok": _rpc_ok(focus),
            "send_ok": send_ok,
            "reason": (
                "typed; ExecutionReceipt missing — do not resend"
                if confirmed
                else "TTY outcome unknown — STOP and reconcile; no automatic resend"
            ),
            "lifecycle": ("TYPED_ON_TAIL" if capsule_binding is not None else "INJECTED") if confirmed else "EFFECT_UNKNOWN",
            "executionProven": False,
            "typeAdmission": base.get("typeAdmission"),
        }
    )
    return rec


def _commit_receipt(
    *,
    lane: str,
    pane: str,
    message_id: str,
    tty: str,
    tty_path: Path | None,
    needles: list[str],
    hits: list[str],
    confirmed: bool,
    already: bool,
    send_result: dict[str, Any],
    prior: dict[str, Any],
    focus: dict[str, Any] | None = None,
    tail_text: str | None = None,
) -> dict[str, Any]:
    title = (tty.strip().splitlines() or [""])[0][:160]
    delivery = {
        "message_id": message_id,
        "to_lane": lane,
        "pane": pane,
        "rc": 0 if confirmed or _rpc_ok(send_result) else 1,
        "stdout": json.dumps(send_result, default=str)[-2000:],
        "stderr": "",
        "at": _now_iso(),
        "lifecycle": "INJECTED" if confirmed else "EFFECT_UNKNOWN",
        "note": "INJECTED ≠ DONE · typed ≠ done — TTY type is not ExecutionReceipt",
        "spool": not confirmed,
        "cli_confirmed": confirmed,
        "tty_typed": confirmed,
        "also_inbox": False,
        "prior_spool": True,
        "needles": needles,
        "tail_hit": hits,
        "tty_path": str(tty_path) if tty_path else prior.get("tty_path"),
        "instruction": prior.get("instruction"),
        "argv": ["agent.send", pane, f"{title}…", "also_inbox=false"],
        "source": "gbotar0.tty_inject",
        "mode": "agentastic",
        "title": title,
        "already_typed": already,
        "focus": focus,
    }
    if confirmed and tail_text is not None:
        # The sender, not a caller's observed boolean, measured this exact pane.
        # Hashes retain evidence identity without persisting sensitive tail text.
        delivery["tail_observation"] = {
            "schema": "gbotar0.tty-tail-observation/1.0",
            "message_id": message_id, "pane": pane, "at": delivery["at"],
            "method": "EXACT_CAPSULE_TAIL" if prior.get("irCapsule") is not None else "LEGACY_CARD_TAIL_MATCH",
            "tail_sha256": hashlib.sha256(tail_text.encode("utf-8")).hexdigest(),
            "typed_body_sha256": hashlib.sha256(tty.encode("utf-8")).hexdigest(),
        }
    for key in ("irCapsule", "irSendClaim", "irTypeAdmission", "irLiveRoute"):
        if key in prior:
            delivery[key] = prior[key]
    if prior.get("irCapsule") is not None:
        send_ok = _rpc_ok(send_result)
        delivery["irDeliveryState"] = "TYPED_ON_TAIL" if confirmed else "EFFECT_UNKNOWN"
        delivery["lifecycle"] = delivery["irDeliveryState"]
        delivery["executionProven"] = False
    payload = record_delivery(delivery)
    return {
        "schema": "gbotar0.tty_inject/1.0",
        "ok": confirmed,
        "lane": lane,
        "pane": pane,
        "message_id": message_id,
        "tty_path": str(tty_path) if tty_path else None,
        "needles": needles,
        "tail_hit": hits,
        "also_inbox": False,
        "spool": not confirmed,
        "cli_confirmed": confirmed,
        "tty_typed": confirmed,
        "already_typed": already,
        "dry_run": False,
        "last_send": payload,
        "delivery_path": payload.get("delivery_path"),
        "note": LAW,
        "law": "INJECTED ≠ DONE · typed ≠ ExecutionReceipt",
    }


__all__ = [
    "LAW",
    "fire_spool",
    "list_spool_lanes",
    "needles_for",
    "resolve_socket",
    "rpc",
    "source_refuses_unpark",
    "tail_confirms",
    "tail_hits",
    "tty_inject",
]
