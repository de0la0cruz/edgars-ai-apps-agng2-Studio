"""Exact-parent additive recovery. Inherited work is referenced, never re-labelled as executed here."""
from pathlib import Path
import copy,json,os,re,time
from cerg_studio import runtime as base
from cerg_studio.common import Hold,canonical,digest,physical,read_bytes,read_json,ref,strict_json,verify_ref,write_once,lock
from cerg_studio.candidate import Review,claim_records,limitation_records,parse_candidate,parse_review,render
from cerg_studio.claude_generation import generation_profile_identity,_validate_response as validate_generation_response
from cerg_studio.claude_review import profile_identity,_validate_response
PACKAGE=Path(__file__).resolve().parents[2]
REPO=PACKAGE.parents[1]
WORK=Path('/Users/edgardelacruz/Documents/Codex/2026-10-29/dow/work')
CONTRACT_SHA='d1a83f3f7188197e463a919ffd25fe1d1d3d25ca4d04e5bbdba1231f98723707'
PARENT_ID='web-0b78ffd806cf8c7cdc16b8a5b292951a'
CONTROL=REPO/'runtime/studio-review-recovery-v1.0.0'
STAGES=['prepare','revise','validate','audit','register','complete']
NETWORK_SCOPE='LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW'

def require(value,code):
    if not value:raise Hold(code)

def identity():
    files=[PACKAGE/'contract.json',*sorted((PACKAGE/'src').rglob('*.py'))]
    return {str(p.relative_to(PACKAGE)):digest(read_bytes(p)) for p in files}

def contract():
    r=ref(PACKAGE/'contract.json');require(r['sha256']==CONTRACT_SHA,'RECOVERY_CONTRACT_DRIFT')
    c=strict_json(verify_ref(r,PACKAGE));require(c['parent_run_id']==PARENT_ID,'RECOVERY_PARENT_NOT_ALLOWED')
    return c,r

def reviewed_contract():
    c,r=contract();p=CONTROL/'independent-static-review.json'
    require(p.exists(),'RECOVERY_NOT_QUALIFIED')
    accepted=read_json(p)
    require(accepted.get('schema')=='cerg-review-recovery-static-review-v1' and accepted.get('result')=='PASS','RECOVERY_NOT_QUALIFIED')
    require(accepted.get('contract')==r and accepted.get('code')==identity() and accepted.get('entrypoint')==ref(REPO/'bin/cerg-recover-v1'),'RECOVERY_QUALIFICATION_DRIFT')
    require(base.code_identity()==c['qualified_backend_code'],'QUALIFIED_RUNTIME_CODE_DRIFT')
    require(generation_profile_identity()==c['generation_profile'] and profile_identity()==c['review_profile'],'QUALIFIED_PROFILE_DRIFT')
    verify_ref(c['qualified_installation'],REPO)
    verify_ref(c['transport_analysis'],WORK)
    return c,r

def parse_feedback(trace,candidate):
    events=[strict_json(line) for line in trace.splitlines() if line.strip()]
    results=[x for x in events if x.get('type')=='result']
    require(len(results)==1 and events[-1] is results[0],'RECOVERY_TRACE_ENVELOPE')
    result=results[0]
    uses=[b for e in events if e.get('type')=='assistant' for b in e['message'].get('content',[]) if b.get('type')=='tool_use']
    require(len(uses)==1 and uses[0].get('name')=='StructuredOutput' and uses[0].get('input')==result.get('structured_output'),'RECOVERY_RECORDED_FEEDBACK_BINDING')
    review=parse_review(canonical(result['structured_output']).decode(),[x['claim_id'] for x in claim_records(candidate)],[x['limitation_id'] for x in limitation_records(candidate)])
    require(review['decision']=='REVISE','RECOVERY_REQUIRES_RECORDED_REVISE')
    flagged=[r['claim_id'] for r in review['per_claim'] if not r['grounded'] or not r['source_attribution_correct'] or r['issues']]
    require(flagged==['summary'] and all(r['supported'] and r['scope_correct'] and r['issues']==[] for r in review['per_limitation']),'RECOVERY_FEEDBACK_OUTSIDE_SUMMARY')
    return review

