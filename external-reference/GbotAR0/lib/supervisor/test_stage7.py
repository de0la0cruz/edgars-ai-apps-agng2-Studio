"""Repeated failures propose evaluations; source, authority and tasks stay unchanged."""
import tempfile
import unittest
from pathlib import Path

from supervisor.learning import Learning
from supervisor.progress import Progress
from supervisor.store import Store, digest


class LearningTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.s=Store(self.root/'state/supervisor/observer',host='fixture',clock=lambda:1000)
        self.addCleanup(self.s.close)
        self.lease=self.s.acquire('capp0-courier','fixture')
        self.p=Progress(self.s); self.l=Learning(self.s,self.root)
        self.contract={'taskId':'fixture','workOrderId':'fixture-wo','predicate':'small-result',
                       'inputSha256':'a'*64,'authoritySha256':'b'*64,'authorityExpires':1100,
                       'scope':'DISPOSABLE_OUTPUT','adapter':'disposable-metadata-v1',
                       'budget':{'maxAttempts':2,'maxSeconds':100,'maxReviewCalls':0,'maxTokens':0}}
        self.p.create(self.lease,self.contract)

    def failed(self, code='d'):
        self.p.begin(self.lease,'fixture',evidence_sha='c'*64,action='disposable-metadata-v1')
        return self.p.fail(self.lease,'fixture',code*64)

    def proposal(self, act=True):
        row=self.p.get('fixture')
        return self.l.propose(self.lease,'fixture',digest(row),act=act)

    def test_single_failure_not_learning(self):
        self.failed(); self.assertEqual(self.proposal()['status'],'NOT_ELIGIBLE')

    def test_two_different_failures_not_recurrence(self):
        self.failed(); self.failed('e'); self.assertEqual(self.proposal()['status'],'NOT_ELIGIBLE')

    def test_repeated_failures_preview_writes_no_proposal(self):
        self.failed(); self.failed()
        self.assertEqual(self.proposal(False)['status'],'PREVIEW')
        self.assertFalse((self.root/'state/supervisor/proposals').exists())

    def test_proposal_only_exact_and_idempotent(self):
        self.failed(); self.failed(); before=digest(self.p.get('fixture'))
        first=self.proposal(); second=self.proposal()
        self.assertTrue(first['written']); self.assertFalse(second['written'])
        self.assertEqual(first['sha256'],second['sha256'])
        self.assertEqual(before,digest(self.p.get('fixture')))
        self.assertFalse(first['policyModified']); self.assertFalse(first['green'])

    def test_wrong_snapshot_denied(self):
        self.failed(); self.failed()
        with self.assertRaisesRegex(ValueError,'EXACT_TASK'):
            self.l.propose(self.lease,'fixture','e'*64,act=True)

    def test_wrong_domain_denied(self):
        other=self.s.acquire('blueprint-gate1','other')
        with self.assertRaisesRegex(ValueError,'TASK_LEASE'):
            self.l.propose(other,'fixture',digest(self.p.get('fixture')),act=True)

    def test_proposal_directory_symlink_denied(self):
        self.failed(); self.failed()
        target=self.root/'other'; target.mkdir()
        (self.root/'state/supervisor/proposals').symlink_to(target)
        with self.assertRaisesRegex(ValueError,'SYMLINK'):
            self.proposal()
