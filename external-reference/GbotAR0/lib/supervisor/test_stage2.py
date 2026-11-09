"""Leased, nonconsuming observation and notification recovery proofs."""
import tempfile
import contextlib
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from supervisor.coordinator import capture, collect_lean
from supervisor.store import Store
from tower.storage import atomic_json, digest


def event(cid="C0", token="a"):
    return {"schema": "gbotar0.lean.poll/2.0", "chaseId": cid, "eventDigest": token * 64,
            "status": "DONE", "receipt": {"path": "/fixture/result.json", "sha256": "b" * 64}, "speak": False}


class CoordinatorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "observer"
        self.now = 1000
        self.store = Store(self.root, host="fixture-mini", clock=lambda: self.now)
        self.addCleanup(self.store.close)

    def test_duplicate_snapshot_one_notification(self):
        self.assertEqual(capture(self.store, [event()])["enqueued"], 1)
        self.assertEqual(capture(self.store, [event()])["enqueued"], 0)
        self.assertEqual(len(self.store.pending()), 1)

    def test_same_evidence_separate_chase_subjects(self):
        capture(self.store, [event("C0"), event("G0")])
        self.assertEqual(len(self.store.pending()), 2)

    def test_outbox_survives_lost_delivery_and_reopen(self):
        capture(self.store, [event()])
        other = Store(self.root, host="fixture-mini", clock=lambda: self.now)
        try:
            self.assertEqual(len(other.pending()), 1)
        finally:
            other.close()

    def test_ack_is_explicit_and_recipient_bound(self):
        eid = capture(self.store, [event()])["events"][0]["eventId"]
        lease = self.store.acquire("blueprint-gate1", "fixture")
        with self.assertRaisesRegex(ValueError, "ACK_SCOPE"):
            self.store.acknowledge(lease, eid, "Other", "c" * 64)
        self.store.acknowledge(lease, eid, "Face", "c" * 64)
        self.assertEqual(self.store.pending(), [])
        with self.assertRaisesRegex(ValueError, "ACK_RECEIPT_CONFLICT"):
            self.store.acknowledge(lease, eid, "Face", "d" * 64)

    def test_only_one_lease_domain(self):
        self.store.acquire("blueprint-gate1", "first")
        with self.assertRaisesRegex(ValueError, "BUSY"):
            self.store.acquire("blueprint-gate1", "second")
        self.assertEqual(self.store.acquire("capp0-courier", "other")["domain"], "capp0-courier")

    def test_expiry_fences_old_writer(self):
        old = self.store.acquire("blueprint-gate1", "first", ttl=1)
        self.now += 2
        current = self.store.acquire("blueprint-gate1", "second")
        self.assertGreater(current["epoch"], old["epoch"])
        with self.assertRaisesRegex(ValueError, "STALE"):
            self.store.enqueue(old, event())
        self.store.enqueue(current, event())

    def test_box_cannot_acquire_mini_domain(self):
        box = Store(Path(self.temp.name) / "box", host="fixture-box", role="box")
        try:
            with self.assertRaisesRegex(ValueError, "BOX_PARTITION"):
                box.acquire("blueprint-gate1", "box")
            self.assertEqual(capture(box, [event()], domain="box-mirror")["dispatches"], 0)
        finally:
            box.close()

    def test_invalid_event_cannot_enqueue(self):
        bad = event(); bad["eventDigest"] = "short"
        with self.assertRaisesRegex(ValueError, "BOUND_LEAN"):
            capture(self.store, [bad])
        self.assertEqual(self.store.pending(), [])

    def test_existing_cursor_is_never_consumed(self):
        chase = Mock()
        chase.watch_ids.return_value = ["old-complete", "new"]
        chase.poll_once.return_value = event()
        self.assertEqual(len(collect_lean(chase)), 2)
        chase.watch_ids.assert_called_once_with(include_done=True)
        self.assertTrue(all(call.kwargs == {"persist": False} for call in chase.poll_once.call_args_list))

    def test_host_rebind_denied(self):
        with self.assertRaisesRegex(ValueError, "HOST_ROLE"):
            Store(self.root, host="other-host")

    def test_readback_is_not_product_pass(self):
        result = capture(self.store, [event()])
        self.assertFalse(result["productPass"])
        self.assertFalse(result["green"])
        self.assertEqual(result["modelCalls"], 0)

    def test_release_fences_prior_token(self):
        old = self.store.acquire("capp0-courier", "same")
        self.store.release(old)
        current = self.store.acquire("capp0-courier", "same")
        self.assertNotEqual(old["token"], current["token"])
        with self.assertRaisesRegex(ValueError, "STALE"):
            self.store.check(old)

    def test_real_front_run_subscription_recovers_consumed_watch(self):
        from lean import chase, front_run
        root = Path(self.temp.name) / "tower"; root.mkdir()
        state = root / "state/lean"
        with contextlib.ExitStack() as stack:
            for k, v in {"HOME": root, "STATE": state, "CHASE_DIR": state / "chases", "PING_DIR": state / "pings", "NOW": state / "NOW.json"}.items():
                stack.enter_context(patch.object(chase, k, v))
            stack.enter_context(patch.object(chase, "_wt", return_value=None))
            pin = root / "pin.json"; atomic_json(pin, {"fixture": True})
            result = root / "result.json"
            chase.start_chase(chase_id="fixture", run_id="run", pin_path=str(pin), expect_sha=digest(pin), receipt_path=str(result))
            atomic_json(result, {"runId": "run", "status": "PASS"})
            chase.poll_once("fixture")  # Existing Face cursor consumed before subscription.
            card_sha = digest(state / "chases/fixture.json")
            import socket
            atomic_json(root / "state/supervisor/OBSERVER_BIND.json", {
                "schema": "gbotar0.supervisor.observer-bind/1.0", "root": str(root), "host": socket.gethostname(),
                "mode": "OBSERVE_ONLY", "clock": "EXISTING_LEAN_FRONT_RUN", "domain": "blueprint-gate1", "blueprintSha256": digest(pin)})
            atomic_json(root / "state/supervisor/ROLLOUT_HEAD.json", {
                "id": "CAPP0-GBOTAR0-SUPERVISOR-ROLLOUT-HEAD", "currentStage": 2,
                "blueprint": {"path": "pin.json", "sha256": digest(pin)}})
            first = front_run.front_run()
            self.assertEqual(first["supervisor"]["enqueued"], 1)
            self.assertEqual(front_run.front_run()["supervisor"]["enqueued"], 0)
            self.assertEqual(card_sha, digest(state / "chases/fixture.json"))
            observer = Store(root / "state/supervisor/observer")
            try:
                self.assertEqual(len(observer.pending()), 1)
            finally:
                observer.close()

    def test_look_and_clock_stop_never_subscribe(self):
        from lean import front_run
        with patch("supervisor.coordinator.front_run_subscription") as subscribe, \
             patch.object(front_run.chase, "poll_active", return_value={"ok": True}):
            front_run.front_run(look=True)
            front_run.front_run(clock_stop=True)
        subscribe.assert_not_called()

    def test_subscription_error_preserves_original_cursor(self):
        from lean import front_run
        with patch("supervisor.coordinator.front_run_subscription", side_effect=ValueError("fixture drift")), \
             patch.object(front_run.chase, "poll_active") as poll:
            self.assertFalse(front_run.front_run()["ok"])
        poll.assert_not_called()
