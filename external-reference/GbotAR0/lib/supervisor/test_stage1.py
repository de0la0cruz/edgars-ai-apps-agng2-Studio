"""Stage 1 regression proofs only. No provider, pane, timer or network effects."""
import contextlib
import hashlib
import io
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, patch

from supervisor import admission, legacy_seat
from throughput import budget, chase, parallel

ROOT = Path(__file__).resolve().parents[2]
NOW = datetime(2026, 9, 13, 20, 0, tzinfo=timezone.utc)
DENY = {"admission": "DENY", "authorityGranted": False, "reason": "TEST_BUDGET_DENY"}


def snapshot(**changes):
    return {"schema": "gbotar0.sli/1.0", "at": NOW.isoformat(),
            **{key: 0 for key in budget.METRICS}, **changes}


class Fixture(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="supervisor-stage1-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.sli = self.root / "state/sli/LATEST.json"

    def write_raw(self, raw):
        self.sli.parent.mkdir(parents=True, exist_ok=True)
        self.sli.write_text(raw)


class BudgetTests(Fixture):
    def test_missing_is_unknown_not_zero(self):
        data = budget.load_sli(self.root)
        self.assertTrue(all(data[key] is None for key in budget.METRICS))
        self.assertEqual(budget.autonomous_block(self.root)["admission"], "DENY")
        self.assertFalse(self.sli.exists())

    def test_malformed_and_nonobject_deny(self):
        for raw in ("{broken", "[]", "null", '"value"'):
            with self.subTest(raw=raw):
                self.write_raw(raw)
                self.assertEqual(budget.autonomous_block(self.root)["admission"], "DENY")

    def test_bounded_read(self):
        self.write_raw(" " * 65537)
        self.assertEqual(budget.load_sli(self.root)["reason"], "OVERSIZED_TELEMETRY")

    def test_symlink_rejected(self):
        target = self.root / "other.json"
        target.write_text(json.dumps(snapshot()))
        self.sli.parent.mkdir(parents=True)
        self.sli.symlink_to(target)
        self.assertEqual(budget.load_sli(self.root)["reason"], "SYMLINK_TELEMETRY")

    def test_complete_clear_is_not_a_new_authority(self):
        self.assertEqual(budget.assess_sli(snapshot(), now=NOW), {"status": "KNOWN_CLEAR", "reasons": []})
        with patch.object(budget, "load_sli", return_value=snapshot(at=budget._now())):
            self.assertIsNone(budget.autonomous_block(self.root))

    def test_invalid_metric_values(self):
        for value in (None, True, False, "0", -1, float("nan"), float("inf"), 10 ** 1000):
            with self.subTest(value_type=type(value).__name__):
                self.assertEqual(budget.assess_sli(snapshot(measure_lie_rate=value), now=NOW)["status"], "UNKNOWN")

    def test_partial_metrics_deny(self):
        for key in budget.METRICS:
            data = snapshot(); data.pop(key)
            self.assertEqual(budget.assess_sli(data, now=NOW)["status"], "UNKNOWN")

    def test_stale_and_future_deny(self):
        stale = snapshot(at=(NOW - timedelta(seconds=901)).isoformat())
        future = snapshot(at=(NOW + timedelta(seconds=1)).isoformat())
        self.assertEqual(budget.assess_sli(stale, now=NOW)["status"], "STALE")
        self.assertEqual(budget.assess_sli(future, now=NOW)["status"], "UNKNOWN")
        self.assertEqual(budget.assess_sli(snapshot(at=(NOW - timedelta(seconds=900)).isoformat()), now=NOW)["status"], "KNOWN_CLEAR")

    def test_time_and_schema_required(self):
        for changes in ({"at": None}, {"at": "garbage"}, {"at": "2026-09-13T20:00:00"},
                        {"schema": "unbound"}, {"telemetryStatus": "UNKNOWN"}):
            self.assertEqual(budget.assess_sli(snapshot(**changes), now=NOW)["status"], "UNKNOWN")
        self.assertEqual(budget.assess_sli([], now=NOW)["status"], "UNKNOWN")

    def test_breach_thresholds(self):
        for key in budget.METRICS:
            value = 901 if key == "er_absent_p95" else 0.1
            self.assertEqual(budget.assess_sli(snapshot(**{key: value}), now=NOW)["status"], "BREACHED")

    def test_complete_atomic_write(self):
        value = budget.write_sli(self.root, **{key: 0 for key in budget.METRICS})
        self.assertEqual(json.loads(self.sli.read_text()), value)
        self.assertIsNone(budget.autonomous_block(self.root))

    def test_partial_cannot_refresh_old_values(self):
        self.write_raw(json.dumps(snapshot()))
        before = self.sli.read_bytes()
        with self.assertRaisesRegex(ValueError, "COMPLETE_METRIC"):
            budget.write_sli(self.root, measure_lie_rate=0)
        self.assertEqual(self.sli.read_bytes(), before)

    def test_bad_write_has_no_effect(self):
        with self.assertRaisesRegex(ValueError, "INVALID_METRIC"):
            budget.write_sli(self.root, **{key: None for key in budget.METRICS})
        self.assertFalse(self.sli.exists())

    def test_gate_exception_denies(self):
        with patch.object(budget, "freeze_move", side_effect=RuntimeError("fixture")):
            self.assertEqual(budget.autonomous_block(self.root)["reason"], "AUTONOMOUS_ADMISSION_CHECK_FAILED")


class GuidingBindTests(Fixture):
    def test_pin_and_all_boundaries(self):
        bind = admission.guiding_bind()
        raw = (ROOT / admission.BIND_REL).read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(), admission.BIND_SHA256)
        self.assertEqual(bind["admittedCodeStage"], 1)
        self.assertEqual(bind["coordinatorLeasesPerDomain"], 1)
        self.assertEqual(set(bind["domains"]), {"blueprint-gate1", "capp0-courier", "box-mirror"})
        for key in ("supervisorEnabled", "effectExecutionEnabled", "modelReviewEnabled", "newPollerAllowed", "liveSpineMutationAllowed", "green", "conveysNewAuthority"):
            self.assertFalse(bind[key], key)
        self.assertEqual(bind["unknownBudgetAdmission"], "DENY_AUTONOMOUS_EFFECTS")
        self.assertEqual(bind["telemetryMaxAgeSeconds"], budget.MAX_TELEMETRY_AGE_S)
        for law in ("INJECTED!=DONE", "RECEIVED!=DONE", "PASTE_LANDED!=SIGNED", "LIVE!=GREEN", "CUSTODY_BIND!=CONSUMABLE_LEASE", "FRONT_RUN_MATCH!=PRODUCT_PASS", "UNKNOWN!=0"):
            self.assertIn(law, bind["hardPredicates"])

    def test_each_supervisor_effect_denied(self):
        for effect in ("PROVIDER_LAUNCH", "GROK_WAKE", "INSTALL_SERVICE", "RETRY", "REVIEW", "MINI_WRITE"):
            result = admission.effect_admission(effect)
            self.assertEqual(result["admission"], "DENY")
            self.assertFalse(result["authorityGranted"])
            self.assertEqual(result["grokWakeReturn"], "INTEGRATION_BLOCKED_UNTIL_MACHINE_READABLE_PROOF")

    def test_missing_drift_and_oversized_bind_fail_closed(self):
        path = self.root / admission.BIND_REL
        self.assertEqual(admission.effect_admission("START", root=self.root)["reason"], "GUIDING_BIND_INVALID")
        path.parent.mkdir(parents=True)
        for raw in (b"{}", (ROOT / admission.BIND_REL).read_bytes() + b" ", b" " * 16385):
            path.write_bytes(raw)
            self.assertEqual(admission.effect_admission("START", root=self.root)["reason"], "GUIDING_BIND_INVALID")

    def test_symlink_bind_fail_closed(self):
        path = self.root / admission.BIND_REL
        path.parent.mkdir(parents=True)
        target = self.root / "bind.json"; target.write_bytes((ROOT / admission.BIND_REL).read_bytes())
        path.symlink_to(target)
        self.assertEqual(admission.effect_admission("START", root=self.root)["reason"], "GUIDING_BIND_INVALID")

    def test_legacy_no_act_or_act_never_starts_or_reads_brief(self):
        for provider in ("Grok", "Codex", "Claude"):
            for extra in ([], ["--act"]):
                with contextlib.redirect_stdout(io.StringIO()) as out:
                    code = legacy_seat.main([provider, "/nonexistent/untrusted-brief", *extra])
                value = json.loads(out.getvalue())
                self.assertEqual(code, 2)
                self.assertEqual(value["status"], "BLOCKED")
                for key in ("processStarted", "processesStopped", "confirmationsSubmitted", "briefRead", "authorityGranted"):
                    self.assertFalse(value[key])

    def test_legacy_help_no_effect(self):
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SystemExit) as result:
            legacy_seat.main(["--help"])
        self.assertEqual(result.exception.code, 0)

    def test_legacy_wrappers_only_use_isolated_boundary(self):
        for name in ("seat-up.sh", "start-grok-tier-a.sh"):
            source = (ROOT / "scripts/tier-a" / name).read_text()
            self.assertIn('exec python3 -I -S "$ROOT/lib/supervisor/legacy_seat.py"', source)
            for forbidden in ("pkill", "kill-session", "send-keys", "--yolo", "skip-permissions", "dangerously"):
                self.assertNotIn(forbidden, source)


