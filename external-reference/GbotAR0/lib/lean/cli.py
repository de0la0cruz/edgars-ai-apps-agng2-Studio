"""gbotar0 lean — low-token chase + provider watch."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOME = HERE.parents[1]
sys.path.insert(0, str(HOME / "lib"))

from lean.chase import poll_active, poll_once, run_quiet, start_chase, watch_ids, write_face_ping_stub  # noqa: E402
from lean.front_run import close_report, face_lines, front_run, register_set
from lean.beats import after_holds, second_look
from lean.provider_rotate import advance, open_watcher, peek_next  # noqa: E402


def _print(obj: object) -> None:
    print(json.dumps(obj, indent=2, default=str))


def _flag(argv: list[str], name: str) -> bool:
    return name in argv


def _opt(argv: list[str], name: str) -> str:
    if name in argv:
        i = argv.index(name)
        if i + 1 < len(argv):
            return argv[i + 1]
    return ""


def _main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or any(a in {"-h", "--help", "help"} for a in argv):
        print(
            "gbotar0 lean start|register|active|front-run|poll|run|close|ping|provider-watch\n"
            "  lean start --id ID --pin PATH --expect SHA --act [--run-id ID] [--ir ID] [--next EXACT]\n"
            "  lean poll [--id ID] [--verbose] [--look]  # quiet, local notification cursor only\n"
            "  start receipt options: --receipt ABS_PATH [--receipt-sha SHA | --receipt-sha-file ABS_PATH] [--lane C0]\n"
            "  lean register --file WATCHSET --expect SHA [--act]  # preview first; exact run/IR/lane\n"
            "  lean active | lean front-run [--id ID] [--look] [--clock-stop] [--verbose]\n"
            "  lean close [--run-id RUN]  # read-only measured wave reports\n"
            "  lean after-holds --expect SHA [--act] | second-look --wave ID --ids ID,ID [--act]\n"
            "  lean run --act [--id ID] [--interval 30] [--max 600]\n"
            "  lean ping --id ID --kind DONE|BLOCKER --act [--path P] [--sha S]\n"
            "  lean provider-watch --id ID [--act] [--expect SHA]\n"
            "  lean next-cu | lean advance-cu --act\n"
            "Law: silence until receipt change · INJECTED≠DONE · no invent GREEN · no model clock"
        )
        return 0 if argv else 2
    cmd = argv[0].strip().lower()
    rest = argv[1:]
    options = {
        "start": {"--id", "--chase", "--pin", "--expect", "--run-id", "--ir", "--next", "--receipt", "--receipt-sha", "--receipt-sha-file", "--lane", "--terminal-class"},
        "after-holds": {"--expect"}, "second-look": {"--wave", "--ids"},
        "register": {"--file", "--expect"}, "front-run": {"--id"}, "active": set(), "close": {"--run-id"},
        "poll": {"--id"}, "run": {"--id", "--interval", "--max"},
        "ping": {"--id", "--kind", "--path", "--sha", "--note", "--terminal"},
        "provider-watch": {"--id", "--expect"}, "watch-provider": {"--id", "--expect"},
        "cu-watch": {"--id", "--expect"}, "advance-cu": {"--used"}, "rotate": {"--used"},
        "next-cu": set(), "peek-cu": set(),
    }
    if cmd not in options:
        raise ValueError("UNKNOWN_COMMAND")
    i = 0
    while i < len(rest):
        flag = rest[i]
        if flag in {"--act", "--look"} or (cmd in {"poll", "front-run", "run"} and flag == "--verbose") or (cmd == "front-run" and flag == "--clock-stop"):
            i += 1
        elif flag in options[cmd] and i + 1 < len(rest) and not rest[i + 1].startswith("--"):
            i += 2
        else:
            raise ValueError("UNKNOWN_OPTION_OR_MISSING_VALUE")
    act = _flag(rest, "--act")
    look = bool(os.environ.get("GBOTAR0_LOOK")) or _flag(rest, "--look")
    if look and (act or cmd in {"start", "ping", "advance-cu", "rotate"}):
        _print({"ok": False, "reason": "LOOK_FORBIDS_WRITE"})
        return 2
    if cmd in {"start", "ping", "advance-cu", "rotate"} and not act:
        _print({"ok": False, "reason": "EXPLICIT_ACT_REQUIRED"})
        return 2
    if cmd == "register":
        result = register_set(_opt(rest, "--file"), _opt(rest, "--expect"), act=act)
        _print(result)
        return 0 if result.get("ok") else 1
    if cmd == "after-holds":
        _print(after_holds(_opt(rest, "--expect"), act=act))
        return 0
    if cmd == "second-look":
        _print(second_look(_opt(rest, "--wave"), _opt(rest, "--ids").split(","), act=act))
        return 0
    if cmd == "active":
        _print({"activeChaseIds": watch_ids(), "registeredChaseIds": watch_ids(include_done=True)})
        return 0
    if cmd == "close":
        run = _opt(rest, "--run-id")
        _print(close_report(run_ids=[run] if run else None))
        return 0
    if cmd == "front-run":
        result = front_run(key=_opt(rest, "--id") or None, look=look, clock_stop=_flag(rest, "--clock-stop"))
        if _flag(rest, "--verbose") or (not result.get("ok") and not result.get("watches") and not result.get("eventDigest")):
            _print(result)
        else:
            for line in face_lines(result):
                print(line)
        return 0 if result.get("ok") else 1
    if cmd == "start":
        cid = _opt(rest, "--id") or _opt(rest, "--chase")
        pin = _opt(rest, "--pin")
        exp = _opt(rest, "--expect")
        if not cid or not pin or not exp:
            _print({"ok": False, "reason": "need --id --pin --expect"})
            return 2
        result = start_chase(
                chase_id=cid,
                pin_path=pin,
                expect_sha=exp,
                ir=_opt(rest, "--ir") or None,
                next_exact=_opt(rest, "--next") or None,
                run_id=_opt(rest, "--run-id") or None,
                receipt_path=_opt(rest, "--receipt") or None,
                receipt_sha=_opt(rest, "--receipt-sha") or None,
                receipt_sha_path=_opt(rest, "--receipt-sha-file") or None,
                lane=_opt(rest, "--lane") or None,
                expected_terminal_class=_opt(rest, "--terminal-class") or None,
            )
        _print(result)
        return 0 if result.get("ok") else 1
    if cmd == "poll":
        cid = _opt(rest, "--id")
        r = poll_once(cid, persist=not look) if cid else poll_active(persist=not look)
        if r.get("speak") or _flag(rest, "--verbose") or (not r.get("ok") and not r.get("eventDigest") and not r.get("watches")):
            _print(r)
        return 0 if r.get("ok") else 1
    if cmd == "run":
        result = run_quiet(
                _opt(rest, "--id") or None,
                interval_s=int(_opt(rest, "--interval") or "30"),
                max_s=int(_opt(rest, "--max") or "600"),
                act=act,
            )
        if result.get("speak") or _flag(rest, "--verbose") or (not result.get("ok") and not result.get("eventDigest")):
            _print(result)
        return 0 if result.get("ok") else 1
    if cmd == "ping":
        cid = _opt(rest, "--id")
        kind = _opt(rest, "--kind") or "DONE"
        if not cid:
            _print({"ok": False, "reason": "need --id"})
            return 2
        p = write_face_ping_stub(
            cid,
            kind=kind,
            path=_opt(rest, "--path") or None,
            sha256=_opt(rest, "--sha") or None,
            note=_opt(rest, "--note") or None,
            terminal=_opt(rest, "--terminal") or None,
        )
        _print({"ok": True, "path": str(p), "kind": kind})
        return 0
    if cmd in {"provider-watch", "watch-provider", "cu-watch"}:
        cid = _opt(rest, "--id") or "adhoc"
        result = open_watcher(chase_id=cid, expect_sha=_opt(rest, "--expect") or None, act=act)
        _print(result)
        return 0 if result.get("ok") else 1
    if cmd in {"next-cu", "peek-cu"}:
        _print({"next": peek_next(), "rotation": ["Codex", "Grok", "Claude"]})
        return 0
    if cmd in {"advance-cu", "rotate"}:
        nxt = advance(_opt(rest, "--used") or None)
        _print({"advanced": True, "next": nxt})
        return 0
    _print({"ok": False, "reason": f"unknown {cmd}"})
    return 2


def main(argv: list[str] | None = None) -> int:
    try:
        return _main(argv)
    except (OSError, ValueError, TypeError, KeyError) as exc:
        _print({"ok": False, "reason": str(exc)})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
