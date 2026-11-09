"""Actual run/resume entrypoint; no CLI flag admits offline fixtures as real work."""
import argparse
import json
from pathlib import Path

from agng_grag_op import product
from agng_grag_op.operator_surface import result_projection, status_projection
from .continuation import continue_admitted
from .execution import Execution
from .membrane.contracts import MembraneHold


def main(argv=None, *, runtime_manifest_sha256=None, _execution_factory=Execution):
    parser = argparse.ArgumentParser(prog="cerg-s26-v110")
    parser.add_argument("command", choices=("face", "doctor", "run", "resume", "status", "result"))
    parser.add_argument("--admission", type=Path)
    parser.add_argument("--admission-sha256")
    parser.add_argument("--state-root", type=Path)
    parser.add_argument("--generation-root", type=Path)
    args = parser.parse_args(argv)
    base = {"product": "CERG-R(ASe)LDLOMLAN", "runtime": "cerg_s26", "version": "1.1.0",
            "green": False, "live": False, "integrated": False, "path1Hold": True}
    entered = False
    try:
        if args.command == "face":
            report = {"terminal": "S26_EXECUTABLE_SUCCESSOR_NOT_ACTIVATED", "commands": ["face", "doctor", "run", "resume", "status", "result"],
                      "backend": "PINNED_LOCAL_MLX_PROCESS", "runStateController": "S13 v2.7.0", "effectsPerformed": False}
        elif args.command in {"doctor", "run", "resume"}:
            if args.admission is None or not args.admission_sha256:
                raise MembraneHold("CUSTODY_HOLD", "exact G0 admission path and pin required")
            execution = _execution_factory(args.admission, args.admission_sha256, runtime_manifest_sha256)
            if args.command == "doctor":
                execution.kwargs()
                execution.check(starting=True)
                report = {"terminal": "S26_CANARY_PREFLIGHT_READY_NOT_LIVE", "effectsPerformed": False}
            else:
                entered = True
                report = continue_admitted(execution)
        else:
            if args.state_root is None or args.generation_root is None:
                raise ValueError("status/result need state and generation roots")
            current, _ = product.verify_state_root(args.state_root, args.generation_root)
            report = status_projection(current) if args.command == "status" else result_projection(current)
        print(json.dumps({**report, **base}, sort_keys=True))
        return 0
    except (MembraneHold, ValueError, OSError, RuntimeError, KeyError, TypeError) as error:
        print(json.dumps({**base, "terminal": getattr(error, "terminal", "TYPED_FAILURE"),
                          "effectState": "INSPECT_RUN_JOURNAL_NO_AUTOMATIC_RETRY" if entered else "NOT_STARTED"}, sort_keys=True))
        return 2