class DispatchTests(Fixture):
    def test_missing_budget_denies_before_router_observation(self):
        with patch.object(chase, "HOME", self.root), patch.object(parallel, "HOME", self.root), \
             patch("router.look.receipt_gap") as gap, patch("router.lane_wave.load_automation") as load:
            self.assertFalse(chase.chase_beat(act=True)["ok"])
            self.assertFalse(parallel.dispatch_unlocked()["ok"])
            gap.assert_not_called(); load.assert_not_called()
        self.assertFalse((self.root / "state").exists())

    def chase_fixture(self, gap, decisions):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        for attr, value in (("HOME", self.root), ("STATE", self.root / "state/throughput"),
                            ("STALL", self.root / "state/throughput/STALL.json"), ("VOCAL", ("C0",))):
            stack.enter_context(patch.object(chase, attr, value))
        stack.enter_context(patch.object(chase, "autonomous_block", side_effect=decisions))
        stack.enter_context(patch("router.look.receipt_gap", return_value=gap))
        stack.enter_context(patch("router.incoming.scan_lane", return_value={}))
        stack.enter_context(patch("router.triad_fire.triad_status", return_value={}))
        stack.enter_context(patch.object(chase, "dispatch_unlocked", return_value={"ok": True, "fired": []}))
        stack.enter_context(patch.object(chase, "record_act"))
        return stack

    def test_chase_rechecks_before_tty_effect(self):
        self.chase_fixture({"next": "tty_inject", "identity": {"message_id": "same-id"}, "proofs": {"delivery": {"present": True}}}, [None, DENY])
        with patch("router.tty_inject.tty_inject") as send:
            result = chase.chase_beat(act=True)
            self.assertFalse(result["ok"]); self.assertEqual(result["fires"], [])
            send.assert_not_called()

    def test_chase_rechecks_before_write_effect(self):
        self.chase_fixture({"next": "write_inject", "proofs": {"delivery": {"cli_confirmed": True}}}, [None, DENY])
        with patch("router.write_inject.write_inject") as send:
            self.assertFalse(chase.chase_beat(act=True)["ok"])
            send.assert_not_called()

    def test_repair_gate_exception_does_not_send(self):
        self.chase_fixture({"next": "lane_send", "identity": {"card": "MOVE", "lane": "C0"}, "proofs": {"delivery": {"failed": True}}}, [None])
        with patch.object(chase, "may_auto_fire", return_value=True), \
             patch("measure.andon.freeze_auto_move", side_effect=RuntimeError("fixture")), \
             patch("router.lane_send.lane_send") as send:
            result = chase.chase_beat(act=True)
            self.assertFalse(result["ok"])
            self.assertIn("ADMISSION_CHECK_FAILED", result["stalls"][0]["reason"])
            send.assert_not_called()

    def test_look_still_observes_without_budget(self):
        self.chase_fixture({"next": "STOP"}, [AssertionError("look requested admission")])
        result = chase.chase_beat(act=False)
        self.assertTrue(result["ok"])
        self.assertEqual(result["fires"], [])

    def test_valid_budget_keeps_existing_tty_guards(self):
        self.chase_fixture({"next": "tty_inject", "identity": {"message_id": "same-id"}, "proofs": {"delivery": {"present": True}}}, [None, None])
        with patch("router.tty_inject.tty_inject", return_value={"fixture": True}) as send:
            self.assertTrue(chase.chase_beat(act=True)["ok"])
            send.assert_called_once_with("C0", commit=True, message_id="same-id")

    def test_parallel_rechecks_after_scan(self):
        send = Mock()
        with patch.object(parallel, "autonomous_block", side_effect=[None, DENY]), \
             patch.object(parallel, "FIRST_WHITELIST", ("C1",)), \
             patch("router.lane_wave.load_automation", return_value={"assignments": [{"lane": "C1", "card": "MOVE"}]}), \
             patch("router.lane_wave.classify_lane", side_effect=[{"execution": "TERMINAL_PASS"}, {"state": "unsent"}]), \
             patch("router.look.receipt_gap", return_value={"identity": {}}), \
             patch.object(parallel, "hold_blocks", return_value={"blocked": False}), \
             patch.object(parallel, "evaluate", return_value={"ok": True}):
            result = parallel.dispatch_unlocked(send=send)
        send.assert_not_called()
        self.assertFalse(result["ok"])
        self.assertEqual(result["reason"], "TEST_BUDGET_DENY")


if __name__ == "__main__":
    unittest.main()
