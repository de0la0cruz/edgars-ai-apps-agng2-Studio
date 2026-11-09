"""One exact parent, six inherited stages, three deterministic completion stages.

This module contains no provider dispatch. Captured review admission never rewrites
the original HOLD, its raw envelope, model profile, or executed parent receipts.
"""
from pathlib import Path
import copy,json,os,re,time
from cerg_studio import runtime as base,claude_review as review_transport
from cerg_studio.common import Hold,canonical,digest,physical,read_bytes,read_json,ref,strict_json,verify_ref,write_once,lock
from cerg_studio.candidate import Review,claim_records,limitation_records,parse_candidate,parse_review,render
from cerg_studio.claude_generation import generation_profile_identity,_validate_response as generation_response
from cerg_recovery.runtime import closed_transport as preserved_closed_transport
from .transport import parse_recorded_response,require

PACKAGE=Path(__file__).resolve().parents[2]
REPO=PACKAGE.parents[1]
WORK=Path('/Users/edgardelacruz/Documents/Codex/2026-10-29/dow/work')
CONTRACT_SHA='13bf8854c928173c85d7da87cf35053ad17aae87b453135540a91af7543229c7'
PARENT_ID='web-3ee7bd60c1b6bdc28eb9e4dfa4658671'
CONTROL=REPO/'runtime/studio-transport-recovery-v1.0.0'
STAGES=['audit','register','complete']
INHERITED=['freeze','lenses','generate','critique','revise','validate']
NETWORK_SCOPE='LOCAL_ONLY_CAPTURED_REVIEW_ADMISSION'
KIND='transport_recovery'
TERMINAL='CERG_TRANSPORT_RECOVERY_COMPLETE'
HELD='CERG_TRANSPORT_RECOVERY_HOLD'

def identity():
    return {str(p.relative_to(PACKAGE)):digest(read_bytes(p)) for p in
        [PACKAGE/'contract.json',*sorted((PACKAGE/'src').rglob('*.py'))]}

def contract():
    r=ref(PACKAGE/'contract.json');require(r['sha256']==CONTRACT_SHA,'TRANSPORT_CONTRACT_DRIFT')
    c=strict_json(verify_ref(r,PACKAGE))
    require(c['parent_run_id']==PARENT_ID and c['inherited_stage_names']==INHERITED and c['fresh_stage_names']==STAGES and
        c['new_model_calls']==c['new_revisions']==0,'TRANSPORT_CONTRACT_SCOPE')
    return c,r

def reviewed_contract():
    c,r=contract();p=CONTROL/'independent-static-review.json';require(p.exists(),'TRANSPORT_RECOVERY_NOT_QUALIFIED')
    accepted=read_json(p)
    require(accepted.get('schema')=='cerg-transport-recovery-static-review-v1' and accepted.get('result')=='PASS' and
        accepted.get('contract')==r and accepted.get('code')==identity() and
        accepted.get('entrypoint')==ref(REPO/'bin/cerg-recover-transport-v1'),'TRANSPORT_QUALIFICATION_DRIFT')
    require(base.code_identity()==c['qualified_backend_code'],'QUALIFIED_RUNTIME_CODE_DRIFT')
    require(generation_profile_identity()==c['generation_profile'] and review_transport.profile_identity()==c['review_profile'],'QUALIFIED_PROFILE_DRIFT')
    verify_ref(c['qualified_installation'],REPO)
    for r in c['preserved_helper_code'].values():verify_ref(r,REPO)
    for r in c['diagnostic_evidence']:verify_ref(r,WORK)
    verify_ref(c['captured_review_response_ref'],WORK)
    return c,ref(PACKAGE/'contract.json')

def review_ids(candidate):
    return [r['claim_id'] for r in claim_records(candidate)],[r['limitation_id'] for r in limitation_records(candidate)]