def closed_transport(run,raw,kind):
    """Reconstruct exact native admission; persisted verdicts alone are insufficient."""
    artifacts=raw.get('transport_artifacts',[])
    require(artifacts and raw.get('finish_reason')=='stop' and raw.get('error_codes')==[],'RECOVERY_MODEL_NOT_COMPLETE')
    require(raw.get('provider')=='anthropic_claude_cli' and raw.get('model_id')=='claude-opus-5-5','RECOVERY_MODEL_IDENTITY')
    require(all(raw.get(k) is True for k in ('cleanup_verified','stdout_eof','stderr_eof','leader_reaped','same_process_group')),'RECOVERY_TRANSPORT_NOT_CLOSED')
    by_name={Path(r['path']).name:r for r in artifacts}
    require(len(by_name)==len(artifacts),'RECOVERY_TRANSPORT_DUPLICATE_REFERENCE')
    for r in artifacts:verify_ref(r,run)
    def artifact(suffix):
        matches=[r for name,r in by_name.items() if name.endswith(suffix)]
        require(len(matches)==1,'RECOVERY_TRANSPORT_REFERENCE_COVERAGE')
        return matches[0]
    invocation=strict_json(verify_ref(raw['invocation'],run))
    require(raw['invocation']==artifact('.invocation.json'),'RECOVERY_INVOCATION_BINDING')
    request=strict_json(verify_ref(artifact('.request.json'),run))
    transport=strict_json(verify_ref(artifact('.transport.json'),run))
    life=read_json(run/(kind+'.0.lifecycle.json'))
    require(life.get('exit_code')==0 and life.get('timeout') is False and life.get('process_group_observed_gone') is True,'RECOVERY_WORKER_NOT_CLOSED')
    require(transport.get('exit_code')==0 and not transport.get('failure') and not transport.get('error_types') and not transport.get('remaining_descendants'),'RECOVERY_TRANSPORT_FAILURE')
    require(all(transport.get(k) is True for k in ('cleanup_verified','stdout_eof','stderr_eof','leader_reaped','same_process_group')),'RECOVERY_TRANSPORT_NOT_CLOSED')
    require(transport['input_bytes_sent']==transport['input_bytes_expected']==len(request['prompt'].encode()) and invocation['prompt_sha256']==digest(request['prompt'].encode()),'RECOVERY_PROMPT_BINDING')
    return request,invocation,verify_ref(artifact('.stdout.jsonl'),run)

def admitted_review(run,kind,candidate,profile,expected):
    raw_path=run/(kind+'.0.raw.json');raw=read_json(raw_path)
    request,invocation,trace=closed_transport(run,raw,kind)
    outer=read_json(run/(kind+'.0.request.json'))
    selection=read_json(run/'selection.json');lenses=read_json(run/'lenses.result.json');plan=read_json(run/'plan.json')
    prompt=base.review_prompt(plan['question'],selection,lenses,candidate,audit=kind=='audit')
    require(outer=={'prompt':prompt,'schema':Review.model_json_schema(),'provider':'anthropic_claude_cli','review_profile':profile,'prompt_bytes':len(prompt.encode()),'selection':ref(run/'selection.json'),'lenses':ref(run/'lenses.result.json')},'RECOVERY_REVIEW_REQUEST_BINDING')
    require(request=={'prompt':prompt,'schema':Review.model_json_schema(),'review_profile':profile} and invocation['review_profile']==profile and raw['review_profile']==profile,'RECOVERY_REVIEW_PROFILE_BINDING')
    text,_,_=_validate_response(trace,profile)
    require(text==raw['text'],'RECOVERY_NATIVE_REVIEW_TEXT_BINDING')
    reviewed=parse_review(text,[x['claim_id'] for x in claim_records(candidate)],[x['limitation_id'] for x in limitation_records(candidate)])
    require(reviewed==expected and reviewed['decision']=='PASS','RECOVERY_STRICT_REVIEW_NOT_PASS')
    return reviewed

