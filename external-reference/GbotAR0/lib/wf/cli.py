#!/usr/bin/env python3
"""wf — WRITE_FORWARD kernel. The application on the Mac.

Grok Bot is the face. Agentastic is the executor.
Usage: wf drain|forward|inject|retry|cp|approve|status|seed
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("GBOTAR0_HOME", HERE.parents[1]))
os.environ.setdefault("GBOTAR0_HOME", str(HOME))
sys.path.insert(0, str(HERE))

from codes import SILENT  # noqa: E402
from kernel import approve, drain, inject, release_expired_claims, retry_stale, seed_pickup, status, write_forward  # noqa: E402
from mcp_ctl import prove as mcp_prove, start as mcp_start, status as mcp_status, stop as mcp_stop  # noqa: E402


def _print(payload: dict) -> int:
    print(json.dumps(payload, indent=2))
    action = payload.get("action")
    if payload.get("escalate"):
        return 2
    if action in {"refuse", "escalate"}:
        return 1
    return 0


def cmd_drain(argv: list[str]) -> int:
    unpark = "--unpark" in argv
    release = "--release-expired" in argv
    return _print(drain(do_unpark_live=unpark, release_expired=release))


def cmd_release_expired(argv: list[str]) -> int:
    rec = release_expired_claims()
    if rec.get("split"):
        rec = {**rec, "action": "escalate", "escalate": True, "ok": False}
    else:
        rec = {**rec, "action": "released" if rec.get("released") else "noop", "escalate": False}
    return _print(rec)


def cmd_forward(argv: list[str]) -> int:
    if not argv or argv[0].startswith("-"):
        print("usage: wf forward <done_wo_id> [--unpark]", file=sys.stderr)
        return 2
    return _print(write_forward(argv[0], do_unpark_live="--unpark" in argv))


def cmd_inject(argv: list[str]) -> int:
    if not argv or argv[0].startswith("-"):
        print("usage: wf inject <wo_id> [--unpark]", file=sys.stderr)
        return 2
    return _print(inject(argv[0], do_unpark_live="--unpark" in argv))


def cmd_retry(argv: list[str]) -> int:
    if not argv or argv[0].startswith("-"):
        print("usage: wf retry <wo_id>   # stale → claimed (Owner retry; no raw SQL)", file=sys.stderr)
        return 2
    return _print(retry_stale(argv[0]))


def cmd_cp(argv: list[str]) -> int:
    st = status()
    print(
        json.dumps(
            {
                "cp": st.get("cp"),
                "row": st.get("cp_row"),
            },
            indent=2,
        )
    )
    return 0


def cmd_approve(argv: list[str]) -> int:
    if not argv:
        print("usage: wf approve <wo_id>", file=sys.stderr)
        return 2
    return _print(approve(argv[0]))


def cmd_status(argv: list[str]) -> int:
    return _print(status())


def cmd_seed(argv: list[str]) -> int:
    return _print(seed_pickup())


def cmd_mcp(argv: list[str]) -> int:
    sub = argv[0] if argv else "status"
    if sub == "start":
        return _print(mcp_start())
    if sub == "stop":
        return _print(mcp_stop())
    if sub == "status":
        return _print(mcp_status())
    if sub == "prove":
        return _print(mcp_prove())
    if sub == "serve":
        from mcp_http import main as serve

        serve()
        return 0
    print("usage: wf mcp start|stop|status|prove|serve", file=sys.stderr)
    return 2


COMMANDS = {
    "drain": cmd_drain,
    "release-expired": cmd_release_expired,
    "forward": cmd_forward,
    "inject": cmd_inject,
    "retry": cmd_retry,
    "cp": cmd_cp,
    "approve": cmd_approve,
    "status": cmd_status,
    "seed": cmd_seed,
    "mcp": cmd_mcp,
}


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] in {"-h", "--help", "help"}:
        print(__doc__)
        print("commands:", ", ".join(COMMANDS))
        print("Bot: silence on", ", ".join(sorted(SILENT)))
        print("Default inject/drain does NOT unpark. Pass --unpark to wake Agentastic.")
        print("wf drain --release-expired  expired wf-kernel claim → ready, then one drain. not a decide.")
        return 0
    cmd = argv[0]
    if cmd not in COMMANDS:
        print(f"unknown: {cmd}", file=sys.stderr)
        return 2
    return COMMANDS[cmd](argv[1:])


if __name__ == "__main__":
    raise SystemExit(main())
