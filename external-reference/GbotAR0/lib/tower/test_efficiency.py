"""Offline accounting fixtures; no provider calls or production ledger writes."""
import contextlib
import copy
import io
import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from tower import cli
from tower.efficiency import compare, record, report
from tower.storage import atomic_json, digest


class Efficiency(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db = self.root / "ledger/events.sqlite3"
        self.manifest = {"eventId": "run-r1", "runId": "r1", "kind": "run",
                         "workloadSha256": "a" * 64, "criticalPathItems": ["cp1"],
                         "participants": [{"actor": "relay", "role": "relay", "entrypoint": "tower"},
                                          {"actor": "worker", "role": "executor", "entrypoint": "direct"},
                                          {"actor": "audit", "role": "auditor", "entrypoint": "direct"}]}

    def start(self, run="r1", workload="a" * 64):
        event = copy.deepcopy(self.manifest)
        event.update(runId=run, eventId="run-" + run, workloadSha256=workload)
        return record(self.db, event)

    def proof(self, name, data):
        p = self.root / name
        atomic_json(p, data)
        return {"path": str(p), "sha256": digest(p)}

    def usage(self, actor="relay", run="r1", tokens=10, complete=True):
        event = {"eventId": run + "-" + actor, "runId": run, "kind": "usage", "actor": actor,
                 "inputTokens": tokens, "outputTokens": 2, "cachedInputTokens": 1,
                 "startedAt": "2026-09-13T10:00:00Z", "endedAt": "2026-09-13T10:00:10Z",
                 "retries": 1, "coversEntireRun": complete}
        event["usageProof"] = self.proof(event["eventId"] + ".json", event)
        return event

    def completion(self, run="r1", audit=True):
        data = {"runId": run, "status": "DONE", "actor": "worker", "criticalPathItemId": "cp1", "candidateSha256": "c" * 64}
        receipt = self.proof(run + "-done.json", data)
        event = {"eventId": run + "-done", "kind": "completion", "runId": run, "actor": "worker", "criticalPathItemId": "cp1", "receipt": receipt}
        if audit:
            event["audit"] = self.proof(run + "-independent-audit.json", {"runId": run, "status": "PASS", "auditor": "audit", "receiptSha256": receipt["sha256"], "candidateSha256": "c" * 64})
        return event

    def full_run(self, run="r1", tokens=10, workload="a" * 64):
        self.start(run, workload)
        for actor in ("relay", "worker", "audit"):
            record(self.db, self.usage(actor, run, tokens))
        record(self.db, self.completion(run))

    def test_missing_report_is_read_only(self):
        self.assertFalse(report(self.db, "r1")["ok"])
        self.assertFalse(self.db.parent.exists())

    def test_idempotent_event_and_conflict(self):
        self.start()
        self.assertTrue(self.start()["reused"])
        with self.assertRaisesRegex(ValueError, "EVENT_ID_CONFLICT"):
            self.start(workload="b" * 64)

    def test_actor_summary_cannot_double_count(self):
        self.start(); e = self.usage(); record(self.db, e)
        e["eventId"] = "duplicate"
        with self.assertRaisesRegex(ValueError, "SUBJECT_ALREADY"):
            record(self.db, e)

    def test_missing_participants_not_zero(self):
        self.start(); record(self.db, self.usage())
        r = report(self.db, "r1")
        self.assertIsNone(r["totalTokens"])
        self.assertEqual(r["missingParticipants"], ["worker", "audit"])
        self.assertEqual(r["knownTotalTokens"], 12)

    def test_unknown_tokens_not_estimated(self):
        self.start(); record(self.db, self.usage(tokens=None))
        self.assertIn("relay", report(self.db, "r1")["incompleteParticipants"])

    def test_coverage_not_assumed(self):
        self.start(); record(self.db, self.usage(complete=False))
        self.assertFalse(report(self.db, "r1")["usageCoverageComplete"])

    def test_full_run_totals_no_cached_double_count_or_parallel_time_sum(self):
        self.full_run()
        r = report(self.db, "r1")
        self.assertTrue(r["usageCoverageComplete"])
        self.assertEqual(r["totalTokens"], 36)
        self.assertEqual(r["elapsedSeconds"], 10)
        self.assertEqual(r["retriesKnown"], 3)
        self.assertEqual(r["tokensPerAuditedCompletion"], 36)

    def test_unaudited_does_not_fill_efficiency_denominator(self):
        self.start(); record(self.db, self.completion(audit=False))
        r = report(self.db, "r1")
        self.assertEqual(r["verifiedReceiptCompletions"], 1)
        self.assertEqual(r["independentlyAuditedCompletions"], 0)
        self.assertIsNone(r["tokensPerAuditedCompletion"])

    def test_usage_proof_mismatch_rejected(self):
        self.start(); e = self.usage(); e["inputTokens"] = 99
        with self.assertRaisesRegex(ValueError, "FIELDS_MISMATCH"):
            record(self.db, e)

    def test_receipt_wrong_run_rejected(self):
        self.start(); e = self.completion()
        e["receipt"] = self.proof("wrong.json", {"runId": "other", "status": "DONE"})
        with self.assertRaisesRegex(ValueError, "SUBJECT_MISMATCH"):
            record(self.db, e)

    def test_changed_proof_invalidates_readout(self):
        self.full_run()
        atomic_json(self.root / "r1-relay.json", {"changed": True})
        r = report(self.db, "r1")
        self.assertFalse(r["usageCoverageComplete"])
        self.assertTrue(r["invalidEvidence"])

    def test_changed_completion_invalidates_count(self):
        self.full_run(); atomic_json(self.root / "r1-done.json", {"changed": True})
        self.assertEqual(report(self.db, "r1")["verifiedReceiptCompletions"], 0)

    def test_self_audit_rejected(self):
        self.start(); e = self.completion()
        e["audit"] = self.proof("bad-audit.json", {"runId": "r1", "status": "PASS", "auditor": "worker"})
        with self.assertRaisesRegex(ValueError, "INDEPENDENT"):
            record(self.db, e)

    def test_different_candidate_audit_rejected(self):
        self.start(); e = self.completion()
        e["audit"] = self.proof("bad-audit.json", {"runId": "r1", "status": "PASS", "auditor": "audit", "candidateSha256": "d" * 64})
        with self.assertRaisesRegex(ValueError, "AUDIT_CANDIDATE_MISMATCH"):
            record(self.db, e)

    def test_compare_requires_matched_complete_audited_runs(self):
        self.full_run("r1", 20); self.full_run("r2", 10)
        r = compare(self.db, "r1", "r2")
        self.assertTrue(r["ok"])
        self.assertAlmostEqual(r["tokenReductionFraction"], 1 - 36 / 66)

    def test_compare_mismatch_blocked(self):
        self.full_run("r1"); self.full_run("r2", workload="b" * 64)
        self.assertFalse(compare(self.db, "r1", "r2")["ok"])
        self.assertFalse(compare(self.db, "r1", "r1")["ok"])

    def test_compare_incomplete_no_savings(self):
        self.start("r1"); self.start("r2")
        r = compare(self.db, "r1", "r2")
        self.assertFalse(r["ok"])
        self.assertIsNone(r["tokenReductionFraction"])

    def test_concurrent_import_is_idempotent(self):
        self.start(); e = self.usage()
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: record(self.db, e), range(4)))
        self.assertEqual(sum(not r["reused"] for r in results), 1)

    def test_help_and_missing_act_write_nothing(self):
        with contextlib.redirect_stdout(io.StringIO()), patch.dict(os.environ, {}, clear=True):
            self.assertEqual(cli.main(["--db", str(self.db), "record", "--act", "--help"]), 0)
            self.assertNotEqual(cli.main(["--db", str(self.db), "record", "--file", "absent"]), 0)
        self.assertFalse(self.db.exists())

    def test_look_cannot_record(self):
        with contextlib.redirect_stdout(io.StringIO()), patch.dict(os.environ, {"GBOTAR0_LOOK": "1"}):
            self.assertNotEqual(cli.main(["--db", str(self.db), "record", "--file", "absent", "--act"]), 0)
        self.assertFalse(self.db.exists())


if __name__ == "__main__":
    unittest.main()
