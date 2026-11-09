"""Offline regressions: no live lanes, models, worktree writes or dispatch."""
import contextlib
import copy
import io
import json
import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from lean import chase, provider_rotate
from measure.semantic import finalize_measure
from router import panes, registry, send
from throughput import cli
from tower.storage import atomic_json, digest
from lean import cli as lean_cli

OLD = "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD"
NEW = "5EEDAC42-9329-4519-9F89-38E3A21134BD"
REG = {"lanes": {"C0": {"agentastic_pane": OLD}}}
LIVE = {"roles": {"C0": {"terminal_id": OLD}}}


class Routing(unittest.TestCase):
    def resolve(self, rows, **kw):
        with patch.object(panes, "probe_terminals", return_value=rows), patch.object(panes, "_load_cache", return_value={}):
            return panes.resolve_vocal("C0", registry=REG, live=LIVE, **kw)

    def test_stale_route_cannot_skip_probe(self):
        rec = self.resolve([{"terminal_id": NEW, "title": "M-C0’"}])
        self.assertFalse(rec["ok"])
        self.assertIn("DRIFT", rec["block_reason"])

    def test_exact_live_match(self):
        rec = self.resolve([{"terminal_id": OLD, "title": "M-C0’"}])
        self.assertTrue(rec["ok"] and rec["live_verified"])

    def test_probe_outage_fails_closed(self):
        self.assertFalse(self.resolve([])["ok"])

    def test_cache_only_is_not_dispatch_proof(self):
        rec = self.resolve([], probe=False)
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["pane"], OLD)

    def test_ambiguous_titles_fail_closed(self):
        rec = self.resolve([{"terminal_id": t, "title": "M-C0"} for t in (OLD, NEW)])
        self.assertEqual(rec["block_reason"], "AMBIGUOUS_LIVE_IDENTITY")

    def test_send_does_not_fallback_after_failed_root_check(self):
        with patch.object(send, "resolve_vocal", return_value={"ok": False, "lane": "C0", "block_reason": "DRIFT"}), patch.object(send, "_route_live_path") as fallback:
            self.assertIsNone(send.resolve_pane("C0")["pane"])
            fallback.assert_not_called()

    def test_verify_does_not_rebind_registry(self):
        before = copy.deepcopy(REG)
        with patch.object(panes, "resolve_vocal", return_value={"ok": False, "live_verified": False, "block_reason": "DRIFT"}):
            rec = registry.verify_lane("C0", REG, update_registry=True)
        self.assertEqual(REG, before)
        self.assertFalse(rec["registry_updated"])
        self.assertNotEqual(rec["route_status"], "READY_TO_INJECT")

    def test_probe_does_not_fallback_to_other_instance(self):
        import subprocess
        with patch.object(panes.shutil, "which", return_value="/fixture/dev"), patch.object(panes.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, "", "offline")) as run:
            self.assertEqual(panes.probe_terminals({"instance": "recorded-instance"}), [])
        self.assertEqual(run.call_count, 2)
        self.assertTrue(all("recorded-instance" in c.args[0] for c in run.call_args_list))

    def test_malformed_route_is_a_blocker(self):
        self.assertEqual(panes.resolve_vocal("C0", registry=REG, live={"roles": {"C0": []}}, terminals=[])["block_reason"], "ROUTE_STATE_MALFORMED")

    def test_workspace_mismatch_is_a_blocker(self):
        live = {"roles": {"C0": {"terminal_id": OLD, "workspace_id": "one"}}}
        rec = panes.resolve_vocal("C0", registry=REG, live=live, terminals=[{"terminal_id": OLD, "title": "M-C0", "workspace_id": "two"}])
        self.assertEqual(rec["block_reason"], "WORKSPACE_IDENTITY_MISMATCH")


