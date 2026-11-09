"""Isolated scoped-debt controls; no dispatch or receipt-state writes."""
import sys
sys.dont_write_bytecode=True
import copy
import json
import tempfile
from datetime import datetime,timezone
from pathlib import Path
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'lib'),str(ROOT/'lib/measure')]
import may_act as gate
from router import continuation_delivery as scope
REF={'path':'/fixture/join','file_sha256':'0'*64,'bytes':1}
NOW=datetime(2026,9,15,13,46,tzinfo=timezone.utc)

class ExactScope(unittest.TestCase):
    def write(self,p,body):
        p.parent.mkdir(parents=True,exist_ok=True)
        raw=body if isinstance(body,bytes) else json.dumps(body,sort_keys=True).encode()
        p.write_bytes(raw)
        return {'path':str(p),'file_sha256':scope.sha(raw),'bytes':len(raw)}
    def pinned(self,name,value):
        p=patch.object(scope,name,value);p.start();self.addCleanup(p.stop)
    def setUp(self):
        tmp=tempfile.TemporaryDirectory(prefix='b6-scoped-gate-fixture-');self.addCleanup(tmp.cleanup)
        self.home=Path(tmp.name).resolve()/'tower';self.wt=Path(tmp.name).resolve()/'wt'
        self.write(self.home/'config/worktree.bind.json',{'worktree':str(self.wt)})
        self.journal=self.wt/'.agng/state/c0/s13/b6-journals'/scope.RUN
        previous=None
        for i in range(5):
            e={'seq':i,'previous':previous,'context_sha256':'fixture','kind':'fixture','task_id':scope.TASK,'data':{}}
            raw=json.dumps(e,sort_keys=True).encode();previous=scope.sha(raw)
            self.write(self.journal/f'{i:06d}.{previous}.event.json',raw)
        self.head=previous;self.pinned('HEAD',self.head)
        owner={'decision':'YES','run_id':scope.RUN,'preserve':{'journalHeadSha256':self.head},
          'authorize':['REGISTRY_ATTEMPT2_ONLY_AFTER_C0_SELECTED_CONTINUATION_AND_JOIN'],'path1Hold':True,
          'bounds':{'automaticRetries':0,'durableExportWrites':0,'externalModelCalls':0,'maxConcurrentTasks':1,
                    'maxElapsedSecondsTotal':600,'maxTotalOutputBytes':8388608,'ollamaCalls':0,'storeWrites':0}}
        self.owner=self.write(self.wt/'.agng/state/owner/s13/owner.json',owner);self.pinned('OWNER_SHA',self.owner['file_sha256'])
        self.expiry='2026-09-15T14:11:41Z'
        children={}
        for name in ('admission','runBinding','hostProfile','workloadProfile'):
            children[name]=self.write(self.wt/f'.agng/state/g0/s13/{name}.json',{'run_id':scope.RUN,'expires_at':self.expiry})
        admit={'decision':'ADMIT','missList':[],'ownerAuthorization':{'sha256':self.owner['file_sha256']},
          'authorizesRegistryContinuationAttempt2ResourceWindow':True,'doesNotResetJournal':True,
          'issuedAtUtc':'2026-09-15T13:26:41Z','expires_at':self.expiry,
          **{k:{'sha256':v['file_sha256']} for k,v in children.items()}}
        self.admit=self.write(self.wt/'.agng/state/g0/s13/summary.json',admit);self.pinned('ADMIT_SHA',self.admit['file_sha256'])
        for version in ('v1.1.0','v1.2.1'):
            root=self.wt/f'runtime/sector13-resource-governor-b6-{version}'
            src=self.write(root/'fixture.py',b'# isolated fixture\n')
            manifest=(src['file_sha256']+'  fixture.py\n').encode();self.write(root/'MANIFEST.sha256',manifest)
        self.pinned('BASE_SHA',scope.sha(manifest))
        self.sel=self.write(self.wt/'.agng/state/c0/s13/selection.json',{
          'schema':'agng.sector13.b6-continuation-selection.v1','status':'SELECTED_REGISTRY_ATTEMPT2_ONLY',
          'run_id':scope.RUN,'owner':self.owner,'admission':self.admit,'predecessorManifest':scope.BASE_SHA,
          'root':str(root),'manifestSha256':scope.sha(manifest)})
        self.join={'schema':'agng.sector13.b6-corrected-admission-continuation-join.v1','status':'EXACT_JOIN_VERIFIED_NOT_DISPATCH',
          'missList':[],'run_id':scope.RUN,'taskId':scope.TASK,'owner':self.owner,'admission':self.admit,'selection':self.sel,
          'expiresAtUtc':self.expiry,'resourceAdmission':children['admission'],'runBinding':children['runBinding'],
          'hostProfile':children['hostProfile'],'workloadProfile':children['workloadProfile']}
        self.ref=self.write(self.wt/'.agng/state/c0/s13/join.json',self.join)
    def validate(self,**kw):
        return scope.validate(kw.pop('ref',self.ref),kw.pop('lane','A1'),kw.pop('target',scope.MID),
                              home=self.home,now=kw.pop('now',NOW),**kw)
    def test_exact_join_read_only(self):
        result=self.validate();self.assertFalse(result['debtWaived']);self.assertFalse(result['gate4Satisfied'])
        self.assertEqual(result['journalHead'],self.head)
    def test_wrong_lane(self):
        with self.assertRaisesRegex(ValueError,'EXACT_CONTINUATION_TARGET'):self.validate(lane='G0')
    def test_wrong_target(self):
        with self.assertRaisesRegex(ValueError,'EXACT_CONTINUATION_TARGET'):self.validate(target='IR.other')
    def test_missing_target(self):
        with self.assertRaisesRegex(ValueError,'EXACT_CONTINUATION_TARGET'):self.validate(target=None)
    def test_wrong_hash(self):
        with self.assertRaisesRegex(ValueError,'REF_DIGEST'):self.validate(ref={**self.ref,'file_sha256':'0'*64})
    def test_expired(self):
        with self.assertRaisesRegex(ValueError,'ADMIT_EXPIRED'):self.validate(now=datetime(2026,9,15,14,12,tzinfo=timezone.utc))
    def test_future(self):
        with self.assertRaisesRegex(ValueError,'ADMIT_EXPIRED'):self.validate(now=datetime(2026,9,15,12,tzinfo=timezone.utc))
    def test_exact_610_boundary(self):self.validate(now=datetime(2026,9,15,14,1,31,tzinfo=timezone.utc))
    def test_609_seconds_rejected(self):
        with self.assertRaisesRegex(ValueError,'START_WINDOW_LT_610'):self.validate(now=datetime(2026,9,15,14,1,32,tzinfo=timezone.utc))
    def test_wrong_selected_manifest(self):
        (Path(json.loads(Path(self.sel['path']).read_text())['root'])/'fixture.py').write_bytes(b'drift')
        with self.assertRaisesRegex(ValueError,'MANIFEST_MEMBER_DRIFT'):self.validate()
    def test_unknown_same_card_effect(self):
        self.write(self.home/f'state/router/receipts/{scope.MID}.delivery.json',{})
        with self.assertRaisesRegex(ValueError,'SAME_CARD_EFFECT'):self.validate()
    def test_partial_journal(self):
        self.write(self.journal/'PENDING.fixture',{})
        with self.assertRaisesRegex(ValueError,'JOURNAL_ALREADY_ADVANCED_OR_PARTIAL'):self.validate()
    def test_drifted_journal(self):
        next(self.journal.glob('000000.*')).write_bytes(b'{}')
        with self.assertRaisesRegex(ValueError,'JOURNAL_CHAIN'):self.validate()
    def test_wrong_child_digest(self):
        self.write(Path(self.join['runBinding']['path']),{'wrong':True})
        with self.assertRaisesRegex(ValueError,'REF_DIGEST'):self.validate()
    def test_missing_owner_bound_no_chain(self):
        self.write(Path(self.owner['path']),{'decision':'YES'})
        with self.assertRaisesRegex(ValueError,'REF_DIGEST'):self.validate()

