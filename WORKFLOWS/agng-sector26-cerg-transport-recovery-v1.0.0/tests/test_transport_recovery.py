"""No-provider protocol, provenance, replay and actual CLI envelope tests."""
import contextlib,copy,io,json,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from cerg_transport_recovery import runtime as r,transport as t,cli
from cerg_studio.common import Hold,canonical,digest,read_json,ref,write_once

sys.path.insert(0,str(r.base.PACKAGE/'tests'))
from test_runtime import example_candidate,example_selection,example_lenses

RID='transport-'+'a'*32

def verdict(candidate,negative=False):
    return {'decision':'REVISE' if negative else 'PASS','grounded':not negative,'preserves_qualifications':True,
        'avoids_truth_promotion':True,'issues':['Synthetic scope defect requiring revision.'] if negative else [],
        'rationale':'Synthetic fixture verdict only, not an actual independent model audit.',
        'per_claim':[{'claim_id':row['claim_id'],'grounded':not(negative and row['claim_id']=='summary'),
            'source_attribution_correct':True,'issues':['Synthetic scope defect.'] if negative and row['claim_id']=='summary' else [],
            'rationale':'The synthetic fixture tests exact verdict coverage and source attribution.'} for row in r.claim_records(candidate)],
        'per_limitation':[{'limitation_id':row['limitation_id'],'supported':True,'scope_correct':True,'issues':[],
            'rationale':'The synthetic fixture records limited coverage and does not infer corpus absence.'} for row in r.limitation_records(candidate)]}

class Fixture:
    def __init__(self,directory):
        self.directory=Path(directory).resolve();self.directory.mkdir(parents=True,exist_ok=True)
        self.parent=self.directory/'parent';self.parent.mkdir();self.control=self.directory/'control';self.control.mkdir()
        self.runs=self.directory/'runs';self.runs.mkdir();(self.directory/'runtime/studio-runtime').mkdir(parents=True)
        self.selected=example_selection();span=self.selected['spans'][0];span['source_id']='f'*64
        self.selected['sources'][0].update(source_id='f'*64,extraction_receipt_json=json.dumps({'original':{
            'relative_path':'fixture.md','sha256':span['source_sha256']},'text':{'sha256':span['text_sha256']},'chain':[]}))
        self.selected['coverage']={'selected_windows':1,'selected_characters':len(span['text']),'files':[{
            'source_relative_path':'fixture.md','selected_bytes':len(span['text'].encode()),'omitted_bytes':0,'total_lines':2}]}
        self.candidate=example_candidate();self.candidate['claims'].append(copy.deepcopy(self.candidate['claims'][0]))
        self.candidate['limitations']=[f'This synthetic fixture scope statement is limitation number {i}.' for i in range(6)]
        self.profile={'budget_usd_list':2,'input_limit_bytes':131072,'test_double':True}
        self.plan={'run_id':r.PARENT_ID,'question':'Explain only the synthetic fixture.','generation_profile':self.profile,'review_profile':self.profile,'config':{}}
        self.response=verdict(self.candidate);self.metadata={'model_messages':2,'new_model_calls':0,'synthetic_only':True}
        for name,value in [('plan.json',self.plan),('selection.json',self.selected),('lenses.result.json',example_lenses()),
            ('candidate.final.json',{'schema':'synthetic','run_id':r.PARENT_ID,'selection':ref(self.parent/'selection.json') if (self.parent/'selection.json').exists() else {},
                'allowed_span_ids':[span['span_id']],'candidate':self.candidate,'raw_generation':{'synthetic_only':True}}),
            ('revision.json',{'synthetic_only':True}),('validation.json',{'synthetic_only':True}),('audit.0.raw.json',{'synthetic_only':True})]:
            write_once(self.parent/name,value)
        for stage in r.INHERITED:write_once(self.parent/(stage+'.done.json'),{'synthetic_parent_stage':stage})
        write_once(self.parent/'trace.jsonl',b'{"synthetic_only":true}\n',raw=True)
        write_once(self.parent/'captured.json',self.response)
        self.contract={'parent_root':str(self.parent),'parent_run_id':r.PARENT_ID,'parent_files':{p.name:ref(p) for p in self.parent.iterdir()},
            'inherited_stage_names':r.INHERITED,'fresh_stage_names':r.STAGES,'generation_profile':self.profile,'review_profile':self.profile,
            'qualified_backend_code':{},'captured_review_response_ref':ref(self.parent/'captured.json'),'native_trace':ref(self.parent/'trace.jsonl'),
            'parent_candidate_payload_sha256':digest(canonical(self.candidate)),
            'inherited_parent_network_scope':'LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW'}
        self.contract_ref=ref(r.PACKAGE/'contract.json');self.data={p.name:read_json(p) for p in self.parent.glob('*.json')}
        self.stack=contextlib.ExitStack()
        for target,name,value in [(r,'REPO',self.directory),(r,'CONTROL',self.control),(r,'root',lambda rid:self.runs/rid),
            (r,'contract',lambda:(self.contract,self.contract_ref)),(r,'reviewed_contract',lambda:(self.contract,self.contract_ref)),
            (r,'parent_metadata',lambda c:(self.parent,self.data,self.response,self.metadata)),
            (r.base,'verify_plan',lambda p:read_json(p/'plan.json')),(r.base,'selection_for',lambda p:read_json(p/'selection.json')),
            (r.base,'worker',lambda *a,**k:(_ for _ in ()).throw(AssertionError('PROVIDER_DISPATCH_FORBIDDEN')))]:
            self.stack.enter_context(patch.object(target,name,value))
    def close(self):self.stack.close()
    def invoke(self,args):
        out=io.StringIO()
        with contextlib.redirect_stdout(out):code=cli.main(args)
        return code,json.loads(out.getvalue().splitlines()[-1]),out.getvalue()

class ProtocolTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c,_=r.contract();cls.parent=Path(cls.c['parent_root']);cls.raw=Path(cls.c['native_trace']['path']).read_bytes()
        cls.events=[json.loads(line) for line in cls.raw.splitlines()];cls.candidate=read_json(cls.parent/'candidate.final.json')['candidate']
    def parse(self,events=None,plain_hash=None):
        raw=self.raw
        if events is not None:raw=('\n'.join(json.dumps(e,ensure_ascii=False) for e in events)+'\n').encode()
        return t.parse_recorded_response(raw,self.c['review_profile'],self.candidate,self.c['native_limit_notice_sha256'],plain_hash or self.c['first_plain_sha256'])
    def test_exact_recorded_protocol_without_models(self):
        response,meta=self.parse();self.assertEqual(response,read_json(Path(self.c['captured_review_response_ref']['path'])))
        self.assertEqual(meta['model_messages'],2);self.assertEqual(meta['output_tokens'],10605);self.assertEqual(meta['new_model_calls'],0)
    def test_protocol_recognition_accepts_negative_verdict_without_quality_admission(self):
        events=copy.deepcopy(self.events);value=verdict(self.candidate,True)
        events[46]['message']['content'][0]['input']=value;events[-1]['structured_output']=value;events[-1]['result']=json.dumps(value)
        response,_=self.parse(events);self.assertEqual(response['decision'],'REVISE')
    def test_competing_earlier_typed_review_is_rejected_even_with_matching_plain_pin(self):
        events=copy.deepcopy(self.events);plain=json.dumps(verdict(self.candidate,True));events[43]['message']['content'][0]['text']=plain
        with self.assertRaisesRegex(Hold,'EARLIER_TYPED_REVIEW'):self.parse(events,digest(plain.encode()))
    def test_adversarial_native_envelopes_fail(self):
        def change(name,events):
            if name=='extra_message':events.insert(46,copy.deepcopy(events[46]));events[46]['message']['id']='another'
            elif name=='extra_tool':events[43]['message']['content'].append({'type':'tool_use','name':'StructuredOutput','id':'extra','input':{}})
            elif name=='wrong_notice':events[45]['message']['content'][0]['text']='User supplied continuation instruction.'
            elif name=='nonsynthetic_notice':events[45]['isSynthetic']=False
            elif name=='second_user_instruction':events.insert(46,copy.deepcopy(events[45]))
            elif name=='wrong_tool_result':events[47]['message']['content'][0]['tool_use_id']='wrong'
            elif name=='tool_error':events[47]['message']['content'][0]['is_error']=True
            elif name=='wrong_tool':events[46]['message']['content'][0]['name']='Bash'
            elif name=='nested_caller':events[46]['message']['content'][0]['caller']={'type':'tool','id':'other'}
            elif name=='two_results':events.append(copy.deepcopy(events[-1]))
            elif name=='incomplete':events[-1]['terminal_reason']='max_turns'
            elif name=='error':events[-1]['is_error']=True
            elif name=='permission':events[-1]['permission_denials']=['denied']
            elif name=='third_turn':events[-1]['num_turns']=4
            elif name=='over_tokens':events[-1]['usage']['output_tokens']=16385;events[-1]['modelUsage'][t.old.MODEL_ID]['outputTokens']=16385
            elif name=='usage_disagrees':events[-1]['modelUsage'][t.old.MODEL_ID]['outputTokens']=10
            elif name=='over_cost':events[-1]['total_cost_usd']=2.01
            elif name=='web_tool':events[-1]['usage']['server_tool_use']['web_search_requests']=1
            elif name=='subagent':events[-1]['subagent_stats']['spawned']=1
            elif name=='mcp':events[0]['mcp_servers']=['untrusted']
            elif name=='wrong_model':events[46]['message']['model']='other'
            elif name=='wrong_session':events[46]['session_id']='other'
            elif name=='parent_tool':events[43]['parent_tool_use_id']='other'
            elif name=='wrong_final':events[-1]['structured_output']['grounded']=False
            elif name=='wrong_result_text':events[-1]['result']='{}'
            elif name=='missing_claim':
                events[-1]['structured_output']['per_claim'].pop();events[46]['message']['content'][0]['input']=events[-1]['structured_output'];events[-1]['result']=json.dumps(events[-1]['structured_output'])
            elif name=='duplicate_limit':
                v=events[-1]['structured_output'];v['per_limitation'][-1]=copy.deepcopy(v['per_limitation'][0]);events[46]['message']['content'][0]['input']=v;events[-1]['result']=json.dumps(v)
        names=['extra_message','extra_tool','wrong_notice','nonsynthetic_notice','second_user_instruction','wrong_tool_result','tool_error','wrong_tool','nested_caller','two_results','incomplete','error','permission','third_turn','over_tokens','usage_disagrees','over_cost','web_tool','subagent','mcp','wrong_model','wrong_session','parent_tool','wrong_final','wrong_result_text','missing_claim','duplicate_limit']
        for name in names:
            with self.subTest(mutation=name),self.assertRaises((Hold,ValueError,KeyError,TypeError)):
                e=copy.deepcopy(self.events);change(name,e);self.parse(e)
    def test_exact_parent_native_and_receipt_reconstruction(self):
        parent,data,response,meta=r.parent_metadata(self.c)
        self.assertEqual(parent,self.parent);self.assertEqual(len(response['per_claim']),5);self.assertEqual(len(response['per_limitation']),6)
        self.assertTrue(data['revision.json']['revision_performed']);self.assertEqual(meta['new_model_calls'],0)
    def test_parent_ref_mutation_fails_without_source_reads(self):
        for key in ['candidate.final.json','plan.json','critique.0.claude-transport.stdout.jsonl','audit.0.claude-transport.stdout.jsonl','validate.done.json']:
            c=copy.deepcopy(self.c);c['parent_files'][key]['sha256']='0'*64
            with self.subTest(key=key),self.assertRaises(Hold):r.parent_metadata(c)