class Commands(unittest.TestCase):
    def call(self, args, env=None):
        with patch.dict(os.environ, env or {}, clear=True), patch.object(cli, "chase_beat", return_value={"ok": True}) as beat, patch.object(cli, "dispatch_unlocked", return_value={"ok": True}) as dispatch, contextlib.redirect_stdout(io.StringIO()):
            code = cli.main(args)
            return code, beat.call_args_list, dispatch.call_args_list

    def test_help_cannot_dispatch(self):
        for argv in (["chase", "--help"], ["throughput", "parallel", "--act", "--help"]):
            code, beat, dispatch = self.call(argv)
            self.assertEqual((code, beat, dispatch), (0, [], []))

    def test_default_is_observation(self):
        _, beat, _ = self.call(["chase"])
        self.assertFalse(beat[0].kwargs["act"])

    def test_explicit_act_is_required(self):
        _, beat, _ = self.call(["chase", "--act"])
        self.assertTrue(beat[0].kwargs["act"])

    def test_look_cannot_override_to_act(self):
        code, beat, dispatch = self.call(["chase", "--act"], {"GBOTAR0_LOOK": "1"})
        self.assertNotEqual(code, 0)
        self.assertEqual((beat, dispatch), ([], []))

    def test_unknown_never_runs_chase(self):
        for args in (["nonsense"], ["chase", "nonsense"], ["chase", "--unknown"]):
            code, beat, dispatch = self.call(args)
            self.assertNotEqual(code, 0)
            self.assertEqual((beat, dispatch), ([], []))

    def test_parallel_preview_does_not_dispatch(self):
        _, _, dispatch = self.call(["throughput", "parallel"])
        self.assertEqual(dispatch, [])

    def test_face_help_is_not_a_capability_scan(self):
        from router import capability
        with patch.object(capability, "matrix") as scan:
            text = capability.face_help()
        scan.assert_not_called()
        self.assertIn("efficiency", text)
        self.assertLessEqual(len(text.splitlines()), 16)

    def test_lean_help_and_bad_options_never_start(self):
        with contextlib.redirect_stdout(io.StringIO()), patch.object(lean_cli, "start_chase") as start:
            self.assertEqual(lean_cli.main(["start", "--act", "--help"]), 0)
            self.assertNotEqual(lean_cli.main(["start", "--act", "--typo"]), 0)
        start.assert_not_called()

    def test_lean_failure_exit_is_not_success(self):
        with contextlib.redirect_stdout(io.StringIO()), patch.object(lean_cli, "run_quiet", return_value={"ok": False}), patch.dict(os.environ, {}, clear=True):
            self.assertEqual(lean_cli.main(["run", "--act", "--max", "0"]), 1)


class Lean(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="tower-hardening-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        self.state = self.root / "state"
        for key, val in {"HOME": self.root, "STATE": self.state, "CHASE_DIR": self.state / "chases", "PING_DIR": self.state / "pings", "NOW": self.state / "NOW.json", "LAST_PING": self.state / "LAST_PING.json"}.items():
            self.stack.enter_context(patch.object(chase, key, val))
        self.stack.enter_context(patch.object(chase, "_wt", return_value=None))
        self.pin = self.root / "PIN.json"
        atomic_json(self.pin, {"source": "unchanged"})
        self.sha = digest(self.pin)

    def start(self, **kw):
        return chase.start_chase(chase_id="TEST", pin_path=str(self.pin), expect_sha=self.sha, **kw)

    def receipt(self, subject="TEST", status="DONE"):
        p = self.root / "receipt.json"
        atomic_json(p, {"chaseId": subject, "status": status})
        return p

    def ping(self):
        p = self.receipt()
        chase.write_face_ping_stub("TEST", path=str(p), sha256=digest(p))
        return p

    def test_missing_pin_never_activates(self):
        self.assertFalse(chase.start_chase(chase_id="TEST", pin_path="absent", expect_sha="0" * 64)["ok"])
        self.assertFalse(self.state.exists())

    def test_start_is_idempotent_no_overwrite(self):
        self.assertTrue(self.start()["ok"])
        self.assertTrue(self.start()["reused"])
        self.assertFalse(self.start(next_exact="different")["ok"])

    def test_drift_is_blocker(self):
        self.start()
        atomic_json(self.pin, {"source": "drift"})
        self.assertEqual(chase.poll_once("TEST")["status"], "BLOCKED")

    def test_no_ping_no_notify(self):
        self.start()
        self.assertFalse(chase.poll_once("TEST")["speak"])

    def test_missing_receipt_cannot_mark_done(self):
        self.start()
        atomic_json(chase.PING_DIR / "PING.TEST.json", {"chaseId": "TEST", "atUtc": "2999-01-01T00:00:00Z", "kind": "DONE", "path": "absent", "sha256": "0" * 64})
        self.assertEqual(chase.poll_once("TEST")["status"], "BLOCKED")

    def test_wrong_subject_and_received_not_done(self):
        self.start()
        for subject, status in (("OTHER", "DONE"), ("TEST", "RECEIVED")):
            p = self.receipt(subject, status)
            with self.assertRaises(ValueError):
                chase.write_face_ping_stub("TEST", path=str(p), sha256=digest(p))

    def test_valid_receipt_notifies_once(self):
        self.start(); self.ping()
        first = chase.poll_once("TEST")
        size = (self.state / "JOURNAL.jsonl").stat().st_size
        second = chase.poll_once("TEST")
        self.assertEqual(first["status"], "DONE")
        self.assertTrue(first["speak"])
        self.assertFalse(second["speak"])
        self.assertEqual(size, (self.state / "JOURNAL.jsonl").stat().st_size)

    def test_read_only_poll_leaves_cursor_unconsumed(self):
        self.start(); self.ping()
        before = digest(chase.CHASE_DIR / "TEST.json")
        self.assertTrue(chase.poll_once("TEST", persist=False)["speak"])
        self.assertEqual(before, digest(chase.CHASE_DIR / "TEST.json"))
        self.assertTrue(chase.poll_once("TEST")["speak"])

    def test_receipt_drift_after_ping_rejected(self):
        self.start(); p = self.ping()
        atomic_json(p, {"chaseId": "TEST", "status": "DONE", "changed": True})
        self.assertEqual(chase.poll_once("TEST")["status"], "BLOCKED")

    def test_duplicate_concurrent_polls_notify_once(self):
        self.start(); self.ping()
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: chase.poll_once("TEST"), range(4)))
        self.assertEqual(sum(bool(r["speak"]) for r in results), 1)

    def test_changed_blocker_notifies_once_each(self):
        self.start()
        for note in ("missing A", "missing B"):
            chase.write_face_ping_stub("TEST", "BLOCKER", note=note)
            self.assertTrue(chase.poll_once("TEST")["speak"])
            self.assertFalse(chase.poll_once("TEST")["speak"])

    def test_invalid_id_does_not_escape_state(self):
        self.assertFalse(chase.start_chase(chase_id="../escape", pin_path=str(self.pin), expect_sha=self.sha)["ok"])

    def test_stale_and_future_signals_rejected(self):
        self.start()
        for stamp in ("2000-01-01T00:00:00Z", "2999-01-01T00:00:00Z"):
            atomic_json(chase.PING_DIR / "PING.TEST.json", {"chaseId": "TEST", "kind": "BLOCKER", "note": "old", "atUtc": stamp})
            self.assertFalse(chase.poll_once("TEST")["ok"])

    def test_repeat_invalid_receipt_has_no_stdout(self):
        self.start(); p = self.ping()
        atomic_json(p, {"changed": True})
        with contextlib.redirect_stdout(io.StringIO()):
            lean_cli.main(["poll", "--id", "TEST"])
        capture = io.StringIO()
        with contextlib.redirect_stdout(capture):
            self.assertEqual(lean_cli.main(["poll", "--id", "TEST"]), 1)
        self.assertEqual(capture.getvalue(), "")

    def test_provider_prepare_is_not_launch(self):
        self.start()
        with patch("lean.paths.CHASE_DIR", chase.CHASE_DIR), patch.object(provider_rotate, "WATCH_DIR", self.root / "watches"), patch.object(provider_rotate, "peek_next", return_value="Codex"), patch.object(provider_rotate, "advance") as rotation, patch.object(provider_rotate.subprocess, "run") as launch:
            dry = provider_rotate.open_watcher(chase_id="TEST")
            self.assertFalse(Path(dry["prompt"]).exists())
            prepared = provider_rotate.open_watcher(chase_id="TEST", act=True)
            self.assertEqual(prepared["status"], "PREPARED_NOT_STARTED")
            self.assertFalse(prepared["acted"] or prepared["processStarted"])
            self.assertTrue(Path(prepared["prompt"]).is_file())
            launch.assert_not_called(); rotation.assert_not_called()


