"""Offline synthetic fixtures only. No model, Spark, credential or source writes."""
import copy
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import tempfile
import unittest
import sys

sys.dont_write_bytecode = True
sys.path.insert(0,str(Path(__file__).resolve().parent))
import bootstrap
bootstrap.dependencies()
from cerg_s26.evidence import RunStore, canonical, digest, ref
from contract import *
from generation import validate_message, integer, decimal
from journal import Journal
from operator_v2 import _derive_stage, _validate_evidence_semantics, OperatorSurfaceError
from paths import producer_gaps, verify_paths
from resources import ResourceGuard

def fixture():
    entries=[]
    for n in range(25):
        form=FORMS[n%len(FORMS)]
        entries.append(dict(id='E%03d'%(n+1),form=form,title='Synthetic fixture %d'%n,
            text='Fixture assertion %d has deliberately unique synthetic wording for structural testing only.'%n,
            epistemic_class='GENERATED_OPENING' if form=='GENERATED_VOID' else 'SOURCE_NONRESOLUTION' if form=='PROTECTED_VOID' else 'COMPARATIVE_INTERPRETATION',
            corpus_spans=['a'*64],historical_refs=['H001'],relation_status='ARGUMENT_RELATION_CANDIDATE',
            alternative='Synthetic alternative',counterpressure='Synthetic counterpressure',unresolved='Synthetic remainder',interconnections=[]))
    return dict(terminal='EXACT_RESULT',title='OFFLINE FIXTURE ONLY',entries=entries,synthesis='Fixture synthesis',limitations='Not a product result',searched_countercontext=['a'*64],strongest_counterpassage='a'*64,unresolved_remainder='Fixture remainder')

class ContractTests(unittest.TestCase):
    def setUp(self):
        self.r=fixture();self.s={'passages':[{'span':{'span_id':'a'*64}}]}
    def validate(self): return validate_result(self.r,self.s,{'H001'})
    def test_fixture_structure(self): self.validate()
    def test_not_enough_entries(self):
        self.r['entries']=self.r['entries'][:24]
        with self.assertRaises(Exception): self.validate()
    def test_extra_field(self):
        self.r['green']=True
        with self.assertRaises(Exception): self.validate()
    def test_relation_promotion(self):
        self.r['entries'][0]['relation_status']='SOURCE_EXPLICIT_ARGUMENT_RELATION'
        with self.assertRaises(Exception): self.validate()
    def test_unknown_citation(self):
        self.r['entries'][0]['corpus_spans']=['b'*64]
        with self.assertRaises(Exception): self.validate()
    def test_missing_corpus_citation(self):
        self.r['entries'][0]['corpus_spans']=[]
        with self.assertRaises(Exception): self.validate()
    def test_missing_historical_citation(self):
        self.r['entries'][0]['historical_refs']=[]
        with self.assertRaises(Exception): self.validate()
    def test_projected_not_protected(self):
        self.r['entries'][4]['form']='PROJECTED_VOID'
        with self.assertRaises(Exception): self.validate()
    def test_void_promotion(self):
        self.r['entries'][4]['epistemic_class']='GENERATED_OPENING'
        with self.assertRaises(Exception): self.validate()
    def test_canned_duplicate(self):
        self.r['entries'][0]['text']=self.r['entries'][1]['text']
        with self.assertRaises(Exception): self.validate()
    def test_dangling_connection(self):
        self.r['entries'][0]['interconnections']=['E999']
        with self.assertRaises(Exception): self.validate()
    def test_counterpressure_unbound(self):
        self.r['strongest_counterpassage']='c'*64
        with self.assertRaises(Exception): self.validate()
    def test_compact_essay_limit(self):
        self.r['entries'][6]['text']='word '*1001
        with self.assertRaises(Exception): self.validate()
    def test_unknown_form(self):
        self.r['entries'][0]['form']='MONOGRAPH'
        with self.assertRaises(Exception): self.validate()
    def test_boolean_not_token_count(self):
        with self.assertRaises(Exception): integer(True,1,100)
    def test_nonfinite_cost(self):
        with self.assertRaises(Exception): decimal('NaN')
    def test_timezone_required(self):
        with self.assertRaises(Exception): utc('2026-10-04T00:00:00')
    def test_timezone_normalized(self):
        self.assertEqual(utc('2026-10-03T20:00:00-04:00'),utc('2026-10-04T00:00:00Z'))
    def message(self, **changes):
        m=dict(type='message',role='assistant',model=MODEL,stop_reason='end_turn',content=[dict(type='text',text=json.dumps(self.r))],usage=dict(input_tokens=100,output_tokens=100))
        m.update(changes);return b'200\n'+canonical(m)
    def test_real_response_shape(self): validate_message(self.message(),200,self.s,{'references':[{'id':'H001'}]})
    def test_wrong_model(self):
        with self.assertRaises(Exception): validate_message(self.message(model='other'),200,self.s,{'references':[{'id':'H001'}]})
    def test_truncated_response(self):
        with self.assertRaises(Exception): validate_message(self.message(stop_reason='max_tokens'),200,self.s,{'references':[{'id':'H001'}]})
    def test_input_bound(self):
        with self.assertRaises(Exception): validate_message(self.message(),99,self.s,{'references':[{'id':'H001'}]})
    def test_tool_response(self):
        with self.assertRaises(Exception): validate_message(self.message(content=[{'type':'tool_use'}]),200,self.s,{'references':[{'id':'H001'}]})
    def test_non_success_http(self):
        with self.assertRaises(Exception): validate_message(b'429\n{}',200,self.s,{'references':[]})
    def test_insufficiency_is_not_candidate(self):
        self.r={'terminal':'INSUFFICIENT_EVIDENCE','reason':'Evidence not sufficient'}
        result=validate_message(self.message(),200,self.s,{'references':[]})
        self.assertEqual(result['result']['terminal'],'INSUFFICIENT_EVIDENCE')

class JournalTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name).resolve();self.j=Journal(self.root,{'fixture':True});self.calls=0
    def tearDown(self): self.tmp.cleanup()
    def invoke(self, body): self.calls+=1;return b'{"ok":true}'
    def check(self, raw):
        self.assertTrue((self.root/'GENERATION.raw').exists());return json.loads(raw)
    def test_constructor_no_write(self): self.assertEqual(list(self.root.iterdir()),[])
    def test_raw_before_postcheck(self): self.j.effect('GENERATION',b'input',self.invoke,postcheck=self.check)
    def test_resume_no_second_effect(self):
        for _ in range(2): self.j.effect('GENERATION',b'input',self.invoke,postcheck=self.check)
        self.assertEqual(self.calls,1)
    def test_unknown_no_retry(self):
        def failcall(body): self.calls+=1;raise TimeoutError()
        with self.assertRaises(TimeoutError): self.j.effect('GENERATION',b'input',failcall,postcheck=self.check)
        with self.assertRaises(Exception): self.j.effect('GENERATION',b'input',self.invoke,postcheck=self.check)
        self.assertEqual(self.calls,1)
    def test_conflict(self):
        self.j.effect('GENERATION',b'input',self.invoke,postcheck=self.check)
        with self.assertRaises(Exception): self.j.effect('GENERATION',b'changed',self.invoke,postcheck=self.check)
        self.assertEqual(self.calls,1)
    def test_postcheck_failure_no_reinvoke(self):
        def bad(raw):raise ValueError('fixture')
        with self.assertRaises(ValueError):self.j.effect('GENERATION',b'input',self.invoke,postcheck=bad)
        self.j.effect('GENERATION',b'input',self.invoke,postcheck=self.check)
        self.assertEqual(self.calls,1)
    def test_raw_drift(self):
        self.j.effect('GENERATION',b'input',self.invoke,postcheck=self.check)
        # Deliberate fixture corruption, never corpus/product mutation.
        (self.root/'GENERATION.raw').write_bytes(b'changed')
        with self.assertRaises(Exception): self.j.effect('GENERATION',b'input',self.invoke,postcheck=self.check)
    def test_create_once_conflict(self):
        self.j.bind()
        with self.assertRaises(Exception): Journal(self.root,{'fixture':False}).bind()
    def test_lock_excludes_duplicate(self):
        with self.j.store.lock():
            with self.assertRaises(Exception):
                with self.j.store.lock(): pass

