"""Executable continuation with real OS subprocesses and synthetic evidence only."""
import io
import json
import unittest
from contextlib import redirect_stdout
from dataclasses import asdict, replace

import fixtures_h5 as f
import test_continuation as predecessor
from test_process_backend import port
from agng_grag_op import product
from agng_grag_op.operator_surface import load_checkpoint
from cerg_s26.cli import main
from cerg_s26.evidence import RunStore
from cerg_s26.membrane.contracts import MembraneHold


class CliProcessTests(unittest.TestCase):
    def setUp(self):
        self.fixture = predecessor.ContinuationTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.ports = []
        self.mode = "normal"
        self.output = asdict(f.GenerationAttempt("EXACT_RESULT", f.draft(), output_tokens=180))
        self.guard = lambda: None
        self.changes = {}
        self.phase_root = self.fixture.root / "phase"
        self.phase_root.mkdir(mode=0o700)

    def factory(self, *args):
        outer = self
        class SyntheticExecution:
            admission = {"phase_lock_root": str(outer.phase_root)}
            binding_sha256 = "0" * 64
            def check(self, **kwargs):
                outer.guard()
            def kwargs(self):
                wire = {"completion": json.dumps(outer.output), "output_tokens": 180, "finish_reason": "stop"}
                backend = port(outer.fixture.stage, mode=outer.mode, packet=wire, timeout_seconds=1)
                outer.ports.append(backend)
                return {**outer.fixture.kw, "backend": backend, "phases": f.spark_completed(),
                    "profile": replace(f.profile(), backend_kind="LOCAL_ADMITTED"), **outer.changes}
        return SyntheticExecution()

    def command(self, verb="run"):
        out = io.StringIO()
        with redirect_stdout(out):
            code = main([verb, "--admission", "synthetic-fixture-only", "--admission-sha256", "0" * 64],
                        runtime_manifest_sha256="1" * 64, _execution_factory=self.factory)
        return code, json.loads(out.getvalue())

    def test_run_and_resume_real_process_once_to_s13_audit_wait(self):
        code, first = self.command()
        self.assertEqual(code, 0, first)
        self.assertEqual(first["terminal"], "EXACT_RESULT")
        self.assertFalse(first["green"])
        self.assertFalse(first["live"])
        self.assertEqual(load_checkpoint(product.latest_checkpoint(self.fixture.state))["waits"], ["AUDIT"])
        checkpoints = list(self.fixture.state.glob("checkpoint-*.json"))
        code, second = self.command("resume")
        self.assertEqual(code, 0, second)
        self.assertTrue(second["replayed"])
        self.assertEqual(sum(p.calls for p in self.ports), 1)
        self.assertEqual(list(self.fixture.state.glob("checkpoint-*.json")), checkpoints)
        self.assertEqual(self.fixture.file.read_bytes(), f.SOURCE)
        lifecycle = json.loads((self.fixture.stage / "generation.lifecycle.json").read_text())
        unload = next(x for x in lifecycle["observations"] if x["event"] == "UNLOAD_OBSERVED")
        self.assertTrue(unload["observed_gone"])
        self.assertEqual(unload["resident_llms"], [])

    def test_explicit_no_admission_has_no_mock_fallback(self):
        out = io.StringIO()
        with redirect_stdout(out):
            code = main(["run"], runtime_manifest_sha256="1" * 64)
        self.assertEqual(code, 2)
        self.assertEqual(json.loads(out.getvalue())["effectState"], "NOT_STARTED")
        self.assertEqual(self.ports, [])

    def test_doctor_checks_without_start_or_checkpoint(self):
        before = list(self.fixture.state.iterdir())
        code, body = self.command("doctor")
        self.assertEqual(code, 0, body)
        self.assertEqual(body["terminal"], "S26_CANARY_PREFLIGHT_READY_NOT_LIVE")
        self.assertEqual(before, list(self.fixture.state.iterdir()))
        self.assertTrue(all(p.process is None for p in self.ports))

    def test_partial_raw_preserved_unknown_not_retried(self):
        self.mode = "partial"
        code, body = self.command()
        self.assertEqual(code, 2, body)
        self.assertTrue((self.fixture.stage / "generation.partial.raw").exists())
        self.assertFalse((self.fixture.stage / "candidate.json").exists())
        code, body = self.command("resume")
        self.assertEqual(code, 2)
        self.assertEqual(body["terminal"], "UNKNOWN_EFFECT")
        self.assertEqual(sum(p.calls for p in self.ports), 1)

    def test_model_promotion_or_missing_citation_is_rejected_after_raw(self):
        self.output["draft"]["claims"][0]["relation_status"] = "SOURCE_EXPLICIT_ARGUMENT_RELATION"
        code, body = self.command()
        self.assertEqual(code, 2, body)
        self.assertTrue((self.fixture.stage / "generation.raw.json").exists())
        self.assertFalse((self.fixture.stage / "candidate.json").exists())
        self.assertTrue(self.ports[0].observed_gone(str(self.ports[0].process.pid)))

    def test_missing_coverage_never_stages(self):
        self.output["draft"]["claims"][0]["citation_span_ids"] = []
        code, body = self.command()
        self.assertEqual(code, 2, body)
        self.assertFalse((self.fixture.stage / "candidate.json").exists())

    def test_insufficient_result_is_durable_no_candidate(self):
        self.output = asdict(f.GenerationAttempt("INSUFFICIENT_EVIDENCE", insufficiency_reason="synthetic missing evidence"))
        code, body = self.command()
        self.assertEqual(code, 0, body)
        self.assertEqual(body["terminal"], "INSUFFICIENT_EVIDENCE")
        self.assertFalse((self.fixture.stage / "candidate.json").exists())
        self.assertTrue(self.command("resume")[1]["replayed"])
        self.assertEqual(sum(p.calls for p in self.ports), 1)

    def test_guard_blocks_before_journal_and_spawn(self):
        self.guard = lambda: (_ for _ in ()).throw(MembraneHold("RESOURCE_HOLD", "fixture"))
        code, body = self.command()
        self.assertEqual(code, 2, body)
        self.assertFalse((self.fixture.stage / "generation.started.json").exists())
        self.assertTrue(all(p.process is None for p in self.ports))

    def test_concurrent_host_phase_rejects_before_spawn(self):
        with RunStore(self.phase_root).lock():
            code, body = self.command()
        self.assertEqual(code, 2)
        self.assertEqual(body["terminal"], "RUN_BUSY")
        self.assertEqual(self.ports, [])

    def test_wrong_exact_citation_rejects_before_spawn(self):
        quotes = {k: dict(v) for k, v in self.fixture.quotes.items()}
        quotes[next(iter(quotes))]["edition"] = "wrong"
        self.changes["quotes"] = quotes
        code, body = self.command()
        self.assertEqual(code, 2, body)
        self.assertTrue(all(p.process is None for p in self.ports))
