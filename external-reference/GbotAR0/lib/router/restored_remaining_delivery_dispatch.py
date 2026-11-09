"""Additive restored-generation selector. Historical bridges remain byte-intact."""
import hashlib
import importlib.util
from pathlib import Path
OLD_SHA='81fc8a131b8c724d26aafc256f2e4e0c2eaeb6db5c77f6a51f34e64f05c312a4'
LEGACY_SHA='f366a851d4e56dbb0a8b23255684428746b8adf6562ed6f5f44da7d2d0fde71e'
def module(path,name):
    spec=importlib.util.spec_from_file_location(name,path)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod
def validate(ref,lane,target,*,home,now=None):
    tower=Path(home).resolve();here=Path(__file__).resolve().parent
    old=here/'remaining_delivery_dispatch.py';legacy=here/'continuation_delivery_legacy_v1.py'
    if hashlib.sha256(old.read_bytes()).hexdigest()!=OLD_SHA or hashlib.sha256(legacy.read_bytes()).hexdigest()!=LEGACY_SHA:
        raise ValueError('PREDECESSOR_RELAY_DRIFT')
    helper=module(legacy,'b6_restored_ref_reader')
    wt=Path(helper.decode((tower/'config/worktree.bind.json').read_bytes())['worktree']).resolve()
    joined=helper.decode(helper.read(ref,wt/'.agng/state/c0/s13'))
    if joined.get('schema')!='agng.sector13.b6-remaining-join.v2':
        return module(old,'b6_old_remaining').validate(ref,lane,target,home=tower,now=now)
    selected=helper.decode(helper.read(joined['selection'],wt/'.agng/state/c0/s13'))
    root=wt/'runtime/sector13-resource-governor-b6-v1.6.0'
    helper.need(selected['root']==str(root),'SELECTED_ROOT')
    helper.manifest(root,selected['manifestSha256'])
    helper.need(selected['relayBridge']['path']==str(Path(__file__).resolve()),'RELAY_BRIDGE_PATH')
    helper.read(selected['relayBridge'],tower/'lib/router')
    return module(root/'delivery.py','b6_restored_delivery').validate(ref,lane,target,home=tower,now=now)