def closed_audit_transport(parent,c,raw):
    require(raw.get('finish_reason')=='hold' and raw.get('error_codes')==['CLAUDE_UNEXPECTED_MODEL_MESSAGE_OR_TOOL'],
        'TRANSPORT_PARENT_HOLD_REASON_CHANGED')
    require(raw.get('provider')=='anthropic_claude_cli' and raw.get('model_id')==review_transport.MODEL_ID and
        raw.get('review_profile')==c['review_profile'],'TRANSPORT_PARENT_PROFILE')
    require(all(raw.get(k) is True for k in ('cleanup_verified','stdout_eof','stderr_eof','leader_reaped','same_process_group')),
        'TRANSPORT_PARENT_NOT_CLOSED')
    artifacts=raw['transport_artifacts'];names={Path(r['path']).name:r for r in artifacts}
    expected=['request.json','invocation.json','transport.json','stdout.jsonl','stderr.raw','started.json']
    require(len(names)==len(artifacts)==6 and set(names)=={'audit.0.claude-transport.'+s for s in expected},'TRANSPORT_REFERENCE_COVERAGE')
    for name,r in names.items():require(r==c['parent_files'][name],'TRANSPORT_REFERENCE_BINDING');verify_ref(r,parent)
    def get(s):return strict_json(verify_ref(names['audit.0.claude-transport.'+s],parent))
    request,invocation,transport,started=get('request.json'),get('invocation.json'),get('transport.json'),get('started.json')
    life=read_json(parent/'audit.0.lifecycle.json');profile=c['review_profile']
    require(raw['invocation']==names['audit.0.claude-transport.invocation.json'],'TRANSPORT_INVOCATION_BINDING')
    require(life.get('stage')=='audit' and life.get('attempt')==0 and life.get('exit_code')==0 and life.get('timeout') is False and
        life.get('process_group_observed_gone') is True and life.get('pid')==life.get('process_group')==started.get('outer_pgid')==transport.get('outer_pgid'),
        'TRANSPORT_OUTER_WORKER_NOT_CLOSED')
    require(transport.get('exit_code')==0 and transport.get('failure') is None and transport.get('error_types')==[] and
        transport.get('remaining_descendants')==[] and all(transport.get(k) is True for k in
        ('cleanup_verified','stdout_eof','stderr_eof','leader_reaped','same_process_group')),'TRANSPORT_PROCESS_NOT_CLOSED')
    trace=verify_ref(c['native_trace'],parent);stderr=verify_ref(names['audit.0.claude-transport.stderr.raw'],parent)
    require(transport['stdout_bytes']==len(trace)<=profile['output_limit_bytes'] and transport['stderr_bytes']==len(stderr)==0 and
        0<=transport['elapsed_seconds']<=profile['timeout_seconds'] and
        0<=life['elapsed_seconds']<=profile['timeout_seconds']+10,'TRANSPORT_RESOURCE_BOUND')
    prompt=request['prompt'];require(0<len(prompt.encode())<=profile['input_limit_bytes'] and
        transport['input_bytes_sent']==transport['input_bytes_expected']==len(prompt.encode()) and
        invocation['prompt_sha256']==digest(prompt.encode()),'TRANSPORT_PROMPT_BYTES')
    require(request['schema']==Review.model_json_schema() and
        invocation['argv']==review_transport._command(profile,request['schema']) and
        invocation['environment_controls']==review_transport.ENV_CONTROLS and
        set(invocation['environment_keys'])==set(review_transport.ENV_KEYS)|set(review_transport.ENV_CONTROLS) and
        invocation['auth']=={'loggedIn':True,'authMethod':'claude.ai','apiProvider':'firstParty','subscriptionType':'max'} and
        invocation['start_new_session'] is False and invocation['outer_group_cleanup_owner']=='cerg_studio.runtime.worker' and
        started['start_new_session'] is False,'TRANSPORT_INVOCATION_ISOLATION')
    cwd=Path(invocation['cwd']);require(cwd==parent/'audit.0.claude-transport.cwd' and cwd.is_dir() and not list(cwd.iterdir()),'TRANSPORT_CWD_CONTENT')
    return request,invocation,trace

