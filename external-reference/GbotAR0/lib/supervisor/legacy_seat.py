"""Safe compatibility entry: inspect Stage 1 block, never manage provider processes."""
import argparse
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from supervisor.admission import effect_admission


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("provider", nargs="?", choices=("Grok", "Codex", "Claude"), default="Grok")
    parser.add_argument("brief", nargs="?", help="Path hint only; not read or executed at Stage 1")
    parser.add_argument("--act", action="store_true", help="Still denied until a separately admitted launch adapter exists")
    args = parser.parse_args(argv)
    result = effect_admission("PROVIDER_LAUNCH")
    result.update(schema="gbotar0.supervisor.legacy-seat/1.0", status="BLOCKED",
                  provider=args.provider, actRequested=args.act, briefRead=False,
                  processesStopped=False, confirmationsSubmitted=False,
                  next="STOP; preserve existing seats; no authority from historical nightly windows")
    print(json.dumps(result, sort_keys=True))
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
