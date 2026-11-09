"""Opt-in adapter around existing router transport; no independent send engine."""
from pathlib import Path
from datetime import datetime, timezone

from . import core


def context_bytes(home, path):
    origin = core.bindings(home)
    raw_path = Path(path)
    if not raw_path.is_absolute():
        raw_path = Path(home).resolve() / raw_path
    found = None
    for root in (origin["towerRoot"], origin["worktreeRoot"]):
        try:
            relative = raw_path.relative_to(root)
        except ValueError:
            continue
        found = core.safe_path(root, relative.as_posix())
        break
    if found is None:
        raise ValueError("CONTEXT_ROOT_UNBOUND")
    core.public_path(found)
    raw = core.read_file(found, 8192)
    return raw, {"path": str(found), "sha256": core.sha(raw)}


def prepare(path, expected, target, *, context=None, home=core.HOME, fan_at=None):
    capsule = core.verify(path, expected, home=home)
    task = capsule["lens"]["task"]
    if core.lane(target) != core.lane(task["lane"]):
        raise ValueError("CAPSULE_LANE_MISMATCH")
    card = core.render_card(path, expected, capsule, home)
    fan_window = None
    if task.get("admissionWindow"):
        window = task["admissionWindow"]
        at = fan_at or datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        fan_window = {"fanned_at": at, "expires_at": window["expires_at"],
                      "secs_remaining_at_fan": int((core.utc(window["expires_at"]) - core.utc(at)).total_seconds()),
                      "min_secs_remaining": window["min_secs_remaining"]}
        card += "FAN_WINDOW: " + core.canonical(fan_window).decode() + "\n"
    context_ref = None
    if context:
        raw, context_ref = context_bytes(home, context)
        card = raw.decode("utf-8") + "\n\n" + card
    if len(card.encode()) > 12288:
        raise ValueError("TRANSPORT_BYTE_LIMIT")
    binding = {"path": str(path), "sha256": expected, "context": context_ref,
               "outgoingSha256": core.sha(card.encode()), "fanWindow": fan_window,
               "ttyPath": str(core.safe_path(home, f"state/router/outbox/{task['messageId']}.tty.txt"))}
    return {"text": card, "binding": binding, "messageId": task["messageId"],
            "lane": core.lane(task["lane"])}


def guard(binding, text, lane, message_id, *, home=core.HOME):
    core.fields(binding, ("path", "sha256", "context", "outgoingSha256", "fanWindow", "ttyPath"))
    context = binding["context"]
    if context is not None:
        core.fields(context, ("path", "sha256"))
        core.full_sha(context["sha256"])
    fresh = prepare(binding["path"], binding["sha256"], lane,
                    context=context["path"] if context else None, home=home,
                    fan_at=binding["fanWindow"]["fanned_at"] if binding["fanWindow"] else None)
    if fresh["binding"] != binding or fresh["text"] != text or fresh["messageId"] != message_id:
        raise ValueError("CAPSULE_MESSAGE_OR_CONTEXT_CHANGED")
    return fresh


def window_admission(binding, *, now=None):
    window = binding.get("fanWindow")
    remaining = None
    if window:
        now = now or datetime.now(timezone.utc)
        if now < core.utc(window["fanned_at"]):
            raise ValueError("CLOCK_BEFORE_FAN_HOLD")
        remaining = int((core.utc(window["expires_at"]) - now).total_seconds())
        if remaining < window["min_secs_remaining"]:
            raise ValueError(f"ADMISSION_WINDOW_HOLD:{remaining}<{window['min_secs_remaining']}")
    return remaining


def type_admission(binding, lane, message_id, *, now=None, gate=None):
    """Gate the effect, never compilation; no inferred Owner approval or clock lift."""
    window_admission(binding, now=now)
    if gate is None:
        from measure.may_act import may_act
        gate = may_act
    from measure.situationship_courier_scope import applies
    scoped = {"courier_binding": binding} if applies(lane, message_id) else {}
    verdict = gate("tty-inject", lane=lane, target=message_id, **scoped)
    if not isinstance(verdict, dict) or verdict.get("verdict") != "ALLOW":
        reason = verdict.get("reason", "UNKNOWN") if isinstance(verdict, dict) else "UNKNOWN"
        raise ValueError("TYPE_MAY_ACT_HOLD:" + str(reason))
    return {"verdict": "ALLOW", "secs_remaining_at_type": window_admission(binding, now=now),
            "mayAct": verdict, "executionProven": False}


def exact_tail(tail, body):
    """No digest, prefix, mid or send_ok substitution for the actual card bytes."""
    return bool(body) and body.replace("\r\n", "\n") in (tail or "").replace("\r\n", "\n")


