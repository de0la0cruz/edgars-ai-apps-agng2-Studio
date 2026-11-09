#!/usr/bin/env python3
"""gbotar0 instruction-router CLI: registry | verify | resolve | envelope | inject | card | join."""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from router.argv import parse_inject_argv  # noqa: E402
from router.envelope import compile_envelope, render_tty  # noqa: E402
from router.execution import (  # noqa: E402
    LIFECYCLES,
    bind_cj_execution_receipt,
    load_execution_receipt,
    write_execution_receipt,
)
from router.inject import inject_successor, preflight, render_route_card  # noqa: E402
from router.join import doctor_cj, show_cj  # noqa: E402
from router.registry import load_registry, verify_lane  # noqa: E402
from router.resolve import annotate_successor, resolve_successor  # noqa: E402
from router.incoming import look_incoming, look_incoming_archive  # noqa: E402
from router.tty_inject import fire_spool, tty_inject  # noqa: E402
from router.look import (  # noqa: E402
    receipt_gap,
    resume_check,
    state_delta,
    successor_preview,
)
from router.lane_send import catalog_card, lane_receipt, lane_send  # noqa: E402
from router.lane_wave import fire_wave, join_wave, pulse_wave  # noqa: E402
from router.triad_fire import triad_fire, triad_status  # noqa: E402
from router.mcp_pane_reload import mcp_pane_reload  # noqa: E402
from router.send import send_raw  # noqa: E402
from router.wave import backfill_unrecorded, wave_inject  # noqa: E402


def _print_json(obj: object) -> None:
    print(json.dumps(obj, indent=2))


def _emit(command: str, rec: dict, *, key: str = "") -> dict:
    """Every IR fire inspects its deliverable and runs the mandated look-safe next."""
    from loop.engine import look_fires, mandated_follow

    bare = "--bare" in sys.argv
    if bare:
        _print_json(rec)
        return rec
    out = mandated_follow(command, rec, fires=look_fires(), key=key, surface="mac")
    _print_json(out)
    speak = out.get("speak") or ""
    if speak:
        print(speak, file=sys.stderr)
    return out


def _ensure_decision(verb: str, rec: dict) -> dict:
    from router.decision import SCHEMA, decision, sentence_of

    if rec.get("schema") == SCHEMA and rec.get("next_verb"):
        rec.setdefault("sentence", sentence_of(rec))
        return rec
    mid = rec.get("message_id") or rec.get("identity")
    life = rec.get("lifecycle")
    reason = str(rec.get("reason") or rec.get("block_reason") or rec.get("error") or "")
    if rec.get("er_present") or (isinstance(life, str) and life == "RECEIVED"):
        nxt, stop = "STOP", "RECEIVED_NOT_DONE" if life == "RECEIVED" else (life or "ER_PRESENT")
    elif "tty-inject" in reason and rec.get("ok") is False:
        nxt, stop = "tty-inject", None
    elif rec.get("ok") is False:
        nxt, stop = "STOP", reason or None
    elif rec.get("dry_run"):
        nxt, stop = verb, None
    else:
        nxt, stop = "STOP", None
    wrap = decision(
        identity=mid,
        provenance=verb,
        lifecycle=life,
        next_verb=nxt,
        stop_reason=stop,
        evidence={"act": rec.get("schema")},
    )
    wrap["sentence"] = sentence_of(wrap)
    out = {**rec, **wrap}
    out["ok"] = rec.get("ok", wrap.get("ok"))
    return out


def _emit_decision(command: str, rec: dict, *, key: str = "") -> dict:
    """Face JSON is the decision. Loop glance stays under evidence."""
    follow = None
    try:
        from loop.engine import look_fires, mandated_follow

        follow = mandated_follow(command, rec, fires=look_fires(), key=key, surface="mac")
    except Exception:
        follow = None
    out = dict(rec)
    if follow:
        ev = dict(out.get("evidence") or {})
        ev["follow"] = {
            "schema": follow.get("schema"),
            "next": follow.get("next"),
            "speak": follow.get("speak"),
        }
        out["evidence"] = ev
        if follow.get("speak"):
            print(follow["speak"], file=sys.stderr)
    _print_json(out)
    if out.get("sentence"):
        print(out["sentence"], file=sys.stderr)
    return out


def cmd_registry(argv: list[str]) -> int:
    reg = load_registry()
    if argv and argv[0] == "--lanes":
        for lid, lane in (reg.get("lanes") or {}).items():
            print(
                f"{lid}\t{lane.get('agent')}\t{lane.get('agentastic_pane')}\t"
                f"{lane.get('terminal_session_id')}\t{lane.get('status')}"
            )
        return 0
    _print_json(reg)
    return 0