def admitted_revision(run,candidate,plan,selected):
    raw=strict_json(verify_ref(candidate['raw_generation'],run))
    require(candidate['raw_generation']==ref(run/'revision.0.raw.json'),'RECOVERY_REVISION_RAW_BINDING')
    base.verify_generation_completion(run,raw,plan)
    request,invocation,trace=closed_transport(run,raw,'revision')
    outer=read_json(run/'revision.0.request.json')
    require(outer['selection']==ref(run/'selection.json') and outer['lenses']==ref(run/'lenses.result.json') and outer['schema']==base.generation_schema(selected),'RECOVERY_REVISION_REQUEST_BINDING')
    require(request['prompt']==outer['prompt'] and request['schema']==outer['schema'] and request['generation_profile']==plan['generation_profile'] and invocation['generation_profile']==plan['generation_profile'],'RECOVERY_REVISION_PROFILE_BINDING')
    text,_,_=validate_generation_response(trace,plan['generation_profile'],outer['schema'])
    require(text==raw['text'],'RECOVERY_NATIVE_GENERATION_TEXT_BINDING')
    parsed=parse_candidate(text,candidate['allowed_span_ids'],selected['spans'])
    require(parsed==candidate['candidate'],'RECOVERY_CANDIDATE_RAW_MISMATCH')
    return parsed

def parent_metadata(c):
    parent=Path(c['parent_root']);require(parent==base.run_root(PARENT_ID),'RECOVERY_PARENT_ROOT')
    data={name:strict_json(verify_ref(r,parent)) for name,r in c['parent_files'].items() if name.endswith('.json')}
    for name,r in c['parent_files'].items():
        if not name.endswith('.json'):verify_ref(r,parent)
    web={name:strict_json(verify_ref(r,REPO)) for name,r in c['parent_web_files'].items()}
    require(web['state.json']['status']=='hold' and web['hold.json']['code']=='REVIEW_GENERATION_NOT_COMPLETE' and web['hold.json']['safeToRelease'] is True,'RECOVERY_PARENT_NOT_CLOSED_HOLD')
    require(not (parent/'audit.json').exists() and not (parent/'result.json').exists() and not (parent/'audit-revision.json').exists(),'RECOVERY_PARENT_ALREADY_REVIEWED_OR_REVISED')
    revision=data['revision.json'];require(revision['revision_performed'] is False and revision['maximum_revisions']==1,'RECOVERY_REVISION_BUDGET_USED')
    original=data['candidate.json'];candidate=data['candidate.final.json'];require(original['candidate']==candidate['candidate'],'RECOVERY_PARENT_PAYLOAD_ALREADY_CHANGED')
    critique=data['critique.json'];require(critique['candidate']==c['parent_files']['candidate.json'],'RECOVERY_CRITIQUE_CANDIDATE_MISMATCH')
    reviewed=parse_review(canonical(critique['review']).decode(),[x['claim_id'] for x in claim_records(candidate['candidate'])],[x['limitation_id'] for x in limitation_records(candidate['candidate'])])
    require(reviewed['decision']=='PASS' and len(reviewed['per_claim'])==5 and len(reviewed['per_limitation'])==5,'RECOVERY_PARENT_CRITIQUE_NOT_PASS')
    require(data['validation.json']['result']=='PASS' and data['validation.json']['candidate']==c['parent_files']['candidate.final.json'],'RECOVERY_PARENT_VALIDATION_MISMATCH')
    for stage in [*c['inherited_stage_names'],*c['parent_provenance_only_stage_names']]:base.verify_done(parent,stage)
    require(critique['raw']==ref(parent/'critique.0.raw.json'),'RECOVERY_CRITIQUE_RAW_BINDING')
    admitted_review(parent,'critique',candidate['candidate'],c['review_profile'],reviewed)
    for name in ('critique.0.raw.json','generation.0.raw.json'):
        raw=read_json(parent/name)
        for r in raw['transport_artifacts']:verify_ref(r,parent)
        require(raw['finish_reason']=='stop','RECOVERY_INHERITED_MODEL_NOT_COMPLETE')
    raw=data['audit.0.raw.json'];require(raw['finish_reason']=='hold' and raw['error_codes']==['CLAUDE_UNEXPECTED_MODEL_MESSAGE_OR_TOOL'],'RECOVERY_PARENT_HOLD_REASON_CHANGED')
    for r in raw['transport_artifacts']:verify_ref(r,parent)
    require(all(raw.get(k) is True for k in ('cleanup_verified','stdout_eof','stderr_eof','leader_reaped','same_process_group')),'RECOVERY_PARENT_TRANSPORT_NOT_CLOSED')
    for p in parent.glob('*.lifecycle.json'):
        life=read_json(p);require(life['exit_code']==0 and not life['timeout'] and life['process_group_observed_gone'] is True,'RECOVERY_PARENT_WORKER_NOT_CLOSED')
    trace=verify_ref(c['parent_files']['audit.0.claude-transport.stdout.jsonl'],parent)
    try:_validate_response(trace,c['review_profile'])
    except Hold as error:require(str(error)=='CLAUDE_UNEXPECTED_MODEL_MESSAGE_OR_TOOL','RECOVERY_PARENT_PROTOCOL_CLASS_CHANGED')
    else:raise Hold('RECOVERY_PARENT_REVIEW_UNEXPECTEDLY_ADMISSIBLE')
    feedback=parse_feedback(trace,candidate['candidate'])
    return parent,data,feedback