def exact_review_request(parent,kind,candidate,profile,request,invocation):
    plan=read_json(parent/'plan.json');selected=read_json(parent/'selection.json');lenses=read_json(parent/'lenses.result.json')
    prompt=base.review_prompt(plan['question'],selected,lenses,candidate,audit=kind=='audit')
    expected={'prompt':prompt,'schema':Review.model_json_schema(),'provider':'anthropic_claude_cli','review_profile':profile,
        'prompt_bytes':len(prompt.encode()),'selection':ref(parent/'selection.json'),'lenses':ref(parent/'lenses.result.json')}
    require(read_json(parent/(kind+'.0.request.json'))==expected and
        request=={'prompt':prompt,'schema':Review.model_json_schema(),'review_profile':profile} and
        invocation['review_profile']==profile,'TRANSPORT_EXACT_REVIEW_REQUEST')

def native_candidate(parent,kind,envelope,plan,selected):
    require(envelope['selection']==ref(parent/'selection.json') and envelope['raw_generation']==ref(parent/(kind+'.0.raw.json')),
        'TRANSPORT_GENERATION_CANDIDATE_BINDING')
    raw=strict_json(verify_ref(envelope['raw_generation'],parent));base.verify_generation_completion(parent,raw,plan)
    request,invocation,trace=preserved_closed_transport(parent,raw,kind)
    outer=read_json(parent/(kind+'.0.request.json'))
    require(outer['selection']==ref(parent/'selection.json') and outer['lenses']==ref(parent/'lenses.result.json') and
        outer['schema']==base.generation_schema(selected) and request['prompt']==outer['prompt'] and request['schema']==outer['schema'] and
        request['generation_profile']==plan['generation_profile']==invocation['generation_profile'],'TRANSPORT_GENERATION_REQUEST')
    text,_,_=generation_response(trace,plan['generation_profile'],outer['schema'])
    require(text==raw['text'] and parse_candidate(text,envelope['allowed_span_ids'],selected['spans'])==envelope['candidate'],
        'TRANSPORT_NATIVE_CANDIDATE_MISMATCH')

def parent_metadata(c):
    parent=Path(c['parent_root']);require(parent==base.run_root(PARENT_ID),'TRANSPORT_PARENT_ROOT')
    require({str(p.relative_to(parent)) for p in parent.rglob('*') if p.is_file() and p.name!='checkpoints.sqlite'}==
        set(c['parent_files']),'TRANSPORT_PARENT_ARTIFACT_INVENTORY_CHANGED')
    data={}
    for name,r in c['parent_files'].items():
        b=verify_ref(r,parent)
        if name.endswith('.json') and Path(name).parent==Path('.'):data[name]=strict_json(b)
    web={n:strict_json(verify_ref(r,REPO)) for n,r in c['parent_web_files'].items()}
    require(web['state.json']['status']=='hold' and web['hold.json']['code']=='REVIEW_GENERATION_NOT_COMPLETE' and
        web['hold.json']['safeToRelease'] is True,'TRANSPORT_PARENT_NOT_CLOSED_HOLD')
    require(not any((parent/n).exists() for n in ['audit.json','audit.done.json','result.json','audit-revision.json']),
        'TRANSPORT_PARENT_ALREADY_ADMITTED')
    for s in INHERITED:
        done=base.verify_done(parent,s)
        require(done['predecessors']==[c['parent_files'][p+'.done.json'] for p in INHERITED[:INHERITED.index(s)]],
            'TRANSPORT_INHERITED_ORDER')
    for n,d in data.items():
        if n.endswith('.lifecycle.json'):
            require(d.get('exit_code')==0 and d.get('timeout') is False and d.get('process_group_observed_gone') is True,
                'TRANSPORT_INHERITED_WORKER_NOT_CLOSED')
    plan=data['plan.json'];selected=data['selection.json'];initial=data['candidate.json'];final=data['candidate.final.json'];revision=data['revision.json'];critique=data['critique.json']
    require(plan['code']==c['qualified_backend_code'] and plan['generation_profile']==c['generation_profile'] and
        plan['review_profile']==c['review_profile'] and plan['dependencies']==c['dependencies'],'TRANSPORT_PARENT_PLAN_BINDING')
    require(revision=={'initial':c['parent_files']['candidate.json'],'final':c['parent_files']['candidate.final.json'],
        'critique':c['parent_files']['critique.json'],'maximum_revisions':1,'revision_performed':True},'TRANSPORT_REVISION_BUDGET_BINDING')
    require(critique['candidate']==c['parent_files']['candidate.json'] and critique['raw']==c['parent_files']['critique.0.raw.json'],
        'TRANSPORT_CRITIQUE_BINDING')
    request,invocation,trace=preserved_closed_transport(parent,data['critique.0.raw.json'],'critique')
    exact_review_request(parent,'critique',initial['candidate'],c['review_profile'],request,invocation)
    text,_,_=review_transport._validate_response(trace,c['review_profile'])
    reviewed=parse_review(text,*review_ids(initial['candidate']))
    require(text==data['critique.0.raw.json']['text'] and reviewed==critique['review'] and reviewed['decision']=='REVISE',
        'TRANSPORT_PARENT_CRITIQUE_NATIVE_BINDING')
    native_candidate(parent,'generation',initial,plan,selected);native_candidate(parent,'revision',final,plan,selected)
    base.verify_revision_preservation(initial['candidate'],final['candidate'],reviewed)
    require(digest(canonical(final['candidate']))==c['parent_candidate_payload_sha256'],'TRANSPORT_PARENT_PAYLOAD_CHANGED')
    require(data['validation.json']['result']=='PASS' and data['validation.json']['candidate']==c['parent_files']['candidate.final.json'] and
        set(data['lenses.result.json']['results'])==base.LENSES,'TRANSPORT_PARENT_VALIDATION')
    request,invocation,trace=closed_audit_transport(parent,c,data['audit.0.raw.json'])
    exact_review_request(parent,'audit',final['candidate'],c['review_profile'],request,invocation)
    try:review_transport._validate_response(trace,c['review_profile'])
    except Hold as e:require(str(e)=='CLAUDE_UNEXPECTED_MODEL_MESSAGE_OR_TOOL','TRANSPORT_OLD_REJECTION_CHANGED')
    else:raise Hold('TRANSPORT_OLD_REJECTION_MISSING')
    response,metadata=parse_recorded_response(trace,c['review_profile'],final['candidate'],c['native_limit_notice_sha256'],c['first_plain_sha256'])
    require(response==strict_json(verify_ref(c['captured_review_response_ref'],WORK)),'TRANSPORT_CAPTURED_RESPONSE_DRIFT')
    return parent,data,response,metadata

