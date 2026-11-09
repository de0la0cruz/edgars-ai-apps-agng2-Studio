"""WRITE follow-through: type the THEN command. Mini does not write the ER.

Work card on TTY ≠ ExecutionReceipt. The lane files
`gbotar0 route execution write <mid> <lane> RECEIVED`.
This hop types that RUN line. Distinct WRITE_RECEIPT needle so the
already-on-TTY work card cannot skip it.
"""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Callable

from .delivery import LAST_SEND, OUTBOX, RECEIPTS
from .execution import load_execution_receipt
from .instructions import WRITE_TOKEN, render_write_tty
from .panes import normalize_vocal, resolve_vocal
from .proof import delivery_typed, load_delivery
from .tty_inject import (
    RpcFn,
    _latest,
    _tail_text,
    resolve_socket,
    rpc,
    tail_confirms,
    tail_hits,
)

LAW = "typed work ≠ ER · WRITE inject types RUN · lane writes the file · Mini does not"
_FORBIDDEN = frozenset({"write_execution_receipt"})


def _stamp_act(
    rec: dict[str, Any],
    *,
    next_verb: str | None = None,
    stop_reason: str | None = None,
) -> dict[str, Any]:
    """Attach the decision contract. Keep write_inject evidence under the same dict."""
    try:
        from .decision import decision, sentence_of
    except Exception:
        from decision import decision, sentence_of  # type: ignore

    life = str(rec.get("lifecycle") or "")
    reason = str(rec.get("reason") or "")
    if next_verb is None:
        if rec.get("er_present") or life in {"RECEIVED", "EXECUTING", "WAITING", "TERMINAL_PASS", "TERMINAL_FAIL", "BLOCKED"} and rec.get("er_present"):
            next_verb = "STOP"
        elif life == "BLOCKED" and "tty-inject" in reason:
            next_verb = "tty-inject"
        elif life == "BLOCKED":
            next_verb = "STOP"
        elif rec.get("dry_run") and rec.get("ok"):
            next_verb = "write-inject"
        elif rec.get("ok"):
            next_verb = "STOP"
        else:
            next_verb = "STOP"
    if stop_reason is None and next_verb == "STOP":
        if rec.get("er_present") and life == "RECEIVED":
            stop_reason = "RECEIVED_NOT_DONE"
        elif life == "BLOCKED":
            stop_reason = rec.get("reason")
        elif not rec.get("ok"):
            stop_reason = rec.get("reason")
    wrap = decision(
        identity=rec.get("message_id"),
        provenance="write-inject",
        lifecycle=life or None,
        next_verb=next_verb,
        stop_reason=stop_reason,
    )
    rec.update({k: wrap[k] for k in ("schema", "look", "identity", "provenance", "next_verb", "stop_reason")})
    rec["sentence"] = sentence_of(wrap)
    rec["ok"] = rec.get("ok", wrap.get("ok"))
    rec["lifecycle"] = life or rec.get("lifecycle")
    rec["evidence_schema"] = "gbotar0.write_inject/1.0"
    return rec


def _now_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write_tty_path(message_id: str) -> Path:
    return OUTBOX / f"{message_id}.write.tty.txt"


def list_write_due_lanes(lanes: list[str] | None = None) -> list[str]:
    """Vocal lanes whose work card is typed and ExecutionReceipt is missing."""
    from .instructions import VOCAL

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
        if load_execution_receipt(str(mid)):
            continue
        if delivery_typed(full, mid) or rec.get("cli_confirmed"):
            out.append(lid)
    return out


def fire_write(
    lanes: list[str] | None = None,
    *,
    commit: bool = True,
    inject: Callable[..., dict[str, Any]] | None = None,
    rpc_fn: RpcFn | None = None,
    sleep: Callable[[float], None] | None = None,
    socket_path: Path | str | None = None,
) -> dict[str, Any]:
    """Type WRITE_RECEIPT on every typed lane that still lacks an ER."""
    want = list_write_due_lanes(lanes)
    typer = inject or write_inject
    results: list[dict[str, Any]] = []
    for lid in want:
        results.append(
            typer(
                lid,
                commit=commit,
                rpc_fn=rpc_fn,
                sleep=sleep,
                socket_path=socket_path,
            )
        )
    written = [str(r.get("lane") or "") for r in results if r.get("er_present")]
    typed = [str(r.get("lane") or "") for r in results if r.get("write_typed") and not r.get("er_present")]
    blocked = [str(r.get("lane") or "") for r in results if r.get("lifecycle") == "BLOCKED"]
    asked = [normalize_vocal(x) or str(x).strip().upper() for x in (lanes or [])]
    skipped = [x for x in asked if x and x not in want]
    return {
        "schema": "gbotar0.fire_write/1.0",
        "ok": not blocked,
        "commit": commit,
        "n": len(results),
        "er_present": [x for x in written if x],
        "write_typed": [x for x in typed if x],
        "blocked": [x for x in blocked if x],
        "skipped": skipped,
        "empty": not want,
        "lanes": results,
        "note": LAW,
        "law": LAW,
    }


