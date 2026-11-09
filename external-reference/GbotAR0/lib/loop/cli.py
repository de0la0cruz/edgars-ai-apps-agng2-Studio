"""gbotar0 follow | after | loop — interstitial plane."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
LIB = HERE.parent
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))

from loop.after import FOLLOW, after  # noqa: E402
from loop.engine import inspect_step, look_fires, walk  # noqa: E402
from loop.kinds import ARROW, COMPACT, KINDS, ROUTINES, SEQUENCES  # noqa: E402


def _print(obj: Any) -> int:
    print(json.dumps(obj, indent=2, default=str))
    if isinstance(obj, dict) and obj.get("ok") is False:
        return 1
    return 0


def catalog() -> dict[str, Any]:
    return {
        "ok": True,
        "schema": "gbotar0.loop/1.0",
        "arrow": ARROW,
        "kinds": KINDS,
        "routines": list(ROUTINES),
        "sequences": list(SEQUENCES),
        "compact": list(COMPACT),
        "commands": sorted(FOLLOW),
        "speak": ["stall", "gate", "green-claim", "auth", "holdout", "expired", "land-fail", "the STOP line"],
        "note": "Never read A → B → C as run A, B, and C. Inspect before continuing.",
    }


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args or args[0] in {"-h", "--help", "catalog", "show"}:
        return _print(catalog())
    if args[0] in {"follow", "loop"} and (len(args) == 1 or args[1] in {"catalog", "show", "-h", "--help"}):
        return _print(catalog())
    if args[0] in {"follow", "loop"}:
        args = args[1:]
    cmd = args[0]
    rest = args[1:]
    act = "--act" in rest
    rest = [a for a in rest if a != "--act"]
    if cmd == "after":
        if not rest:
            print("usage: follow after <command> [json-result]", file=sys.stderr)
            return 2
        name = rest[0]
        payload: Any = {}
        if len(rest) > 1:
            try:
                payload = json.loads(rest[1])
            except json.JSONDecodeError:
                payload = {"raw": rest[1]}
        return _print(after(name, payload))
    if cmd == "inspect":
        if len(rest) < 2:
            print("usage: follow inspect <routine> <command>", file=sys.stderr)
            return 2
        return _print(inspect_step(rest[0], rest[1], {}))
    if cmd in {"walk", "loop"}:
        if not rest:
            print("usage: follow walk <command>", file=sys.stderr)
            return 2
        return _print(walk(rest[0], {}, act=act, fires=look_fires()))
    return _print(after(cmd, {}))


if __name__ == "__main__":
    raise SystemExit(main())