def inherited_stages(c):return [{'stage':s,'receipt':c['parent_files'][s+'.done.json']} for s in INHERITED]

def envelope(c):
    return {'execution_kind':KIND,'recovery_version':'1.0.0','parent_runtime_version':'1.3.2','parent_run_id':PARENT_ID,
        'contract_sha256':CONTRACT_SHA,'new_model_calls':0,'audit_mode':'preserved_response_admission',
        'captured_review_response_ref':c['captured_review_response_ref']}

def eligibility(parent_id):
    require(parent_id==PARENT_ID,'TRANSPORT_PARENT_NOT_ALLOWED');c,r=contract()
    value={**envelope(c),'contract':r,'eligible':False,'reviewed_contract_verified':False,'issues':[],
        'allowed_revision_ids':[],'inherited_stages':inherited_stages(c),'generation_profile':c['generation_profile'],
        'review_profile':c['review_profile'],'qualified_backend_code':c['qualified_backend_code']}
    try:
        reviewed_contract();parent_metadata(c);value['reviewed_contract_verified']=True
        require(not (CONTROL/'parent-claims'/f'{PARENT_ID}.json').exists(),'TRANSPORT_PARENT_ALREADY_CLAIMED')
        value['eligible']=True
    except (Hold,OSError,ValueError,KeyError,TypeError) as e:value['issues']=[safe_error(e)]
    return value

def safe_error(error):
    code=str(error);return code if re.fullmatch(r'[A-Z0-9_]{1,120}',code) else 'TRANSPORT_RECOVERY_UNVERIFIED'

def root(recovery_id):
    require(bool(re.fullmatch(r'transport-[0-9a-f]{32}',recovery_id)),'INVALID_TRANSPORT_RECOVERY_ID')
    folder=REPO/'GENERATIONS/RLDLOMLAN/transport-recovery-v1.0.0';physical(folder,exists=False);return folder/recovery_id

