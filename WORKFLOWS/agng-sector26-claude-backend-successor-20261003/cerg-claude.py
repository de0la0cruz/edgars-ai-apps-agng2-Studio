"""Explicit successor launcher, not installed into bin/cerg. Run with -I -B."""
import argparse
import json
import sys
from pathlib import Path

def main():
    if not sys.flags.isolated or not sys.dont_write_bytecode:
        raise ValueError('USE_PINNED_PYTHON_WITH_-I_-B')
    # Only this explicit, operator-chosen package enters the isolated path.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import closure
    p = argparse.ArgumentParser()
    p.add_argument('action', choices=['face', 'doctor', 'run', 'resume'])
    p.add_argument('--manifest-sha', required=True)
    p.add_argument('--admission')
    p.add_argument('--admission-sha')
    args = p.parse_args()
    closure.verify_successor(args.manifest_sha)
    from runtime import Execution, FLAGS, require_remote_contract
    if args.action == 'face':
        return dict(terminal='CLAUDE_SUCCESSOR_CANDIDATE_NOT_SELECTED', **FLAGS)
    if not args.admission or not args.admission_sha:
        raise ValueError('EXACT_G0_CLAUDE_ADMISSION_REQUIRED')
    execution = Execution(args.admission, args.admission_sha, args.manifest_sha)
    if args.action == 'doctor':
        execution.context()
        execution.budget(execution.body())
        execution.check(starting=True)
        require_remote_contract()
        return dict(terminal='CLAUDE_PREFLIGHT_ONLY_NOT_GENERATED', **FLAGS)
    return execution.run_and_resume_s13()

if __name__ == '__main__':
    try:
        print(json.dumps(main(), sort_keys=True))
    except Exception as error:
        # Fixed finite error class, never raw request/source/key/exception detail.
        code = getattr(error, 'terminal', 'CLAUDE_SUCCESSOR_INPUT_OR_BINDING_INVALID')
        print(json.dumps(dict(terminal=code, green=False, live=False, integrated=False,
            path1Hold=True, automaticRetry=False)))
        raise SystemExit(2)
