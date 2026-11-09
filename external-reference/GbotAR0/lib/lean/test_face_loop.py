"""Fixture-only Face loop integration: no lanes, UI, provider or worktree effects."""
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from lean import beats, chase, cli, courier, front_run
from tower.storage import atomic_json, digest, read_json


class FaceLoop(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.state = self.root / "state/lean"
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        for key, val in {"HOME": self.root, "STATE": self.state, "CHASE_DIR": self.state / "chases",
                         "PING_DIR": self.state / "pings", "NOW": self.state / "NOW.json"}.items():
            stack.enter_context(patch.object(chase, key, val))
        stack.enter_context(patch.object(chase, "_wt", return_value=None))
        self.pin = self.root / "pin.json"
        atomic_json(self.pin, {"contract": "fixture-only"})

    def start(self, cid="C0", **kw):
        return chase.start_chase(chase_id=cid, run_id="run-1", pin_path=str(self.pin), expect_sha=digest(self.pin),
                                 receipt_path=str(self.root / f"{cid}.json"), **kw)

    def terminal(self, cid="C0", **kw):
        atomic_json(self.root / f"{cid}.json", {"runId": "run-1", "status": "PASS", **kw})

    def test_four_out_of_order(self):
        for cid in ("C0", "G0", "C1", "G1"):
            self.assertTrue(self.start(cid)["ok"])
        self.assertFalse(front_run.front_run()["speak"])
        self.terminal("G1", evidenceClass="ZERO_WRITES", durableAdmission=False)
        got = front_run.front_run()
        self.assertEqual([e["chaseId"] for e in got["events"]], ["G1"])
        self.assertFalse(got["events"][0]["authorityChanged"])
        self.assertEqual(chase.watch_ids(), ["C0", "G0", "C1"])
        self.assertFalse(front_run.front_run()["speak"])
        for cid in ("C1", "C0", "G0"):
            self.terminal(cid)
        self.assertEqual(len(front_run.front_run()["events"]), 3)
        self.assertEqual(chase.watch_ids(), [])

    def test_now_prose_preserved(self):
        atomic_json(chase.NOW, {"P9": "historic", "nextExact": "do not replace"})
        self.start(); self.terminal(); chase.poll_once("C0")
        self.assertEqual(read_json(chase.NOW)["nextExact"], "do not replace")
        self.assertEqual(read_json(chase.NOW)["activeChaseIds"], [])

    def test_nonterminal_quiet(self):
        self.start()
        for status in ("RECEIVED", "EXECUTING", "WAITING"):
            self.terminal(status=status)
            self.assertFalse(front_run.front_run()["speak"])

    def test_wrong_run_then_repair(self):
        self.start(); self.terminal(runId="wrong")
        first = front_run.front_run()
        self.assertEqual(first["events"][0]["status"], "BLOCKED")
        self.assertFalse(front_run.front_run()["speak"])
        self.terminal()
        self.assertEqual(front_run.front_run()["events"][0]["status"], "DONE")

    def test_ir_lane_exact(self):
        self.start(ir="IR.C0.one", lane="C0")
        for mid, lane in (("wrong", "C0"), ("IR.C0.one", "G0")):
            self.terminal(message_id=mid, lane=lane)
            self.assertFalse(chase.poll_once("C0", persist=False)["ok"])

    def test_expected_terminal_class(self):
        self.start(expected_terminal_class="TERMINAL_PASS"); self.terminal()
        self.assertIn("TERMINAL_CLASS_MISMATCH", chase.poll_once("C0")["sentence"])

    def test_detached_sha_wait_then_drift(self):
        sidecar = self.root / "receipt.sha256"
        self.start(receipt_sha_path=str(sidecar)); self.terminal()
        self.assertFalse(chase.poll_once("C0")["speak"])
        sidecar.write_text(digest(self.root / "C0.json") + "\n")
        self.assertEqual(chase.poll_once("C0")["status"], "DONE")
        self.terminal(extra=True)
        self.assertEqual(chase.poll_once("C0")["status"], "BLOCKED")

    def test_clock_stop_no_cursor(self):
        with patch.object(chase, "poll_once") as poll:
            self.assertEqual(front_run.front_run(clock_stop=True)["status"], "CLOCK_STOP")
        poll.assert_not_called()
        self.assertFalse(self.state.exists())

    def test_look_does_not_ack(self):
        self.start(); self.terminal()
        before = digest(chase.CHASE_DIR / "C0.json")
        self.assertTrue(front_run.front_run(look=True)["speak"])
        self.assertEqual(before, digest(chase.CHASE_DIR / "C0.json"))
        self.assertTrue(front_run.front_run()["speak"])

    def test_cli_unchanged_stdout_empty(self):
        self.start()
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(cli.main(["front-run"]), 0)
        self.assertEqual(out.getvalue(), "")

    def test_cli_stable_blocker_stdout_empty(self):
        self.start(); self.terminal(runId="bad"); front_run.front_run()
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(cli.main(["poll"]), 1)
        self.assertEqual(out.getvalue(), "")

    def test_sequence_only_polls(self):
        from sequences import cli as sequence
        with patch.object(front_run, "front_run", return_value={"ok": True}) as poll:
            self.assertTrue(sequence.run_front_run(act=False, key="C0")["ok"])
        poll.assert_called_once_with(key="C0", look=True)

    def watchset(self, bad=False):
        path = self.root / "set.json"
        rows = [{"id": cid, "runId": "run-1", "pin": {"path": str(self.pin), "sha256": digest(self.pin)},
                 "receipt": {"path": str(self.root / f"{cid}.json")}} for cid in ("C0", "G0")]
        if bad:
            rows[1]["pin"]["sha256"] = "0" * 64
        atomic_json(path, {"schema": "gbotar0.lean.watchset/1.0", "watches": rows})
        return path

    def test_watchset_preview(self):
        path = self.watchset()
        self.assertEqual(front_run.register_set(path, digest(path))["status"], "PREVIEW")
        self.assertFalse(self.state.exists())

    def test_watchset_all_validate_before_any_card(self):
        path = self.watchset(bad=True)
        self.assertFalse(front_run.register_set(path, digest(path), act=True)["ok"])
        self.assertFalse(chase.CHASE_DIR.exists())

    def test_watchset_idempotent(self):
        path = self.watchset()
        for _ in range(2):
            self.assertTrue(front_run.register_set(path, digest(path), act=True)["ok"])
        self.assertEqual(chase.watch_ids(), ["C0", "G0"])

    def test_delivery_contract_no_guessed_sha(self):
        mid = "IR.C0.fixture"
        p = self.root / "state/router/receipts" / f"{mid}.delivery.json"
        data = {"message_id": mid, "to_lane": "C0", "cli_confirmed": True, "tty_typed": True, "rc": 0}
        atomic_json(p, data)
        watch = front_run.enroll_delivery(data, p)
        self.assertIsNone(watch["receipt"]["sha256"])
        contract = read_json(Path(watch["pin"]["path"]))
        self.assertEqual(contract["expectedTerminalClass"], "TERMINAL_PASS")
        self.assertEqual(chase.poll_once(mid)["deliveryStage"], "TYPED_NOT_EXECUTED")
        self.assertFalse(chase.poll_once(mid)["speak"])
        self.assertTrue(front_run.enroll_delivery(data, p)["reused"])

    def test_router_er_exact_proof_and_timestamp_quiet(self):
        self.start(ir="IR.C0.one", lane="C0")
        proof = self.root / "proof.txt"; proof.write_text("scoped evidence")
        er = {"schema": "gbotar0.execution_receipt/1.0", "message_id": "IR.C0.one", "lane": "C0",
              "lifecycle": "TERMINAL_PASS", "evidence_path": str(proof), "evidence_sha": digest(proof)}
        atomic_json(self.root / "C0.json", er)
        self.assertTrue(chase.poll_once("C0")["speak"])
        atomic_json(self.root / "C0.json", {**er, "at": "later"})
        self.assertFalse(chase.poll_once("C0")["speak"])
        proof.write_text("drift")
        self.assertEqual(chase.poll_once("C0")["status"], "BLOCKED")

    def test_close_unknown_no_db(self):
        self.start()
        report = front_run.close_report()
        self.assertFalse(report["savingsClaimed"])
        self.assertEqual(report["runs"][0]["report"]["reason"], "RUN_NOT_RECORDED")
        self.assertFalse((self.root / "state/efficiency").exists())

    def test_second_look_explicit_after_match_once(self):
        self.start()
        with self.assertRaises(ValueError):
            beats.second_look("wave", ["C0"], act=True)
        self.terminal()
        got = beats.second_look("wave", ["C0"], act=True)
        self.assertFalse(got["beat"]["executed"])
        self.assertEqual(got["beat"]["modelCalls"], 0)
        self.assertFalse(beats.second_look("wave", ["C0"], act=True)["speak"])

    def test_holds_fresh_once_no_edit(self):
        p = self.root / "state/HOLDS.json"; atomic_json(p, {"holds": []})
        h = digest(p)
        measure = Mock(return_value={"measured_at": "now", "digest": "a" * 64, "reuse": False, "rows": []})
        self.assertEqual(beats.after_holds(h, measure_fn=measure)["status"], "PREVIEW")
        self.assertEqual(beats.after_holds(h, act=True, measure_fn=measure)["status"], "MEASURED_NOT_ADMITTED")
        self.assertEqual(beats.after_holds(h, act=True, measure_fn=measure)["status"], "UNCHANGED")
        measure.assert_called_once_with(force=True, read_only=True)
        self.assertEqual(digest(p), h)

    def test_holds_race_no_ack(self):
        p = self.root / "state/HOLDS.json"; atomic_json(p, {"holds": []})
        def racing(**kw):
            atomic_json(p, {"holds": ["new"]})
            return {"measured_at": "now", "digest": "a" * 64}
        with self.assertRaises(ValueError):
            beats.after_holds(digest(p), act=True, measure_fn=racing)
        self.assertFalse((self.state / "AFTER_HOLDS.json").exists())

    def test_holds_refuses_foreign_measure_home(self):
        import sys
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "measure"))
        from measure import engine
        p = self.root / "state/HOLDS.json"; atomic_json(p, {"holds": []})
        with patch.object(engine, "HOME", self.root / "foreign"), patch.object(engine, "measure") as measure:
            with self.assertRaisesRegex(ValueError, "HOME_MISMATCH"):
                beats.after_holds(digest(p), act=True)
        measure.assert_not_called()

    def courier_data(self, status):
        proof = self.root / "courier.md"; proof.write_text(status)
        return {"file": str(self.pin), "fileSha256": digest(self.pin), "receipt": str(proof),
                "receiptSha256": digest(proof), "lifecycle": status, "needle": "fixture"}

    def test_false_paste_is_not_completion(self):
        result = courier.record_courier(self.courier_data("FALSE_PASTE_LANDED"))
        got = chase.poll_once(result["watch"]["chaseId"])
        self.assertEqual(got["status"], "BLOCKED")
        self.assertFalse(got["authorityChanged"])

    def test_staged_composer_requires_attention_once(self):
        result = courier.record_courier(self.courier_data("COMPOSER_STAGED"))
        cid = result["watch"]["chaseId"]
        self.assertEqual(chase.poll_once(cid)["status"], "BLOCKED")
        self.assertFalse(chase.poll_once(cid)["speak"])

    def test_courier_requires_exact_verification(self):
        with self.assertRaises((OSError, ValueError)):
            courier.record_courier(self.courier_data("VERIFIED_BUBBLE"))

    def test_courier_match_is_not_execution(self):
        data = self.courier_data("VERIFIED_BUBBLE")
        shot = self.root / "shot"; shot.write_text("fixture pixels")
        verify = self.root / "verify.json"
        atomic_json(verify, {"schema": "gbotar0.capp0.verify/1.0", "verifiedBubble": True,
                            "needle": "fixture", "shot": str(shot), "shotSha256": digest(shot)})
        data.update(verifyReceipt=str(verify), shot=str(shot))
        got = courier.record_courier(data)
        event = chase.poll_once(got["watch"]["chaseId"])
        self.assertEqual(event["status"], "DONE")
        self.assertEqual(event["sentence"], "COURIER_BUBBLE_VERIFIED_NOT_CAPP0_EXECUTION")

    def test_cli_help_no_measures(self):
        with contextlib.redirect_stdout(io.StringIO()), patch.object(cli, "after_holds") as measure:
            self.assertEqual(cli.main(["after-holds", "--act", "--help"]), 0)
        measure.assert_not_called()

    def test_engine_read_only_skips_local_renders_and_reconcile(self):
        import sys
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "measure"))
        from measure import engine
        import holds, inboxes, reconcile
        with contextlib.ExitStack() as stack:
            stack.enter_context(patch.object(engine, "load_bind", return_value={"worktree": str(self.root), "sealed_node_home": "fixture"}))
            stack.enter_context(patch.object(engine, "load_probes", return_value={"sectors": []}))
            stack.enter_context(patch.object(engine, "load_holds", return_value=[]))
            stack.enter_context(patch.object(holds, "load_holds_registry", return_value={"holds": []}))
            stack.enter_context(patch.object(inboxes, "measure_inboxes", return_value={}))
            a = stack.enter_context(patch.object(holds, "write_holds_md"))
            b = stack.enter_context(patch.object(inboxes, "write_inboxes"))
            c = stack.enter_context(patch.object(reconcile, "persist_reconcile_digest"))
            result = engine.measure(read_only=True)
        self.assertTrue(result["digest"])
        self.assertTrue(result["notActivation"])
        a.assert_not_called(); b.assert_not_called(); c.assert_not_called()

    def test_delivery_hook_enrolls_without_another_fan(self):
        from router import delivery
        with contextlib.ExitStack() as stack:
            for name, value in {"HOME": self.root, "RECEIPTS": self.root / "state/router/receipts",
                                "BY_TARGET": self.root / "state/router/receipts/by_target",
                                "LAST_SEND": self.root / "state/router/LAST_SEND.json"}.items():
                stack.enter_context(patch.object(delivery, name, value))
            result = delivery.record_delivery({"message_id": "IR.C1.fan", "to_lane": "C1", "runId": "wave-1",
                                               "rc": 0, "at": "now", "cli_confirmed": True, "tty_typed": True})
        self.assertTrue(result["leanWatch"]["ok"])
        self.assertEqual(chase.watch_ids(), ["IR.C1.fan"])
        self.assertEqual(read_json(chase.CHASE_DIR / "IR.C1.fan.json")["runId"], "wave-1")