def binding(run):
    c,r=reviewed_contract();plan=base.verify_plan(run)
    require(plan['recovery']=={**envelope(c),'contract':r,'code':identity()} and
        plan['question']==strict_json(verify_ref(c['parent_files']['plan.json'],Path(c['parent_root'])))['question'],
        'TRANSPORT_PLAN_DRIFT')
    return c,plan

def verify_done(run,name):
    d=read_json(run/(name+'.done.json'))
    require(d['recovery_id']==run.name and d['stage']==name and d['plan']==ref(run/'plan.json') and
        d['execution_mode']=='LOCAL_DETERMINISTIC' and d['new_model_calls']==0 and
        d['predecessors']==[ref(run/(s+'.done.json')) for s in STAGES[:STAGES.index(name)]],'TRANSPORT_STAGE_BINDING')
    for r in [d['plan'],*d['predecessors'],*d['artifacts']]:verify_ref(r,run)
    return d

def stage(run,name,action):
    binding(run)
    for prior in STAGES[:STAGES.index(name)]:verify_done(run,prior)
    require(not (run/(name+'.started.json')).exists(),'TRANSPORT_STARTED_STAGE_NO_REPLAY')
    p=ref(run/'plan.json');started=run/(name+'.started.json');write_once(started,{'recovery_id':run.name,'stage':name,'plan':p,'at':base.now()})
    def event(kind):print(json.dumps({'event':kind,'stage':name,'run_id':run.name,'recovery_id':run.name}),flush=True)
    event('stage_started');begin=time.monotonic();value,files=action()
    require(ref(run/'plan.json')==p,'TRANSPORT_PLAN_CHANGED_DURING_STAGE')
    write_once(run/(name+'.done.json'),{'recovery_id':run.name,'stage':name,'plan':p,'at':base.now(),
        'execution_mode':'LOCAL_DETERMINISTIC','new_model_calls':0,'elapsed_seconds':round(time.monotonic()-begin,3),
        'predecessors':[ref(run/(s+'.done.json')) for s in STAGES[:STAGES.index(name)]],'result':value,
        'artifacts':[ref(started),*[ref(f) for f in files]]});event('stage_complete')

def workers_closed(run):
    # This component cannot dispatch a worker or provider. Parent cleanup is bound
    # by parent_metadata; unexpected fresh dispatch artifacts fail closed.
    return not any(run.glob('*.lifecycle.json')) and not any(run.glob('*.raw.json')) and not any(run.glob('*dispatch*.json'))

def audit(run):
    c,plan=binding(run);parent,data,response,metadata=parent_metadata(c);base.verify_plan(parent)
    selected=base.selection_for(parent)
    for name in ['selection.json','lenses.result.json']:write_once(run/name,verify_ref(c['parent_files'][name],parent),raw=True)
    require(selected==read_json(run/'selection.json'),'TRANSPORT_SELECTION_CHANGED')
    inherited={**data['candidate.final.json'],'run_id':run.name,'schema':'cerg-transport-inherited-candidate-v1',
        'selection':ref(run/'selection.json'),'parent_candidate':c['parent_files']['candidate.final.json']}
    write_once(run/'candidate.final.json',inherited)
    write_once(run/'inheritance.json',{'schema':'cerg-transport-inherited-work-v1','parent_run_id':PARENT_ID,
        'stages':inherited_stages(c),'execution':'INHERITED_PARENT_EXECUTION','executed_in_this_recovery':False,
        'parent_candidate':c['parent_files']['candidate.final.json'],'parent_revision':c['parent_files']['revision.json'],
        'parent_validation':c['parent_files']['validation.json'],'question_unchanged':True,'source_pins_unchanged':True,
        'candidate_payload_unchanged':True,'new_substantive_revisions':0})
    write_once(run/'validation.json',{'result':'PASS','recovery_id':run.name,'candidate':ref(run/'candidate.final.json'),
        'parent_candidate':c['parent_files']['candidate.final.json'],'candidate_payload_sha256':c['parent_candidate_payload_sha256'],
        'checks':['exact_source_revisions','closed_candidate_schema','native_generation_and_revision','exact_quote_membership',
        'unchanged_candidate_payload','protected_revision_fields','six_inherited_executed_stage_receipts'],
        'semantic_truth_verified':False,'independent_semantic_audit':False})
    write_once(run/'audit.json',{'review':response,'candidate':ref(run/'candidate.final.json'),'mechanical_validation':ref(run/'validation.json'),
        'raw':c['parent_files']['audit.0.raw.json'],'captured_review_response_ref':c['captured_review_response_ref'],
        'native_trace':c['native_trace'],'audit_mode':'preserved_response_admission','reviewer':'INHERITED_SEPARATE_PROCESS_ANTHROPIC_CLOUD_REVIEW',
        'transport_contract':ref(PACKAGE/'contract.json'),'parent_HOLD_unchanged':True,'new_model_calls':0,
        'new_semantic_verdict':False,'revision_after_audit':False,'maximum_total_revisions':1,'recovery_id':run.name,'transport_metadata':metadata})
    require(response['decision']=='PASS','TRANSPORT_CAPTURED_REVIEW_REQUIRES_REVISE_NO_REPLAY')
    return {'decision':'PASS','audit_mode':'preserved_response_admission','new_model_calls':0},[run/n for n in
        ['selection.json','lenses.result.json','candidate.final.json','inheritance.json','validation.json','audit.json']]