class CheckpointTests(unittest.TestCase):
    def test_initial_wait(self):self.assertEqual(_derive_stage({}),('PLAN_READY',['ADMISSION']))
    def test_no_candidate_before_paths(self):
        with self.assertRaises(Exception):_derive_stage({'ADMISSION':{},'CANDIDATE':{}})
    def test_all_paths_wait_candidate(self):
        e={'ADMISSION':{},**{'RESULT_'+x:{} for x in LENSES}}
        self.assertEqual(_derive_stage(e)[1],['CANDIDATE'])
    def test_unknown_producers_reported(self):
        self.assertEqual({x['lens'] for x in producer_gaps()},{'REGISTRY','EXCHANGE','ASTSP','SSE'})
    def test_audit_subject_required(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve();p=RunStore(root).write('a.json',canonical({'issued_by':'A0','decision':'PASS'}))
            with self.assertRaises(Exception):_validate_evidence_semantics('AUDIT',Path(p['path']),{'candidate_sha256':'a'*64})
    def test_register_subject_required(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve();p=RunStore(root).write('g.json',canonical({'issued_by':'G0','terminal':'G0_REGISTERED_PROPOSED_NOT_CANONICAL_NOT_APPROVED'}))
            with self.assertRaises(Exception):_validate_evidence_semantics('REGISTRATION',Path(p['path']),{})

class ResourceTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name).resolve()
        self.now=datetime(2026,10,4,tzinfo=timezone.utc)
        self.resource=dict(schema='agng.s26.agng3z-m06.v1',issued_by='G0',decision='ADMIT',run_id=RUN,phase='CLAUDE_REMOTE_GENERATION',runtime_manifest_sha256='a'*64,request_sha256='b'*64,
            observed_at='2026-10-03T23:59:00Z',expires_at='2026-10-04T00:30:00Z',last_start_at='2026-10-04T00:20:00Z',boot_uuid='FIXTURE_BOOT',chip='FIXTURE_CHIP',pressure=1,reserve_bytes=8*1024**3,min_reserve_bytes=6*1024**3,swap_used_bytes=0,max_swap_delta_bytes=512*1024**2,disk_reserve_bytes=1024,exclusive_phase=True,spark_pid=123)
        self.host=dict(boot_uuid='FIXTURE_BOOT',chip='FIXTURE_CHIP',pressure=1,reserve_bytes=8*1024**3,swap_used_bytes=0,free_disk_bytes=2048,engine_pids=[],pids=[])
    def tearDown(self):self.tmp.cleanup()
    def guard(self):
        r=RunStore(self.root).write('r.json',canonical(self.resource))
        parent=self
        class Probe:
            def snapshot(self):return parent.host
        return ResourceGuard(r,'a'*64,'b'*64,'CLAUDE_REMOTE_GENERATION',self.root,600,probe=Probe(),clock=lambda:self.now)
    def test_current(self):self.guard().check(starting=True)
    def test_wrong_chip(self):
        self.host['chip']='wrong'
        with self.assertRaises(Exception):self.guard().check()
    def test_stale(self):
        self.now=datetime(2026,10,4,1,tzinfo=timezone.utc)
        with self.assertRaises(Exception):self.guard().check()
    def test_short_window(self):
        self.now=datetime(2026,10,4,0,25,tzinfo=timezone.utc)
        with self.assertRaises(Exception):self.guard().check(starting=True)
    def test_spark_resident(self):
        self.host['pids']=[123]
        with self.assertRaises(Exception):self.guard().check()
    def test_pressure(self):
        self.host['pressure']=2
        with self.assertRaises(Exception):self.guard().check()
    def test_reserve(self):
        self.host['reserve_bytes']=1
        with self.assertRaises(Exception):self.guard().check()
    def test_unknown_engine(self):
        self.host['engine_pids']=[os.getpid()]
        with self.assertRaises(Exception):self.guard().check()

class PathTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name).resolve();self.store=RunStore(self.root)
        self.w=dict(witness_id='FIXTURE',revision_id='a'*64,source_sha256='b'*64,source_snapshot_sha256='c'*64)
        self.refs=[]
        from cerg_s26.membrane.rase_paths import LENS_ENGINES
        for lens in LENSES:
            result=self.store.write(lens+'.result',canonical(dict(run_id=RUN,terminal='RESULT_'+lens,rows=[])))
            producer=self.store.write(lens+'.producer',canonical(dict(run_id=RUN,lens=lens,result_sha256=result['sha256'],proof_class='ACTUAL_EXECUTION',fixture=False)))
            acceptance=self.store.write(lens+'.accept',canonical(dict(issued_by='G0',decision='ACCEPT_EXACT_RUN_LENS_RESULT',run_id=RUN,lens=lens,result_sha256=result['sha256'],producer_receipt_sha256=producer['sha256'])))
            d=dict(run_id=RUN,wave_set_id='fixture-wave',**self.w,lens=lens,terminal='RESULT_'+lens,evidence_class='SYNTHETIC_TEST_ONLY',rank=1,engine=LENS_ENGINES[lens],result_sha256=result['sha256'])
            if lens=='RASE_SPARK':d.update(engine_version='3.5.7',resource_admission_sha256='d'*64,process_id='123',spark_stopped=True,process_observed_gone=True)
            self.refs.append(self.store.write(lens+'.path',canonical(dict(schema='agng.s26.agng3z-admitted-path.v1',descriptor=d,result=result,producer_receipt=producer,acceptance=acceptance))))
    def tearDown(self):self.tmp.cleanup()
    def check(self, refs=None, wave='fixture-wave',precursors=False):return verify_paths(refs or self.refs,{'witness':self.w},wave_set_id=wave,precursors=precursors)
    def change(self,lens,part,key,value):
        i=LENSES.index(lens);doc=json.loads(Path(self.refs[i]['path']).read_bytes())
        doc[part][key]=value
        self.refs[i]=self.store.write(lens+'.changed',canonical(doc))
    def test_five_exact_pins(self):self.assertEqual(self.check()[0].exact_terminal_count,5)
    def test_four_precursors(self):self.assertEqual(len(self.check(self.refs[:4],precursors=True)[0]),4)
    def test_four_not_five(self):
        with self.assertRaises(Exception):self.check(self.refs[:4])
    def test_duplicate_lens(self):
        with self.assertRaises(Exception):self.check(self.refs[:4]+[self.refs[0]])
    def test_cross_run(self):
        self.change('SSE','descriptor','run_id','different-run')
        with self.assertRaises(Exception):self.check()
    def test_cross_edition(self):
        self.change('ASTSP','descriptor','revision_id','d'*64)
        with self.assertRaises(Exception):self.check()
    def test_wrong_spark_version(self):
        self.change('RASE_SPARK','descriptor','engine_version','4.0.0')
        with self.assertRaises(Exception):self.check()
    def test_duckdb_not_spark(self):
        self.change('RASE_SPARK','descriptor','engine','DUCKDB')
        with self.assertRaises(Exception):self.check()
    def test_spark_must_be_gone(self):
        self.change('RASE_SPARK','descriptor','process_observed_gone',False)
        with self.assertRaises(Exception):self.check()
    def test_rank_preserved(self):self.assertEqual(self.check()[0].ranks['SSE'],1)
    def test_result_drift(self):
        self.change('EXCHANGE','result','sha256','e'*64)
        with self.assertRaises(Exception):self.check()
    def test_cross_wave(self):
        with self.assertRaises(Exception):self.check(wave='other')

if __name__=='__main__':unittest.main()
