"""No-effect previews and bounded verified views; --act builds tower-local objects only."""
import argparse
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ir_capsule import core


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="command", required=True)
    make = subs.add_parser("build", help="compile one task lens; --act persists, never sends")
    make.add_argument("--spec", required=True)
    make.add_argument("--task", required=True)
    make.add_argument("--act", action="store_true")
    for name in ("view", "verify"):
        sub = subs.add_parser(name)
        sub.add_argument("--capsule", required=True)
        sub.add_argument("--expect", required=True)
        if name == "view":
            sub.add_argument("--section", choices=("task", "dependencies", "references", "all"), default="task")
    args = parser.parse_args(argv)
    try:
        if args.command == "build":
            result = core.build(args.spec, args.task, act=args.act)
        else:
            cap = core.verify(args.capsule, args.expect)
            if args.command == "view":
                result = {"status": "VERIFIED_REFERENCE_LENS_NOT_AUTHORITY", "section": args.section,
                          "data": cap["lens"] if args.section == "all" else cap["lens"][args.section]}
            else:
                result = {"ok": True, "status": "EXACT_BYTES_VERIFIED_NOT_ADMISSION", "sha256": args.expect,
                          "messageId": cap["lens"]["task"]["messageId"], "green": False}
    except (OSError, ValueError, TypeError, KeyError) as exc:
        print(json.dumps({"ok": False, "status": "BLOCKED", "reason": str(exc), "sent": False}))
        return 1
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
