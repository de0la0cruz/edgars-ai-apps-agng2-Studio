#!/usr/bin/env python3
"""gbotar0 leverage-plane commands: tree / go / next / open / graphify / bridges."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from leverage.bridges import graphify_query, inventory  # noqa: E402
from leverage.instruct import play_from_jump, render_play  # noqa: E402
from leverage.wave import seed_wave, wave_play_overlay  # noqa: E402
from leverage.jumps import build_jump, critical_jumps, first_move, load_measure  # noqa: E402
from leverage.mirror import HOME, load_snapshot, snapshot, write_snapshot  # noqa: E402
from leverage.render import render_all, render_bridges, render_jump_card  # noqa: E402


def refresh(measure: dict | None = None) -> dict:
    snap = snapshot()
    write_snapshot(snap)
    info = render_all(snap, measure or load_measure())
    inv = inventory()
    (HOME / "state/mirror/BRIDGES.json").write_text(json.dumps(inv, indent=2) + "\n", encoding="utf-8")
    (HOME / "state/mirror/BRIDGES.md").write_text(render_bridges(inv) + "\n", encoding="utf-8")
    return {"snapshot": snap, "info": info, "bridges": inv}


def cmd_tree(argv: list[str]) -> int:
    data = refresh()
    print((HOME / "state/mirror/TREE.md").read_text(encoding="utf-8"))
    print(f"mirror_digest={data['snapshot'].get('digest')}")
    return 0


def cmd_go(argv: list[str]) -> int:
    if not argv:
        print("usage: gbotar0 go <S13|S12|S03|...>", file=sys.stderr)
        return 2
    sid = argv[0].upper()
    if not sid.startswith("S"):
        sid = argv[0]
    if sid.upper() == "S13B":
        latest = HOME / "state/reconcile/S13B.LATEST.json"
        if latest.is_file():
            try:
                rec = json.loads(latest.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                rec = {}
            if rec.get("prefix") or rec.get("digest"):
                print("# go S13B · last reconcile")
                print(f"prefix={rec.get('prefix')}")
                print(f"blocker={rec.get('blocker')}")
                print(f"next={rec.get('next_act')}")
                print(f"digest={rec.get('digest')}")
                return 0
    snap = load_snapshot() or snapshot()
    j = build_jump(sid, load_measure(), snap)
    if not j:
        print(f"unknown sector: {sid}", file=sys.stderr)
        return 1
    print(render_jump_card(j))
    return 0


def cmd_play(argv: list[str]) -> int:
    snap = load_snapshot()
    measure = load_measure()
    if not snap or not measure:
        refresh()
        snap = load_snapshot()
        measure = load_measure()
    # Live Owner-wave overlays Gate4. Stale OPEN wave yields to a Gate4 successor.
    seed_wave()
    overlay = wave_play_overlay()
    if overlay:
        play = overlay
    else:
        nxt = first_move(critical_jumps(measure, snap))
        play = play_from_jump(nxt)
    (HOME / "state/jumps/PLAY.md").write_text(
        "# PLAY — mixed register\n\n" + render_play(play) + "Law: `axioms/MIXED_REGISTER.md`\n",
        encoding="utf-8",
    )
    (HOME / "state/jumps/PLAY.json").write_text(json.dumps(play, indent=2) + "\n", encoding="utf-8")
    print((HOME / "state/jumps/PLAY.md").read_text(encoding="utf-8"))
    return 0


def cmd_next(argv: list[str]) -> int:
    refresh()
    print((HOME / "state/jumps/NEXT.md").read_text(encoding="utf-8"))
    return 0


def cmd_jumps(argv: list[str]) -> int:
    refresh()
    print((HOME / "state/jumps/CRITICAL.md").read_text(encoding="utf-8"))
    return 0


def cmd_open(argv: list[str]) -> int:
    if not argv:
        print("usage: gbotar0 open <S13|S12|...>", file=sys.stderr)
        return 2
    sid = argv[0].upper()
    snap = load_snapshot() or snapshot()
    j = build_jump(sid, load_measure(), snap)
    if not j or not j.get("primary_path"):
        print(f"no primary path for {sid}", file=sys.stderr)
        return 1
    path = j["primary_path"]
    print(path)
    try:
        subprocess.run(["open", "-R", path], check=False)
    except Exception as e:
        print(f"open failed: {e}", file=sys.stderr)
        return 1
    return 0


def cmd_graphify(argv: list[str]) -> int:
    q = " ".join(argv).strip()
    if not q:
        print("usage: gbotar0 graphify <question>", file=sys.stderr)
        return 2
    rec = graphify_query(q)
    print(rec.get("output") or rec.get("error") or "(empty)")
    return 0 if rec.get("rc") == 0 else 1


def cmd_bridges(argv: list[str]) -> int:
    refresh()
    print((HOME / "state/mirror/BRIDGES.md").read_text(encoding="utf-8"))
    return 0


COMMANDS = {
    "tree": cmd_tree,
    "go": cmd_go,
    "next": cmd_next,
    "play": cmd_play,
    "jumps": cmd_jumps,
    "open": cmd_open,
    "graphify": cmd_graphify,
    "bridges": cmd_bridges,
}


def main() -> int:
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print("usage: leverage/cli.py <play|tree|go|next|jumps|open|graphify|bridges>")
        return 2
    fn = COMMANDS.get(sys.argv[1])
    if not fn:
        print(f"unknown: {sys.argv[1]}", file=sys.stderr)
        return 2
    return fn(sys.argv[2:])


if __name__ == "__main__":
    raise SystemExit(main())
