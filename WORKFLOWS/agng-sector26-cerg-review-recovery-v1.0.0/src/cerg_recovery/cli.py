"""Bounded JSON interface for the single reviewed additive recovery contract."""
import argparse,json,re,sys
from . import runtime

def main(argv=None):
    parser=argparse.ArgumentParser(prog='cerg-recover-v1')
    commands=parser.add_subparsers(dest='command',required=True)
    eligible=commands.add_parser('eligibility');eligible.add_argument('--parent-run-id',required=True)
    for name in ('run','status','verify','result'):
        command=commands.add_parser(name);command.add_argument('--recovery-id',required=True)
        if name=='run':command.add_argument('--contract-sha256',required=True)
    args=parser.parse_args(argv)
    try:
        if args.command=='eligibility':value=runtime.eligibility(args.parent_run_id)
        elif args.command=='run':value=runtime.run_once(args.recovery_id,args.contract_sha256)
        elif args.command=='status':value=runtime.status(args.recovery_id)
        else:value=runtime.verify(args.recovery_id)
        print(json.dumps(value,sort_keys=True),flush=True)
        return 2 if value.get('terminal')=='CERG_RECOVERY_HOLD' else 0
    except (runtime.Hold,ValueError,KeyError,TypeError,OSError) as error:
        code=str(error);code=code if re.fullmatch(r'[A-Z0-9_]{1,120}',code) else 'RECOVERY_UNVERIFIED'
        print(json.dumps({'error':code,'execution_kind':'review_recovery','recovery_version':'1.0.0'}),flush=True)
        return 2

if __name__=='__main__':sys.exit(main())
