#!/usr/bin/env python3
"""gbotar0 write-forward: watch / once / status / start / stop."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("GBOTAR0_HOME", HERE.parents[1]))
os.environ.setdefault("GBOTAR0_HOME", str(HOME))
sys.path.insert(0, str(HERE))

from refresh import refresh  # noqa: E402
from watch import LOG_PATH, run_loop, status, stop  # noqa: E402


def cmd_once(argv: list[str]) -> int:
    force = "--force" in argv or "-f" in argv
    rec = refresh(force=force)
    print(f"mode={rec.get('mode')}")
    print(f"admitted={rec.get('admitted')} reason={rec.get('admit_reason')}")
    print(f"events={rec.get('event_count')} measure_trigger={rec.get('measure_triggered')}")
    if rec.get("measure_digest"):
        print(f"digest={rec.get('measure_digest')}")
    print("delta=state/writeforward/DELTA.md")
    return 0


def cmd_status(argv: list[str]) -> int:
    st = status()
    print(json.dumps(st, indent=2))
    return 0


def cmd_stop(argv: list[str]) -> int:
    print(json.dumps(stop(), indent=2))
    return 0


def cmd_start(argv: list[str]) -> int:
    st = status()
    if st.get("running"):
        print(f"already running pid={st.get('pid')}")
        return 0
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["GBOTAR0_HOME"] = str(HOME)
    with LOG_PATH.open("a", encoding="utf-8") as logf:
        proc = subprocess.Popen(
            [sys.executable, str(HERE / "cli.py"), "run"],
            stdout=logf,
            stderr=logf,
            stdin=subprocess.DEVNULL,
            env=env,
            start_new_session=True,
            cwd=str(HOME),
        )
    print(f"started pid={proc.pid}")
    print("status: gbotar0 watch status")
    print("delta:  state/writeforward/DELTA.md")
    return 0


def cmd_run(argv: list[str]) -> int:
    return run_loop()


def cmd_tick(argv: list[str]) -> int:
    return cmd_once(argv)


COMMANDS = {
    "once": cmd_once,
    "tick": cmd_tick,
    "status": cmd_status,
    "start": cmd_start,
    "stop": cmd_stop,
    "run": cmd_run,
}


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print("usage: writeforward/cli.py <start|stop|status|once|run>")
        print("WRITE_FORWARD: fan in worktree writes (measure/mirror). Not EOD. Not LIVE.")
        return 2
    fn = COMMANDS.get(sys.argv[1])
    if not fn:
        print(f"unknown: {sys.argv[1]}", file=sys.stderr)
        return 2
    return fn(sys.argv[2:])


if __name__ == "__main__":
    raise SystemExit(main())