def inherited_stages(c):return [{'stage':name,'receipt':c['parent_files'][name+'.done.json']} for name in c['inherited_stage_names']]

def eligibility(parent_id):
    require(parent_id==PARENT_ID,'RECOVERY_PARENT_NOT_ALLOWED')
    c,r=contract()
    result={'execution_kind':'review_recovery','recovery_version':'1.0.0','parent_runtime_version':'1.3.2','parent_run_id':PARENT_ID,'contract_sha256':r['sha256'],'contract':r,'eligible':False,'reviewed_contract_verified':False,'issues':[],'allowed_revision_ids':['summary'],'inherited_stages':inherited_stages(c),'generation_profile':c['generation_profile'],'review_profile':c['review_profile'],'qualified_backend_code':c['qualified_backend_code']}
    try:
        reviewed_contract();parent_metadata(c)
        result['reviewed_contract_verified']=True
        claim=CONTROL/'parent-claims'/f'{PARENT_ID}.json'
        require(not claim.exists(),'RECOVERY_PARENT_ALREADY_CLAIMED')
        result['eligible']=True
    except (Hold,OSError,KeyError,ValueError) as error:
        code=str(error);result['issues']=[code if re.fullmatch(r'[A-Z0-9_]{1,120}',code) else 'RECOVERY_ELIGIBILITY_UNVERIFIED']
    return result

def root(recovery_id):
    require(bool(base.RUN_PATTERN.fullmatch(recovery_id)),'INVALID_RECOVERY_ID')
    folder=REPO/'GENERATIONS/RLDLOMLAN/review-recovery-v1.0.0'
    physical(folder,exists=False)
    return folder/recovery_id

def binding(run):
    c,r=reviewed_contract();plan=base.verify_plan(run)
    b=plan.get('recovery',{})
    require(b=={'execution_kind':'review_recovery','recovery_version':'1.0.0','parent_run_id':PARENT_ID,'parent_runtime_version':'1.3.2','contract':r,'code':identity()},'RECOVERY_PLAN_DRIFT')
    require(plan['question']==strict_json(verify_ref(c['parent_files']['plan.json'],Path(c['parent_root'])))['question'],'RECOVERY_QUESTION_CHANGED')
    return c,plan

def summary_change(previous,current):
    require(set(previous)==set(current),'RECOVERY_CANDIDATE_LAYOUT_CHANGED')
    require(all(previous[k]==current[k] for k in previous if k!='summary'),'RECOVERY_CHANGED_PROTECTED_FIELD')
    require(previous['summary']['text']!=current['summary']['text'],'RECOVERY_SUMMARY_TEXT_UNCHANGED')
    require(digest(canonical(previous))!=digest(canonical(current)),'RECOVERY_PAYLOAD_UNCHANGED')
    return {'parent_payload_sha256':digest(canonical(previous)),'revised_payload_sha256':digest(canonical(current)),'summary_text_changed':True,'protected_fields_exact':True}

def verify_done(run,name):
    d=read_json(run/(name+'.done.json'))
    require(d['recovery_id']==run.name and d['stage']==name and d['plan']==ref(run/'plan.json'),'RECOVERY_STAGE_BINDING')
    require(d['predecessors']==[ref(run/(s+'.done.json')) for s in STAGES[:STAGES.index(name)]],'RECOVERY_STAGE_ORDER')
    for r in [d['plan'],*d['predecessors'],*d['artifacts']]:verify_ref(r,run)
    return d

def event(run,name,kind):print(json.dumps({'event':kind,'stage':name,'run_id':run.name,'recovery_id':run.name}),flush=True)

