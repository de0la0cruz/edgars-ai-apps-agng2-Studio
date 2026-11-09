"""Exact-version continuation relay bridge; no window or general gate waiver.
Legacy joins retain their frozen validator. V2 loads only selected v1.3.0 bytes.
"""
import hashlib
import importlib.util
from pathlib import Path
LEGACY_SHA='f366a851d4e56dbb0a8b23255684428746b8adf6562ed6f5f44da7d2d0fde71e'
def module(path,name):
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
    return value

def validate(ref,lane,target,*,home,now=None):
    legacy_path=Path(__file__).with_name('continuation_delivery_legacy_v1.py')
    if hashlib.sha256(legacy_path.read_bytes()).hexdigest()!=LEGACY_SHA:
        raise ValueError('LEGACY_VALIDATOR_DRIFT')
    old=module(legacy_path,'b6_legacy_relay')
    tower=Path(home).resolve()
    bind=old.decode((tower/'config/worktree.bind.json').read_bytes())
    wt=Path(bind['worktree']).resolve()
    join=old.decode(old.read(ref,wt/'.agng/state/c0/s13'))
    if join.get('schema')=='agng.sector13.b6-corrected-admission-continuation-join.v1':
        return old.validate(ref,lane,target,home=tower,now=now)
    old.need(join.get('schema')=='agng.sector13.b6-issuer-admission-continuation-join.v2','UNKNOWN_JOIN_VERSION')
    selected=old.decode(old.read(join['selection'],wt/'.agng/state/c0/s13'))
    root=wt/'runtime/sector13-resource-governor-b6-v1.3.0'
    old.need(selected.get('root')==str(root),'SELECTED_ROOT')
    old.manifest(root,selected['manifestSha256'])
    old.need(selected['relayBridge']['path']==str(Path(__file__).resolve()),'RELAY_BRIDGE_PATH')
    old.read(selected['relayBridge'],tower/'lib/router')
    return module(root/'continuation_delivery.py','b6_issuer_relay').validate(ref,lane,target,home=tower,now=now)
