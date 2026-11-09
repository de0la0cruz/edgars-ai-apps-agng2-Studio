"""Disposable adapter: real filesystem effects confined to fixture homes."""
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from supervisor.execution import ADAPTER, Disposable, admit_resources, sequence_admission
from supervisor.progress import Progress
from supervisor.store import Store
from tower.storage import atomic_json, digest


def prepare(root, task="fixture", now=1000, text="one two three"):
    sup = root / "state/supervisor"
    atomic_json(sup / "stage3.json", {"status": "PASS", "stage": 3, "missList": []})
    atomic_json(sup / "stage4.json", {"status": "PASS", "stage": 4})
    auth = {"schema": "gbotar0.supervisor.owner-sequence-record/1.0", "root": str(root), "host": "fixture-mini",
            "sequence": [5, 6, 7], "automaticGrokReview": False, "allowedAdapter": ADAPTER,
            "allowedOutputPrefix": "state/supervisor/disposable", "agng2Effects": False, "observerOnlyAvailability": True,
            "stage4": {"path": "state/supervisor/stage4.json", "sha256": digest(sup / "stage4.json"), "acceptance": "OWNER_DEST_READ"}}
    atomic_json(sup / "auth.json", auth)
    pin = {"path": "state/supervisor/auth.json", "sha256": digest(sup / "auth.json")}
    atomic_json(sup / "ROLLOUT_HEAD.json", {"root": str(root), "host": "fixture-mini", "currentStage": 4,
        "deterministicAuthorization": pin, "receipts": [{"stage": 3, "path": "state/supervisor/stage3.json", "sha256": digest(sup / "stage3.json")}]})
    base = "state/supervisor/disposable/" + task
    atomic_json(root / base / "input.json", {"schema": "gbotar0.supervisor.disposable-input/1.0", "text": text})
    plan = {"schema": "gbotar0.supervisor.disposable-plan/1.0", "taskId": task, "workOrderId": "wo-" + task,
            "domain": "capp0-courier", "input": {"path": base + "/input.json", "sha256": digest(root / base / "input.json")},
            "outputDir": base, "authority": pin, "expires": now + 500,
            "budget": {"maxAttempts": 2, "maxSeconds": 600, "maxReviewCalls": 0, "maxTokens": 0}}
    path = root / base / "plan.json"; atomic_json(path, plan)
    return path, digest(path)


class ExecutionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name); self.now = 1000
        self.args = prepare(self.root)
        self.runner = Disposable(self.root, host="fixture-mini", clock=lambda: self.now)

    def run_it(self, **kw):
        return self.runner.run(*self.args, act=True, **kw)

    def change_plan(self, **kw):
        path = self.args[0]; data = json.loads(path.read_text()); data.update(kw)
        atomic_json(path, data); self.args = path, digest(path)

    def test_preview_no_database_or_result(self):
        self.assertEqual(self.runner.run(*self.args)["status"], "PREVIEW")
        self.assertFalse((self.root / "state/supervisor/observer").exists())
        self.assertFalse(self.args[0].with_name("result.json").exists())

    def test_real_result_and_repeated_run_no_duplicate(self):
        first = self.run_it(); p = Path(first["path"]); before = p.stat()
        second = self.run_it()
        self.assertEqual(first["operationId"], second["operationId"])
        self.assertFalse(second["newOutputWritten"])
        self.assertEqual((before.st_ino, before.st_mtime_ns), (p.stat().st_ino, p.stat().st_mtime_ns))
        self.assertEqual(json.loads(p.read_text())["wordCount"], 3)

    def test_crash_after_publish_reconciles_original_operation(self):
        def crash(): raise RuntimeError("fixture crash after publication")
        with self.assertRaisesRegex(RuntimeError, "fixture crash"):
            self.run_it(after_publish=crash)
        p = self.args[0].with_name("result.json"); original = p.read_bytes()
        result = self.run_it()
        self.assertFalse(result["newOutputWritten"])
        self.assertEqual(result["attempts"], 1)
        self.assertEqual(p.read_bytes(), original)

    def test_wrong_input_no_effect(self):
        self.args[0].with_name("input.json").write_text("{}")
        with self.assertRaisesRegex(ValueError, "PIN_OR_SIZE"):
            self.run_it()
        self.assertFalse((self.root / "state/supervisor/observer").exists())

    def test_missing_plan_hash_denied(self):
        with self.assertRaisesRegex(ValueError, "PLAN_PIN"):
            self.runner.run(self.args[0], None, act=True)

    def test_expired_authority_denied(self):
        self.now = 1600
        with self.assertRaisesRegex(ValueError, "EXPIRED"):
            self.run_it()

    def test_wrong_host_denied(self):
        with self.assertRaisesRegex(ValueError, "SCOPE_MISMATCH"):
            Disposable(self.root, host="other").run(*self.args, act=True)

    def test_production_output_escape_denied(self):
        self.change_plan(outputDir="config")
        with self.assertRaisesRegex(ValueError, "OUTPUT_SCOPE"):
            self.run_it()

    def test_unknown_stale_and_pressure_deny(self):
        for snapshot in ({}, {"schema": "gbotar0.supervisor.sandbox-resources/1.0", "scope": "DISPOSABLE_ONLY", "at": 950, "freeBytes": 99999999},
                         {"schema": "gbotar0.supervisor.sandbox-resources/1.0", "scope": "DISPOSABLE_ONLY", "at": 1000, "freeBytes": 0}):
            with self.assertRaisesRegex(ValueError, "RESOURCE"):
                admit_resources(snapshot, 1000)

    def test_unknown_budget_denied(self):
        self.change_plan(budget={})
        with self.assertRaisesRegex(ValueError, "BUDGET"):
            self.run_it()

    def test_boolean_budget_denied(self):
        self.change_plan(budget={"maxAttempts": 2, "maxSeconds": 600, "maxReviewCalls": False, "maxTokens": 0})
        with self.assertRaisesRegex(ValueError, "BUDGET"):
            self.run_it()

    def test_existing_output_never_overwritten(self):
        p = self.args[0].with_name("result.json"); p.write_text("previous")
        with self.assertRaisesRegex(ValueError, "EXISTING_OUTPUT"):
            self.run_it()
        self.assertEqual(p.read_text(), "previous")

    def test_symlink_result_denied(self):
        target = self.root / "safe.json"; target.write_text("untouched")
        self.args[0].with_name("result.json").symlink_to(target)
        with self.assertRaisesRegex(ValueError, "SYMLINK"):
            self.run_it()
        self.assertEqual(target.read_text(), "untouched")

    def test_cancel_and_pause_survive_reopen(self):
        def crash(): raise RuntimeError("fixture")
        with self.assertRaises(RuntimeError): self.run_it(after_publish=crash)
        s = Store(self.root / "state/supervisor/observer", host="fixture-mini", clock=lambda: self.now)
        lease = s.acquire("capp0-courier", "operator")
        Progress(s).control(lease, "fixture", "CANCEL"); s.release(lease); s.close()
        with self.assertRaisesRegex(ValueError, "TASK_HELD:CANCELLED"):
            self.run_it()

    def test_shared_domain_lease_no_parallel_writer(self):
        s = Store(self.root / "state/supervisor/observer", host="fixture-mini", clock=lambda: self.now)
        s.acquire("capp0-courier", "existing-owner")
        try:
            with self.assertRaisesRegex(ValueError, "LEASE_BUSY"): self.run_it()
        finally:
            s.close()

    def test_suspended_sequence_denies(self):
        p = self.root / "state/supervisor/ROLLOUT_HEAD.json"; h = json.loads(p.read_text())
        h["deterministicAuthorization"] = {"path": "", "sha256": None}; atomic_json(p, h)
        with self.assertRaisesRegex(ValueError, "ACTIVE_OWNER"):
            self.run_it()

    def test_midflight_resource_deterioration_no_output(self):
        samples = iter([{"schema": "gbotar0.supervisor.sandbox-resources/1.0", "scope": "DISPOSABLE_ONLY", "at": 1000, "freeBytes": 99999999}, {}])
        runner = Disposable(self.root, host="fixture-mini", clock=lambda: 1000, resources=lambda *a: next(samples))
        with self.assertRaisesRegex(ValueError, "RESOURCE"):
            runner.run(*self.args, act=True)
        self.assertFalse(self.args[0].with_name("result.json").exists())