def write_inject(
    lane: str,
    *,
    commit: bool = True,
    message_id: str | None = None,
    rpc_fn: RpcFn | None = None,
    sleep: Callable[[float], None] | None = None,
    socket_path: Path | str | None = None,
) -> dict[str, Any]:
    """Type WRITE_RECEIPT into the live pane. Same message_id. Mini does not write the ER."""
    resolved = resolve_vocal(lane)
    dest = str(resolved.get("lane") or (lane or "").strip().upper())
    pane = str(resolved.get("pane") or "")
    receipt = _latest(dest or lane)
    mid = (message_id or receipt.get("message_id") or "").strip()
    full = load_delivery(mid) or receipt
    tty = render_write_tty(lane=dest or lane, message_id=mid)
    tty_path = write_tty_path(mid) if mid else None
    needles = [WRITE_TOKEN, f"INSTRUCTION WRITE"]
    exe = load_execution_receipt(mid) if mid else None
    base: dict[str, Any] = {
        "ok": False,
        "schema": "gbotar0.write_inject/1.0",
        "look": not commit,
        "lane": dest or lane,
        "pane": pane or full.get("pane") or receipt.get("pane"),
        "message_id": mid or None,
        "tty_path": str(tty_path) if tty_path else None,
        "needles": needles,
        "also_inbox": False,
        "write_typed": False,
        "er_present": bool(exe),
        "already_typed": False,
        "dry_run": not commit,
        "note": LAW,
        "law": LAW,
    }
    if not mid:
        base["reason"] = "no DeliveryReceipt — do not invent a card or an ER"
        base["lifecycle"] = "BLOCKED"
        return _stamp_act(base)
    if exe:
        er_lc = str(exe.get("lifecycle") or "RECEIVED")
        base["ok"] = True
        base["reason"] = "ExecutionReceipt present — do not re-type WRITE"
        base["lifecycle"] = er_lc if er_lc != "ABSENT" else "RECEIVED"
        return _stamp_act(base, next_verb="STOP", stop_reason="RECEIVED_NOT_DONE" if er_lc == "RECEIVED" else er_lc)
    if not (delivery_typed(full, mid) or receipt.get("cli_confirmed")):
        base["reason"] = "work card not typed — tty-inject first; do not WRITE on a spool"
        base["lifecycle"] = "BLOCKED"
        return _stamp_act(base)
    if not base["pane"]:
        base["reason"] = resolved.get("block_reason") or "pane not live"
        base["lifecycle"] = "BLOCKED"
        return _stamp_act(base, next_verb="STOP", stop_reason="PANE_UNKNOWN")
    from .mini_green import as_terminal_pane

    pane_term = as_terminal_pane(base["pane"])
    if not pane_term:
        base["pane"] = None
        base["reason"] = "PANE_UNKNOWN — pane_key fail closed (terminal UUID required)"
        base["lifecycle"] = "BLOCKED"
        base["repair"] = "gbotar0 mcp-pane-reload"
        return _stamp_act(base, next_verb="STOP", stop_reason="PANE_UNKNOWN")
    base["pane"] = pane_term
    if tty_path:
        tty_path.parent.mkdir(parents=True, exist_ok=True)
        tty_path.write_text(tty, encoding="utf-8")
    if not commit:
        base["ok"] = True
        base["reason"] = "dry-run — no RPC; WRITE_RECEIPT would type RUN; Mini does not write the ER"
        base["lifecycle"] = "READY_TO_WRITE"
        return _stamp_act(base)

    from .mcp_pane_reload import mcp_up

    up = mcp_up(pane_term, dest)
    if not up.get("ok"):
        base["reason"] = "MCP_NOT_UP — do not type WRITE into a dead MCP; lane cannot file the ER"
        base["lifecycle"] = "BLOCKED"
        base["repair"] = "gbotar0 mcp-pane-reload"
        base["mcp"] = {"ok": False, "n": up.get("n")}
        return _stamp_act(base, next_verb="STOP", stop_reason="MCP_NOT_UP")

    sock = Path(socket_path) if socket_path else resolve_socket()
    if not sock or not Path(sock).exists():
        base["reason"] = "Agentastic socket missing — cannot type WRITE"
        base["lifecycle"] = "BLOCKED"
        return base

    call = rpc_fn or (lambda method, params, _sock=str(sock): rpc(_sock, method, params))
    wait = sleep or time.sleep
    pane_id = pane_term

    pre = call("terminal.tail", {"terminal_id": pane_id, "lines": 80})
    pre_text = _tail_text(pre)
    if tail_confirms(pre_text, needles, message_id=None):
        _stamp_write_follow(mid, dest, pane_id, confirmed=True, already=True)
        exe = load_execution_receipt(mid)
        rec = {**base, "ok": True, "already_typed": True, "write_typed": True, "er_present": bool(exe)}
        rec["reason"] = (
            "WRITE already on TTY — wait ExecutionReceipt; do not tight-resend"
            if not exe
            else "ExecutionReceipt present"
        )
        rec["lifecycle"] = "INJECTED"
        rec["pre_tail_hit"] = tail_hits(pre_text, needles)
        return _stamp_act(rec)

    call("terminal.focus", {"terminal_id": pane_id})
    send = call(
        "agent.send",
        {
            "terminal_id": pane_id,
            "text": tty,
            "newline": True,
            "also_inbox": False,
        },
    )
    send_ok = bool(send.get("ok", True)) and not send.get("error")
    if send_ok:
        wait(0.4)
    post = call("terminal.tail", {"terminal_id": pane_id, "lines": 120})
    post_text = _tail_text(post)
    confirmed = bool(send_ok) and tail_confirms(post_text, needles, message_id=None)
    _stamp_write_follow(mid, dest, pane_id, confirmed=confirmed, already=False)
    exe = load_execution_receipt(mid)
    return _stamp_act(
        {
            **base,
            "ok": confirmed,
            "write_typed": confirmed,
            "already_typed": False,
            "er_present": bool(exe),
            "send_ok": send_ok,
            "tail_hit": tail_hits(post_text, needles),
            "reason": (
                "WRITE typed; ExecutionReceipt missing — lane must run RUN; Mini does not write"
                if confirmed and not exe
                else "ExecutionReceipt present"
                if exe
                else "WRITE TTY not confirmed — do not tight-resend"
            ),
            "lifecycle": "INJECTED" if send_ok else "TERMINAL_FAIL",
        }
    )


