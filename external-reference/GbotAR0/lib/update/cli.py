"""gbotar0 update — look card, snapshot, ship shards, apply on box."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
LIB = HERE.parent
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))

from update.apply import apply_pack  # noqa: E402
from update.card import BOX_COPY, card, write_card  # noqa: E402
from update.delta import build  # noqa: E402
from update.index import HOME, snapshot  # noqa: E402
from update.ship import ship  # noqa: E402

DEFAULT_PACKS = (
    Path("/workspace/mirrors/gbotar0-shard.tgz"),
    Path.home() / "Desktop" / "GbotAR0-shard.tgz",
    Path.home() / "Desktop" / "GbotAR0-shards",
)


def _print(obj: Any) -> int:
    print(json.dumps(obj, indent=2, default=str))
    if isinstance(obj, dict) and obj.get("ok") is False:
        return 1
    return 0


def _is_mini_users_path(path: Path) -> bool:
    return "/Users/" in str(path) and "GbotAR0" in str(path)


def _usable_dest(path: Path, here: Path) -> bool:
    """Box must not inherit Mini /Users dest from shipped defaults.env."""
    if _is_mini_users_path(path) and not _is_mini_users_path(here):
        return False
    return True


def _dest(args: list[str]) -> Path:
    here = HOME
    if "--dest" in args:
        i = args.index("--dest")
        if i + 1 < len(args):
            chosen = Path(args[i + 1]).expanduser()
            if _usable_dest(chosen, here):
                return chosen
    env = os.environ.get("GBOTAR0_HOME")
    box = Path("/home/box/GbotAR0")
    for cand in ((Path(env) if env else None), here, box):
        if cand is None:
            continue
        if _usable_dest(cand, here):
            return cand
    return here


def _pack_arg(args: list[str]) -> Path | None:
    skip_next = False
    for a in args:
        if skip_next:
            skip_next = False
            continue
        if a == "--dest":
            skip_next = True
            continue
        if a in {"apply", "pull", "update"} or a.startswith("-"):
            continue
        return Path(a).expanduser()
    return None


def _find_pack() -> Path | None:
    for p in DEFAULT_PACKS:
        if p.exists():
            return p
    return None


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if args and args[0] in {"update"}:
        args = args[1:]
    if not args or args[0] in {"card", "show", "-h", "--help"}:
        rec = card(refresh=False)
        write_card(rec)
        return _print(rec)
    sub = args[0]
    if sub == "snapshot":
        return _print(snapshot())
    if sub in {"ship", "stage", "export"}:
        since = None
        if "--since" in args:
            i = args.index("--since")
            if i + 1 >= len(args) or args[i + 1].startswith("-"):
                print("usage: update ship --since <version>", file=sys.stderr)
                return 2
            since = args[i + 1]
        return _print(ship(since=since))
    if sub == "delta":
        return _print(build())
    if sub == "apply":
        pack = _pack_arg(args[1:])
        if pack is None:
            print("usage: update apply <shard.tgz|shards-dir> [--dest HOME]", file=sys.stderr)
            return 2
        rec = apply_pack(pack, _dest(args))
        return _print(rec)
    if sub == "pull":
        pack = _pack_arg(args[1:]) or _find_pack()
        if pack is None:
            return _print({"ok": False, "block_reason": f"no shard at {BOX_COPY} or Desktop"})
        rec = apply_pack(pack, _dest(args))
        return _print(rec)
    if sub == "refresh":
        rec = card(refresh=True)
        write_card(rec)
        return _print(rec)
    return _print(card())


if __name__ == "__main__":
    raise SystemExit(main())
