#!/usr/bin/env python3
"""Exact-run face. No alternate provider, retry, export or activation command."""
import argparse
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0,str(Path(__file__).resolve().parent))
import bootstrap

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('command',choices=('doctor','status','init','spark','run','resume'))
    parser.add_argument('--manifest-sha',required=True)
    parser.add_argument('--admission')
    parser.add_argument('--admission-sha')
    parser.add_argument('--state-root')
    args = parser.parse_args()
    bootstrap.verify(args.manifest_sha)
    from contract import FLAGS, RUN, require
    if args.command == 'doctor':
        from paths import producer_gaps
        answer = dict(terminal='AGNG3Z_SUCCESSOR_CLOSURE_VERIFIED_RUNTIME_NOT_ADMITTED',run_id=RUN,
            producer_gaps=producer_gaps(),providerCalls=0,**FLAGS)
    elif args.command == 'status':
        require(bool(args.state_root), 'STATE_ROOT_REQUIRED')
        from product_v2 import latest_checkpoint
        from operator_v2 import status_projection
        answer = status_projection(latest_checkpoint(Path(args.state_root)))
    else:
        require(bool(args.admission and args.admission_sha), 'EXACT_ADMISSION_REQUIRED')
        if args.command == 'init':
            from control import initialize
            answer = initialize(args.admission,args.admission_sha,args.manifest_sha)
        elif args.command == 'spark':
            from spark_execution import execute
            answer = execute(args.admission,args.admission_sha,args.manifest_sha)
        else:
            from generation import Execution
            answer = Execution(args.admission,args.admission_sha,args.manifest_sha).run()
    print(json.dumps(answer,sort_keys=True))

if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        # Do not print exception messages/tracebacks containing model/source bytes.
        print(json.dumps(dict(terminal=getattr(e,'terminal','FAIL_CLOSED'),error_class=type(e).__name__,green=False,live=False,path1Hold=True)))
        raise SystemExit(2)
