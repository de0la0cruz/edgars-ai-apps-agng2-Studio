"""Offline adversarial controls for delivery evidence and false ER debt."""
import contextlib
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from router import delivery, proof
from router.delivery_evidence import effective_delivery, tail_observed, typed_confirmed
from measure.chase import _latest_delivery_for_lane, _owes_er, chase_wave_lanes


def confirmed(**changes):
    return dict(dict(message_id="IR.A1.fixture", to_lane="A1", pane="fixture-pane",
                     lifecycle="INJECTED", tty_typed=True, cli_confirmed=True, rc=0), **changes)


class EvidenceTests(unittest.TestCase):
    def test_strict_confirmed_positive(self):
        self.assertTrue(typed_confirmed(confirmed()))

    def test_missing_false_string_and_nonzero_fail_closed(self):
        for key in ("tty_typed", "cli_confirmed", "rc"):
            for bad in (None, False, "true", "0", 1):
                with self.subTest(key=key, bad=bad):
                    self.assertFalse(typed_confirmed(confirmed(**{key: bad})))

    def test_failed_label_cannot_become_confirmed(self):
        self.assertFalse(typed_confirmed(confirmed(lifecycle="TERMINAL_FAIL")))

    def test_force_claimed_injected_is_spool(self):
        raw = dict(message_id="IR.A1.old", lifecycle="INJECTED", cli_confirmed=True)
        view = effective_delivery(raw)
        self.assertEqual(view["lifecycle"], "SPOOL_ONLY")
        self.assertEqual(view["reported_lifecycle"], "INJECTED")
        self.assertFalse(view["er_write_eligible"])
        self.assertEqual(raw["lifecycle"], "INJECTED")

    def test_projection_is_idempotent(self):
        raw = dict(lifecycle="INJECTED", observed=True, cli_confirmed=True)
        self.assertEqual(effective_delivery(raw), effective_delivery(effective_delivery(raw)))

    def test_rc4_no_er_debt(self):
        view = effective_delivery(confirmed(rc=4, lifecycle="TERMINAL_FAIL"))
        self.assertFalse(_owes_er(view["lifecycle"], "ABSENT")[0])

    def test_inbox_success_does_not_confirm(self):
        view = effective_delivery(dict(lifecycle="INJECTED", rc=0, stdout='{"ok":true,"inbox_path":"x"}'))
        self.assertFalse(view["delivery_confirmed"])

    def test_actual_send_missing_tail_is_unknown_no_resend(self):
        view = effective_delivery(dict(source="gbotar0.tty_inject", also_inbox=False, rc=0))
        self.assertEqual(view["lifecycle"], "EFFECT_UNKNOWN")
        self.assertFalse(view["auto_resend_allowed"])

    def test_legacy_observed_boolean_not_proof(self):
        for raw in (confirmed(observed=True), confirmed(observed=False)):
            self.assertIsNone(effective_delivery(raw)["observed"])

    def test_tail_observation_binding(self):
        record = confirmed(source="gbotar0.tty_inject")
        record["tail_observation"] = dict(schema="gbotar0.tty-tail-observation/1.0",
            message_id=record["message_id"], pane=record["pane"], at="2026-09-15T14:00:00Z",
            method="LEGACY_CARD_TAIL_MATCH", tail_sha256="a"*64, typed_body_sha256="b"*64)
        self.assertTrue(tail_observed(record))
        self.assertTrue(effective_delivery(record)["observed"])
        for key, bad in (("pane", "other"), ("message_id", "other"), ("tail_sha256", "a"*63), ("method", "caller_boolean")):
            with self.subTest(key=key):
                altered = {**record, "tail_observation": {**record["tail_observation"], key: bad}}
                self.assertFalse(tail_observed(altered))

    def test_received_is_not_missing_ack_or_terminal(self):
        for state in ("RECEIVED", "EXECUTING", "WAITING"):
            self.assertEqual(_owes_er("RECORDED", state), (False, None))
        self.assertFalse(proof.execution_proven({"lifecycle": "RECEIVED"}))
        self.assertEqual(_owes_er("RECORDED", "ABSENT"), (True, "ER_ABSENT"))

    def test_unconfirmed_never_owes(self):
        for state in ("SPOOL_ONLY", "EFFECT_UNKNOWN", "TERMINAL_FAIL", "ABSENT", "DELIVERY_UNRECORDED"):
            self.assertEqual(_owes_er(state, "ABSENT"), (False, None))

    def test_last_send_cannot_upgrade_unconfirmed_or_wrong_card(self):
        with patch.object(proof, "last_send_typed", return_value=True):
            self.assertFalse(proof.delivery_typed({"message_id": "IR.A1.fixture", "cli_confirmed": True}))
            self.assertFalse(proof.delivery_typed(confirmed(), "IR.A1.other"))


class FileProjectionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def test_record_rejects_injected_even_force_ok(self):
        with contextlib.ExitStack() as stack:
            for key, path in dict(HOME=self.root, RECEIPTS=self.root/"receipts",
                                  BY_TARGET=self.root/"receipts/by_target", LAST_SEND=self.root/"LAST_SEND.json").items():
                stack.enter_context(patch.object(delivery, key, path))
            enroll = stack.enter_context(patch("lean.front_run.enroll_delivery"))
            raw = dict(message_id="IR.A1.fixture", to_lane="A1", lifecycle="INJECTED",
                       rc=0, cli_confirmed=True, observed=True)
            result = delivery.record_delivery(raw, force_delivery="OK")
            saved = json.loads(Path(result["delivery_path"]).read_text())
            self.assertEqual(result["lifecycle"], "SPOOL_ONLY")
            self.assertEqual(saved["lifecycle"], "SPOOL_ONLY")
            self.assertFalse(saved["tty_typed"])
            self.assertIsNone(saved["observed"])
            enroll.assert_not_called()

    def test_pointer_cannot_upgrade_raw_receipt(self):
        receipts = self.root/"state/router/receipts"
        (receipts/"by_target").mkdir(parents=True)
        path = receipts/"IR.A1.fixture.delivery.json"
        path.write_text(json.dumps(dict(message_id="IR.A1.fixture", to_lane="A1", lifecycle="INJECTED")))
        before = hashlib.sha256(path.read_bytes()).hexdigest()
        (receipts/"by_target/A1.latest.json").write_text(json.dumps(dict(
            lifecycle="INJECTED", delivery_path=str(path), cli_confirmed=True)))
        view = _latest_delivery_for_lane(self.root, "A1", None)
        self.assertEqual(view["lifecycle"], "SPOOL_ONLY")
        self.assertEqual(before, hashlib.sha256(path.read_bytes()).hexdigest())

    def test_chase_spool_vs_confirmed_and_execution_pending(self):
        wave = dict(open=True, id="fixture", assignments=[{"lane": "A1"}])
        for raw, er, debt, pending, backlog in (
            ({"message_id":"IR.A1.fixture", "lifecycle":"INJECTED"}, {"present":False}, 0, 0, 1),
            (confirmed(), {"present":False}, 1, 0, 0),
            (confirmed(), {"present":True, "lifecycle":"RECEIVED"}, 0, 1, 0),
        ):
            with patch("measure.chase._latest_delivery_for_lane", return_value=effective_delivery(raw)), \
                 patch("measure.chase._execution_receipt", return_value=er), \
                 patch("measure.chase._ack_seen", return_value={}):
                view = chase_wave_lanes(self.root, wave=wave, worktree=None)
                self.assertEqual(view["who_owes_n"], debt)
                self.assertEqual(view["execution_pending_n"], pending)
                self.assertEqual(view["router_backlog_n"], backlog)

    def test_front_run_does_not_enroll_unconfirmed(self):
        from lean.front_run import enroll_delivery
        with patch("lean.front_run.state_lock", side_effect=AssertionError("no writes")):
            result = enroll_delivery({"message_id":"IR.A1.fixture", "cli_confirmed":True}, self.root/"x")
        self.assertEqual(result["status"], "UNCONFIRMED_DELIVERY_NO_ER_WATCH")


if __name__ == "__main__":
    unittest.main()