def cmd_verify(argv: list[str]) -> int:
    if not argv:
        print("usage: router verify <G0|C0|A0> [--update]", file=sys.stderr)
        return 2
    update = "--update" in argv
    lane = argv[0]
    v = verify_lane(lane, update_registry=update)
    _print_json(v)
    return 0 if v.get("route_status") == "READY_TO_INJECT" else 1


def cmd_resolve(argv: list[str]) -> int:
    if not argv:
        print("usage: router resolve <PREDICATE_ID> [--json]", file=sys.stderr)
        return 2
    as_json = "--json" in argv
    pred = argv[0]
    succ = annotate_successor(pred)
    resolved = resolve_successor(succ, verify=True, update_registry=False)
    pf = preflight(resolved)
    if as_json:
        _print_json({"successor": succ, "resolved": resolved, "preflight": pf})
    else:
        print(render_route_card(resolved, pf))
        if resolved.get("join"):
            print()
            print(resolved["join"])
    return 0 if pf.get("ready") else 1


def cmd_envelope(argv: list[str]) -> int:
    if not argv:
        print("usage: router envelope <PREDICATE_ID> [--tty]", file=sys.stderr)
        return 2
    tty = "--tty" in argv
    pred = argv[0]
    succ = annotate_successor(pred)
    resolved = resolve_successor(succ, verify=True)
    pf = preflight(resolved)
    if not pf.get("ready"):
        print(f"blocked: {pf.get('route_status')}", file=sys.stderr)
        _print_json(pf)
        return 1
    env = compile_envelope(resolved)
    if tty:
        print(render_tty(env))
    else:
        _print_json(env)
    return 0


def cmd_inject(argv: list[str]) -> int:
    usage = (
        "usage: router inject <PREDICATE_ID> [--commit] [--body FILE]\n"
        "   or: router inject --commit <PREDICATE_ID> [--body FILE]\n"
        "note: dry-run packages + LAST_SEND=PACKAGED; --commit sends "
        "(OK|DISK_QUEUED|FAILED|BLOCKED). Agentastic gets allowlisted argv only; "
        "`dev send` stays positional (no --)."
    )
    parsed = parse_inject_argv(argv)
    if parsed.help_requested:
        print(usage)
        return 0
    if not parsed.ok:
        for err in parsed.errors:
            print(f"error: {err}", file=sys.stderr)
        print(usage, file=sys.stderr)
        return 2
    body = None
    if parsed.body_path is not None:
        if not parsed.body_path.is_file():
            print(f"error: --body file missing: {parsed.body_path}", file=sys.stderr)
            return 2
        body = parsed.body_path.read_text(encoding="utf-8")
    succ = annotate_successor(parsed.predicate_id)  # type: ignore[arg-type]
    result = inject_successor(succ, commit=parsed.commit, body=body)
    cj = result.get("correspondence_join") or {}
    delivery = result.get("delivery") or {}
    _print_json(
        {
            "lifecycle": result.get("lifecycle"),
            "block_reason": result.get("block_reason"),
            "json_path": result.get("json_path"),
            "tty_path": result.get("tty_path"),
            "delivery_path": result.get("delivery_path"),
            "preflight": result.get("preflight"),
            "join": (result.get("resolved") or {}).get("join"),
            "message_id": (result.get("envelope") or {}).get("MESSAGE_ID"),
            "cj_id": cj.get("id"),
            "cj_lifecycle": cj.get("lifecycle"),
            "correspondence_join_error": result.get("correspondence_join_error"),
            "argv": delivery.get("argv"),
            "cli_argv": {
                "predicate_id": parsed.predicate_id,
                "commit": parsed.commit,
                "body_path": str(parsed.body_path) if parsed.body_path else None,
            },
        }
    )
    return 0 if result.get("lifecycle") in {"READY_TO_INJECT", "INJECTED"} else 1


def cmd_card(argv: list[str]) -> int:
    return cmd_resolve(argv)