def stage(run,name,action):
    binding(run)
    for prior in STAGES[:STAGES.index(name)]:verify_done(run,prior)
    require(not (run/(name+'.started.json')).exists(),'RECOVERY_STARTED_STAGE_NOT_REPLAYABLE')
    p=ref(run/'plan.json');started=run/(name+'.started.json');write_once(started,{'recovery_id':run.name,'stage':name,'plan':p,'at':base.now()});event(run,name,'stage_started');begin=time.monotonic()
    value,files=action()
    require(ref(run/'plan.json')==p,'RECOVERY_PLAN_CHANGED_DURING_STAGE')
    write_once(run/(name+'.done.json'),{'recovery_id':run.name,'stage':name,'plan':p,'at':base.now(),'elapsed_seconds':round(time.monotonic()-begin,3),'predecessors':[ref(run/(s+'.done.json')) for s in STAGES[:STAGES.index(name)]],'result':value,'artifacts':[ref(started),*[ref(f) for f in files]]})
    event(run,name,'stage_complete')

def workers_closed(run):
    for kind in ('revision','audit'):
        if not (run/(kind+'.0.request.json')).exists():continue
        p=run/(kind+'.0.lifecycle.json')
        if not p.exists():return False
        d=read_json(p)
        if d.get('process_group_observed_gone') is not True or not isinstance(d.get('exit_code'),int):return False
    return True

def prepare(run):
    c,_=binding(run);parent,data,feedback=parent_metadata(c);base.verify_plan(parent);selected=base.selection_for(parent)
    for name in ('selection.json','lenses.result.json'):write_once(run/name,verify_ref(c['parent_files'][name],parent),raw=True)
    write_once(run/'inheritance.json',{'schema':'cerg-recovery-inherited-work-v1','parent_run_id':PARENT_ID,'execution':'INHERITED_PARENT_EXECUTION','stages':inherited_stages(c),'parent_no_op_revision':c['parent_files']['revise.done.json'],'parent_original_validation':c['parent_files']['validate.done.json'],'selection':c['parent_files']['selection.json'],'lenses':c['parent_files']['lenses.result.json'],'generated_candidate':c['parent_files']['candidate.json'],'critique':c['parent_files']['critique.json'],'question_unchanged':True,'source_pins_unchanged':True,'executed_in_this_recovery':False})
    write_once(run/'operator-feedback.json',{'schema':'cerg-recovery-operator-feedback-v1','status':'UNADMITTED_OPERATOR_REVISION_FEEDBACK','not_an_accepted_review':True,'candidate':c['parent_files']['candidate.final.json'],'raw_trace':c['parent_files']['audit.0.claude-transport.stdout.jsonl'],'native_raw_hold':c['parent_files']['audit.0.raw.json'],'transport_analysis':c['transport_analysis'],'review':feedback,'allowed_revision_ids':['summary']})
    initial={**data['candidate.final.json'],'run_id':run.name,'schema':'cerg-recovery-inherited-candidate-v1','selection':ref(run/'selection.json'),'parent_candidate':c['parent_files']['candidate.final.json']}
    write_once(run/'candidate.inherited.json',initial)
    require(selected==read_json(run/'selection.json'),'RECOVERY_SELECTION_COPY_CHANGED')
    return {'inherited_execution':True,'new_generation_or_audit_calls':0},[run/n for n in ['selection.json','lenses.result.json','inheritance.json','operator-feedback.json','candidate.inherited.json']]

def revise(run):
    c,_=binding(run);_,data,feedback=parent_metadata(c);old=read_json(run/'candidate.inherited.json')
    require(old['candidate']==data['candidate.final.json']['candidate'],'RECOVERY_INITIAL_CANDIDATE_DRIFT')
    require(read_json(run/'operator-feedback.json')['review']==feedback,'RECOVERY_OPERATOR_FEEDBACK_DRIFT')
    dispatch=write_once(run/'revision-dispatch.json',{'at':base.now(),'maximum_total_substantive_revisions':1,'parent_revision_unused':True,'candidate':ref(run/'candidate.inherited.json'),'feedback':ref(run/'operator-feedback.json'),'allowed_revision_ids':['summary']})
    operator_feedback={**feedback,'operator_feedback_provenance':{'status':'UNADMITTED_OPERATOR_REVISION_FEEDBACK','not_an_accepted_semantic_review':True,'selection_basis':'Root-authorized diagnostic feedback from the exact held native trace; use only as a defect report, never source evidence.','allowed_revision_ids':['summary'],'provenance':ref(run/'operator-feedback.json')}}
    revised,artifacts=base.revise_candidate(run,old,operator_feedback,kind='revision')
    changed=summary_change(old['candidate'],revised['candidate'])
    revised={**revised,'schema':'cerg-recovery-revised-candidate-v1','run_id':run.name,'selection':ref(run/'selection.json'),'parent_candidate':c['parent_files']['candidate.final.json']}
    write_once(run/'candidate.final.json',revised)
    write_once(run/'revision.json',{'revision_performed':True,'maximum_total_revisions':1,'operator_feedback_status':'UNADMITTED_OPERATOR_REVISION_FEEDBACK','initial':ref(run/'candidate.inherited.json'),'feedback':ref(run/'operator-feedback.json'),'final':ref(run/'candidate.final.json'),'dispatch':dispatch,**changed})
    return changed,[*artifacts,run/'revision-dispatch.json',run/'candidate.final.json',run/'revision.json']