class WorkflowTests(unittest.TestCase):
    def fixture(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);f=Fixture(tmp.name);self.addCleanup(f.close);return f
    def test_cli_completion_inherits_six_executes_three_and_is_idempotent(self):
        f=self.fixture();code,eligible,_=f.invoke(['eligibility','--parent-run-id',r.PARENT_ID]);self.assertEqual(code,0);self.assertTrue(eligible['eligible'])
        code,done,events=f.invoke(['run','--recovery-id',RID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,0);self.assertEqual(done['terminal'],r.TERMINAL)
        self.assertEqual(events.count('"event":'),6);self.assertEqual(done['completed_stages'],r.STAGES)
        code,verified,_=f.invoke(['verify','--recovery-id',RID]);self.assertEqual(code,0);self.assertTrue(verified['verified'])
        self.assertEqual(len(verified['inherited_stages']),6);self.assertEqual(len(verified['fresh_receipts']),3);self.assertEqual(verified['new_model_calls'],0)
        run=f.runs/RID
        self.assertFalse(any((run/(s+'.done.json')).exists() for s in r.INHERITED));self.assertFalse(any(run.glob('*.raw.json')))
        self.assertEqual(read_json(run/'candidate.final.json')['candidate'],f.candidate)
        before={p.name:ref(p) for p in run.iterdir() if p.is_file()}
        code,again,_=f.invoke(['run','--recovery-id',RID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(again,done)
        self.assertEqual(before,{p.name:ref(p) for p in run.iterdir() if p.is_file()})
    def test_negative_captured_review_holds_without_revision_or_replay(self):
        f=self.fixture();f.response=verdict(f.candidate,True)
        code,done,_=f.invoke(['run','--recovery-id',RID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,2)
        self.assertEqual(done['hold_code'],'TRANSPORT_CAPTURED_REVIEW_REQUIRES_REVISE_NO_REPLAY')
        run=f.runs/RID;self.assertEqual(read_json(run/'audit.json')['review']['decision'],'REVISE');self.assertFalse((run/'result.json').exists())
        before=ref(run/'audit.json');f.invoke(['run','--recovery-id',RID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(ref(run/'audit.json'),before)
        code,_,_=f.invoke(['run','--recovery-id','transport-'+'b'*32,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,2)
    def test_interruption_is_terminal_no_replay(self):
        f=self.fixture()
        with patch.object(r,'register',side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):f.invoke(['run','--recovery-id',RID,'--contract-sha256',r.CONTRACT_SHA])
        audit_ref=ref(f.runs/RID/'audit.json')
        code,held,_=f.invoke(['run','--recovery-id',RID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,2);self.assertEqual(held['hold_code'],'TRANSPORT_INTERRUPTED_NO_REPLAY')
        self.assertEqual(audit_ref,ref(f.runs/RID/'audit.json'));self.assertFalse((f.runs/RID/'result.json').exists())
    def test_orphan_parent_claim_blocks_another_child(self):
        f=self.fixture();p=f.control/'parent-claims';p.mkdir();write_once(p/(r.PARENT_ID+'.json'),{'interrupted_before_child_creation':True})
        code,_,_=f.invoke(['run','--recovery-id',RID,'--contract-sha256',r.CONTRACT_SHA]);self.assertEqual(code,2);self.assertFalse((f.runs/RID).exists())
    def test_wrong_contract_and_parent_rejected(self):
        f=self.fixture();code,_,_=f.invoke(['run','--recovery-id',RID,'--contract-sha256','0'*64]);self.assertEqual(code,2)
        code,_,_=f.invoke(['eligibility','--parent-run-id','web-other']);self.assertEqual(code,2);self.assertFalse((f.runs/RID).exists())
    def test_result_artifact_drift_and_unexpected_provider_artifacts_fail(self):
        f=self.fixture();f.invoke(['run','--recovery-id',RID,'--contract-sha256',r.CONTRACT_SHA]);run=f.runs/RID
        p=run/'result.md';p.write_bytes(p.read_bytes()+b'changed')
        code,_,_=f.invoke(['verify','--recovery-id',RID]);self.assertEqual(code,2)
        write_once(run/'audit.0.raw.json',{'unexpected':True});self.assertFalse(r.workers_closed(run))
    def test_unqualified_contract_never_eligible(self):
        f=self.fixture()
        with patch.object(r,'reviewed_contract',side_effect=Hold('TRANSPORT_RECOVERY_NOT_QUALIFIED')):
            code,value,_=f.invoke(['eligibility','--parent-run-id',r.PARENT_ID])
            self.assertEqual(code,0);self.assertFalse(value['eligible']);self.assertFalse(value['reviewed_contract_verified'])

if __name__=='__main__':unittest.main()
