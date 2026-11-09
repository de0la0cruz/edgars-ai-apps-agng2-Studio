#!/usr/bin/env python3
"""Optional helper: query CRITICAL_MAP.v1.json for node / blocker / seat information.
Pure text agents do not need this; it is a convenience for environments with Python.
"""
import argparse
import json
import sys
from pathlib import Path

MAP_PATH = Path(__file__).resolve().parent.parent / "map" / "CRITICAL_MAP.v1.json"

def load_map():
    if not MAP_PATH.exists():
        print(f"ERROR: map not found at {MAP_PATH}", file=sys.stderr)
        sys.exit(1)
    with open(MAP_PATH) as f:
        return json.load(f)

def main():
    parser = argparse.ArgumentParser(description="Query AGNG CRITICAL_MAP")
    parser.add_argument("--node", help="Node id (e.g. T-SUCCESSOR, FA-W5)")
    parser.add_argument("--blocker", action="store_true", help="Show current_blockers")
    parser.add_argument("--seat", help="Show verifier for a pair (e.g. C0-G0)")
    parser.add_argument("--essentials", action="store_true", help="Show E1–E8 status")
    parser.add_argument("--json", action="store_true", help="Raw JSON output")
    args = parser.parse_args()

    m = load_map()

    if args.blocker:
        out = m.get("current_blockers", [])
        print(json.dumps(out, indent=2) if args.json else out)
        return

    if args.seat:
        seats = m.get("verifier_seats", {})
        print(seats.get(args.seat, f"No seat recorded for {args.seat}"))
        return

    if args.essentials:
        print(json.dumps(m.get("essentials", {}), indent=2))
        return

    if args.node:
        # Search all spines
        for spine_name, spine in m.get("spines", {}).items():
            for node in spine.get("nodes", []):
                if node.get("id") == args.node:
                    print(json.dumps(node, indent=2))
                    return
        # Also check current_blockers
        for b in m.get("current_blockers", []):
            if b.get("node") == args.node or b.get("id") == args.node:
                print(json.dumps(b, indent=2))
                return
        print(f"Node {args.node} not found", file=sys.stderr)
        sys.exit(1)

    # Default: summary of current blockers + essentials
    print("=== Current Blockers ===")
    for b in m.get("current_blockers", []):
        print(f"- {b['id']}: first_blocked={b['first_blocked_actor']} → {b['required_action'][:80]}...")
    print("\n=== Essentials ===")
    for k, v in m.get("essentials", {}).items():
        print(f"- {k}: {v.get('status')}  ({v.get('name')})")

if __name__ == "__main__":
    main()