def validate(run):
    c,plan=binding(run);parent,data,_=parent_metadata(c);selected=base.selection_for(run);candidate=read_json(run/'candidate.final.json')
    require(candidate['selection']==ref(run/'selection.json'),'RECOVERY_CANDIDATE_SELECTION_BINDING')
    parsed=admitted_revision(run,candidate,plan,selected)
    changes=summary_change(data['candidate.final.json']['candidate'],parsed)
    require(ref(run/'selection.json')['sha256']==c['parent_files']['selection.json']['sha256'] and ref(run/'lenses.result.json')['sha256']==c['parent_files']['lenses.result.json']['sha256'],'RECOVERY_INHERITED_CONTEXT_CHANGED')
    require(set(read_json(run/'lenses.result.json')['results'])==base.LENSES,'RECOVERY_INHERITED_LENSES_INCOMPLETE')
    write_once(run/'validation.json',{'result':'PASS','recovery_id':run.name,'candidate':ref(run/'candidate.final.json'),'checks':['exact_source_revisions','closed_candidate_schema','raw_generation_identity','source_quote_membership','summary_text_and_payload_changed','all_other_fields_exact','inherited_actual_lenses_and_generation_refs'],'inherited_lenses_receipt':c['parent_files']['lenses.done.json'],'inherited_generation_receipt':c['parent_files']['generate.done.json'],'semantic_truth_verified':False,**changes})
    return {'validation':'PASS'},[run/'validation.json']

def audit(run):
    c,_=binding(run);old=strict_json(verify_ref(c['parent_files']['candidate.final.json'],Path(c['parent_root'])));candidate=read_json(run/'candidate.final.json');changed=summary_change(old['candidate'],candidate['candidate'])
    validation=read_json(run/'validation.json');candidate_ref=ref(run/'candidate.final.json');require(validation['result']=='PASS' and validation['candidate']==candidate_ref,'RECOVERY_AUDIT_VALIDATION_BINDING')
    write_once(run/'audit-dispatch.json',{'at':base.now(),'candidate':candidate_ref,'validation':ref(run/'validation.json'),'maximum_fresh_audits':1,'unchanged_candidate_audit_forbidden':True,**changed})
    result,artifacts=base.model_review(run,'audit',candidate,attempt=0)
    require(ref(run/'candidate.final.json')==candidate_ref,'RECOVERY_AUDITED_CANDIDATE_CHANGED')
    write_once(run/'audit.json',{'review':result,'candidate':candidate_ref,'mechanical_validation':ref(run/'validation.json'),'raw':ref(run/'audit.0.raw.json'),'revision_after_audit':False,'maximum_total_revisions':1,'operator_feedback_not_prior_audit_acceptance':True,'reviewer':'SEPARATE_PROCESS_CONTEXT_ANTHROPIC_CLOUD_REVIEW','recovery_id':run.name})
    require(result['decision']=='PASS','RECOVERY_AUDIT_REQUIRES_REVIEW_NO_MORE_REVISIONS')
    base.selection_for(run)
    return {'decision':'PASS','changed_candidate_only':True},[*artifacts,run/'audit-dispatch.json',run/'audit.json']