def cmd_join(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print("usage: router join show|doctor <PRED|CJ-id>", file=sys.stderr)
        return 2
    op = argv[0]
    if len(argv) < 2:
        print("usage: router join show|doctor <PRED|CJ-id>", file=sys.stderr)
        return 2
    key = argv[1]
    if op == "show":
        out = show_cj(key)
        _print_json(out)
        return 0 if out.get("found") else 1
    if op == "doctor":
        out = doctor_cj(key)
        _print_json(out)
        return 0 if out.get("ok") else 1
    print(f"unknown join op: {op}", file=sys.stderr)
    return 2



def cmd_rebind(argv: list[str]) -> int:
    """Repair IR.X.*.raw lands that carried a card TTY. LOOK only — no send."""
    from router.delivery import rebind_split_deliveries

    rec = rebind_split_deliveries()
    _print_json(rec)
    return 0 if rec.get("ok") else 1


def cmd_send(argv: list[str]) -> int:
    """Raw `dev send` with mandatory LAST_SEND + DeliveryReceipt refresh.

    Inbox write is SPOOL_ONLY. --act owns the second hop (tty-inject) and
    refuses sent-to-lane unless cli_confirmed.
    """
    if "--capsule" in argv:
        from ir_capsule.transport import route
        result = route(argv)
        _print_json(result)
        return 0 if result.get("ok") else 1
    usage = (
        "usage: router send <PANE|A0|C0|G0|M-A0|...> <text|->\n"
        "   or: router send <TARGET> --file PATH [--act]\n"
        "   or: router send <LANE> --capsule PATH --expect SHA [--file CONTEXT] [--act]\n"
        "capsule mode previews by default; --act sends through the existing route.\n"
        "law: inbox write = SPOOL_ONLY. sent-to-inbox ≠ on-TTY — run tty-inject.\n"
        "--act: tty-inject the same card; ok only after cli_confirmed.\n"
        "hard rule: never bare `dev send` — use this or bin/gbotar0-dev-send."
    )
    if not argv or argv[0] in ("-h", "--help"):
        print(usage)
        return 0 if argv else 2
    act = "--act" in argv
    rest = [a for a in argv if a != "--act"]
    target = rest[0]
    text = None
    if len(rest) >= 3 and rest[1] in ("--file", "-f"):
        p = Path(rest[2])
        if not p.is_file():
            print(f"error: --file missing: {p}", file=sys.stderr)
            return 2
        text = p.read_text(encoding="utf-8")
    elif len(rest) >= 2 and rest[1] == "-":
        text = sys.stdin.read()
    elif len(rest) >= 2:
        text = " ".join(rest[1:])
    else:
        print(usage, file=sys.stderr)
        return 2
    result = send_raw(target, text)
    result.setdefault("sentence", "sent-to-inbox ≠ on-TTY — run tty-inject")
    result.setdefault("lifecycle", "SPOOL_ONLY" if result.get("ok") else "TERMINAL_FAIL")
    result["sent_to_lane"] = False
    if act and result.get("ok"):
        from router.tty_inject import tty_inject

        lane = str(result.get("to_lane") or target)
        typed = tty_inject(lane, commit=True, message_id=result.get("message_id"))
        result["tty_inject"] = typed
        confirmed = bool(typed.get("cli_confirmed") or typed.get("already_typed"))
        result["cli_confirmed"] = confirmed
        result["sent_to_lane"] = confirmed
        result["lifecycle"] = "INJECTED" if confirmed else "SPOOL_ONLY"
        result["ok"] = confirmed
        result["sentence"] = (
            "on-TTY · cli_confirmed — INJECTED ≠ DONE"
            if confirmed
            else "sent-to-inbox ≠ on-TTY — tty-inject did not confirm"
        )
        result["next_verb"] = "write-inject" if confirmed else "tty-inject"
    from router.decision import decision, sentence_of

    wrap = decision(
        identity=result.get("message_id"),
        provenance="route.send",
        lifecycle=result.get("lifecycle"),
        next_verb=result.get("next_verb") or ("tty-inject" if result.get("ok") else "STOP"),
        stop_reason=None if result.get("sent_to_lane") else "SPOOL_ONLY",
        evidence=result,
    )
    wrap["sentence"] = result.get("sentence") or sentence_of(wrap)
    wrap["ok"] = result.get("ok")
    wrap["sent_to_lane"] = result.get("sent_to_lane")
    wrap["cli_confirmed"] = result.get("cli_confirmed")
    wrap["spool"] = True
    _print_json({**result, **{k: wrap[k] for k in ("schema", "sentence", "next_verb", "stop_reason") if k in wrap}})
    print(wrap["sentence"], file=sys.stderr)
    return 0 if result.get("ok") else 1


def cmd_execution(argv: list[str]) -> int:
    """Write/show ExecutionReceipt — lanes actually write this (WP3)."""
    usage = (
        "usage: router execution write <message_id> <lane> <LIFECYCLE> [--note TEXT] [--cj PATH]\n"
        "   or: router execution show <message_id>\n"
        f"LIFECYCLE: {'|'.join(sorted(LIFECYCLES))}"
    )
    if not argv or argv[0] in ("-h", "--help"):
        print(usage)
        return 0 if argv else 2
    op = argv[0]
    if op == "show":
        if len(argv) < 2:
            print(usage, file=sys.stderr)
            return 2
        rec = load_execution_receipt(argv[1])
        if not rec:
            print(json.dumps({"found": False, "message_id": argv[1]}, indent=2))
            return 1
        _print_json(rec)
        return 0
    if op == "write":
        if len(argv) < 4:
            print(usage, file=sys.stderr)
            return 2
        message_id, lane, lifecycle = argv[1], argv[2], argv[3]
        note = None
        cj_path = None
        i = 4
        while i < len(argv):
            if argv[i] == "--note" and i + 1 < len(argv):
                note = argv[i + 1]
                i += 2
                continue
            if argv[i] == "--cj" and i + 1 < len(argv):
                cj_path = Path(argv[i + 1])
                i += 2
                continue
            i += 1
        try:
            rec = write_execution_receipt(
                message_id=message_id,
                lane=lane,
                lifecycle=lifecycle,
                note=note,
            )
        except ValueError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 2
        if cj_path:
            bind_cj_execution_receipt(cj_path, rec.get("path") or "")
            rec["cj_bound"] = str(cj_path)
        _print_json(rec)
        return 0
    print(usage, file=sys.stderr)
    return 2


def cmd_wave(argv: list[str]) -> int:
    """Wave fan-out via route send + rollup (WP2)."""
    usage = (
        "usage: router wave inject <text|-> [--dry-run] [--lanes M-A0,M-C0,…]\n"
        "   or: router wave backfill-unrecorded\n"
        "law: wave inject loops `route send` — never bare `dev send`."
    )
    if not argv or argv[0] in ("-h", "--help"):
        print(usage)
        return 0 if argv else 2
    op = argv[0]
    if op == "backfill-unrecorded":
        out = backfill_unrecorded()
        _print_json(out)
        return 0 if out.get("ok") else 1
    if op == "inject":
        rest = argv[1:]
        dry = "--dry-run" in rest
        rest = [x for x in rest if x != "--dry-run"]
        lanes = None
        if "--lanes" in rest:
            i = rest.index("--lanes")
            if i + 1 >= len(rest):
                print(usage, file=sys.stderr)
                return 2
            lanes = [x.strip() for x in rest[i + 1].split(",") if x.strip()]
            rest = rest[:i] + rest[i + 2 :]
        if not rest:
            print(usage, file=sys.stderr)
            return 2
        if rest[0] == "-":
            text = sys.stdin.read()
        else:
            text = " ".join(rest)
        out = wave_inject(text, lanes=lanes, dry_run=dry)
        _print_json(out)
        return 0 if out.get("ok") or dry else 1
    print(usage, file=sys.stderr)
    return 2


def cmd_lane_send(argv: list[str]) -> int:
    """Bot/Owner lever: name a card → Mac codes TTY → land. Default commits."""
    usage = (
        "usage: lane-send <INSTRUCTION|LANE|PRED> [--dry-run] [--lane LANE]\n"
        "default: commit (this is the lever). --dry-run packages only.\n"
        "law: name a card from config/instructions/CATALOG.json. Mac codes TTY.\n"
        "     kernel `wf inject` is a different plane. INJECTED ≠ DONE."
    )
    if not argv or argv[0] in ("-h", "--help"):
        print(usage)
        return 0 if argv else 2
    from router.capability import require_runnable
    from router.smell import smell

    dead = require_runnable("lane-send")
    if dead:
        smell(reason=str(dead.get("reason") or "DEAD"), verb="lane-send")
        _print_json(dead)
        print(dead.get("sentence"), file=sys.stderr)
        return 1
    dry = "--dry-run" in argv
    rest = [a for a in argv if a not in ("--dry-run", "--commit", "-c")]
    lane = None
    if "--lane" in rest:
        i = rest.index("--lane")
        if i + 1 >= len(rest):
            print(usage, file=sys.stderr)
            return 2
        lane = rest[i + 1]
        rest = rest[:i] + rest[i + 2 :]
    if not rest:
        print(usage, file=sys.stderr)
        return 2
    if rest[0] == "catalog":
        _print_json(catalog_card())
        return 0
    rec = _ensure_decision("lane-send", lane_send(rest[0], commit=not dry, lane=lane))
    _emit_decision("lane-send", rec, key=str(lane or rec.get("lane") or ""))
    return 0 if rec.get("ok") else 1


def cmd_lane_receipt(argv: list[str]) -> int:
    key = argv[0] if argv else ""
    if not str(key).startswith("IR."):
        from router.decision import decision, sentence_of

        rec = decision(
            identity=key or None,
            provenance=None,
            lifecycle=None,
            next_verb="STOP",
            stop_reason="NAME_AN_ID",
        )
        rec["ok"] = False
        rec["sentence"] = sentence_of(rec)
        _print_json(rec)
        print(rec["sentence"], file=sys.stderr)
        return 1
    rec = lane_receipt(key)
    _print_json(rec)
    return 0 if rec.get("ok") else 1


def cmd_lane_wave(argv: list[str]) -> int:
    usage = (
        "usage: lane-wave [--dry-run] [--lanes A0,C0,…]\n"
        "concurrent 9-lane automation. not a DM. INJECTED ≠ DONE."
    )
    if argv and argv[0] in ("-h", "--help"):
        print(usage)
        return 0
    dry = "--dry-run" in argv
    rest = [a for a in argv if a != "--dry-run"]
    lanes = None
    if "--lanes" in rest:
        i = rest.index("--lanes")
        if i + 1 >= len(rest):
            print(usage, file=sys.stderr)
            return 2
        lanes = [x.strip() for x in rest[i + 1].split(",") if x.strip()]
    rec = fire_wave(commit=not dry, lanes=lanes)
    _emit("lane-wave", rec)
    return 0 if rec.get("ok") else 1


def cmd_lane_pulse(argv: list[str]) -> int:
    repair = "--repair" in argv
    act = "--act" in argv
    rec = pulse_wave(repair=repair, type_spool=act or repair)
    _emit("lane-pulse", rec)
    return 0


def cmd_lane_join(argv: list[str]) -> int:
    rec = join_wave()
    _emit("lane-join", rec)
    return 0 if rec.get("ok") else 1


def cmd_triad_fire(argv: list[str]) -> int:
    usage = (
        "usage: triad-fire [--dry-run] [--hourly] [--lanes A0,C0] [--force]\n"
        "rouse Mini roots. Default: all three in scope, skip already-current.\n"
        "--lanes A0 | A0,C0 | A0,C0,G0 (M-A0|… ok). --force re-attests a current root.\n"
        "Relay does not attest. Mini-only GREEN. current root is not a default fire."
    )
    if argv and argv[0] in ("-h", "--help"):
        print(usage)
        return 0
    dry = "--dry-run" in argv
    hourly = "--hourly" in argv
    force = "--force" in argv or "--all" in argv
    rest = [a for a in argv if a not in ("--dry-run", "--hourly", "--force", "--all")]
    lanes = None
    if "--lanes" in rest:
        i = rest.index("--lanes")
        if i + 1 >= len(rest):
            print(usage, file=sys.stderr)
            return 2
        lanes = rest[i + 1]
    rec = triad_fire(commit=not dry, hourly=hourly, lanes=lanes, force=force)
    if rec.get("block_reason") == "BAD_LANES":
        print(f"error: {rec.get('reason')}", file=sys.stderr)
        print(usage, file=sys.stderr)
        return 2
    _emit("triad-fire", rec)
    return 0 if rec.get("ok") or rec.get("skipped") else 1



def cmd_mcp_pane_reload(argv: list[str]) -> int:
    """Reload triad MCP on an existing Agentastic root pane. Default dry-run."""
    usage = (
        "usage: mcp-pane-reload [--act] [--attest] [--lanes A0,G0]\n"
        "Careful Agentastic triad MCP reload. Roots only A0|C0|G0.\n"
        "Default dry-run (plan only). --act kills agent + relaunches recovered argv.\n"
        "--attest types a short two-call aen_attest ask after MCP up.\n"
        "Never invent panes. Never AEN_ROOT_ID=M-*. INJECTED≠DONE. Relay does not attest."
    )
    if argv and argv[0] in ("-h", "--help"):
        print(usage)
        return 0
    act = "--act" in argv
    attest = "--attest" in argv
    rest = [a for a in argv if a not in ("--act", "--attest", "--dry-run")]
    lanes = None
    if "--lanes" in rest:
        i = rest.index("--lanes")
        if i + 1 >= len(rest):
            print(usage, file=sys.stderr)
            return 2
        lanes = rest[i + 1]
    rec = mcp_pane_reload(lanes=lanes, act=act, attest=attest)
    if rec.get("stop_reason") == "BAD_LANES":
        print(f"error: {rec.get('reason') or rec.get('stop_reason')}", file=sys.stderr)
        print(usage, file=sys.stderr)
        return 2
    _print_json(rec)
    sentence = rec.get("sentence")
    if sentence:
        print(sentence, file=sys.stderr)
    return 0 if rec.get("ok") else 1


def cmd_triad_status(argv: list[str]) -> int:
    for_id = None
    if "--for" in argv:
        i = argv.index("--for")
        if i + 1 < len(argv):
            for_id = argv[i + 1]
    rec = triad_status(for_id=for_id)
    _print_json(rec)
    sentence = rec.get("sentence")
    if sentence:
        print(sentence, file=sys.stderr)
    return 0 if rec.get("ok") else 1


def cmd_tty_inject(argv: list[str]) -> int:
    """Type the existing outbox TTY. Same card. Tail must prove it.

    `--spooled` types every current spool lane. Spool delivers; this hop moves.
    """
    usage = (
        "usage: tty-inject <LANE|--spooled> [--act] [--confirm] [--dry-run]\n"
        "default / --act: commit (type-only agent.send, also_inbox=false).\n"
        "--confirm: tail only. Stamp typed if payload is on TTY. Never send.\n"
        "each spool types its own standing card. --spooled = every current spool.\n"
        "--dry-run packages needles only — no RPC.\n"
        "law: same message_id. do not mint a card. typed ≠ ExecutionReceipt."
    )
    if not argv or argv[0] in ("-h", "--help"):
        print(usage)
        return 0 if argv else 2
    from router.capability import require_runnable
    from router.smell import smell

    dead = require_runnable("tty-inject")
    if dead:
        smell(reason=str(dead.get("reason") or "DEAD"), verb="tty-inject")
        _print_json(dead)
        print(dead.get("sentence"), file=sys.stderr)
        return 1
    dry = "--dry-run" in argv
    confirm = "--confirm" in argv
    rest = [a for a in argv if a not in ("--dry-run", "--commit", "-c", "--act", "--confirm")]
    if not rest:
        print(usage, file=sys.stderr)
        return 2
    if rest[0] in {"--spooled", "--all-spool", "--spool"}:
        rec = _ensure_decision("tty-inject", fire_spool(commit=not dry))
        _emit_decision("tty-inject", rec, key="spooled")
        return 0 if rec.get("ok") else 1
    rec = _ensure_decision(
        "tty-inject",
        tty_inject(rest[0], commit=not dry and not confirm, confirm_only=confirm),
    )
    _emit_decision("tty-inject", rec, key=str(rec.get("lane") or rest[0]))
    return 0 if rec.get("ok") else 1


def cmd_write_inject(argv: list[str]) -> int:
    """Type WRITE_RECEIPT. Same card. Lane writes the ER. Mini does not."""
    from router.write_inject import fire_write, write_inject  # noqa: E402

    usage = (
        "usage: write-inject <LANE|--due> [--act] [--dry-run]\n"
        "type WRITE_RECEIPT / RUN: gbotar0 route execution write …\n"
        "same message_id. Mini does not write the ExecutionReceipt.\n"
        "work card must already be typed. do not tight-resend."
    )
    if not argv or argv[0] in ("-h", "--help"):
        print(usage)
        return 0 if argv else 2
    from router.capability import require_runnable
    from router.smell import detect_ritual, smell

    dead = require_runnable("write-inject")
    if dead:
        smell(reason=str(dead.get("reason") or "DEAD"), verb="write-inject")
        _print_json(dead)
        print(dead.get("sentence"), file=sys.stderr)
        return 1
    dry = "--dry-run" in argv
    rest = [a for a in argv if a not in ("--dry-run", "--commit", "-c", "--act")]
    if not rest:
        print(usage, file=sys.stderr)
        return 2
    if rest[0] in {"--due", "--write-due", "--all"}:
        rec = _ensure_decision("write-inject", fire_write(commit=not dry))
        _emit_decision("write-inject", rec, key="write-due")
        return 0 if rec.get("ok") else 1
    rec = write_inject(rest[0], commit=not dry)
    if detect_ritual(str(rec.get("reason") or "") + " " + str(rec.get("law") or "")):
        smell(reason="ritual token in write-inject result", verb="write-inject")
    _emit_decision("write-inject", rec, key=str(rec.get("lane") or rest[0]))
    return 0 if rec.get("ok") else 1


def cmd_incoming(argv: list[str]) -> int:
    archive = "--archive" in argv
    rest = [a for a in argv if a != "--archive"]
    if archive:
        rec = look_incoming_archive()
        _print_json(rec)
        print(
            f"incoming_archive: incoming_total={rec.get('incoming_total', 0)} "
            f"aged={rec.get('aged_n', 0)}",
            file=sys.stderr,
        )
        return 0 if rec.get("ok") else 1
    rec = look_incoming(rest[0] if rest else "")
    from router.decision import decision, sentence_of

    wrap = decision(
        identity=rest[0] if rest else rec.get("identity"),
        provenance="incoming",
        lifecycle=None,
        next_verb="STOP",
        stop_reason="LOOK_ONLY",
        evidence=rec,
    )
    wrap["sentence"] = rec.get("sentence") or sentence_of(wrap)
    wrap["ok"] = rec.get("ok", True)
    _print_json(wrap)
    if wrap.get("sentence"):
        print(wrap["sentence"], file=sys.stderr)
    for line in rec.get("sentences") or []:
        print(line, file=sys.stderr)
    return 0 if rec.get("ok") else 1


def cmd_face_help(argv: list[str]) -> int:
    from router.capability import face_help

    print(face_help(), end="")
    return 0


def cmd_buried(argv: list[str]) -> int:
    """Peer form of a buried verb. Capability stays behind look."""
    from router.decision import decision, sentence_of

    name = (argv[0] if argv else "").strip() or "—"
    rec = decision(
        identity=None,
        provenance="look",
        lifecycle="BURIED",
        next_verb="STOP",
        stop_reason="BURIED",
        verb=name,
        look=f"gbotar0 look {name}",
        law="Capability stays behind look. Not a peer door.",
    )
    rec["sentence"] = f"BURIED · use: gbotar0 look {name} · next=STOP"
    rec["ok"] = False
    _print_json(rec)
    print(rec["sentence"], file=sys.stderr)
    return 2


def cmd_look_list(argv: list[str]) -> int:
    from router.capability import buried_list

    print(buried_list(), end="")
    return 0


def cmd_default_face(argv: list[str]) -> int:
    from router.capability import face_help, matrix

    print(face_help(), end="")
    rec = matrix()
    dead = rec.get("dead") or []
    if dead:
        print("DEAD: " + ", ".join(dead), file=sys.stderr)
        return 1
    return 0


def cmd_debt(argv: list[str]) -> int:
    """LOOK live debt. Aged UNRECORDED stays behind --archive."""
    archive = "--archive" in argv
    rest = [a for a in argv if a != "--archive"]
    lane = None
    if "--lane" in rest:
        i = rest.index("--lane")
        if i + 1 < len(rest):
            lane = rest[i + 1]
    elif rest and not str(rest[0]).startswith("-"):
        lane = rest[0]
    measure = HERE.parent / "measure"
    if str(measure) not in sys.path:
        sys.path.insert(0, str(measure))
    try:
        from chase import route_debt  # type: ignore
    except Exception as exc:
        from router.capability import can
        from router.decision import decision, sentence_of

        rec = decision(
            identity=None,
            provenance="route-debt",
            lifecycle="DEAD",
            next_verb="STOP",
            stop_reason="DEAD_VERB",
            reason=f"{type(exc).__name__}: {exc}",
        )
        rec["ok"] = False
        rec["sentence"] = sentence_of(rec)
        rec["can"] = can("route-debt")
        _print_json(rec)
        print(rec["sentence"], file=sys.stderr)
        return 1

    rec = route_debt(lane=lane, archive=archive)
    _print_json(rec)
    sentence = rec.get("sentence")
    if sentence:
        print(sentence, file=sys.stderr)
    rows = rec.get("rows") or []
    if rows and archive:
        print("card\tlane\tland_ack\ter\tage_s\tnext", file=sys.stderr)
        for r in rows:
            print(
                f"{r.get('card')}\t{r.get('lane')}\t{r.get('land_ack')}\t"
                f"{r.get('er')}\t{r.get('age_s')}\t{r.get('next')}",
                file=sys.stderr,
            )
    return 0 if rec.get("ok") else 1


def cmd_land(argv: list[str]) -> int:
    from router.land import land

    if not argv or argv[0] in ("-h", "--help"):
        print("usage: land <message_id>  # LOOK. spool|typed|prompt-miss|ER|one next. no mint")
        return 0 if argv else 2
    rec = land(argv[0])
    _print_json(rec)
    if rec.get("sentence"):
        print(rec["sentence"], file=sys.stderr)
    return 0 if rec.get("ok") else 1


def cmd_open_body(argv: list[str]) -> int:
    from router.open_body import open_body

    if argv and argv[0] in ("-h", "--help"):
        print("usage: open-body [S13B]  # LOOK. pin + print commission body. cite ≠ open")
        return 0
    rec = open_body(argv[0] if argv else "S13B")
    _print_json(rec)
    if rec.get("sentence"):
        print(rec["sentence"], file=sys.stderr)
    return 0 if rec.get("ok") else 1


def cmd_pin(argv: list[str]) -> int:
    from router.pin import pin

    usage = "usage: pin <path> --expect <sha> [--assert key=value] [--only DIR NAME]"
    if not argv or argv[0] in ("-h", "--help"):
        print(usage)
        return 0 if argv else 2
    path = argv[0]
    expect = None
    asserts: list[str] = []
    only_dir = only_name = None
    i = 1
    while i < len(argv):
        a = argv[i]
        if a == "--expect" and i + 1 < len(argv):
            expect = argv[i + 1]
            i += 2
            continue
        if a == "--assert" and i + 1 < len(argv):
            asserts.append(argv[i + 1])
            i += 2
            continue
        if a.startswith("--assert="):
            asserts.append(a.split("=", 1)[1])
            i += 1
            continue
        if a == "--only" and i + 2 < len(argv):
            only_dir, only_name = argv[i + 1], argv[i + 2]
            i += 3
            continue
        i += 1
    if expect is None and not asserts and not only_dir:
        print(usage, file=sys.stderr)
        return 2
    rec = pin(path, expect=expect, asserts=asserts, only_dir=only_dir, only_name=only_name)
    _print_json(rec)
    if rec.get("sentence"):
        print(rec["sentence"], file=sys.stderr)
    return 0 if rec.get("match") else 1


def cmd_can(argv: list[str]) -> int:
    from router.capability import can, matrix

    if not argv or argv[0] in {"--matrix", "-a", "--all"}:
        rec = matrix()
        _print_json(rec)
        for row in rec.get("rows") or []:
            print(f"{row.get('state')} {row.get('verb')} — {row.get('reason')}", file=sys.stderr)
        return 0
    rec = can(argv[0])
    _print_json(rec)
    print(f"{rec.get('state')} {rec.get('verb')} — {rec.get('reason')}", file=sys.stderr)
    return 0 if rec.get("runnable") else 1


def cmd_receipt_gap(argv: list[str]) -> int:
    key = argv[0] if argv else ""
    if not str(key).startswith("IR."):
        from router.decision import decision, sentence_of

        rec = decision(
            identity=key or None,
            provenance=None,
            lifecycle=None,
            next_verb="STOP",
            stop_reason="NAME_AN_ID",
        )
        rec["ok"] = False
        rec["sentence"] = sentence_of(rec)
        _print_json(rec)
        print(rec["sentence"], file=sys.stderr)
        return 1
    rec = receipt_gap(key)
    from router.decision import decision, map_next, sentence_of

    nxt = map_next(rec.get("next"))
    wrap = decision(
        identity=key,
        provenance="receipt-gap",
        lifecycle=str((rec.get("proofs") or {}).get("execution", {}).get("lifecycle") or rec.get("earliest_gap") or "—"),
        next_verb=nxt,
        stop_reason=None if nxt != "STOP" else (rec.get("reason") or rec.get("earliest_gap")),
        evidence=rec,
    )
    wrap["sentence"] = sentence_of(wrap)
    _print_json(wrap)
    print(wrap["sentence"], file=sys.stderr)
    return 0 if rec.get("ok") is not False else 1


def cmd_state_delta(argv: list[str]) -> int:
    rec = state_delta(snapshot="--snapshot" in argv)
    _print_json(rec)
    return 0


def cmd_successor_preview(argv: list[str]) -> int:
    rec = successor_preview(argv[0] if argv else None)
    _print_json(rec)
    return 0


def cmd_resume_check(argv: list[str]) -> int:
    rec = resume_check()
    _print_json(rec)
    return 0


def cmd_sequence(argv: list[str]) -> int:
    from sequences.cli import main as seq_main

    return seq_main(argv)


COMMANDS = {
    "rebind": cmd_rebind,
    "send": cmd_send,
    "lane-send": cmd_lane_send,
    "lanesend": cmd_lane_send,
    "lane-receipt": cmd_lane_receipt,
    "lane-wave": cmd_lane_wave,
    "lanewave": cmd_lane_wave,
    "lane-pulse": cmd_lane_pulse,
    "lanepulse": cmd_lane_pulse,
    "lane-join": cmd_lane_join,
    "lanejoin": cmd_lane_join,
    "triad-fire": cmd_triad_fire,
    "triadfire": cmd_triad_fire,
    "mcp-pane-reload": cmd_mcp_pane_reload,
    "mcppanereload": cmd_mcp_pane_reload,
    "mcp_pane_reload": cmd_mcp_pane_reload,
    "triad-status": cmd_triad_status,
    "incoming": cmd_incoming,
    "debt": cmd_debt,
    "tty-inject": cmd_tty_inject,
    "ttyinject": cmd_tty_inject,
    "tty_inject": cmd_tty_inject,
    "write-inject": cmd_write_inject,
    "writeinject": cmd_write_inject,
    "write_inject": cmd_write_inject,
    "land": cmd_land,
    "pin": cmd_pin,
    "open-body": cmd_open_body,
    "open_body": cmd_open_body,
    "openbody": cmd_open_body,
    "can": cmd_can,
    "face-help": cmd_face_help,
    "look-list": cmd_look_list,
    "buried": cmd_buried,
    "default-face": cmd_default_face,
    "receipt-gap": cmd_receipt_gap,
    "receipt_gap": cmd_receipt_gap,
    "state-delta": cmd_state_delta,
    "state_delta": cmd_state_delta,
    "successor-preview": cmd_successor_preview,
    "successor_preview": cmd_successor_preview,
    "resume-check": cmd_resume_check,
    "resume_check": cmd_resume_check,
    "sequence": cmd_sequence,
    "orient": lambda argv: cmd_sequence(["orient", *argv]),
    "execution": cmd_execution,
    "wave": cmd_wave,
    "registry": cmd_registry,
    "verify": cmd_verify,
    "resolve": cmd_resolve,
    "envelope": cmd_envelope,
    "inject": cmd_inject,
    "card": cmd_card,
    "join": cmd_join,
}


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print(
            "usage: router <registry|verify|resolve|envelope|inject|send|rebind|"
            "lane-send|lane-wave|lane-pulse|lane-join|lane-receipt|"
            "triad-fire|mcp-pane-reload|triad-status|incoming|debt|tty-inject|write-inject|land|pin|can|receipt-gap|state-delta|"
            "successor-preview|resume-check|sequence|orient|"
            "execution|wave|card|join> …"
        )
        return 2
    fn = COMMANDS.get(sys.argv[1])
    if not fn:
        print(f"unknown: {sys.argv[1]}", file=sys.stderr)
        return 2
    return fn(sys.argv[2:])


if __name__ == "__main__":
    raise SystemExit(main())
