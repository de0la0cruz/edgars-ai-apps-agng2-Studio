"""gbotar0 grill-me · gbotar0 plan — explicit context + awareness capsule."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
LIB = HERE.parent
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))

from grill.plan import capsule, header  # noqa: E402
from grill.questions import PROMPT, QUESTIONS  # noqa: E402
from grill.session import list_sessions, load, save, start  # noqa: E402


def _print(obj: Any) -> int:
    print(json.dumps(obj, indent=2, default=str))
    if isinstance(obj, dict) and obj.get("ok") is False:
        return 1
    return 0


def _parse_answers(argv: list[str]) -> tuple[str, dict[str, Any]]:
    goal = ""
    answers: dict[str, Any] = {}
    rest = list(argv)
    if "--goal" in rest:
        i = rest.index("--goal")
        if i + 1 < len(rest):
            goal = rest[i + 1]
            rest = rest[:i] + rest[i + 2 :]
    if "--answers" in rest:
        i = rest.index("--answers")
        if i + 1 < len(rest):
            try:
                answers = json.loads(rest[i + 1])
            except json.JSONDecodeError:
                answers = {"raw": rest[i + 1]}
            rest = rest[:i] + rest[i + 2 :]
    # leftover key=value
    for item in rest:
        if "=" in item and not item.startswith("-"):
            k, v = item.split("=", 1)
            answers[k] = v
    return goal, answers


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if args and args[0] in {"grill-me", "grill_me", "grill", "plan"}:
        cmd = args[0]
        args = args[1:]
    else:
        cmd = "grill-me"
    if cmd == "plan" or (args and args[0] == "plan"):
        if args and args[0] == "plan":
            args = args[1:]
        intent = args[0] if args else ""
        hops = args[1:] if len(args) > 1 else None
        card = capsule(intent, hops)
        print(header(intent or (hops[0] if hops else "")), file=sys.stderr)
        return _print(card)
    if not args or args[0] in {"-h", "--help", "help"}:
        return _print(
            {
                "ok": True,
                "usage": "grill-me start|save|show|list|plan [intent] [--goal TEXT] [--answers JSON]",
                "prompt": PROMPT.strip(),
                "questions": QUESTIONS,
                "gate": False,
                "note": "Interview before new automation. Capsule is awareness, not a brake.",
            }
        )
    sub = args[0]
    rest = args[1:]
    if sub in {"start", "ask", "new"}:
        goal, _ = _parse_answers(rest)
        return _print(start(goal))
    if sub == "save":
        goal, answers = _parse_answers(rest)
        if not goal:
            goal = str(answers.get("goal") or "")
        if not goal:
            print("usage: grill-me save --goal TEXT [--answers JSON] [id=answer …]", file=sys.stderr)
            return 2
        return _print(save(goal, answers))
    if sub == "list":
        return _print({"ok": True, "sessions": list_sessions()})
    if sub == "show":
        return _print(load(rest[0] if rest else None))
    if sub == "header":
        print(header(rest[0] if rest else "morning"))
        return 0
    return _print(load(sub) if sub not in {"start"} else start())


if __name__ == "__main__":
    raise SystemExit(main())
