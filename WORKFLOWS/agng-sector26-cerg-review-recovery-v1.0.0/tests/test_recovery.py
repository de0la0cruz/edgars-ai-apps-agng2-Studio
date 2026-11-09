"""No-model recovery tests. Native traces are synthetic; no original corpus scans."""
import contextlib,copy,io,json,os,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from cerg_recovery import runtime as r,cli
from cerg_studio import claude_review,claude_generation
from cerg_studio.common import Hold,canonical,digest,read_json,ref,write_once

# Reuse only immutable synthetic fixture constructors from the qualified backend.
sys.path.insert(0,str(r.base.PACKAGE/'tests'))
from test_runtime import example_candidate,example_generated,example_selection,example_lenses
from test_claude_review import trace_messages,encode_trace

RECOVERY_ID='recovery-'+'a'*32

def verdict(candidate,negative=False):
    value={'decision':'REVISE' if negative else 'PASS','grounded':not negative,'preserves_qualifications':not negative,
        'avoids_truth_promotion':True,'issues':['Synthetic summary issue.'] if negative else [],
        'rationale':'Synthetic scope assessment only; never an actual model review.',
        'per_claim':[{'claim_id':row['claim_id'],'grounded':not(negative and row['claim_id']=='summary'),
            'source_attribution_correct':True,'issues':['Synthetic summary issue.'] if negative and row['claim_id']=='summary' else [],
            'rationale':'Synthetic test checks the exact fixture quotation and preserves its scope.'} for row in r.claim_records(candidate)],
        'per_limitation':[{'limitation_id':row['limitation_id'],'supported':True,'scope_correct':True,'issues':[],
            'rationale':'Synthetic coverage statement is consistent with every selected fixture passage.'} for row in r.limitation_records(candidate)]}
    return value

def trace(value):
    messages=trace_messages();messages[1]['message']['content'][-1]['input']=copy.deepcopy(value)
    messages[-1]['structured_output']=copy.deepcopy(value)
    return encode_trace(messages)