def _stamp_write_follow(
    message_id: str,
    lane: str,
    pane: str,
    *,
    confirmed: bool,
    already: bool,
) -> None:
    """Mark WRITE follow on the existing DeliveryReceipt. Do not mint an ER."""
    path = RECEIPTS / f"{message_id.replace('/', '_')}.delivery.json"
    data: dict[str, Any] = {}
    if path.is_file():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                data = loaded
        except (OSError, json.JSONDecodeError):
            data = {}
    data.update(
        {
            "message_id": message_id,
            "to_lane": data.get("to_lane") or lane,
            "pane": data.get("pane") or pane,
            "write_typed": confirmed,
            "write_already": already,
            "write_at": _now_iso(),
            "write_token": WRITE_TOKEN,
        }
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    if LAST_SEND.is_file():
        try:
            last = json.loads(LAST_SEND.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            last = {}
        if isinstance(last, dict) and last.get("message_id") == message_id:
            last["write_typed"] = confirmed
            last["write_at"] = data["write_at"]
            LAST_SEND.write_text(json.dumps(last, indent=2) + "\n", encoding="utf-8")


def source_refuses_er_write() -> bool:
    """True when this file does not import execution.write."""
    lines = [
        ln.strip()
        for ln in Path(__file__).read_text(encoding="utf-8").splitlines()
        if ln.strip().startswith(("import ", "from "))
    ]
    blob = "\n".join(lines)
    return "write_execution_receipt" not in blob and "from .execution import write" not in blob


__all__ = [
    "LAW",
    "fire_write",
    "list_write_due_lanes",
    "source_refuses_er_write",
    "write_inject",
    "write_tty_path",
]