def claim(binding, message_id, *, home=core.HOME):
    """Never recycle a message after unknown effects, not even with another capsule."""
    import os
    core.ident(message_id)
    home = Path(home).resolve()
    core.write_once(core.safe_path(home, f"state/ir/messages/{message_id}.json"),
                    core.canonical({"messageId": message_id,
                                    "capsule": {"path": binding["path"], "sha256": binding["sha256"]}}))
    for suffix in ("delivery", "execution"):
        p = core.safe_path(home, f"state/router/receipts/{message_id}.{suffix}.json")
        if p.exists():
            raise ValueError("SEND_ALREADY_RECORDED_RECONCILE_NO_REPLAY")
    path = core.safe_path(home, f"state/ir/sends/{message_id}.claim.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = core.canonical({"schema": "gbotar0.ir.send-claim/1.0", "messageId": message_id,
                          "capsule": binding, "status": "EFFECT_UNKNOWN_UNTIL_DELIVERY_READBACK",
                          "automaticRetry": False, "green": False})
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    except FileExistsError as exc:
        raise ValueError("SEND_ALREADY_CLAIMED_RECONCILE_NO_REPLAY") from exc
    with os.fdopen(fd, "wb") as stream:
        stream.write(raw); stream.flush(); os.fsync(stream.fileno())
    return str(path)


def saved_binding(message_id, *, home=core.HOME):
    # Legacy IDs keep their old grammar; only compiler IDs have capsule claims.
    try:
        core.ident(message_id)
    except ValueError:
        return None
    path = core.safe_path(home, f"state/ir/sends/{message_id}.claim.json")
    if not path.exists():
        return None
    rec = core.decode(core.read_file(path))
    if rec.get("messageId") != message_id:
        raise ValueError("SEND_CLAIM_SUBJECT_MISMATCH")
    return rec["capsule"]


def claim_tty(binding, message_id, *, home=core.HOME):
    """One typed attempt; tail-only reconciliation may still prove the prior attempt."""
    import os
    core.ident(message_id)
    path = core.safe_path(home, f"state/ir/sends/{message_id}.tty-claim.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    except FileExistsError as exc:
        raise ValueError("TTY_EFFECT_UNKNOWN_RECONCILE_NO_REPLAY") from exc
    with os.fdopen(fd, "wb") as stream:
        stream.write(core.canonical({"messageId": message_id, "capsule": binding,
                                     "status": "TTY_EFFECT_UNKNOWN", "automaticRetry": False}))
        stream.flush(); os.fsync(stream.fileno())
    return str(path)


def route(argv, *, home=core.HOME, send_fn=None, tty_fn=None):
    """Capsule-specific default is LOOK; legacy raw-send semantics are untouched."""
    import argparse
    parser = argparse.ArgumentParser(description="Exact IR capsule send; no --act means no spool or TTY")
    parser.add_argument("target")
    parser.add_argument("--capsule", required=True)
    parser.add_argument("--expect", required=True)
    parser.add_argument("--file", dest="context")
    parser.add_argument("--act", action="store_true")
    args = parser.parse_args(argv)
    try:
        prepared = prepare(args.capsule, args.expect, args.target, context=args.context, home=home)
        if not args.act:
            return {"ok": True, "status": "PREVIEW_NOT_SENT", "messageId": prepared["messageId"],
                    "capsule": prepared["binding"], "text": prepared["text"], "sent": False}
        from measure.situationship_courier_scope import applies
        if applies(prepared["lane"], prepared["messageId"]):
            # Fail before even inbox spooling; rechecked at the actual type hop.
            type_admission(prepared["binding"], prepared["lane"], prepared["messageId"])
        if send_fn is None:
            from router.send import send_raw
            send_fn = send_raw
        result = send_fn(args.target, prepared["text"], message_id=prepared["messageId"],
                         to_lane=prepared["lane"], ir_capsule=prepared["binding"])
        if not result.get("ok"):
            return result
        if tty_fn is None:
            from router.tty_inject import tty_inject
            tty_fn = tty_inject
        if applies(prepared["lane"], prepared["messageId"]):
            # This live dev CLI can deliver to editor-backed agents in send_raw.
            # Its inbox acknowledgement cannot prove *no* TTY effect. Reconcile
            # only; never turn a missing full-tail echo into a second send.
            typed = tty_fn(prepared["lane"], commit=False, confirm_only=True,
                           message_id=prepared["messageId"])
        else:
            typed = tty_fn(prepared["lane"], commit=True, message_id=prepared["messageId"])
        confirmed = bool(typed.get("cli_confirmed") or typed.get("already_typed"))
        return {**result, "tty_inject": typed, "ok": confirmed, "cli_confirmed": confirmed,
                "sent_to_lane": confirmed,
                "lifecycle": "TYPED_ON_TAIL" if confirmed else typed.get("lifecycle", "SPOOL_ONLY"),
                "executionProven": False, "law": "INJECTED_NOT_DONE", "green": False}
    except (OSError, ValueError, TypeError, KeyError) as exc:
        return {"ok": False, "status": "BLOCKED", "reason": str(exc),
                "effectState": "UNKNOWN_IF_SEND_CLAIM_EXISTS", "automaticRetry": False, "green": False}
