"""Local efficiency ledger; help/report/compare never create state."""
import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tower.efficiency import compare, record, report
from tower.storage import read_json


def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=Path(__file__).resolve().parents[2] / "state/efficiency/events.sqlite3")
    subs = parser.add_subparsers(dest="verb", required=True)
    p = subs.add_parser("record", help="Import one exact run/participant-usage/completion event")
    p.add_argument("--file", type=Path, required=True); p.add_argument("--act", action="store_true")
    p = subs.add_parser("report"); p.add_argument("run_id")
    p = subs.add_parser("compare"); p.add_argument("baseline"); p.add_argument("candidate")
    if any(a in {"--help", "-h", "help"} for a in args):
        parser.print_help(); return 0
    opts = parser.parse_args(args)
    try:
        if opts.verb == "record":
            if not opts.act or os.environ.get("GBOTAR0_LOOK"):
                raise ValueError("EXPLICIT_ACT_OUTSIDE_LOOK_REQUIRED")
            result = record(opts.db, read_json(opts.file))
        elif opts.verb == "report":
            result = report(opts.db, opts.run_id)
        else:
            result = compare(opts.db, opts.baseline, opts.candidate)
    except (ValueError, OSError, TypeError, KeyError, sqlite3.Error) as exc:
        result = {"ok": False, "reason": str(exc)}
    print(json.dumps(result, indent=2, allow_nan=False))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
