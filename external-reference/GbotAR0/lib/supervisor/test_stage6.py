"""Existing-clock recovery and persistent controls, no service/process effects."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from supervisor.availability import Availability
from supervisor.store import Store
from supervisor.test_stage2 import event


class AvailabilityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "observer"; self.now = 1000
        self.s = Store(self.root, host="mini", clock=lambda: self.now); self.addCleanup(self.s.close)
        self.a = Availability(self.s)

    def command(self, action):
        lease = self.s.acquire("blueprint-gate1", "owner")
        try:
            return self.a.control(lease, action)
        finally:
            self.s.release(lease)

    def test_repeat_ticks_do_not_duplicate_notification(self):
        self.assertEqual(self.a.tick(lambda:[event()])["enqueued"], 1)
        self.assertEqual(self.a.tick(lambda:[event()])["enqueued"], 0)
        self.assertEqual(len(self.s.pending()), 1)

    def test_pause_survives_store_reopen(self):
        self.command("PAUSE")
        other = Store(self.root, host="mini", clock=lambda:self.now)
        try:
            read = Mock()
            self.assertEqual(Availability(other).tick(read)["status"], "PAUSED")
            read.assert_not_called()
        finally:
            other.close()

    def test_cancel_cannot_be_resumed_or_evaded_by_pause(self):
        self.command("CANCEL")
        for action in ("RESUME", "PAUSE"):
            with self.assertRaisesRegex(ValueError, "CANCELLED"):
                self.command(action)
        self.assertEqual(self.a.tick(Mock())["status"], "CANCELLED")

    def test_pause_resume_explicit_only(self):
        self.command("PAUSE"); self.command("RESUME")
        self.assertEqual(self.a.tick(lambda:[])["status"], "OBSERVED")

    def test_transient_recovery_is_bounded_across_ticks(self):
        read = Mock(side_effect=OSError("fixture"))
        self.assertEqual(self.a.tick(read)["status"], "BACKOFF")
        self.a.tick(read); self.assertEqual(read.call_count, 1)
        self.now += 31
        self.assertEqual(self.a.tick(read)["status"], "BLOCKED")
        self.now += 1000; self.a.tick(read); self.assertEqual(read.call_count, 2)
        self.command("PAUSE")
        with self.assertRaisesRegex(ValueError, "CHANGED_EVIDENCE"):
            self.command("RESUME")

    def test_transient_then_success(self):
        self.a.tick(Mock(side_effect=OSError("fixture"))); self.now += 31
        result = self.a.tick(lambda:[event()])
        self.assertEqual(result["status"], "OBSERVED"); self.assertEqual(result["failures"], 0)

    def test_invalid_evidence_never_retried(self):
        read = Mock(return_value=[{"eventDigest":"bad"}])
        self.assertEqual(self.a.tick(read)["status"], "BLOCKED")
        self.now += 31; self.a.tick(read); read.assert_called_once()

    def test_interrupted_read_is_counted_after_lease_expiry(self):
        lease = self.s.acquire("blueprint-gate1", "crashed", ttl=1)
        with self.s.transaction():
            row=self.a.get("blueprint-gate1"); row.update(inflight=True, attempts=1)
            self.a.save("blueprint-gate1", row)
        with self.assertRaisesRegex(ValueError, "BUSY"):
            self.a.tick(Mock())
        self.now += 2
        read=Mock(return_value=[])
        self.assertEqual(self.a.tick(read)["status"], "BACKOFF"); read.assert_not_called()
        self.now += 31; self.a.tick(read); read.assert_called_once()

    def test_owner_lease_blocks_other_instance(self):
        self.s.acquire("blueprint-gate1", "first")
        with self.assertRaisesRegex(ValueError, "BUSY"):
            self.a.tick(Mock())

    def test_observer_hold_does_not_advance_lean_cursor(self):
        from lean import front_run
        for state in ("PAUSED", "CANCELLED", "BLOCKED", "BACKOFF"):
            with patch("supervisor.coordinator.front_run_subscription", return_value={"status":state}), patch.object(front_run.chase,"poll_active") as poll:
                self.assertFalse(front_run.front_run()["ok"]); poll.assert_not_called()

    def test_partition_cannot_be_mini_writer(self):
        box=Store(Path(self.temp.name)/"box",host="box",role="box")
        try:
            with self.assertRaisesRegex(ValueError,"BOX_PARTITION"):
                Availability(box).tick(Mock())
            self.assertEqual(Availability(box).tick(lambda:[],domain="box-mirror")["dispatches"],0)
        finally:
            box.close()

    def test_observer_never_claims_product_or_model(self):
        result=self.a.tick(lambda:[event()])
        self.assertFalse(result["green"]); self.assertEqual(result["modelCalls"],0)
        self.assertEqual(result["dispatches"],0)
