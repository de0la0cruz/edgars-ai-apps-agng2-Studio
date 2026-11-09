"""Offline fixtures only; no API key required, no network or real corpus read."""
import copy
import json
import hashlib
import os
import sys
import unittest
import io
import tempfile
import time
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from closure import PARENT, REPO, ROOT, verify_parent
verify_parent()
sys.path[:0] = [str(PARENT / 'tests'), str(REPO / 'WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.7.0-cerg-full-run-product/tests')]
import test_continuation as predecessor_tests
import fixtures_h5 as f
from cerg_s26.evidence import canonical, digest, ref, RunStore
from cerg_s26.membrane.contracts import MembraneHold
from agng_grag_op import product
from runtime import Execution, ClaudeProfile
from client import ClaudeMessages

EXEC_PATH = Path(sys.executable).resolve()
with EXEC_PATH.open('rb') as executable_stream:
    EXEC_REF = dict(path=str(EXEC_PATH), sha256=hashlib.file_digest(executable_stream, 'sha256').hexdigest(), bytes=EXEC_PATH.stat().st_size)

class OfflineTransport:
    evidence_class = 'OFFLINE_TEST_DOUBLE'
    def __init__(self, raw):
        self.raw, self.calls, self.observed_gone = raw, 0, True
    def invoke(self, body):
        self.calls += 1
        return self.raw

