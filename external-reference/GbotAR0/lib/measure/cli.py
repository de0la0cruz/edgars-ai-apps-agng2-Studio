#!/usr/bin/env python3
"""gbotar0 measure-plane commands."""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))  # lib/ so `maps` resolves

from engine import (  # noqa: E402
    HOME,
    annotate_reuse,
    ensure_fresh,
    latest_age_seconds,
    load_bind,
    load_latest,
    measure,
    write_measure,
)
from render import render_all, row_by_id  # noqa: E402


def _last_send_for_banner() -> dict:
    from surface import LAST_SEND  # type: ignore

    if not LAST_SEND.is_file():
        return {}
    try:
        data = json.loads(LAST_SEND.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def _print_measure_banner(payload: dict) -> None:
    reused = bool(payload.get("reuse"))
    age = payload.get("age_s")
    ttl = payload.get("ttl_seconds")
    if reused:
        print(f"reuse=true age_s={age} ttl={ttl}")
    else:
        print("reuse=false")
    print(f"measured_at={payload.get('measured_at')}")
    print(f"digest={payload.get('digest')}")
    print(f"rows={len(payload.get('rows') or [])}")
    from surface import inbox_now_line  # type: ignore

    inbox = payload.get("inbox") or {}
    print(inbox_now_line(inbox, _last_send_for_banner()))
    if inbox:
        print(
            f"incoming_archive: archive_total={inbox.get('incoming_total', 0)} "
            f"(LOOK: gbotar0 incoming --archive)"
        )


def cmd_measure(argv: list[str]) -> int:
    # measure = sample. --reuse is the explicit cache path (renders already use TTL).
    if "--reuse" in argv:
        payload = ensure_fresh()
    else:
        payload = measure()
        write_measure(payload)
        bind = load_bind()
        ttl = int(bind.get("measure_ttl_seconds", 900))
        payload = annotate_reuse(payload, False, 0.0, ttl)
    render_all(payload)
    _print_measure_banner(payload)
    return 0


def cmd_render(argv: list[str]) -> int:
    payload = load_latest()
    if not payload:
        print("no LATEST.json — run gbotar0 measure", file=sys.stderr)
        return 1
    info = render_all(payload)
    print(json.dumps(info, indent=2))
    return 0


def cmd_sectors(argv: list[str]) -> int:
    stale = "--stale" in argv
    if "--fresh" in argv or "--force" in argv or "-f" in argv:
        payload = measure()
        write_measure(payload)
    elif stale:
        payload = load_latest()
    else:
        payload = ensure_fresh()
    if not payload:
        payload = measure()
        write_measure(payload)
    render_all(payload, show_parked=("--all" in argv or "--parked" in argv))
    _print_measure_banner(payload)
    print((HOME / "state/sectors/SECTORS_20.MAP.md").read_text())
    return 0


def cmd_now(argv: list[str]) -> int:
    payload = ensure_fresh()
    render_all(payload)
    _print_measure_banner(payload)
    print((HOME / "state/NOW.md").read_text())
    return 0


def cmd_blockers(argv: list[str]) -> int:
    payload = ensure_fresh()
    render_all(payload)
    print("===== S13 =====")
    print((HOME / "state/blockers/S13_CHAIN_START.md").read_text())
    print("===== S13B =====")
    print((HOME / "state/blockers/S13B_PARENT.md").read_text())
    return 0


def cmd_status(argv: list[str]) -> int:
    payload = ensure_fresh()
    render_all(payload)
    print("===== NOW =====")
    print((HOME / "state/NOW.md").read_text())
    print("===== HOLDS (Owner-authored) =====")
    print((HOME / "state/HOLDS.md").read_text())
    print("===== CRITICAL PATH =====")
    print((HOME / "state/CRITICAL_PATH.md").read_text())
    return 0


def cmd_doctor(argv: list[str]) -> int:
    deep = "--deep" in argv or True
    bind = load_bind()
    payload = ensure_fresh()
    age = latest_age_seconds()
    ttl = int(bind.get("measure_ttl_seconds", 900))
    errs = []
    print(f"home={HOME}")
    print(f"worktree={bind['worktree']}")
    print(f"sealed={bind['sealed_node_home']}")
    _print_measure_banner(payload or {})
    if not Path(bind["worktree"]).is_dir():
        errs.append("worktree missing")
    if not Path(bind["sealed_node_home"]).is_dir():
        errs.append("sealed home missing")
    if payload is None:
        errs.append("LATEST missing")
    elif age is not None and age > ttl:
        errs.append(f"LATEST stale age={age:.0f}s ttl={ttl}")
    else:
        print(f"LATEST: ok age={age:.0f}s digest={payload.get('digest', '')[:16]}")
    if not (HOME / "config/probes/SECTORS_20.PROBES.json").exists():
        errs.append("probes missing")
    s12a = row_by_id(payload or {}, "S12A")
    if s12a:
        for p in s12a.get("predicates") or []:
            if p["name"] == "machine_def":
                print(f"S12A machine_def: {p['value']} sha={(p.get('sha256') or '')[:16]}")
    s13 = row_by_id(payload or {}, "S13")
    if s13:
        print(f"S13: {s13.get('state')}")
    s13b = row_by_id(payload or {}, "S13B")
    if s13b:
        print(f"S13B: {s13b.get('state')}")
    if errs:
        for e in errs:
            print(f"FAIL: {e}")
        return 1
    try:
        from inboxes import load_inboxes

        ib = load_inboxes(HOME) or (payload or {}).get("inbox")
        if ib:
            from surface import inbox_now_line  # type: ignore

            print(f"inboxes: {inbox_now_line(ib, _last_send_for_banner())}")
            print(
                f"inboxes detail: morn_ready={ib.get('morn_ready_total', 0)} "
                f"inject_ready_scoped={ib.get('ready_total', 0)} "
                f"fresh24h={ib.get('incoming_fresh_24h_total', 0)} "
                f"inject_lanes={','.join(ib.get('inject_ready_lanes') or []) or '—'}"
            )
            print(
                f"incoming_archive: archive_total={ib.get('incoming_total', 0)} "
                f"(LOOK: gbotar0 incoming --archive)"
            )
            if ib.get("owner_inject_ready_total"):
                print(
                    "DO NOW pin: Owner inject (*OWNER_INJECT*.ready only; "
                    "a chase .ready is not an Owner packet) — read-only; do not drain"
                )
    except Exception as e:
        print(f"inboxes: unreadable {e}")
    try:
        from flap import render_flap_line  # type: ignore
        from surface import _mini_link_block  # type: ignore

        mini = _mini_link_block()
        print(render_flap_line(mini.get("flap")))
    except Exception as e:
        print(f"mini-flap: unreadable {e}")
    try:
        from mirror_receipt import mirror_stale_report

        rep = mirror_stale_report(HOME)
        flags = ",".join(rep.get("flags") or []) or "ok"
        print(f"mirror-receipt: app={rep.get('app_version')} flags={flags}")
        if rep.get("stale"):
            print("MIRROR_STALE")
    except Exception as e:
        print(f"mirror-receipt: {e}")
    mirror = HOME / "state/mirror/LATEST.json"
    if mirror.exists():
        try:
            md = json.loads(mirror.read_text(encoding="utf-8"))
            print(f"mirror: ok digest={str(md.get('digest') or '')[:16]} workflows={md.get('workflow_count')} dirty={((md.get('git') or {}).get('dirty_count'))}")
        except Exception as e:
            print(f"mirror: unreadable {e}")
    else:
        print("mirror: UNMEASURED (run gbotar0 measure or gbotar0 tree)")
    nxt = HOME / "state/jumps/NEXT.md"
    if nxt.exists():
        print("next-jump: state/jumps/NEXT.md")
    wf = HOME / "state/writeforward/LATEST.json"
    try:
        sys.path.insert(0, str(HOME / "lib/writeforward"))
        from watch import status as wf_status  # type: ignore

        st = wf_status()
        run = "running" if st.get("running") else "stopped"
        print(
            f"write-forward: {run} pid={st.get('pid')} mode={st.get('last_mode')} "
            f"events={st.get('last_events')} admit={st.get('admit_reason')}"
        )
    except Exception as e:
        if wf.exists():
            print(f"write-forward: ledger present ({e})")
        else:
            print("write-forward: not started (gbotar0 watch start)")
    app_triad = Path(bind["worktree"]) / "WORKFLOWS/app-triad-context-bridge/src/server.py"
    if app_triad.is_file():
        print("app-triad: windows ready (gbotar0 → AG:NG-2 READ_ONLY)")
    else:
        print("app-triad: MISSING server")
    print("doctor: ok (not GREEN, not LIVE, not activation)")
    try:
        sys.path.insert(0, str(HOME / "lib/leverage"))
        from instruct import play_from_jump, render_play  # type: ignore
        from jumps import critical_jumps, first_move  # type: ignore

        nxt = first_move(critical_jumps(payload))
        print()
        print(render_play(play_from_jump(nxt), heading="DO NOW (doctor)"))
    except Exception as e:
        print(f"play: unavailable ({e})")
    return 0


def cmd_namespace(argv: list[str]) -> int:
    print("# namespace-check (Map A vs Map B)")
    print("Bare 'Sector 9' without agent-peer-fabric / S15A is invalid.")
    print("Bare 'Sector 10' without computer-use-custody / S15B is invalid.")
    print("S14.2 APORIA ≠ RASe literary aporias in .context/aphorism-14-run.")
    print("S12 ≠ S12A.")
    print("OK — doctrine on disk: topology/NAMESPACES.md")
    return 0


def cmd_inject_queue(argv: list[str]) -> int:
    box = HOME / "inbox-outbox"
    print("# inject-queue — tower OUTBOX (inbox-outbox/), not Agentastic lane inboxes")
    print("Authorship, not addressing. pending/sent/acked are empty by design.")
    print("A content scan for M-A0 here finds M-A0-authored files, not work waiting on M-A0.")
    print("Lane inboxes: gbotar0 inboxes  (or gbotar0 measure → state/inbox/LATEST.json)")
    if not box.exists():
        print("(no inbox-outbox)")
        return 0
    files = sorted([p for p in box.iterdir() if p.is_file() and not p.name.endswith(".sha256")])
    print(f"outbox_files={len(files)} (flat dir; not a pending inbox)")
    for p in files[:40]:
        print(f"- {p.name}")
    return 0


def cmd_inboxes(argv: list[str]) -> int:
    from inboxes import load_inboxes, measure_inboxes, render_inboxes_md, write_inboxes

    bind = load_bind()
    if "--stale" in argv:
        payload = load_inboxes(HOME)
        if not payload:
            print("no state/inbox/LATEST.json — run gbotar0 measure or gbotar0 inboxes", file=sys.stderr)
            return 1
    else:
        measured_at = (load_latest() or {}).get("measured_at")
        from engine import _iso

        payload = measure_inboxes(bind["worktree"], measured_at or _iso())
        write_inboxes(payload, HOME)
    print(render_inboxes_md(payload))
    return 0


def cmd_stamp_check(argv: list[str]) -> int:
    print("# stamp-check")
    print("UNMEASURED: no automatic scan of untagged zsh owner-approve ids in this cut.")
    print("Owner HOLDs bind. Tower does not stamp LIVE.")
    return 0


def cmd_receipts_index(argv: list[str]) -> int:
    rebuild_receipts_index()
    idx = json.loads((HOME / "receipts/INDEX.json").read_text())
    print(f"receipts_indexed={idx.get('count')} digest={idx.get('digest', '')[:16]}")
    return 0


def rebuild_receipts_index() -> None:
    import hashlib
    rec = HOME / "receipts"
    items = []
    if rec.exists():
        for p in sorted(rec.iterdir()):
            if not p.is_file() or p.name.endswith(".sha256") or p.name == "INDEX.json":
                continue
            items.append({
                "name": p.name,
                "path": str(p),
                "bytes": p.stat().st_size,
                "mtime": p.stat().st_mtime,
            })
    blob = json.dumps(items, sort_keys=True).encode()
    idx = {
        "schema": "gbotar0.receipts.index/1.0",
        "count": len(items),
        "digest": hashlib.sha256(blob).hexdigest(),
        "items": items,
        "note": "Shelf index. Sector+predicate binding is via measure receipts, not filename count.",
    }
    (HOME / "receipts/INDEX.json").write_text(json.dumps(idx, indent=2) + "\n", encoding="utf-8")



def _flag_value(argv: list[str], name: str) -> str | None:
    if name not in argv:
        return None
    i = argv.index(name)
    if i + 1 >= len(argv) or str(argv[i + 1]).startswith("-"):
        return None
    return argv[i + 1]


def cmd_summon(argv: list[str]) -> int:
    """One card. --slim is a projection. Bare stays --full until Owner flips."""
    import os

    force = any(a in ("--force", "-f", "--measure") for a in argv)
    want_json = "--json" in argv
    want_slim = "--slim" in argv
    want_full = "--full" in argv
    lane = _flag_value(argv, "--lane")
    env = (os.environ.get("GBOTAR0_SUMMON") or "").strip().lower()
    mode = "full"
    if want_slim and not want_full:
        mode = "slim"
    elif not want_slim and not want_full and env == "slim":
        mode = "slim"
    from surface import (  # type: ignore
        SUMMON_JSON,
        SUMMON_MD,
        SUMMON_SLIM_JSON,
        SUMMON_SLIM_MD,
        project_slim,
        write_summon,
    )

    card = write_summon(force_measure=force, lane=lane)
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        from aide.load import prove_load

        face = "Owner" if mode == "full" else "Relay"
        card["aide_load"] = prove_load(face, slim=mode == "slim")
    except Exception:
        card["aide_load"] = {"ok": False, "block_reason": "AIDE_LOAD_UNPROVEN"}
    if mode == "slim":
        slim = project_slim(card, lane=lane)
        try:
            sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
            from router.decision import decision, sentence_of
        except Exception:
            from decision import decision, sentence_of  # type: ignore

        do_now = slim.get("do_now")
        wrap = decision(
            identity=str(do_now) if do_now else None,
            provenance="summon",
            lifecycle=None,
            next_verb="STOP",
            stop_reason=None if do_now else "NO_OWED",
            evidence={"slim": slim},
        )
        wrap["sentence"] = sentence_of(wrap)
        if want_json:
            print(json.dumps({**wrap, "slim": slim}, indent=2))
        else:
            print(SUMMON_SLIM_MD.read_text(encoding="utf-8"))
            print(wrap["sentence"], file=sys.stderr)
        return 0
    if want_json:
        print(json.dumps(card, indent=2))
        return 0
    print(SUMMON_MD.read_text(encoding="utf-8"))
    alerts = card.get("alerts") or []
    if alerts:
        print("alerts:", "; ".join(str(a) for a in alerts))
    _ = (SUMMON_JSON, SUMMON_SLIM_JSON)
    return 0


def cmd_host_pulse(argv: list[str]) -> int:
    """LOOK only. Same host object as summon --slim. Not a second preflight."""
    from surface import host_pulse_card  # type: ignore

    rec = host_pulse_card()
    print(json.dumps(rec, indent=2))
    return 0


def cmd_may_act(argv: list[str]) -> int:
    """LOOK act-gate. ALLOW | HOLD | BLOCK. Does not Jump or inject."""
    from may_act import list_intents, may_act  # type: ignore

    if "--list" in argv or (argv and argv[0] in ("--list", "list")):
        listed = list_intents()
        if "--json" in argv:
            print(json.dumps(listed, indent=2))
        else:
            print("LOOK:", " ".join(listed["look"]))
            print("ACT:", " ".join(listed["act"]))
            print("example:", listed["example"])
        return 0
    intent_parts: list[str] = []
    lane = _flag_value(argv, "--lane")
    target = _flag_value(argv, "--target")
    join_path = _flag_value(argv, '--continuation-join')
    join_sha = _flag_value(argv, '--join-sha')
    skip_next = False
    for i, a in enumerate(argv):
        if skip_next:
            skip_next = False
            continue
        if a in ("--lane", "--target", '--continuation-join', '--join-sha'):
            skip_next = True
            continue
        if a.startswith("-"):
            continue
        if a in {lane, target}:
            continue
        intent_parts.append(a)
    intent = " ".join(intent_parts) or None
    if not intent:
        print(
            "usage: may-act <intent> [--lane LANE] [--target PATH]\n"
            "   or: may-act --list\n"
            "example: gbotar0 may-act tty-inject --lane G0",
            file=sys.stderr,
        )
        listed = list_intents()
        print("LOOK:", " ".join(listed["look"]), file=sys.stderr)
        print("ACT:", " ".join(listed["act"]), file=sys.stderr)
        return 2

    if join_path or join_sha:
        if not join_path or not join_sha:
            print('both --continuation-join and --join-sha required',file=sys.stderr)
            return 2
        try:
            join_ref={'path':join_path,'file_sha256':join_sha,'bytes':Path(join_path).stat().st_size}
            rec = may_act(intent,lane=lane,target=target,continuation_join=join_ref)
        except OSError as exc:
            print(str(exc),file=sys.stderr);return 2
    else:
        rec = may_act(intent, lane=lane, target=target)
    try:
        from router.decision import decision, sentence_of
    except Exception:
        from decision import decision, sentence_of  # type: ignore

    wrap = decision(
        identity=rec.get("identity") or intent,
        provenance="may-act",
        lifecycle=rec.get("lifecycle") or rec.get("verdict"),
        next_verb=rec.get("next_verb") or "STOP",
        stop_reason=rec.get("stop_reason"),
        evidence=rec,
    )
    wrap["sentence"] = rec.get("sentence") or sentence_of(wrap)
    wrap["ok"] = rec.get("ok", True)
    print(json.dumps(wrap, indent=2))
    print(wrap.get("sentence") or f"{rec.get('verdict')}: {rec.get('reason')}", file=sys.stderr)
    return 0


def cmd_wave(argv: list[str]) -> int:
    """Owner-wave as data. Subcommands: show|seed|open|close."""
    import sys
    sys.path.insert(0, str(HOME / "lib/leverage"))
    from wave import (  # type: ignore
        WAVE_PATH,
        close_wave,
        load_wave,
        open_wave,
        render_wave_md,
        seed_wave,
        wave_is_open,
    )

    sub = (argv[0] if argv else "show").lower()
    if sub in ("seed", "init"):
        w = seed_wave(force="--force" in argv or "-f" in argv, status="OPEN")
    elif sub == "open":
        w = open_wave()
    elif sub == "close":
        w = close_wave()
    else:
        w = load_wave() or seed_wave()
    print(render_wave_md(w))
    print(f"path={WAVE_PATH} open={wave_is_open(w)}")
    return 0

def cmd_reconcile(argv: list[str]) -> int:
    from reconcile import cmd_reconcile as _run  # type: ignore

    return _run(argv)


def cmd_assets(argv: list[str]) -> int:
    from assets import cmd_assets as _run  # type: ignore

    return _run(argv)


COMMANDS = {
    "measure": cmd_measure,
    "render": cmd_render,
    "sectors": cmd_sectors,
    "now": cmd_now,
    "blockers": cmd_blockers,
    "status": cmd_status,
    "doctor": cmd_doctor,
    "namespace-check": cmd_namespace,
    "inject-queue": cmd_inject_queue,
    "inboxes": cmd_inboxes,
    "stamp-check": cmd_stamp_check,
    "receipts-index": cmd_receipts_index,
    "summon": cmd_summon,
    "wave": cmd_wave,
    "may-act": cmd_may_act,
    "mayact": cmd_may_act,
    "host-pulse": cmd_host_pulse,
    "hostpulse": cmd_host_pulse,
    "reconcile": cmd_reconcile,
    "assets": cmd_assets,
}


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print(
            "usage: cli.py <measure|render|sectors|now|blockers|status|doctor|"
            "namespace-check|inject-queue|inboxes|stamp-check|receipts-index|"
            "summon|wave|may-act|host-pulse|reconcile|assets>"
        )
        return 2
    cmd = sys.argv[1]
    fn = COMMANDS.get(cmd)
    if not fn:
        print(f"unknown: {cmd}", file=sys.stderr)
        return 2
    return fn(sys.argv[2:])


if __name__ == "__main__":
    raise SystemExit(main())