def register(run):
    audit=read_json(run/'audit.json');validation=strict_json(verify_ref(audit['mechanical_validation'],run));verify_ref(audit['candidate'],run)
    require(audit['review']['decision']=='PASS' and validation['result']=='PASS' and validation['candidate']==audit['candidate'],
        'TRANSPORT_REGISTRATION_REQUIRES_SAME_CANDIDATE_PASS')
    write_once(run/'registration.json',{'schema':'cerg-transport-local-registration-v1','recovery_id':run.name,'registered_at':base.now(),
        'effective_uid':os.getuid(),'scope':'LOCAL_NONCANONICAL_TRANSPORT_RECOVERY_ONLY','canonical_admission':False,
        'publication_approved':False,'candidate':audit['candidate'],'audit':ref(run/'audit.json'),'validation':audit['mechanical_validation']})
    return {'registered':True},[run/'registration.json']

def rendered(candidate,selected,question):
    return render(candidate,selected,question)+'\nThe semantic response was captured in the preserved parent run and admitted under a separate exact transport contract. This local completion made no new model calls.\n'

def complete(run):
    c,plan=binding(run);selected=read_json(run/'selection.json');audit=read_json(run/'audit.json');candidate=strict_json(verify_ref(audit['candidate'],run))
    require(audit['review']['decision']=='PASS' and workers_closed(run),'TRANSPORT_COMPLETION_NOT_VERIFIED')
    write_once(run/'result.md',rendered(candidate['candidate'],selected,plan['question']).encode(),raw=True)
    value={**envelope(c),'terminal':TERMINAL,'run_id':run.name,'recovery_id':run.name,'runtime_version':'1.3.2',
        'product':'CERG-R(ASe)LDLOMLAN','local_playable':True,'integrated_local_execution':True,'mock':False,'canonical_admission':False,
        'production_green':False,'publication_approved':False,'provider':'anthropic_claude_cli','review_provider':'anthropic_claude_cli',
        'generation_profile':plan['generation_profile'],'review_profile':plan['review_profile'],'network_scope':NETWORK_SCOPE,
        'inherited_parent_network_scope':c['inherited_parent_network_scope'],'engine_evidence_scope':'SELECTED_EXTRACTED_TEXT_ONLY',
        'output_class':'PROPOSED_NOT_CANONICAL_NOT_APPROVED','result':ref(run/'result.md'),'candidate':audit['candidate'],
        'validation':audit['mechanical_validation'],'semantic_audit':ref(run/'audit.json'),'local_registration':ref(run/'registration.json'),
        'selection':ref(run/'selection.json'),'inherited_stages':inherited_stages(c),
        'fresh_stage_receipts':[ref(run/(s+'.done.json')) for s in STAGES[:-1]],'completed_at':base.now()}
    write_once(run/'result.json',value);return {'terminal':TERMINAL},[run/'result.md',run/'result.json']