class Semantic(unittest.TestCase):
    def payload(self):
        return {"measured_at": "t0", "rows": [{"measured_at": "t0", "value": "PASS", "source_measure_digest": "old"}], "inbox": {"ready_total": 1}}

    def test_clock_only_does_not_wake(self):
        a = finalize_measure(self.payload())
        b = self.payload(); b["measured_at"] = "t1"; b["rows"][0]["measured_at"] = "t1"
        b = finalize_measure(b)
        self.assertEqual(a["digest"], b["digest"])
        self.assertNotEqual(a["observation_digest"], b["observation_digest"])

    def test_inbox_change_is_in_digest(self):
        a = finalize_measure(self.payload())
        b = self.payload(); b["inbox"]["ready_total"] = 2
        self.assertNotEqual(a["digest"], finalize_measure(b)["digest"])

    def test_expiry_is_semantic_not_discarded(self):
        a = self.payload(); a["expiresAtUtc"] = "t0"
        b = self.payload(); b["expiresAtUtc"] = "t1"
        self.assertNotEqual(finalize_measure(a)["digest"], finalize_measure(b)["digest"])

    def test_source_digest_and_time_are_not_observation_metadata(self):
        a = self.payload(); a["evidence"] = {"digest": "a", "measured_at": "actual-proof-time"}
        b = copy.deepcopy(a); b["evidence"]["digest"] = "b"
        self.assertNotEqual(finalize_measure(a)["digest"], finalize_measure(b)["digest"])

    def test_predicate_sampling_clock_is_ignored(self):
        a = self.payload(); a["rows"][0]["predicates"] = [{"measured_at": "t0", "sha256": "abc"}]
        b = copy.deepcopy(a); b["rows"][0]["predicates"][0]["measured_at"] = "t1"
        self.assertEqual(finalize_measure(a)["digest"], finalize_measure(b)["digest"])


if __name__ == "__main__":
    unittest.main()
