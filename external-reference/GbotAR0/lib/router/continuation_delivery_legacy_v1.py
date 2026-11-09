"""Read-only exact B6 continuation scope for the aggregate receipt-debt gate.

Not a general waiver. Only the pinned Owner decision's REGISTRY.attempt2 may
use this join. Prior debt stays visible; all non-debt gates and point-of-send
identity/resource checks remain mandatory. Local same-user trust, not signing.
"""
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

OWNER_SHA='b928552ab04fd8df679aee52666e8ac598ebd63efb4a2630c0815b4eaf7d393c'
ADMIT_SHA='2c21567d373a76d0a005ad7714ed32a53b8c393465ad8135fc9cac285d0f6379'
HEAD='d0861571fdfe6cd610783fb5c9531fb86835043e79abaa875f1c95e913f3a69e'
RUN='s13-playable-c0-20260913T181547Z'
TASK=RUN+'.b6.registry.attempt2'
MID='IR.B6.'+TASK
BASE_SHA='1ca06fbc9f94463142f0dd663b65ed9dc00b3c184ad2937e346cd136f54ad9ba'

def need(ok,code):
    if not ok:raise ValueError(code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def pairs(items):
    obj={}
    for key,value in items:
        need(key not in obj,'DUPLICATE_JSON_KEY');obj[key]=value
    return obj
def decode(raw):return json.loads(raw,object_pairs_hook=pairs)
def utc(value):return datetime.fromisoformat(value.replace('Z','+00:00'))
def read(ref,root):
    need(set(ref)=={'path','file_sha256','bytes'},'EXACT_REF_REQUIRED')
    p=Path(ref['path']);need(p.is_absolute() and p.resolve()==p and not p.is_symlink() and root in p.parents,'REF_ROOT')
    need(type(ref['bytes']) is int and 0<=ref['bytes']<=1048576,'REF_SIZE')
    with p.open('rb') as stream:raw=stream.read(1048577)
    need(len(raw)==ref['bytes'] and sha(raw)==ref['file_sha256'],'REF_DIGEST')
    return raw
def manifest(root,expected):
    raw=(root/'MANIFEST.sha256').read_bytes();need(sha(raw)==expected,'MANIFEST_DRIFT')
    names=set()
    for line in raw.decode().splitlines():
        h,name=line.split('  ',1);p=root/name
        need(name not in names and root in p.resolve().parents and p.resolve()==p and not p.is_symlink(),'MANIFEST_PATH')
        need(sha(p.read_bytes())==h,'MANIFEST_MEMBER_DRIFT');names.add(name)
    need(bool(names),'EMPTY_MANIFEST')

def validate(ref,lane,target,*,home,now=None):
    need(lane=='A1' and target==MID,'EXACT_CONTINUATION_TARGET_REQUIRED')
    home=Path(home).resolve();bind=decode((home/'config/worktree.bind.json').read_bytes());wt=Path(bind['worktree']).resolve()
    join=decode(read(ref,wt/'.agng/state/c0/s13'))
    need(join['schema']=='agng.sector13.b6-corrected-admission-continuation-join.v1'
        and join['status']=='EXACT_JOIN_VERIFIED_NOT_DISPATCH' and join['missList']==[], 'JOIN_KIND')
    need(join['run_id']==RUN and join['taskId']==TASK,'JOIN_TASK_SCOPE')
    need(join['owner']['file_sha256']==OWNER_SHA and join['admission']['file_sha256']==ADMIT_SHA,'OWNER_ADMIT_PIN')
    owner=decode(read(join['owner'],wt/'.agng/state/owner/s13'))
    need(owner['decision']=='YES' and owner['run_id']==RUN and owner['preserve']['journalHeadSha256']==HEAD,'OWNER_SCOPE')
    need('REGISTRY_ATTEMPT2_ONLY_AFTER_C0_SELECTED_CONTINUATION_AND_JOIN' in owner['authorize'],'OWNER_CONTINUATION_REQUIRED')
    need(owner['path1Hold'] is True and owner['bounds']=={'automaticRetries':0,'durableExportWrites':0,
        'externalModelCalls':0,'maxConcurrentTasks':1,'maxElapsedSecondsTotal':600,'maxTotalOutputBytes':8388608,
        'ollamaCalls':0,'storeWrites':0},'SOURCE_LOCAL_NO_CHAIN_SCOPE_REQUIRED')
    admit=decode(read(join['admission'],wt/'.agng/state/g0/s13'))
    need(admit['decision']=='ADMIT' and admit['missList']==[] and admit['ownerAuthorization']['sha256']==OWNER_SHA,'ADMIT_SCOPE')
    need(admit['authorizesRegistryContinuationAttempt2ResourceWindow'] is True and admit['doesNotResetJournal'] is True,'ADMIT_CONTINUATION_REQUIRED')
    clock=now or datetime.now(timezone.utc)
    need(utc(admit['issuedAtUtc'])<=clock<utc(admit['expires_at']),'ADMIT_EXPIRED_OR_FUTURE')
    need(join['expiresAtUtc']==admit['expires_at'],'JOIN_EXPIRY_DRIFT')
    for field,key in [('resourceAdmission','admission'),('runBinding','runBinding'),('hostProfile','hostProfile'),('workloadProfile','workloadProfile')]:
        child=decode(read(join[field],wt/'.agng/state/g0/s13'))
        need(join[field]['file_sha256']==admit[key]['sha256'] and child['run_id']==RUN,'ADMISSION_CHILD_JOIN')
        if field in ('resourceAdmission','runBinding'):need(child['expires_at']==admit['expires_at'],'CHILD_EXPIRY')
    sel=decode(read(join['selection'],wt/'.agng/state/c0/s13'))
    need(sel['schema']=='agng.sector13.b6-continuation-selection.v1' and sel['status']=='SELECTED_REGISTRY_ATTEMPT2_ONLY','SELECTION_KIND')
    need(sel['run_id']==RUN and sel['owner']==join['owner'] and sel['admission']==join['admission'],'SELECTION_JOIN')
    need(sel['predecessorManifest']==BASE_SHA,'PREDECESSOR_MANIFEST')
    root=Path(sel['root']);need(root in [wt/'runtime'/f'sector13-resource-governor-b6-{v}' for v in ('v1.2.0','v1.2.1')],'SELECTED_ROOT')
    manifest(root,sel['manifestSha256'])
    manifest(wt/'runtime/sector13-resource-governor-b6-v1.1.0',BASE_SHA)
    journal=wt/'.agng/state/c0/s13/b6-journals'/RUN
    files=sorted(journal.glob('*.event.json'));need(5<=len(files)<=6 and not list(journal.glob('PENDING.*')),'JOURNAL_ALREADY_ADVANCED_OR_PARTIAL')
    if len(files)==5:
        need((utc(admit['expires_at'])-clock).total_seconds()>=610,'CONTINUATION_START_WINDOW_LT_610S')
    previous=None;context_hash=None
    for i,p in enumerate(files):
        need(not p.is_symlink(),'JOURNAL_SYMLINK');raw=p.read_bytes();h=sha(raw);e=decode(raw)
        need(p.name==f'{i:06d}.{h}.event.json' and e['seq']==i and e['previous']==previous,'JOURNAL_CHAIN')
        if i==0:context_hash=e['context_sha256']
        need(e['context_sha256']==context_hash,'JOURNAL_CONTEXT')
        if i==4:need(h==HEAD,'PREDECESSOR_HEAD_CHANGED')
        if i==5:
            need(e['kind']=='B6_CONTINUATION_BOUND' and e['task_id']==TASK,'CONTINUATION_ALREADY_CLAIMED')
            ctx=decode(read(e['data']['continuation'],wt/'.agng/state/c0/s13'))
            need(ctx['selection']==join['selection'] and ctx['admission']==join['admission'],'BOUND_CONTEXT_JOIN')
            opened=utc(ctx['openedAtUtc']);deadline=utc(ctx['deadlineUtc'])
            need(utc(admit['issuedAtUtc'])<=opened<=clock<deadline<=utc(admit['expires_at'])
                and 0<(deadline-opened).total_seconds()<=600,'BOUND_CONTEXT_CLOCK')
        previous=h
    # Same-ID outcome uncertainty is never erased by unrelated-debt scoping.
    for name in (f'state/router/receipts/{MID}.delivery.json',f'state/router/receipts/{MID}.execution.json',
        f'state/ir/sends/{MID}.claim.json',f'state/ir/sends/{MID}.tty-claim.json'):
        need(not (home/name).exists(),'SAME_CARD_EFFECT_RECONCILE_NO_SEND')
    return {'scope':'OWNER_PINNED_REGISTRY_ATTEMPT2_ONLY','join':ref,'selection':join['selection'],
        'ownerSha256':OWNER_SHA,'admissionSha256':ADMIT_SHA,'expiresAtUtc':admit['expires_at'],
        'journalHead':previous,'debtWaived':False,'gate4Satisfied':False,'path1Hold':True,'executionProven':False}