def status(recovery_id):
    c,r=contract();run=root(recovery_id);require((run/'plan.json').exists(),'TRANSPORT_RECOVERY_NOT_FOUND');plan=read_json(run/'plan.json')
    require(plan.get('run_id')==recovery_id and plan.get('recovery',{}).get('contract')==r,'TRANSPORT_STATUS_BINDING')
    completed=[s for s in STAGES if (run/(s+'.done.json')).exists()]
    held=read_json(run/'hold.json') if (run/'hold.json').exists() else None
    terminal=HELD if held else TERMINAL if completed==STAGES else 'CERG_TRANSPORT_RECOVERY_RUNNING'
    return {**envelope(c),'recovery_id':recovery_id,'terminal':terminal,'completed_stages':completed,
        'active_stage':next((s for s in STAGES if (run/(s+'.started.json')).exists() and s not in completed),None),
        'hold_code':held.get('code') if held else None,'worker_cleanup_verified':workers_closed(run)}

def run_once(recovery_id,contract_sha256):
    require(contract_sha256==CONTRACT_SHA,'TRANSPORT_REQUEST_CONTRACT_MISMATCH');c,r=reviewed_contract();run=root(recovery_id)
    with lock(REPO/'runtime/studio-runtime/phase.lock'):
        claim_path=CONTROL/'parent-claims'/f'{PARENT_ID}.json'
        if run.exists():
            binding(run);claim=read_json(claim_path);require(claim['recovery_id']==recovery_id and claim['contract']==r,'TRANSPORT_PARENT_CLAIM_MISMATCH')
            if status(recovery_id)['terminal']=='CERG_TRANSPORT_RECOVERY_RUNNING':
                write_once(run/'hold.json',{'at':base.now(),'code':'TRANSPORT_INTERRUPTED_NO_REPLAY','recovery_id':recovery_id,'retry_performed':False})
            return status(recovery_id)
        parent,data,_,_=parent_metadata(c);base.verify_plan(parent)
        claim_path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
        write_once(claim_path,{'parent_run_id':PARENT_ID,'recovery_id':recovery_id,'contract':r,'at':base.now(),'maximum_recovery_executions':1})
        run.parent.mkdir(parents=True,exist_ok=True,mode=0o700);run.mkdir(mode=0o700)
        plan=copy.deepcopy(data['plan.json']);plan.update(schema='cerg-transport-recovery-plan-v1',run_id=recovery_id,created_at=base.now(),
            recovery={**envelope(c),'contract':r,'code':identity()});write_once(run/'plan.json',plan)
        try:
            for name,action in [('audit',audit),('register',register),('complete',complete)]:stage(run,name,lambda action=action:action(run))
        except (Hold,ValueError,KeyError,TypeError,OSError) as e:
            write_once(run/'hold.json',{'at':base.now(),'code':safe_error(e),'recovery_id':recovery_id,'retry_performed':False,'new_model_calls':0})
        return status(recovery_id)