def register(run):
    audit=read_json(run/'audit.json');validation=strict_json(verify_ref(audit['mechanical_validation'],run));verify_ref(audit['candidate'],run)
    require(audit['review']['decision']=='PASS' and validation['result']=='PASS' and validation['candidate']==audit['candidate'],'RECOVERY_REGISTRATION_REQUIRES_SAME_CANDIDATE_PASS')
    write_once(run/'registration.json',{'schema':'cerg-recovery-local-registration-v1','recovery_id':run.name,'registered_at':base.now(),'effective_uid':os.getuid(),'scope':'LOCAL_NONCANONICAL_RECOVERY_ONLY','canonical_admission':False,'publication_approved':False,'candidate':audit['candidate'],'audit':ref(run/'audit.json'),'validation':audit['mechanical_validation']})
    return {'registered':True},[run/'registration.json']

def complete(run):
    c,plan=binding(run);selected=base.selection_for(run);audit=read_json(run/'audit.json');candidate=strict_json(verify_ref(audit['candidate'],run))
    require(audit['review']['decision']=='PASS' and workers_closed(run),'RECOVERY_COMPLETION_NOT_VERIFIED')
    write_once(run/'result.md',render(candidate['candidate'],selected,plan['question']).encode(),raw=True)
    value={'terminal':'CERG_RECOVERY_COMPLETE','run_id':run.name,'recovery_id':run.name,'runtime_version':'1.3.2','parent_runtime_version':'1.3.2','execution_kind':'review_recovery','recovery_version':'1.0.0','parent_run_id':PARENT_ID,'contract_sha256':CONTRACT_SHA,'product':'CERG-R(ASe)LDLOMLAN','local_playable':True,'integrated_local_execution':True,'mock':False,'canonical_admission':False,'production_green':False,'publication_approved':False,'provider':'anthropic_claude_cli','review_provider':'anthropic_claude_cli','generation_profile':plan['generation_profile'],'review_profile':plan['review_profile'],'network_scope':NETWORK_SCOPE,'engine_evidence_scope':'SELECTED_EXTRACTED_TEXT_ONLY','output_class':'PROPOSED_NOT_CANONICAL_NOT_APPROVED','result':ref(run/'result.md'),'candidate':audit['candidate'],'validation':audit['mechanical_validation'],'semantic_audit':ref(run/'audit.json'),'local_registration':ref(run/'registration.json'),'selection':ref(run/'selection.json'),'inherited_stages':inherited_stages(c),'fresh_stage_receipts':[ref(run/(s+'.done.json')) for s in STAGES[:-1]],'completed_at':base.now()}
    write_once(run/'result.json',value)
    return {'terminal':'CERG_RECOVERY_COMPLETE'},[run/'result.md',run/'result.json']

def status(recovery_id):
    run=root(recovery_id);require((run/'plan.json').exists(),'RECOVERY_NOT_FOUND');plan=read_json(run/'plan.json');require(plan.get('run_id')==recovery_id and plan.get('recovery',{}).get('contract')==ref(PACKAGE/'contract.json'),'RECOVERY_STATUS_BINDING');completed=[s for s in STAGES if (run/(s+'.done.json')).exists()];active=next((s for s in STAGES if (run/(s+'.started.json')).exists() and s not in completed),None)
    held=read_json(run/'hold.json') if (run/'hold.json').exists() else None
    terminal='CERG_RECOVERY_HOLD' if held else 'CERG_RECOVERY_COMPLETE' if completed==STAGES else 'CERG_RECOVERY_RUNNING'
    return {'execution_kind':'review_recovery','recovery_version':'1.0.0','parent_runtime_version':'1.3.2','parent_run_id':PARENT_ID,'contract_sha256':CONTRACT_SHA,'recovery_id':recovery_id,'terminal':terminal,'completed_stages':completed,'active_stage':active,'hold_code':held.get('code') if held else None,'worker_cleanup_verified':workers_closed(run)}

