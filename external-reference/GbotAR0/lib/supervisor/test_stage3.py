"""Progress, anti-loop and uncertain-effect invariants."""
import tempfile
import unittest
from pathlib import Path

from supervisor.progress import Progress, loop_detected
from supervisor.store import Store


def contract(task="one"):
    return {"taskId": task, "workOrderId": "disposable-work", "predicate": "one-output",
            "inputSha256": "a" * 64, "authoritySha256": "b" * 64, "authorityExpires": 2000,
            "scope": "DISPOSABLE_OUTPUT", "adapter": "fixture-create-once",
            "budget": {"maxAttempts": 2, "maxSeconds": 600, "maxReviewCalls": 1, "maxTokens": 2048}}


class ProgressTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "db"; self.now = 1000
        self.store = Store(self.root, host="fixture", clock=lambda: self.now)
        self.addCleanup(self.store.close)
        self.lease = self.store.acquire("blueprint-gate1", "tester", ttl=300)
        self.p = Progress(self.store); self.p.create(self.lease, contract())

    def begin(self):
        return self.p.begin(self.lease, "one", evidence_sha="c" * 64, action="create")

    def test_heartbeat_is_not_progress_or_correctness(self):
        row = self.p.heartbeat(self.lease, "one")
        self.assertEqual(row["lastHeartbeat"], 1000)
        self.assertIsNone(row["lastProgress"])
        self.assertEqual(row["productCorrectness"], "UNPROVED")

    def test_same_evidence_no_new_progress(self):
        self.p.observe_progress(self.lease, "one", "c" * 64, receipt_age=3)
        self.now += 20
        row = self.p.observe_progress(self.lease, "one", "c" * 64, receipt_age=23)
        self.assertEqual(row["lastProgress"], 1000)

    def test_stale_receipt_separate_from_alive_process(self):
        self.p.heartbeat(self.lease, "one")
        row = self.p.observe_progress(self.lease, "one", "c" * 64, receipt_age=901)
        self.assertEqual(row["receiptFreshness"], "STALE")

    def test_new_message_id_cannot_dodge_unresolved_effect(self):
        self.begin(); self.p.unknown_effect(self.lease, "one")
        with self.assertRaisesRegex(ValueError, "UNRESOLVED_SUBJECT"):
            self.p.create(self.lease, contract("new-id"))

    def test_unknown_requires_original_operation(self):
        op = self.begin()["operationId"]
        self.p.unknown_effect(self.lease, "one")
        with self.assertRaisesRegex(ValueError, "NOT_ADMISSIBLE"):
            self.begin()
        with self.assertRaisesRegex(ValueError, "ORIGINAL_OPERATION"):
            self.p.reconcile(self.lease, "one", "new-id", "EFFECT_PRESENT", proof_sha="e" * 64)
        row = self.p.reconcile(self.lease, "one", op, "EFFECT_PRESENT", proof_sha="e" * 64)
        self.assertEqual(row["state"], "VERIFYING")
        self.assertEqual(row["attemptCount"], 1)

    def test_still_unknown_never_retries(self):
        op = self.begin()["operationId"]; self.p.unknown_effect(self.lease, "one")
        self.p.reconcile(self.lease, "one", op, "UNKNOWN", proof_sha="e" * 64)
        with self.assertRaisesRegex(ValueError, "NOT_ADMISSIBLE"):
            self.begin()

    def test_definitely_not_applied_allows_bounded_retry(self):
        op = self.begin()["operationId"]; self.p.unknown_effect(self.lease, "one")
        self.p.reconcile(self.lease, "one", op, "DEFINITELY_NOT_APPLIED", proof_sha="e" * 64)
        self.assertEqual(self.begin()["attemptCount"], 2)

    def test_two_failures_stop_normal_retry(self):
        for _ in range(2):
            self.begin(); self.p.fail(self.lease, "one", "f" * 64)
        self.assertEqual(self.p.get("one")["state"], "REVIEW_NEEDED")
        with self.assertRaisesRegex(ValueError, "NOT_ADMISSIBLE"):
            self.begin()

    def test_cancel_persists_across_reopen(self):
        self.p.control(self.lease, "one", "CANCEL")
        other = Store(self.root, host="fixture", clock=lambda: self.now)
        try:
            self.assertEqual(Progress(other).get("one")["state"], "CANCELLED")
        finally:
            other.close()
        with self.assertRaisesRegex(ValueError, "NOT_ADMISSIBLE"):
            self.begin()

    def test_pause_running_requires_reconciliation(self):
        op = self.begin()["operationId"]
        self.p.control(self.lease, "one", "PAUSE")
        with self.assertRaisesRegex(ValueError, "NOT_ADMISSIBLE"):
            self.begin()
        row = self.p.control(self.lease, "one", "RESUME")
        self.assertEqual(row["state"], "RECONCILING_UNKNOWN_EFFECT")
        self.assertEqual(row["operationId"], op)

    def test_unknown_budget_and_live_scope_denied(self):
        for changes in ({"budget": {}}, {"scope": "AGNG2_WRITE"}, {"authorityExpires": None}):
            with self.assertRaises(ValueError):
                self.p.create(self.lease, {**contract("bad"), **changes})

    def test_expired_authority_denied_after_creation(self):
        row = contract("expiring"); row["predicate"] = "other"; row["authorityExpires"] = 1001
        self.p.create(self.lease, row); self.now += 2
        with self.assertRaisesRegex(ValueError, "AUTHORITY_EXPIRED"):
            self.p.begin(self.lease, "expiring", evidence_sha="c" * 64, action="create")

    def test_task_wrong_domain_denied(self):
        lease = self.store.acquire("capp0-courier", "courier")
        with self.assertRaisesRegex(ValueError, "TASK_LEASE_SCOPE"):
            self.p.heartbeat(lease, "one")

    def test_cancel_does_not_erase_unknown_effect(self):
        self.begin(); self.p.unknown_effect(self.lease, "one")
        self.p.control(self.lease, "one", "CANCEL")
        with self.assertRaisesRegex(ValueError, "UNRESOLVED_EFFECT"):
            self.p.create(self.lease, contract("new-id"))

    def test_oscillation_and_repeat_classification(self):
        self.assertTrue(loop_detected(["a", "b", "a"]))
        self.assertTrue(loop_detected(["a", "a"]))
        self.assertFalse(loop_detected(["a", "b", "c"]))