class GatesPreserved(unittest.TestCase):
    def check(self,extra=None,scope_ref=REF,andon=None,intent='tty-inject'):
        slim={'host':{'pulse':'CU_READY'},'alerts':[{'code':'WHO_OWES_ER','detail':'legacy wave debt','blocks_act':True},*(extra or [])]}
        with patch.object(gate,'_load_slim',return_value=slim),patch('andon.andon_blocks',return_value=andon), \
             patch.object(scope,'validate',return_value={'scope':'fixture-not-live','debtWaived':False}):
            return gate.may_act(intent,lane='A1',target=scope.MID,continuation_join=scope_ref)
    def test_unscoped_still_holds(self):self.assertEqual(self.check(scope_ref=None)['verdict'],'HOLD')
    def test_exact_scope_defers_not_pays_legacy_debt(self):
        result=self.check();self.assertEqual(result['verdict'],'ALLOW');self.assertEqual(len(result['unrelated_receipt_debt_not_waived']),1)
    def test_all_other_holds_preserved(self):
        for code in ('MEASURE_STALE','TRIAD_CLOCK_SPLIT','GATE4_BLOCKED','READY_NOT_INJECTABLE'):
            with self.subTest(code=code):self.assertEqual(self.check([{'code':code,'detail':code,'blocks_act':True}])['verdict'],'HOLD')
    def test_andon_preserved(self):self.assertEqual(self.check(andon={'reason':'EXPLICIT_FREEZE'})['verdict'],'BLOCK')
    def test_source_local_scope_does_not_require_or_satisfy_global_chain_advisory(self):
        result=self.check([{'code':'GATE4_BLOCKED','detail':'tool ≠ GREEN','blocks_act':True}])
        self.assertEqual(result['verdict'],'ALLOW')
        self.assertFalse(result['unrelated_receipt_debt_not_waived'][-1]['satisfied'])
    def test_not_other_intents(self):
        for intent in ('lane-send','inject','stamp','remint','write-inject'):
            with self.subTest(intent=intent):self.assertEqual(self.check(intent=intent)['verdict'],'BLOCK')
    def test_invalid_scope_fails_closed(self):
        with patch.object(gate,'_load_slim',return_value={}),patch.object(scope,'validate',side_effect=ValueError('BAD_SCOPE')):
            self.assertEqual(gate.may_act('tty-inject',lane='A1',target=scope.MID,continuation_join=REF)['verdict'],'BLOCK')

if __name__=='__main__':unittest.main(verbosity=2)