def verify(recovery_id):
    run=root(recovery_id);c,plan=binding(run);parent,data,response,metadata=parent_metadata(c)
    require(status(recovery_id)['terminal']==TERMINAL and workers_closed(run),'TRANSPORT_RECOVERY_NOT_COMPLETE')
    for name in STAGES:verify_done(run,name)
    selected=base.selection_for(parent);require(selected==read_json(run/'selection.json'),'TRANSPORT_RESULT_SELECTION_CHANGED')
    result=read_json(run/'result.json')
    for key in ('candidate','validation','semantic_audit','local_registration','result','selection'):verify_ref(result[key],run)
    candidate=strict_json(verify_ref(result['candidate'],run));validation=strict_json(verify_ref(result['validation'],run));audit=strict_json(verify_ref(result['semantic_audit'],run))
    require(all(result.get(k)==v for k,v in envelope(c).items()) and result['terminal']==TERMINAL and
        result['run_id']==result['recovery_id']==run.name and result['runtime_version']=='1.3.2' and result['network_scope']==NETWORK_SCOPE and
        result['generation_profile']==c['generation_profile'] and result['review_profile']==c['review_profile'],'TRANSPORT_RESULT_BINDING')
    expected_candidate={**data['candidate.final.json'],'run_id':run.name,'schema':'cerg-transport-inherited-candidate-v1',
        'selection':ref(run/'selection.json'),'parent_candidate':c['parent_files']['candidate.final.json']}
    require(candidate==expected_candidate and candidate['selection']==result['selection']==ref(run/'selection.json'),
        'TRANSPORT_RESULT_CANDIDATE_CHANGED')
    require(audit['candidate']==validation['candidate']==result['candidate'] and audit['mechanical_validation']==result['validation'] and
        validation['result']=='PASS' and audit['review']==response and response['decision']=='PASS' and audit['transport_metadata']==metadata and
        audit['audit_mode']=='preserved_response_admission' and audit['captured_review_response_ref']==c['captured_review_response_ref'] and
        audit['raw']==c['parent_files']['audit.0.raw.json'] and audit['native_trace']==c['native_trace'] and audit['new_model_calls']==0 and
        audit['new_semantic_verdict'] is False and audit['transport_contract']==ref(PACKAGE/'contract.json') and
        audit['parent_HOLD_unchanged'] is True and audit['revision_after_audit'] is False and audit['maximum_total_revisions']==1 and
        validation['parent_candidate']==c['parent_files']['candidate.final.json'] and
        validation['candidate_payload_sha256']==c['parent_candidate_payload_sha256'],'TRANSPORT_RESULT_AUDIT_BINDING')
    inheritance=read_json(run/'inheritance.json')
    require(inheritance=={'schema':'cerg-transport-inherited-work-v1','parent_run_id':PARENT_ID,
        'stages':inherited_stages(c),'execution':'INHERITED_PARENT_EXECUTION','executed_in_this_recovery':False,
        'parent_candidate':c['parent_files']['candidate.final.json'],'parent_revision':c['parent_files']['revision.json'],
        'parent_validation':c['parent_files']['validation.json'],'question_unchanged':True,'source_pins_unchanged':True,
        'candidate_payload_unchanged':True,'new_substantive_revisions':0},'TRANSPORT_INHERITANCE_CHANGED')
    registration=strict_json(verify_ref(result['local_registration'],run))
    require(registration=={'schema':'cerg-transport-local-registration-v1','recovery_id':run.name,
        'registered_at':registration.get('registered_at'),'effective_uid':os.getuid(),
        'scope':'LOCAL_NONCANONICAL_TRANSPORT_RECOVERY_ONLY','canonical_admission':False,'publication_approved':False,
        'candidate':result['candidate'],'audit':result['semantic_audit'],'validation':result['validation']} and
        isinstance(registration.get('registered_at'),str),'TRANSPORT_REGISTRATION_CHANGED')
    require(all(result.get(k) is v for k,v in {'local_playable':True,'integrated_local_execution':True,'mock':False,
        'canonical_admission':False,'production_green':False,'publication_approved':False}.items()) and
        result['inherited_stages']==inherited_stages(c) and
        result['fresh_stage_receipts']==[ref(run/(s+'.done.json')) for s in STAGES[:-1]] and
        result['inherited_parent_network_scope']==c['inherited_parent_network_scope'] and
        result['engine_evidence_scope']=='SELECTED_EXTRACTED_TEXT_ONLY' and result['output_class']=='PROPOSED_NOT_CANONICAL_NOT_APPROVED',
        'TRANSPORT_RESULT_SCOPE_CHANGED')
    require(verify_ref(result['result'],run)==rendered(candidate['candidate'],selected,plan['question']).encode(),'TRANSPORT_RESULT_RENDER_CHANGED')
    return {**status(recovery_id),'verified':True,'source_revisions_reverified':True,'worker_cleanup_verified':True,
        'result_ref':ref(run/'result.json'),'selection_ref':result['selection'],'candidate_ref':result['candidate'],'audit_ref':result['semantic_audit'],
        'validation_ref':result['validation'],'markdown_ref':result['result'],'inherited_stages':inherited_stages(c),
        'fresh_receipts':[{'stage':s,'receipt':ref(run/(s+'.done.json'))} for s in STAGES]}