class Tests(unittest.TestCase):
    def setUp(self):
        self.old = predecessor_tests.ContinuationTests(methodName='runTest')
        self.old.setUp()
        self.addCleanup(self.old.doCleanups)
        o = self.old
        self.root = o.root
        self.now = datetime.now(timezone.utc)
        self.manifest = 'e' * 64  # synthetic authority, NEVER a real selection
        self.host = dict(boot_uuid='offline-boot', chip='offline-chip', pressure=1,
            reserve_bytes=8*1024**3, swap_used_bytes=0, free_disk_bytes=30*1024**3,
            engine_pids=[], pids=[os.getpid()])
        self.probe = type('Probe', (), {'snapshot': lambda _: copy.deepcopy(self.host)})()
        self.phase = self.root / 'phase'
        self.phase.mkdir(mode=0o700)
        self.dep = self.root / 'deps'
        self.dep.mkdir()
        (self.dep / 'dependency.txt').write_bytes(b'OFFLINE_DEPENDENCY_NOT_AN_INTERPRETER_INVENTORY')
        profile = dict(model_id='claude-offline-fixture-20261003', max_output_tokens=800,
            max_claims=4, min_substantive_chars=20, max_request_bytes=64000,
            max_response_bytes=64000, timeout_seconds=10, forbidden_output_sha256s=[])
        self.profile_ref = self.put('profile', profile)
        # Numeric, exact same accepted Spark PID; no Spark process is started.
        for i, item in enumerate(o.refs):
            value = json.loads(Path(item['path']).read_bytes())
            if value['descriptor']['lens'] == 'RASE_SPARK':
                value['descriptor']['process_id'] = '99999999'
                fields = dict(value['descriptor']); fields.pop('descriptor_sha256')
                value['descriptor']['descriptor_sha256'] = digest(canonical(fields))
                o.refs[i] = self.put('spark-descriptor', value)
        r = dict(schema='agng.s26.m06-claude-remote.v1', issued_by='G0', decision='ADMIT',
            phase='CLAUDE_REMOTE_GENERATION', run_id='run-1', input_sha256=f.INPUT,
            profile_sha256=self.profile_ref['sha256'], runtime_manifest_sha256=self.manifest,
            observed_at=self.time(-10), expires_at=self.time(1800), boot_uuid='offline-boot',
            chip='offline-chip', pressure=1, reserve_bytes=8*1024**3,
            min_reserve_bytes=6*1024**3, swap_used_bytes=0, max_swap_delta_bytes=512*1024**2,
            disk_reserve_bytes=1024**3, exclusive_phase=True, spark_pid=99999999)
        self.resource = self.put('resource', r)
        request = asdict(f.request(profile_sha256=self.profile_ref['sha256'], resource_admission_sha256=self.resource['sha256']))
        self.bundle = dict(schema='agng.s26.claude-run-input.v1', state_root=str(o.state),
            generation_root=str(o.gen), source_root=str(o.source), catalog=asdict(o.catalog),
            witness=asdict(f.witness()), request=request, profile=self.profile_ref,
            spans={k:asdict(v) for k,v in f.spans().items()}, quotes=o.quotes, descriptors=o.refs)
        evidence = self.put('EDC-evidence', {'proofClass':'OFFLINE_FIXTURE_NOT_REAL_POLICY'})
        policy = self.put('policy', dict(decision='ADMIT_EXACT_CLAUDE_RUNTIME_POLICY', issued_by='G0',
            run_id='run-1', provider='claude', runtime_manifest_sha256=self.manifest,
            registry=evidence, canon=evidence, provider_ledger=evidence, graphify_evidence=evidence))
        self.provider = dict(issued_by='G0', decision='ADMIT', provider='claude', run_id='run-1',
            model_id=profile['model_id'], profile_sha256=self.profile_ref['sha256'], runtime_manifest_sha256=self.manifest,
            calls_authorized=1, spend_ceiling_usd='1.0', input_usd_per_million='1.0', output_usd_per_million='1.0',
            input_token_bound=evidence, derivation_policy=policy)
        audit = self.put('audit', dict(issued_by='A0', decision='PASS', runtime_manifest_sha256=self.manifest))
        selection = self.put('selection', dict(terminal='G0_S26_CLAUDE_RUNTIME_CANDIDATE_SELECTED',
            issued_by='G0', runtime_manifest_sha256=self.manifest, profile_sha256=self.profile_ref['sha256'], audit=audit))
        self.a = dict(schema='agng.s26.claude-execution-admission.v1', issued_by='G0', decision='ADMIT',
            scope='ONE_CLAUDE_MESSAGES_GENERATION_NO_EXPORT', run_id='run-1', wave_set_id='wave-1',
            issued_at=self.time(-10), expires_at=self.time(1800), last_start_at=self.time(1700),
            runtime_manifest_sha256=self.manifest, bundle=self.put('bundle',self.bundle), selection=selection,
            provider=self.put('provider', self.provider), resource=self.resource, phase_lock_root=str(self.phase),
            executable=EXEC_REF, dependencies=self.put('deps', dict(root=str(self.dep), files=[dict(path='dependency.txt', sha256=digest((self.dep/'dependency.txt').read_bytes()), bytes=(self.dep/'dependency.txt').stat().st_size)])))
        e = self.execution()
        self.provider['input_token_bound'] = self.put('input-bound', dict(issued_by='G0',
            decision='EXACT_PROVIDER_INPUT_TOKEN_BOUND_ADMITTED', request_sha256=digest(e.body()), input_tokens_upper_bound=10000))
        self.a['provider'] = self.put('provider', self.provider)
        self.response = dict(type='message', role='assistant', model=profile['model_id'], stop_reason='end_turn',
            content=[dict(type='text', text=canonical(asdict(f.GenerationAttempt('EXACT_RESULT',f.draft(),output_tokens=180))).decode())],
            usage=dict(input_tokens=100, output_tokens=180))
        self.port = OfflineTransport(self.raw())

    def time(self, seconds):
        return (self.now + timedelta(seconds=seconds)).isoformat()
    def put(self, name, data):
        path = self.root / ('claude-fixture-' + name + '.json')
        path.write_bytes(canonical(data))
        return ref(path)
    def raw(self):
        return b'200\n' + canonical(self.response)
    def execution(self):
        self.a['bundle'] = self.put('bundle', self.bundle)
        a = self.put('admission', self.a)
        return Execution(a['path'], a['sha256'], self.manifest, probe=self.probe, clock=lambda:self.now)
    def call(self):
        return self.execution().run(transport=self.port)
    def test_candidate_noop_resume_one_call_and_s13_audit_wait(self):
        before = self.old.file.read_bytes()
        first = self.call()
        self.assertEqual(first['terminal'], 'EXACT_RESULT')
        self.assertTrue(self.call()['replayed'])
        self.assertEqual(self.port.calls,1)
        self.assertEqual(first['providerCalls'],0)
        self.assertFalse(first['green'])
        report = self.execution().ingest_candidate_only()
        self.assertEqual(report['named_waits'], ['AUDIT'])
        self.assertTrue(self.call()['replayed'])
        self.assertEqual(self.old.file.read_bytes(),before)
    def test_predecessor_cannot_repeat_after_claude_start(self):
        self.call()
        with self.assertRaises(MembraneHold): self.old.call()
        self.assertEqual(self.old.port.calls,0)
    def test_wrong_provider(self):
        self.provider['provider']='openai'
        self.a['provider']=self.put('provider',self.provider)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_missing_m06(self):
        self.a['resource']['sha256']='0'*64
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_missing_budget(self):
        self.provider['spend_ceiling_usd']=None
        self.a['provider']=self.put('provider',self.provider)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_too_small_budget(self):
        self.provider['spend_ceiling_usd']='0.0000001'
        self.a['provider']=self.put('provider',self.provider)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_absent_token_bound(self):
        self.provider['input_token_bound']['sha256']='0'*64
        self.a['provider']=self.put('provider',self.provider)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_expired_admit(self):
        self.a['expires_at']=self.time(-1)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_no_full_window(self):
        self.a['expires_at']=self.time(5)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_pressure_fail_closed(self):
        self.host['pressure']=2
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_wrong_boot(self):
        self.host['boot_uuid']='other'
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_other_model_resident(self):
        self.host['engine_pids']=[100]
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_spark_not_stopped(self):
        self.host['pids'].append(99999999)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_missing_lens(self):
        self.bundle['descriptors']=self.bundle['descriptors'][:-1]
        with self.assertRaises((MembraneHold,ValueError)): self.call()
        self.assertEqual(self.port.calls,0)
    def test_wrong_edition(self):
        next(iter(self.bundle['quotes'].values()))['edition']='wrong'
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_wrong_offset_unit(self):
        next(iter(self.bundle['quotes'].values()))['offset_unit']='CHAR'
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_source_drift(self):
        self.old.file.write_bytes(b'changed source')
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_malformed_raw_retained_no_retry(self):
        self.port.raw=b'200\nnot-json'
        with self.assertRaises(ValueError): self.call()
        self.assertEqual((self.old.stage/'claude.response.raw').read_bytes(),self.port.raw)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,1)
    def test_uncertain_send_never_retries(self):
        def uncertain(body):
            self.port.calls+=1
            raise TimeoutError('test secret must not be recorded')
        self.port.invoke=uncertain
        with self.assertRaises(TimeoutError): self.call()
        self.assertNotIn('test secret', (self.old.stage/'claude.failure.json').read_text())
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,1)
    def test_truncated_completion_rejected(self):
        self.response['stop_reason']='max_tokens';self.port.raw=self.raw()
        with self.assertRaises(MembraneHold): self.call()
        self.assertFalse((self.old.stage/'candidate.json').exists())
    def test_wrong_response_model(self):
        self.response['model']='claude-other';self.port.raw=self.raw()
        with self.assertRaises(MembraneHold): self.call()
    def test_relation_promotion_rejected(self):
        v=json.loads(self.response['content'][0]['text'])
        v['draft']['claims'][0]['relation_status']='SOURCE_EXPLICIT_ARGUMENT_RELATION'
        self.response['content'][0]['text']=json.dumps(v);self.port.raw=self.raw()
        with self.assertRaises(ValueError): self.call()
        self.assertFalse((self.old.stage/'candidate.json').exists())
    def test_missing_citation_rejected(self):
        v=json.loads(self.response['content'][0]['text']);v['draft']['claims'][0]['citation_span_ids']=[]
        self.response['content'][0]['text']=json.dumps(v);self.port.raw=self.raw()
        with self.assertRaises(ValueError): self.call()
    def test_canned_prose_rejected(self):
        v=json.loads(self.response['content'][0]['text']);v['draft']['substantive_candidate']='{{ substantive candidate goes here }}'
        self.response['content'][0]['text']=json.dumps(v);self.port.raw=self.raw()
        with self.assertRaises(MembraneHold): self.call()
    def test_insufficiency_no_candidate(self):
        self.response['content'][0]['text']=canonical(asdict(f.GenerationAttempt('INSUFFICIENT_EVIDENCE',insufficiency_reason='bounded evidence inadequate'))).decode()
        self.port.raw=self.raw()
        self.assertEqual(self.call()['terminal'],'INSUFFICIENT_EVIDENCE')
        self.assertTrue(self.call()['replayed'])
        self.assertFalse((self.old.stage/'candidate.json').exists())
        self.assertEqual(self.port.calls,1)
    def test_changed_admission_cannot_reinvoke(self):
        self.call(); self.a['last_start_at']=self.time(1600)
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,1)
    def test_previous_backend_started_blocks(self):
        (self.old.stage/'generation.started.json').write_bytes(b'{}')
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_phase_lock(self):
        with RunStore(self.phase).lock(),self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_raw_only_does_not_replay(self):
        self.port.raw=b'200\n{}'
        with self.assertRaises(MembraneHold): self.call()
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,1)
    def test_real_path_requires_key_before_effect(self):
        with patch.dict(os.environ,{},clear=True), patch('client.subprocess.Popen') as process:
            with self.assertRaises(MembraneHold): self.execution().run()
            process.assert_not_called()
        self.assertFalse((self.old.stage/'claude.started.json').exists())
    def test_contract_block_precedes_real_provider_even_with_key(self):
        with patch.dict(os.environ,{'ANTHROPIC_API_KEY':'OFFLINE_FAKE_NOT_A_KEY'}),patch('client.subprocess.Popen') as process:
            with self.assertRaises(MembraneHold) as got:self.execution().run()
            self.assertEqual(got.exception.terminal,'S13_LOCAL_ONLY_CANDIDATE_CONTRACT_REQUIRES_ADMITTED_SUCCESSOR')
            process.assert_not_called()
        self.assertFalse((self.old.stage/'claude.started.json').exists())
    def test_http_worker_has_no_network_on_import(self):
        with patch('http.client.HTTPSConnection') as conn:
            import http_worker
            conn.assert_not_called()
    def test_constructor_no_writes(self):
        self.execution()
        self.assertEqual(list(self.phase.iterdir()),[])
        self.assertEqual(list(self.old.stage.iterdir()),[])
    def test_fake_dependencies_never_accept_real_environment(self):
        with self.assertRaises(MembraneHold): self.execution().verify_dependencies()
    def test_wrong_chip(self):
        self.host['chip']='wrong'
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,0)
    def test_worker_release_required(self):
        self.port.observed_gone=False
        with self.assertRaises(MembraneHold): self.call()
        self.assertTrue((self.old.stage/'claude.response.raw').exists())
        self.assertFalse((self.old.stage/'candidate.json').exists())
    def test_source_mutation_during_call_rejected(self):
        original = self.port.invoke
        def invoke(body):
            result=original(body)
            self.old.file.write_bytes(b'changed during offline test')
            return result
        self.port.invoke=invoke
        with self.assertRaises(MembraneHold): self.call()
        self.assertFalse((self.old.stage/'candidate.json').exists())
    def test_completion_artifact_tamper_blocks_resume(self):
        self.call()
        (self.old.stage/'candidate.json').write_bytes(b'{}')
        with self.assertRaises(MembraneHold): self.call()
        self.assertEqual(self.port.calls,1)
    def test_real_process_transport_without_network(self):
        worker=self.root/'offline-worker.py'
        worker.write_text('import sys\nsys.stdin.buffer.read()\nsys.stdout.buffer.write(b"200\\n{}")\n')
        port=ClaudeMessages(EXEC_REF,ref(worker),2,2048,lambda:None)
        with patch.dict(os.environ,{'ANTHROPIC_API_KEY':'OFFLINE_FAKE_NOT_A_KEY'}):
            self.assertEqual(port.invoke(b'{}'),b'200\n{}')
        self.assertTrue(port.observed_gone)
    def test_transport_timeout_reaps_owned_worker(self):
        worker=self.root/'offline-worker-sleep.py'
        worker.write_text('import sys,time\nsys.stdin.buffer.read()\ntime.sleep(20)\n')
        port=ClaudeMessages(EXEC_REF,ref(worker),1,2048,lambda:None)
        start=time.monotonic()
        with patch.dict(os.environ,{'ANTHROPIC_API_KEY':'OFFLINE_FAKE_NOT_A_KEY'}):
            with self.assertRaises(MembraneHold): port.invoke(b'{}')
        self.assertLess(time.monotonic()-start,5)
        self.assertTrue(port.observed_gone)
    def test_transport_oversized_response_reaps(self):
        worker=self.root/'offline-worker-big.py'
        worker.write_text('import sys\nsys.stdin.buffer.read()\nsys.stdout.buffer.write(b"X"*100000)\n')
        port=ClaudeMessages(EXEC_REF,ref(worker),2,1024,lambda:None)
        with patch.dict(os.environ,{'ANTHROPIC_API_KEY':'OFFLINE_FAKE_NOT_A_KEY'}):
            with self.assertRaises(MembraneHold): port.invoke(b'{}')
        self.assertTrue(port.observed_gone)
    def test_worker_https_wire_is_fixed_and_single_post(self):
        import http_worker
        class Stream:
            def __init__(self,data=b''):self.buffer=io.BytesIO(data)
        packet=canonical(dict(body='{}',timeout=1,limit=1024))
        response=type('Response',(),{'status':200,'read':lambda s,n: b''})()
        with patch('http_worker.sys.stdin',Stream(packet)),patch('http_worker.sys.stdout',Stream()),patch('http_worker.http.client.HTTPSConnection') as conn,patch.dict(os.environ,{'ANTHROPIC_API_KEY':'OFFLINE_FAKE_NOT_A_KEY'}):
            conn.return_value.getresponse.return_value=response
            self.assertEqual(http_worker.main(),0)
            conn.assert_called_once()
            self.assertEqual(conn.call_args.args,('api.anthropic.com',443))
            conn.return_value.request.assert_called_once()
            self.assertEqual(conn.return_value.request.call_args.args,('POST','/v1/messages'))
            conn.return_value.close.assert_called_once()
    def test_symlink_stage_rejected(self):
        link=self.root/'aliased-state';link.symlink_to(self.old.state)
        self.bundle['state_root']=str(link)
        with self.assertRaises(MembraneHold): self.call()
    def test_tool_response_not_staged(self):
        self.response['content']=[dict(type='tool_use',name='write',input={})]
        self.port.raw=self.raw()
        with self.assertRaises(MembraneHold): self.call()
        self.assertFalse((self.old.stage/'candidate.json').exists())

if __name__=='__main__':
    # Network fails hard even if a test accidentally attempts the concrete client.
    with patch('socket.create_connection',side_effect=AssertionError('NETWORK_FORBIDDEN_IN_OFFLINE_TESTS')):
        unittest.main(verbosity=2)
