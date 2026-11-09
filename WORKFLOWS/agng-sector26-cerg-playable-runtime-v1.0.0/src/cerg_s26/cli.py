"""Explicit successor face. No implicit runtime selection or mock fallback."""
import argparse
import json
from pathlib import Path

from agng_grag_op import product
from agng_grag_op.operator_surface import result_projection, status_projection

from .evidence import read_bytes
from .membrane.contracts import MembraneHold


def main(argv=None):
    parser = argparse.ArgumentParser(prog="cerg-s26")
    parser.add_argument("command", choices=("face", "doctor", "run", "resume", "status", "result"))
    parser.add_argument("--state-root", type=Path)
    parser.add_argument("--generation-root", type=Path)
    args = parser.parse_args(argv)
    base = {"product": "CERG-R(ASe)LDLOMLAN", "runtime": "cerg_s26", "version": "1.0.0.dev1",
            "green": False, "live": False, "integrated": False, "path1Hold": True}
    try:
        if args.command == "face":
            report = {**base, "terminal": "S26_SUCCESSOR_CONTROL_FACE_NOT_SELECTED",
                "commands": ["face", "doctor", "run", "resume", "status", "result"],
                "runStateController": "S13 v2.7.0", "providerCalls": 0,
                "generation": "OFFLINE_LIBRARY_TESTED_REAL_BACKEND_UNBOUND", "export": "G0_SEPARATE_EFFECT"}
        elif args.command in {"doctor", "run", "resume"}:
            # This implementation contract expressly excludes a live canary or
            # provider execution. G0's candidate binding is NOT an activation.
            # Do not invoke old S13 GREEN to manufacture a new S26 selection.
            report = {**base, "terminal": "S26_RUNTIME_NOT_SELECTED", "missList": [
                "EXACT_RUNTIME_SELECTION_NOT_REGISTERED", "REAL_BACKEND_UNBOUND",
                "CURRENT_REAL_M06_AND_PROVIDER_ADMISSION_REQUIRED", "LIVE_CANARY_NOT_ESTABLISHED"],
                "effectsPerformed": False, "nextExact": "A0_IMPLEMENTATION_AUDIT_THEN_G0_CANDIDATE_BINDING"}
            print(json.dumps(report, sort_keys=True))
            return 2
        else:
            if args.state_root is None or args.generation_root is None:
                parser.error("status/result require --state-root and --generation-root")
            current, state = product.verify_state_root(args.state_root, args.generation_root)
            candidate = state["evidence"].get("CANDIDATE")
            if candidate:
                body = json.loads(read_bytes(Path(candidate["artifact"]["path"])))
                if body.get("schema") != "agng.s26.s13-candidate.v1":
                    raise MembraneHold("BINDING_MISMATCH", "checkpoint is not an S26 successor candidate")
            report = status_projection(current) if args.command == "status" else result_projection(current)
            report = {**report, **base, "proofClass": "NOT_LIVE_EXECUTION_PROOF"}
        print(json.dumps(report, sort_keys=True))
        return 0
    except (MembraneHold, ValueError, OSError, RuntimeError) as error:
        print(json.dumps({**base, "terminal": getattr(error, "terminal", "TYPED_FAILURE"),
                          "effectsPerformed": False}))
        return 2