class Fixture:
    def __init__(self,directory):
        self.directory=Path(directory).resolve();self.parent=self.directory/'parent';self.parent.mkdir()
        self.control=self.directory/'control';self.control.mkdir();(self.directory/'runtime/studio-runtime').mkdir(parents=True)
        self.runs=self.directory/'runs';self.runs.mkdir();self.calls=[];self.audit_negative=False
        self.selected=example_selection();self.candidate=example_candidate()
        span=self.selected['spans'][0];source_id='f'*64;span['source_id']=source_id
        self.selected['sources'][0].update(source_id=source_id,extraction_receipt_json=json.dumps({'original':{'relative_path':'fixture.md','sha256':span['source_sha256']},'text':{'sha256':span['text_sha256']},'chain':[]}))
        self.selected['coverage']={'selected_windows':1,'selected_characters':len(span['text']),'files':[{'source_relative_path':'fixture.md','selected_bytes':len(span['text'].encode()),'omitted_bytes':0,'total_lines':2}]}
        self.candidate['claims'].append(copy.deepcopy(self.candidate['claims'][0]))
        self.candidate['limitations']=[f'This synthetic coverage statement is fixture number {i}.' for i in range(5)]
        self.generated=example_generated();self.generated['claims'].append(copy.deepcopy(self.generated['claims'][0]));self.generated['limitations']=self.candidate['limitations'][:]
        self.generated['summary']['text']='The selected fixture offers a narrower qualified observation.'
        self.profile={'budget_usd_list':2,'input_limit_bytes':196608,'test_double':True}
        self.plan={'run_id':r.PARENT_ID,'question':'Explain only the synthetic fixture.','generation_profile':self.profile,'review_profile':self.profile,'config':{}}
        for name,value in [('plan.json',self.plan),('selection.json',self.selected),('lenses.result.json',example_lenses())]:write_once(self.parent/name,value)
        initial={'schema':'synthetic','run_id':r.PARENT_ID,'selection':ref(self.parent/'selection.json'),'allowed_span_ids':[self.selected['spans'][0]['span_id']],'candidate':self.candidate,'raw_generation':{'synthetic_only':True}}
        for name in ['candidate.json','candidate.final.json']:write_once(self.parent/name,initial)
        self.feedback=verdict(self.candidate,True)
        for name in ['critique.json','revision.json','validation.json','audit.0.raw.json']:
            write_once(self.parent/name,{'synthetic_only':True})
        write_once(self.parent/'audit.0.claude-transport.stdout.jsonl',trace(self.feedback),raw=True)
        for stage in ['freeze','lenses','generate','critique','revise','validate']:write_once(self.parent/(stage+'.done.json'),{'synthetic_parent_stage':stage})
        self.contract={'parent_root':str(self.parent),'parent_run_id':r.PARENT_ID,'parent_files':{p.name:ref(p) for p in self.parent.iterdir()},
            'inherited_stage_names':['freeze','lenses','generate','critique'],'parent_provenance_only_stage_names':['revise','validate'],
            'generation_profile':self.profile,'review_profile':self.profile,'qualified_backend_code':{},'transport_analysis':ref(self.parent/'critique.json')}
        self.contract_ref=ref(r.PACKAGE/'contract.json')
        self.data={p.name:read_json(p) for p in self.parent.glob('*.json')}
        self.stack=contextlib.ExitStack()
        for target,name,value in [(r,'REPO',self.directory),(r,'CONTROL',self.control),
                (r,'root',lambda rid:self.runs/rid),(r,'contract',lambda:(self.contract,self.contract_ref)),
                (r,'reviewed_contract',lambda:(self.contract,self.contract_ref)),
                (r,'parent_metadata',lambda c:(self.parent,self.data,self.feedback)),
                (r.base,'verify_plan',lambda p:read_json(p/'plan.json')),
                (r.base,'selection_for',lambda p:read_json(p/'selection.json')),
                (r.base,'worker',self.worker)]:self.stack.enter_context(patch.object(target,name,value))
    def close(self):self.stack.close()
    def worker(self,run,kind,attempt=0):
        self.calls.append(kind);request=read_json(run/f'{kind}.0.request.json');is_gen=kind=='revision'
        if is_gen:value=self.generated
        else:value=verdict(read_json(run/'candidate.final.json')['candidate'],self.audit_negative)
        profile_key='generation_profile' if is_gen else 'review_profile'
        prefix=f'{kind}.0.synthetic-transport';native={'prompt':request['prompt'],'schema':request['schema'],profile_key:request[profile_key]}
        invocation={'prompt_sha256':digest(request['prompt'].encode()),profile_key:request[profile_key]}
        transport={'exit_code':0,'failure':None,'error_types':[],'remaining_descendants':[],'input_bytes_expected':len(request['prompt'].encode()),'input_bytes_sent':len(request['prompt'].encode()),
            **{k:True for k in ['cleanup_verified','stdout_eof','stderr_eof','leader_reaped','same_process_group']}}
        artifacts=[]
        for suffix,data,raw in [('request.json',native,False),('invocation.json',invocation,False),('transport.json',transport,False),('stdout.jsonl',trace(value),True),('stderr.raw',b'',True)]:
            artifacts.append(write_once(run/(prefix+'.'+suffix),data,raw=raw))
        if is_gen:text,usage,_=claude_generation._validate_response(trace(value),self.profile,request['schema'])
        else:text,usage,_=claude_review._validate_response(trace(value),self.profile)
        raw={'provider':'anthropic_claude_cli','model_id':'claude-opus-5-5',profile_key:self.profile,'finish_reason':'stop','text':text,'token_usage':usage,'error_codes':[],'transport_artifacts':artifacts,'invocation':artifacts[1],
            **{k:True for k in ['cleanup_verified','stdout_eof','stderr_eof','leader_reaped','same_process_group']}}
        write_once(run/f'{kind}.0.raw.json',raw)
        life=run/f'{kind}.0.lifecycle.json';write_once(life,{'process_group_observed_gone':True,'exit_code':0,'timeout':False,'synthetic_only':True})
        return life
    def invoke(self,args):
        out=io.StringIO()
        with contextlib.redirect_stdout(out):exit_code=cli.main(args)
        lines=out.getvalue().splitlines();return exit_code,json.loads(lines[-1]),out.getvalue()