def run_once(recovery_id,contract_sha256):
    require(contract_sha256==CONTRACT_SHA,'RECOVERY_REQUEST_CONTRACT_MISMATCH');c,r=reviewed_contract();run=root(recovery_id)
    with lock(REPO/'runtime/studio-runtime/phase.lock'):
        if run.exists():
            binding(run)
            claim=read_json(CONTROL/'parent-claims'/f'{PARENT_ID}.json')
            require(claim['recovery_id']==recovery_id and claim['contract']==r,'RECOVERY_PARENT_CLAIM_MISMATCH')
            observed=status(recovery_id)
            if observed['terminal']=='CERG_RECOVERY_RUNNING':
                write_once(run/'hold.json',{'at':base.now(),'code':'RECOVERY_INTERRUPTED_NO_REPLAY','recovery_id':recovery_id,'worker_cleanup_verified':workers_closed(run),'retry_performed':False})
            return status(recovery_id)
        parent,data,_=parent_metadata(c)
        claims=CONTROL/'parent-claims';claims.mkdir(parents=True,exist_ok=True,mode=0o700)
        write_once(claims/f'{PARENT_ID}.json',{'parent_run_id':PARENT_ID,'recovery_id':recovery_id,'contract':r,'at':base.now(),'maximum_recovery_executions':1})
        run.parent.mkdir(parents=True,exist_ok=True,mode=0o700);run.mkdir(mode=0o700)
        plan=copy.deepcopy(data['plan.json']);plan.update(schema='cerg-review-recovery-plan-v1',run_id=recovery_id,created_at=base.now(),recovery={'execution_kind':'review_recovery','recovery_version':'1.0.0','parent_run_id':PARENT_ID,'parent_runtime_version':'1.3.2','contract':r,'code':identity()})
        write_once(run/'plan.json',plan)
        try:
            for name,action in [('prepare',prepare),('revise',revise),('validate',validate),('audit',audit),('register',register),('complete',complete)]:stage(run,name,lambda action=action:action(run))
        except (Hold,ValueError,KeyError,OSError) as error:
            code=str(error);code=code if re.fullmatch(r'[A-Z0-9_]{1,120}',code) else type(error).__name__.upper()
            write_once(run/'hold.json',{'at':base.now(),'code':code,'recovery_id':recovery_id,'worker_cleanup_verified':workers_closed(run),'retry_performed':False})
        return status(recovery_id)

def verify(recovery_id):
    run=root(recovery_id);c,plan=binding(run);parent_metadata(c)
    require(status(recovery_id)['terminal']=='CERG_RECOVERY_COMPLETE','RECOVERY_NOT_COMPLETE')
    for name in STAGES:verify_done(run,name)
    require(workers_closed(run),'RECOVERY_WORKER_CLEANUP_UNVERIFIED')
    selected=base.selection_for(run);result=read_json(run/'result.json')
    for key in ('candidate','validation','semantic_audit','local_registration','result','selection'):verify_ref(result[key],run)
    candidate=strict_json(verify_ref(result['candidate'],run));validation=strict_json(verify_ref(result['validation'],run));audit=strict_json(verify_ref(result['semantic_audit'],run))
    require(result['contract_sha256']==CONTRACT_SHA and result['recovery_id']==run.name and result['parent_run_id']==PARENT_ID and result['terminal']=='CERG_RECOVERY_COMPLETE' and result['execution_kind']=='review_recovery' and result['recovery_version']=='1.0.0' and result['runtime_version']==result['parent_runtime_version']=='1.3.2' and result['network_scope']==NETWORK_SCOPE and result['generation_profile']==c['generation_profile'] and result['review_profile']==c['review_profile'],'RECOVERY_RESULT_BINDING')
    require(audit['candidate']==validation['candidate']==result['candidate'] and audit['mechanical_validation']==result['validation'] and validation['result']=='PASS','RECOVERY_RESULT_CANDIDATE_BINDING')
    require(candidate['selection']==result['selection']==ref(run/'selection.json') and audit['raw']==ref(run/'audit.0.raw.json'),'RECOVERY_RESULT_ARTIFACT_BINDING')
    admitted_revision(run,candidate,plan,selected)
    admitted_review(run,'audit',candidate['candidate'],c['review_profile'],audit['review'])
    old=strict_json(verify_ref(c['parent_files']['candidate.final.json'],Path(c['parent_root'])));summary_change(old['candidate'],candidate['candidate'])
    return {**status(recovery_id),'verified':True,'source_revisions_reverified':True,'worker_cleanup_verified':True,'result_ref':ref(run/'result.json'),'selection_ref':result['selection'],'candidate_ref':result['candidate'],'audit_ref':result['semantic_audit'],'validation_ref':result['validation'],'markdown_ref':result['result'],'inherited_stages':inherited_stages(c),'fresh_receipts':[{'stage':s,'receipt':ref(run/(s+'.done.json'))} for s in STAGES]}
