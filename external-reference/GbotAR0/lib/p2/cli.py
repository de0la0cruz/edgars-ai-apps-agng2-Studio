"""gbotar0 p2 — face looks for the P2 spine. No external effect."""
from __future__ import annotations

import json
import sys

from p2.play import measure_tip, open_doc, render_app, render_domain, render_tunnel


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    cmd = (args[0] if args else "app").lower()
    if cmd in {"-h", "--help", "help"}:
        print(
            "gbotar0 p2 [app|tunnel|domain|open|tip]\n"
            "  app      seven Owner actions, measured head\n"
            "  tunnel   path + sha only\n"
            "  domain   D1 Owner + D2–D4 external\n"
            "  open NAME  one referenced document\n"
            "  tip      machine tip json\n"
            "LOOK. Does not contact, purchase, deploy, or claim GREEN."
        )
        return 0
    if cmd == "tunnel":
        print(render_tunnel())
        return 0
    if cmd == "domain":
        print(render_domain())
        return 0
    if cmd == "open":
        code, text = open_doc(args[1] if len(args) > 1 else "")
        print(text)
        return code
    if cmd == "tip":
        print(json.dumps(measure_tip(), indent=2))
        return 0
    if cmd not in {"app", "play"}:
        print(f"unknown p2 command: {cmd}", file=sys.stderr)
        return 2
    print(render_app())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