class RecoveryTests(unittest.TestCase):
    def fixture(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);fixture=Fixture(temp.name);self.addCleanup(fixture.close);return fixture
    def test_exact_payload_change_and_protected_fields(self):
        old=example_candidate();new=copy.deepcopy(old)
        with self.assertRaisesRegex(Hold,'SUMMARY_TEXT_UNCHANGED'):r.summary_change(old,new)
        new['summary']['evidence'][0]['quote_id']='D1Q002'
        with self.assertRaisesRegex(Hold,'SUMMARY_TEXT_UNCHANGED'):r.summary_change(old,new)
        new['summary']['text']='A different summary has actually been written here.'
        self.assertTrue(r.summary_change(old,new)['summary_text_changed'])
        for field in ['claims','alternative','counterpressure','limitations']:
            altered=copy.deepcopy(new);altered[field]=[]
            with self.subTest(field=field),self.assertRaisesRegex(Hold,'PROTECTED_FIELD'):r.summary_change(old,altered)
    def test_recorded_feedback_is_only_summary_negative(self):
        old=example_candidate();value=verdict(old,True)
        self.assertEqual(r.parse_feedback(trace(value),old),value)
        for mutation in ['pass','other_role','limit','missing','extra_tool']:
            changed=copy.deepcopy(value)
            if mutation=='pass':changed=verdict(old)
            elif mutation=='other_role':changed['per_claim'][1].update(grounded=False,issues=['Additional defect'])
            elif mutation=='limit':changed['per_limitation'][0].update(supported=False,issues=['Additional defect'])
            elif mutation=='missing':changed['per_claim'].pop()
            data=trace(changed)
            if mutation=='extra_tool':
                events=[json.loads(x) for x in data.splitlines()];events[1]['message']['content'].append({'type':'tool_use','name':'other','input':{}});data=encode_trace(events)
            with self.subTest(mutation=mutation),self.assertRaises((Hold,ValueError)):r.parse_feedback(data,old)
    def test_full_cli_recovery_native_validation_and_idempotency(self):
        f=self.fixture();code,eligible,_=f.invoke(['eligibility','--parent-run-id',r.PARENT_ID]);self.assertEqual(code,0);self.assertTrue(eligible['eligible'])
        code,done,events=f.invoke(['run','--recovery-id',RECOVERY_ID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,0);self.assertEqual(done['terminal'],'CERG_RECOVERY_COMPLETE');self.assertEqual(f.calls,['revision','audit'])
        self.assertEqual(events.count('"event":'),12)
        code,verified,_=f.invoke(['verify','--recovery-id',RECOVERY_ID]);self.assertEqual(code,0);self.assertTrue(verified['verified']);self.assertEqual(len(verified['fresh_receipts']),6)
        code,again,_=f.invoke(['run','--recovery-id',RECOVERY_ID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(again,done);self.assertEqual(f.calls,['revision','audit'])
        code,result,_=f.invoke(['result','--recovery-id',RECOVERY_ID]);self.assertEqual(result,verified)
        run=f.runs/RECOVERY_ID
        request=read_json(run/'revision.0.request.json');self.assertIn('UNADMITTED_OPERATOR_REVISION_FEEDBACK',request['prompt']);self.assertIn('not_an_accepted_semantic_review',request['prompt'])
        self.assertFalse((run/'generation.0.raw.json').exists());self.assertFalse((run/'critique.0.raw.json').exists());self.assertFalse((run/'freeze.done.json').exists())
        old=read_json(run/'candidate.inherited.json')['candidate'];new=read_json(run/'candidate.final.json')['candidate'];r.summary_change(old,new)
    def test_unchanged_summary_never_dispatches_audit_or_retries(self):
        f=self.fixture();f.generated['summary']['text']=f.candidate['summary']['text']
        code,held,_=f.invoke(['run','--recovery-id',RECOVERY_ID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,2);self.assertEqual(held['hold_code'],'RECOVERY_SUMMARY_TEXT_UNCHANGED');self.assertEqual(f.calls,['revision'])
        f.invoke(['run','--recovery-id',RECOVERY_ID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(f.calls,['revision'])
        code,_,_=f.invoke(['run','--recovery-id','recovery-'+'b'*32,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,2);self.assertEqual(f.calls,['revision'])
    def test_strict_negative_fresh_audit_is_preserved_without_replay(self):
        f=self.fixture();f.audit_negative=True
        code,held,_=f.invoke(['run','--recovery-id',RECOVERY_ID,'--contract-sha256',r.CONTRACT_SHA])
        self.assertEqual(code,2);self.assertEqual(held['hold_code'],'RECOVERY_AUDIT_REQUIRES_REVIEW_NO_MORE_REVISIONS');self.assertEqual(f.calls,['revision','audit'])
        run=f.runs/RECOVERY_ID;before=ref(run/'audit.json');self.assertEqual(read_json(run/'audit.json')['review']['decision'],'REVISE');self.assertFalse((run/'result.json').exists())
        for identity in [RECOVERY_ID,'recovery-'+'b'*32]:
            code,_,_=f.invoke(['run','--recovery-id',identity,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,2)
        self.assertEqual(f.calls,['revision','audit']);self.assertEqual(ref(run/'audit.json'),before)
    def test_started_stage_and_dispatch_markers_are_create_once(self):
        f=self.fixture();run=f.runs/RECOVERY_ID;run.mkdir();write_once(run/'plan.json',{**f.plan,'run_id':RECOVERY_ID,'recovery':{'execution_kind':'review_recovery','recovery_version':'1.0.0','parent_run_id':r.PARENT_ID,'parent_runtime_version':'1.3.2','contract':f.contract_ref,'code':r.identity()}})
        write_once(run/'prepare.started.json',{'synthetic_crash':True})
        with self.assertRaisesRegex(Hold,'NOT_REPLAYABLE'):r.stage(run,'prepare',lambda:self.fail('No replay'))
        for kind in ['revision','audit']:
            write_once(run/(kind+'-dispatch.json'),{'synthetic_crash':True})
            with self.assertRaises(FileExistsError):write_once(run/(kind+'-dispatch.json'),{})
        claims=f.control/'parent-claims';claims.mkdir();write_once(claims/(r.PARENT_ID+'.json'),{'recovery_id':RECOVERY_ID,'contract':f.contract_ref})
        write_once(run/'revision.0.request.json',{'synthetic_interrupted_request':True})
        code,held,_=f.invoke(['run','--recovery-id',RECOVERY_ID,'--contract-sha256',r.CONTRACT_SHA])
        self.assertEqual(code,2);self.assertEqual(held['hold_code'],'RECOVERY_INTERRUPTED_NO_REPLAY');self.assertFalse(held['worker_cleanup_verified']);self.assertEqual(f.calls,[])
    def test_missing_status_and_wrong_parent_or_contract_fail_closed(self):
        f=self.fixture()
        for args in [['status','--recovery-id',RECOVERY_ID],['eligibility','--parent-run-id','arbitrary-parent'],['run','--recovery-id',RECOVERY_ID,'--contract-sha256','0'*64]]:
            code,value,_=f.invoke(args);self.assertEqual(code,2);self.assertIn('error',value)
        self.assertEqual(f.calls,[])
    def test_strict_verify_reconstructs_changed_generation_and_audit(self):
        f=self.fixture();f.invoke(['run','--recovery-id',RECOVERY_ID,'--contract-sha256',r.CONTRACT_SHA]);run=f.runs/RECOVERY_ID
        # Direct helpers isolate strict native re-admission from the earlier receipt digest barrier.
        raw=read_json(run/'audit.0.raw.json');candidate=read_json(run/'candidate.final.json');audit=read_json(run/'audit.json')
        self.assertEqual(r.admitted_review(run,'audit',candidate['candidate'],f.profile,audit['review']),audit['review'])
        path=run/'audit.0.request.json';original=path.read_bytes();changed=read_json(path);changed['prompt']+=' changed';path.write_bytes(canonical(changed))
        with self.assertRaisesRegex(Hold,'REQUEST_BINDING'):r.admitted_review(run,'audit',candidate['candidate'],f.profile,audit['review'])
        path.write_bytes(original)
        current=copy.deepcopy(candidate);current['candidate']['summary']['text']='Tampered candidate that does not match native generation.'
        with self.assertRaisesRegex(Hold,'RAW_MISMATCH'):r.admitted_revision(run,current,read_json(run/'plan.json'),f.selected)
        changed=copy.deepcopy(raw);changed['cleanup_verified']=False
        with self.assertRaisesRegex(Hold,'NOT_CLOSED'):r.closed_transport(run,changed,'audit')
        with patch.object(r,'_validate_response',side_effect=Hold('NATIVE_TRACE_REJECTED')):
            with self.assertRaisesRegex(Hold,'NATIVE_TRACE_REJECTED'):r.admitted_review(run,'audit',candidate['candidate'],f.profile,audit['review'])

    def test_exact_parent_budget_critique_and_reference_guards_metadata_only(self):
        c,_=r.contract();parent,data,feedback=r.parent_metadata(c)
        self.assertEqual(feedback['decision'],'REVISE');self.assertFalse(data['revision.json']['revision_performed'])
        verifier=r.verify_ref
        cases=[('revision.json',lambda d:d.update(revision_performed=True),'REVISION_BUDGET_USED'),
            ('revision.json',lambda d:d.update(maximum_revisions=2),'REVISION_BUDGET_USED'),
            ('critique.json',lambda d:d['candidate'].update(sha256='0'*64),'CRITIQUE_CANDIDATE_MISMATCH')]
        for name,mutate,code in cases:
            target=c['parent_files'][name];changed=copy.deepcopy(data[name]);mutate(changed)
            with self.subTest(name=name,code=code),patch.object(r,'verify_ref',side_effect=lambda item,root:canonical(changed) if item==target else verifier(item,root)):
                with self.assertRaisesRegex(Hold,code):r.parent_metadata(c)
        altered=copy.deepcopy(c);altered['parent_files']['revision.json']['sha256']='0'*64
        with self.assertRaisesRegex(Hold,'DIGEST_MISMATCH'):r.parent_metadata(altered)
        with patch.object(r,'admitted_review',side_effect=Hold('STRICT_CRITIQUE_ADMISSION_FAILED')):
            with self.assertRaisesRegex(Hold,'STRICT_CRITIQUE_ADMISSION_FAILED'):r.parent_metadata(c)

    def test_qualification_missing_or_changed_never_dispatches(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);control=Path(temp.name).resolve()
        with patch.object(r,'CONTROL',control):
            with self.assertRaisesRegex(Hold,'NOT_QUALIFIED'):r.reviewed_contract()
            write_once(control/'independent-static-review.json',{'schema':'cerg-review-recovery-static-review-v1','result':'PASS','contract':{},'code':{},'entrypoint':{}})
            with self.assertRaisesRegex(Hold,'QUALIFICATION_DRIFT'):r.reviewed_contract()

if __name__=='__main__':unittest.main()
