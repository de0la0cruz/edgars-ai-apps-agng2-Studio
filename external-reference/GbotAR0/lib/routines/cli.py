"""POD routines — named sequences, not a menu.

gbotar0 routine              list
gbotar0 routine morning      run Mac-safe prefix; stop at Owner
gbotar0 routine show steer   print packet
gbotar0 morning|steer|decide|close
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
GBOT = HOME / "bin" / "gbotar0"
WORKTREE = Path(
    os.environ.get(
        "GBOTAR0_WORKTREE",
        "/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2",
    )
)
STATE = HOME / "state" / "routines"
PACKETS = HOME / "docs" / "operations" / "routines"

ROUTINES = {
    "morning": {
        "when": "Boot, triad-fire remaining Mini holdout (skip current), then fire STANDING to nine.",
        "packet": PACKETS / "MORNING.md",
        "owner": "If triad land-fail: attest. If land-fail: pulse. If gated: decide.",
        "never": "Bot compose TTY · same-text DM · ready[] · WORK_ORDER.md · LIVE",
        "steps": [
            {"kind": "boot", "name": "caffeinate", "fn": "caffeinate"},
            {"kind": "boot", "name": "wf mcp start", "argv": ["wf", "mcp", "start"]},
            {"kind": "look", "name": "wf mcp status", "argv": ["wf", "mcp", "status"]},
            {"kind": "look", "name": "grok mcp doctor", "fn": "doctor"},
            {"kind": "look", "name": "wake", "argv": ["wake"]},
            {"kind": "look", "name": "measure", "argv": ["measure"]},
            {"kind": "look", "name": "summon", "argv": ["summon"]},
            {"kind": "look", "name": "wf cp", "argv": ["wf", "cp"]},
            {"kind": "look", "name": "play", "argv": ["play"]},
            {"kind": "move", "name": "wf drain", "argv": ["wf", "drain"]},
            {"kind": "look", "name": "git porcelain", "fn": "git_porcelain"},
            {"kind": "move", "name": "triad-fire", "fn": "triad_fire"},
            {"kind": "move", "name": "lane-wave", "fn": "lane_wave"},
        ],
    },
    "steer": {
        "when": "Mid-flight. Pulse the nine. Do not re-narrate.",
        "packet": PACKETS / "STEER.md",
        "owner": "If stall: pulse. If gated: decide. If successor ready: join.",
        "never": "Nine terminals · ready[] · --unpark · compose TTY",
        "steps": [
            {"kind": "look", "name": "measure", "argv": ["measure"]},
            {"kind": "look", "name": "wf cp", "argv": ["wf", "cp"]},
            {"kind": "look", "name": "wf status", "argv": ["wf", "status"]},
            {"kind": "look", "name": "play", "argv": ["play"]},
            {"kind": "move", "name": "wf drain", "argv": ["wf", "drain"]},
            {"kind": "look", "name": "lane-pulse", "fn": "lane_pulse"},
        ],
    },
    "decide": {
        "when": "One executive gate. Owner yes/no required.",
        "packet": PACKETS / "DECIDE.md",
        "owner": "Yes → wf approve <id> && wf drain && pulse. No → stop.",
        "never": "Bot yes · LIVE · remint · Path-1 · lift HOLD",
        "steps": [
            {"kind": "look", "name": "measure", "argv": ["measure"]},
            {"kind": "look", "name": "wf cp", "argv": ["wf", "cp"]},
            {"kind": "look", "name": "lane-pulse", "fn": "lane_pulse"},
        ],
    },
    "wave": {
        "when": "Fire the interlinked 9-lane automation. Not a DM.",
        "packet": PACKETS / "WAVE.md",
        "owner": "Read land-rollup. If blocked: pulse. Then join.",
        "never": "Chat fan-out · same text to nine · compose TTY · ready[] as wave",
        "steps": [
            {"kind": "look", "name": "measure", "argv": ["measure"]},
            {"kind": "look", "name": "wf cp", "argv": ["wf", "cp"]},
            {"kind": "look", "name": "play", "argv": ["play"]},
            {"kind": "move", "name": "lane-wave", "fn": "lane_wave_force"},
        ],
    },
    "pulse": {
        "when": "Low-maintenance loop. Re-inject stalls. Type leftover spool.",
        "packet": PACKETS / "PULSE.md",
        "owner": "Silence if moving. Speak stall|gate|green-claim|auth.",
        "never": "Re-fire all nine · tour terminals · invent GREEN",
        "steps": [
            {"kind": "look", "name": "measure", "argv": ["measure"]},
            {"kind": "look", "name": "wf cp", "argv": ["wf", "cp"]},
            {"kind": "move", "name": "lane-pulse --repair", "fn": "lane_pulse_repair"},
        ],
    },
    "join": {
        "when": "Fan-in dependents and successors. Mark one CP child.",
        "packet": PACKETS / "JOIN.md",
        "owner": "Mark exactly one unlocked child cp=true. Name predicate.",
        "never": "Pick two children · chat fan-in · ready[] as spine",
        "steps": [
            {"kind": "look", "name": "measure", "argv": ["measure"]},
            {"kind": "look", "name": "wf cp", "argv": ["wf", "cp"]},
            {"kind": "look", "name": "play", "argv": ["play"]},
            {"kind": "look", "name": "lane-join", "fn": "lane_join"},
        ],
    },
    "attest": {
        "when": "Rouse Mini AEN triad. Hourly while worktree is active.",
        "packet": PACKETS / "ATTEST.md",
        "owner": "Silence if GREEN. Expired idle GREEN → triad-fire --act (skips current). In-flight only if pulse moving.",
        "never": "Relay attest · invent GREEN · wait on Air · LIVE · Path-1 · re-attest current without --force",
        "steps": [
            {"kind": "look", "name": "triad status", "fn": "triad_status"},
            {"kind": "move", "name": "triad-fire", "fn": "triad_fire"},
            {"kind": "look", "name": "triad status after", "fn": "triad_status"},
        ],
    },
    "close": {
        "when": "End of day. Pulse, then Owner close-day. Next touch = resume-check, not mandatory morning.",
        "packet": PACKETS / "CLOSE.md",
        "owner": "gbotar0 close-day. Handoff = pulse classes + CP + HOLDs. Next = resume-check.",
        "never": "Stamp GREEN · close a HOLD · invent tomorrow WORK_ORDER.md",
        "steps": [
            {"kind": "look", "name": "measure", "argv": ["measure"]},
            {"kind": "look", "name": "wf cp", "argv": ["wf", "cp"]},
            {"kind": "look", "name": "wf status", "argv": ["wf", "status"]},
            {"kind": "look", "name": "play", "argv": ["play"]},
            {"kind": "look", "name": "inboxes", "argv": ["inboxes"]},
            {"kind": "look", "name": "lane-pulse", "fn": "lane_pulse"},
        ],
    },
}


def _run(argv: list[str], timeout: int = 180) -> dict:
    env = os.environ.copy()
    env.setdefault("GBOTAR0_HOME", str(HOME))
    try:
        p = subprocess.run(
            [str(GBOT), *argv],
            cwd=str(HOME),
            env=env,
            text=True,
            capture_output=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "code": 124, "out": "", "err": "timeout"}
    out = (p.stdout or "") + (("\n" + p.stderr) if p.stderr else "")
    return {"ok": p.returncode == 0, "code": p.returncode, "out": out, "err": ""}


def _caffeinate() -> dict:
    existing = subprocess.run(["pgrep", "-x", "caffeinate"], capture_output=True)
    if existing.returncode == 0:
        return {"ok": True, "out": "already running", "code": 0, "err": ""}
    subprocess.Popen(
        ["caffeinate", "-s"],
        start_new_session=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return {"ok": True, "out": "started", "code": 0, "err": ""}


def _doctor() -> dict:
    grok = shutil.which("grok")
    if not grok:
        return {"ok": True, "out": "grok not on PATH — skip Mini doctor", "code": 0, "err": ""}
    listed = subprocess.run([grok, "mcp", "list"], text=True, capture_output=True, timeout=20)
    names = ["relay"]
    if "user-relay" in (listed.stdout or ""):
        names.append("user-relay")
    last = {"ok": False, "out": "", "code": 1, "err": ""}
    for _ in range(4):
        chunks: list[str] = []
        healthy = 0
        wanted = 0
        code = 0
        for name in names:
            wanted += 1
            try:
                p = subprocess.run(
                    [grok, "mcp", "doctor", name, "--json"],
                    text=True,
                    capture_output=True,
                    timeout=40,
                )
            except subprocess.TimeoutExpired:
                last = {"ok": False, "out": "", "code": 124, "err": f"timeout {name}"}
                break
            code = max(code, p.returncode)
            raw = (p.stdout or "").strip()
            try:
                data = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                data = {}
            ok = bool(data.get("healthy_count")) or any(
                (s.get("healthy") for s in (data.get("servers") or []))
            )
            if ok:
                healthy += 1
            chunks.append(f"{name}: {'ok' if ok else 'FAIL'}")
            if raw:
                chunks.append(raw[:800])
            if p.stderr and "fail to close sink" not in (p.stderr or ""):
                chunks.append(p.stderr.strip()[:200])
        last = {
            "ok": healthy == wanted and wanted > 0,
            "code": 0 if healthy == wanted else code or 1,
            "out": "\n".join(chunks),
            "err": "",
        }
        if last["ok"]:
            return last
        time.sleep(1.2)
    return last


def _lane_wave(commit: bool) -> dict:
    sys.path.insert(0, str(HOME / "lib"))
    from router.lane_wave import fire_wave

    rec = fire_wave(commit=commit)
    return {
        "ok": bool(rec.get("ok") or rec.get("unique_tty")),
        "code": 0 if rec.get("unique_tty") else 1,
        "out": json.dumps(
            {
                "n": rec.get("n"),
                "landed_n": rec.get("landed_n"),
                "blocked_n": rec.get("blocked_n"),
                "unique_tty": rec.get("unique_tty"),
                "escalate": rec.get("escalate"),
                "commit": rec.get("commit"),
            }
        ),
        "err": rec.get("block_reason") or "",
        "rollup": rec,
    }


def _lane_pulse(repair: bool) -> dict:
    sys.path.insert(0, str(HOME / "lib"))
    from router.lane_wave import pulse_wave

    rec = pulse_wave(repair=repair)
    return {
        "ok": True,
        "code": 0,
        "out": json.dumps(
            {
                "escalate": rec.get("escalate"),
                "classes": rec.get("classes"),
                "repair": rec.get("repair"),
            }
        ),
        "err": "",
        "rollup": rec,
    }


def _triad_fire(
    *,
    hourly: bool = False,
    commit: bool = True,
    lanes: list[str] | None = None,
    force: bool = False,
) -> dict:
    sys.path.insert(0, str(HOME / "lib"))
    from router.triad_fire import triad_fire

    rec = triad_fire(commit=commit, hourly=hourly, lanes=lanes, force=force)
    return {
        "ok": bool(rec.get("ok") or rec.get("skipped")),
        "code": 0 if rec.get("ok") or rec.get("skipped") else 1,
        "out": json.dumps(
            {
                "skipped": rec.get("skipped"),
                "n": rec.get("n"),
                "unique_tty": rec.get("unique_tty"),
                "green": rec.get("green"),
                "holdout": rec.get("holdout"),
                "need_attest": rec.get("need_attest"),
                "fired": rec.get("fired"),
                "skipped_attested": rec.get("skipped_attested"),
                "escalate": rec.get("escalate"),
                "landed_n": rec.get("landed_n"),
            }
        ),
        "err": rec.get("block_reason") or rec.get("reason") or "",
        "rollup": rec,
    }


def _triad_status() -> dict:
    sys.path.insert(0, str(HOME / "lib"))
    from router.triad_fire import triad_status

    rec = triad_status()
    return {
        "ok": bool(rec.get("ok")),
        "code": 0 if rec.get("ok") else 1,
        "out": json.dumps(
            {
                "green": rec.get("green"),
                "state": rec.get("state"),
                "green_state": rec.get("green_state"),
                "holdout": rec.get("holdout"),
                "in_flight": rec.get("in_flight"),
                "next_action": rec.get("next_action"),
                "sentence": rec.get("sentence"),
            }
        ),
        "err": rec.get("block_reason") or "",
        "rollup": rec,
    }


def _lane_join() -> dict:
    sys.path.insert(0, str(HOME / "lib"))
    from router.lane_wave import join_wave

    rec = join_wave()
    return {
        "ok": True,
        "code": 0,
        "out": json.dumps(
            {
                "ready_successors": rec.get("ready_successors"),
                "blocked_successors": rec.get("blocked_successors"),
                "escalate": rec.get("escalate"),
            }
        ),
        "err": "",
        "rollup": rec,
    }


def _git_porcelain() -> dict:
    if not WORKTREE.is_dir():
        return {"ok": False, "out": "", "code": 1, "err": f"missing worktree {WORKTREE}"}
    p = subprocess.run(
        ["git", "-C", str(WORKTREE), "status", "--porcelain"],
        text=True,
        capture_output=True,
        timeout=30,
    )
    dirty = bool((p.stdout or "").strip())
    note = "dirty-unrelated → no --unpark" if dirty else "clean hop"
    return {
        "ok": p.returncode == 0,
        "code": p.returncode,
        "out": (p.stdout or "")[:400] + ("\n" + note),
        "err": p.stderr or "",
        "dirty": dirty,
    }


def _clip(text: str, n: int = 24) -> str:
    lines = [ln for ln in (text or "").splitlines() if ln.strip()]
    if len(lines) <= n:
        return "\n".join(lines)
    return "\n".join(lines[:8] + ["…"] + lines[-n + 9 :])


def _write_last(name: str, card: dict) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / "LAST.json").write_text(json.dumps(card, indent=2) + "\n", encoding="utf-8")
    lines = [
        f"# ROUTINE {name}",
        f"at: {card.get('at')}",
        f"stopped: {card.get('stopped')}",
        "",
        "DO NOW",
        f"  {card.get('do_now')}",
        "DO NOT",
        f"  {card.get('do_not')}",
        "REFER",
        f"  {card.get('refer')}",
        "",
    ]
    for step in card.get("steps") or []:
        flag = "ok" if step.get("ok") else "FAIL"
        lines.append(f"- {flag}  {step.get('name')}  ({step.get('code')})")
    (STATE / "LAST.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def list_routines() -> int:
    print((HOME / "cards" / "ROUTINES.md").read_text(encoding="utf-8"), end="")
    return 0


def show(name: str) -> int:
    spec = ROUTINES.get(name)
    if not spec:
        print(f"unknown routine: {name}", file=sys.stderr)
        return 2
    path = spec["packet"]
    print(path.read_text(encoding="utf-8"), end="")
    return 0


def run(name: str) -> int:
    spec = ROUTINES.get(name)
    if not spec:
        print(f"unknown routine: {name}", file=sys.stderr)
        return 2
    sys.path.insert(0, str(HOME / "lib"))
    from loop.engine import inspect_step

    at = time.strftime("%Y-%m-%d %H:%M %Z")
    print(f"ROUTINE {name}")
    print(f"when: {spec['when']}")
    print("arrow: inspect the preceding result, then continue or stop")
    try:
        from grill.plan import header as _awareness

        print(_awareness(name))
    except Exception:
        print("AWARENESS  (capsule unavailable)  NOT A GATE")
    print()
    ran: list[dict] = []
    dirty = None
    failed = None
    last_pulse = None
    last_wave = None
    last_join = None
    last_triad = None
    skip: set[str] = set()
    wave_commit: bool | None = None
    cut_stop = None
    for step in spec["steps"]:
        if step["name"] in skip or step.get("fn") in skip:
            ran.append({"name": step["name"], "kind": "skip", "ok": True, "code": 0})
            print(f"skip  {step['name']}  (inspect forbade this hop)")
            continue
        fn = step.get("fn")
        if fn == "caffeinate":
            result = _caffeinate()
        elif fn == "doctor":
            result = _doctor()
        elif fn == "git_porcelain":
            result = _git_porcelain()
            dirty = result.get("dirty")
        elif fn == "lane_wave":
            commit = True if wave_commit is None else bool(wave_commit)
            if dirty:
                commit = False
            result = _lane_wave(commit=commit)
            last_wave = result.get("rollup")
        elif fn == "lane_wave_force":
            commit = True if wave_commit is None else bool(wave_commit)
            result = _lane_wave(commit=commit)
            last_wave = result.get("rollup")
        elif fn == "lane_pulse":
            result = _lane_pulse(False)
            last_pulse = result.get("rollup")
        elif fn == "lane_pulse_repair":
            result = _lane_pulse(True)
            last_pulse = result.get("rollup")
        elif fn == "lane_join":
            result = _lane_join()
            last_join = result.get("rollup")
        elif fn == "triad_fire":
            result = _triad_fire(hourly=False, commit=True)
            last_triad = result.get("rollup")
        elif fn == "triad_status":
            result = _triad_status()
            last_triad = result.get("rollup")
        else:
            result = _run(list(step["argv"]))
        row = {
            "name": step["name"],
            "kind": step["kind"],
            "ok": bool(result.get("ok")),
            "code": result.get("code"),
        }
        ran.append(row)
        flag = "ok" if row["ok"] else "FAIL"
        print(f"{flag}  {step['name']}")
        tail = _clip(result.get("out") or result.get("err") or "", 16)
        if tail:
            print(tail)
            print()
        if not row["ok"] and step["kind"] != "look":
            failed = step["name"]
            break
        if not row["ok"] and step["name"] in {"wf mcp start"}:
            failed = step["name"]
            break
        judged = inspect_step(name, step["name"], result, dirty=dirty)
        skip.update(judged.get("skip") or [])
        if judged.get("wave_commit") is not None:
            wave_commit = judged["wave_commit"]
        if judged.get("speak"):
            print(judged["speak"])
        if judged.get("stop"):
            cut_stop = judged.get("do_now") or judged.get("after", {}).get("class")
            print(f"STOP  inspect {step['name']} → {cut_stop}")
            break

    classes = (last_pulse or {}).get("classes") or {}
    if failed:
        stopped = f"failed:{failed}"
        do_now = f"Fix {failed}. Re-run `{name}`."
    elif dirty and name in {"morning", "wave"}:
        stopped = "dirty-unrelated"
        do_now = "Clean AG:NG-2 dirt. Wave packaged only. Do not --unpark."
    elif last_triad and last_triad.get("blocked_n"):
        stopped = "triad-land-fail"
        do_now = "attest — re-rouse M-A0/M-C0/M-G0. Relay does not attest."
    elif name == "attest":
        if last_triad and last_triad.get("green"):
            stopped = "triad-green"
            do_now = "Silence. Mini triad current. INJECTED ≠ DONE."
        elif last_triad and last_triad.get("in_flight"):
            stopped = "in-flight"
            do_now = last_triad.get("sentence") or "STOP — in-flight. Pulse moving. Do not triad-fire."
        else:
            stopped = "expired"
            hold = (last_triad or {}).get("holdout")
            do_now = (last_triad or {}).get("sentence") or (
                f"EXPIRED {hold}. not in-flight. triad-fire --act. Relay does not attest."
            )
    elif last_wave and last_wave.get("blocked_n"):
        stopped = "land-fail"
        do_now = "pulse — re-inject stalls only."
    elif name == "decide":
        stopped = "owner-gate"
        do_now = "Owner yes/no. Yes → wf approve <id> && wf drain && pulse."
    elif name == "join":
        stopped = "owner-mark"
        ready = (last_join or {}).get("ready_successors") or []
        do_now = f"Mark one child cp=true. ready={ready}. Then pulse."
    elif name == "close":
        stopped = "owner-handoff"
        do_now = "gbotar0 close-day — handoff = pulse classes + CP + HOLDs"
    elif classes.get("gate"):
        stopped = "gate"
        do_now = f"decide — gate on {classes.get('gate')}"
    elif classes.get("stall"):
        stopped = "stall"
        do_now = f"pulse — stalls {classes.get('stall')}"
    elif classes.get("green-claim"):
        stopped = "green-claim"
        do_now = f"Owner verify green-claim {classes.get('green-claim')}. Not product GREEN."
    elif name in {"morning", "wave"}:
        stopped = "land-rollup"
        hold = ""
        if last_triad and not last_triad.get("green"):
            hold = f" Triad holdout {last_triad.get('holdout')} — roots attest."
        do_now = "Silence. pulse later. join when a successor is unlocked." + hold
    elif name == "pulse":
        stopped = "moving" if not (last_pulse or {}).get("escalate") else "escalate"
        do_now = "Silence unless stall|gate|green-claim|auth."
    else:
        stopped = "look-complete"
        do_now = "Silence unless escalate. If gated: decide. If successor ready: join."

    do_not = spec["never"]
    refer = str(spec["packet"].relative_to(HOME))
    card = {
        "ok": failed is None,
        "routine": name,
        "at": at,
        "stopped": stopped,
        "do_now": do_now,
        "do_not": do_not,
        "refer": refer,
        "dirty": dirty,
        "steps": ran,
    }
    _write_last(name, card)
    print("DO NOW")
    print(f"  {do_now}")
    print("DO NOT")
    print(f"  {do_not}")
    print("REFER")
    print(f"  {refer}")
    print(f"  state/routines/LAST.md")
    return 0 if failed is None else 1


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args or args[0] in {"list", "ls"}:
        return list_routines()
    if args[0] == "show":
        if len(args) < 2:
            print("usage: routine show <morning|steer|decide|wave|pulse|join|attest|close>", file=sys.stderr)
            return 2
        return show(args[1])
    name = args[0]
    if name == "run":
        if len(args) < 2:
            print("usage: routine run <name>", file=sys.stderr)
            return 2
        name = args[1]
    if name not in ROUTINES:
        print(f"unknown routine: {name}", file=sys.stderr)
        return list_routines() or 2
    return run(name)


if __name__ == "__main__":
    raise SystemExit(main())
