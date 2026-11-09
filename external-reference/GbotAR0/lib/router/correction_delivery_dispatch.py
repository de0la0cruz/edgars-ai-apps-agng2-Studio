"""Versioned correction join dispatcher; preserves v1.3 relay bridge bytes.
No implicit renewal or retry. Only selected v1.4.0 may interpret v3 joins.
"""
import hashlib
import importlib.util
from pathlib import Path
OLD_SHA='339a33cbe9063101284f72a3839f7d234a66a35b69130629a254890fe0f59099'
LEGACY_SHA='f366a851d4e56dbb0a8b23255684428746b8adf6562ed6f5f44da7d2d0fde71e'
def module(path,name):
    spec=importlib.util.spec_from_file_location(name,path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value)
    return value
def validate(ref,lane,target,*,home,now=None):
    tower=Path(home).resolve();here=Path(__file__).resolve().parent
    legacy=here/'continuation_delivery_legacy_v1.py';old=here/'continuation_delivery.py'
    if hashlib.sha256(legacy.read_bytes()).hexdigest()!=LEGACY_SHA or hashlib.sha256(old.read_bytes()).hexdigest()!=OLD_SHA:
        raise ValueError('PREDECESSOR_RELAY_DRIFT')
    helper=module(legacy,'b6_correction_ref_reader')
    wt=Path(helper.decode((tower/'config/worktree.bind.json').read_bytes())['worktree']).resolve()
    join=helper.decode(helper.read(ref,wt/'.agng/state/c0/s13'))
    if join.get('schema')!='agng.sector13.b6-issuer-admission-continuation-join.v3':
        return module(old,'b6_old_relay_preserved').validate(ref,lane,target,home=tower,now=now)
    sel=helper.decode(helper.read(join['selection'],wt/'.agng/state/c0/s13'))
    root=wt/'runtime/sector13-resource-governor-b6-v1.4.0'
    helper.need(sel['root']==str(root),'SELECTED_ROOT')
    helper.manifest(root,sel['manifestSha256'])
    helper.need(sel['relayBridge']['path']==str(Path(__file__).resolve()),'RELAY_BRIDGE_PATH')
    helper.read(sel['relayBridge'],tower/'lib/router')
    return module(root/'continuation_delivery.py','b6_correction_relay').validate(ref,lane,target,home=tower,now=now)
