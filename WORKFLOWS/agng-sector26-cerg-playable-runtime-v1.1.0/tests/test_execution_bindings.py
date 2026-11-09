"""Closed admission decoder tests. Every authority document here is synthetic."""
import json
import io
import unittest
from contextlib import redirect_stdout
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import fixtures_h5 as f
import test_continuation as predecessor
from test_process_backend import executable, port
from cerg_s26.cli import main
from cerg_s26.evidence import canonical, digest, ref, strict_json
from cerg_s26.execution import Execution, verify_inventory
from cerg_s26.membrane.contracts import MembraneHold


class BindingTests(unittest.TestCase):
    def put(self, name, body):
        path = self.root / ("binding-" + name + ".json")
        path.write_bytes(canonical(body))
        return ref(path)

    def setUp(self):
        self.fixture = predecessor.ContinuationTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.root = self.fixture.root
        self.now = datetime.now(timezone.utc)
        self.utc = lambda dt: dt.isoformat().replace("+00:00", "Z")
        self.host = dict(boot_uuid="test-boot", chip="test-chip", pressure=1,
            reserve_bytes=10 * 1024**3, swap_used_bytes=0, free_disk_bytes=20 * 1024**3,
            engine_pids=[], pids=[1])
        outer = self
        class Probe:
            def snapshot(self):
                return dict(outer.host)
        self.probe = Probe()
        for name in ("model", "dependencies", "phase"):
            (self.root / name).mkdir(mode=0o700)
        (self.root / "model/weights.fixture").write_bytes(b"NOT A MODEL")
        (self.root / "dependencies/dependency.fixture").write_bytes(b"NOT A LIBRARY")
        def inventory(name, file):
            raw = (self.root / name / file).read_bytes()
            return self.put(name, {"root": str(self.root/name), "files": [{"path": file, "sha256": digest(raw), "bytes": len(raw)}]})
        model = inventory("model", "weights.fixture")
        dependencies = inventory("dependencies", "dependency.fixture")
        worker = Path(__file__).resolve().parents[1] / "src/cerg_s26/mlx_worker.py"
        self.spec = dict(schema="agng.s26.mlx-process.v1", executable=executable(), worker=ref(worker),
            dependencies=dependencies, model_inventory=model, startup_and_generation_timeout_seconds=5, max_output_bytes=1048576)
        backend = self.put("backend", self.spec)
        profile = asdict(f.profile(phase="MLX_DENSE", backend_kind="LOCAL_ADMITTED", model_sha256=model["sha256"]))
        profile.pop("profile_sha256")
        profile_ref = self.put("profile", profile)
        resource = asdict(f.admission(expires_at=self.utc(self.now+timedelta(minutes=10))))
        resource.pop("receipt_sha256")
        resource.update(phase="MLX_DENSE", exclusive_locks=["MLX_DENSE"], backend_digest=backend["sha256"],
            engine_digest=model["sha256"], model_profile_digest=profile_ref["sha256"], observed_at=self.utc(self.now-timedelta(seconds=1)))
        self.resource = resource
        resource_ref = self.put("resource", resource)
        request = asdict(f.request(profile_sha256=profile_ref["sha256"], resource_admission_sha256=resource_ref["sha256"]))
        descriptors = []
        for reference in self.fixture.refs:
            body = json.loads(Path(reference["path"]).read_text())
            if body["descriptor"]["lens"] == "RASE_SPARK":
                body["descriptor"]["process_id"] = "987654"
                body["descriptor"].pop("descriptor_sha256")
                body["descriptor"]["descriptor_sha256"] = digest(canonical(body["descriptor"]))
                Path(reference["path"]).write_bytes(canonical(body))
            descriptors.append(ref(Path(reference["path"])))
        self.bundle = dict(schema="agng.s26.run-input.v1", state_root=str(self.fixture.state),
            generation_root=str(self.fixture.gen), source_root=str(self.fixture.source),
            catalog=asdict(self.fixture.catalog), witness=asdict(f.witness()), request=request,
            profile=profile_ref, spans={k: asdict(v) for k,v in f.spans().items()},
            quotes=self.fixture.quotes, descriptors=descriptors, backend=backend)
        audit = self.put("audit", dict(issued_by="A0", decision="PASS", runtime_manifest_sha256="1"*64))
        self.selection = dict(terminal="G0_S26_CANARY_RUNTIME_BOUND", issued_by="G0",
            runtime_manifest_sha256="1"*64, backend_sha256=backend["sha256"], audit=audit)
        policy = self.put("policy", dict(decision="ADMIT_EXACT_RUNTIME_POLICY", run_id="run-1", backend_sha256=backend["sha256"]))
        self.provider = dict(decision="ADMIT", issued_by="G0", run_id="run-1", backend_sha256=backend["sha256"],
            model_sha256=model["sha256"], calls_authorized=1, spend_usd=0, derivation_policy=policy)
        self.admission = dict(schema="agng.s26.g0-execution-admission.v1", issued_by="G0", decision="ADMIT",
            scope="BOUNDED_LOCAL_GENERATION", run_id="run-1", wave_set_id="wave-1",
            issued_at=self.utc(self.now-timedelta(seconds=1)), expires_at=self.utc(self.now+timedelta(minutes=10)),
            last_start_at=self.utc(self.now+timedelta(minutes=9)), runtime_manifest_sha256="1"*64,
            bundle=None, selection=None, provider=None, resource=resource_ref, host_profile_sha256=f.HOST,
            boot_uuid="test-boot", chip="test-chip", phase_lock_root=str(self.root/"phase"),
            min_reserve_bytes=6*1024**3, max_swap_delta_bytes=512*1024**2)

    def build(self):
        self.admission.update(bundle=self.put("bundle", self.bundle), selection=self.put("selection", self.selection), provider=self.put("provider", self.provider))
        reference = self.put("admission", self.admission)
        return Execution(reference["path"], reference["sha256"], "1"*64, probe=self.probe)

    def test_exact_synthetic_binding_preflight_constructs_but_does_not_start(self):
        execution = self.build()
        kwargs = execution.kwargs()
        execution.check(starting=True)
        self.assertIsNone(kwargs["backend"].process)
        self.assertIn("-S", kwargs["backend"].argv)
        self.assertEqual(kwargs["profile"].phase, "MLX_DENSE")

    def test_full_binding_cli_to_checkpoint_and_expired_completion_resume(self):
        execution = self.build()
        ports = []
        wire = {"completion": json.dumps(asdict(f.GenerationAttempt("EXACT_RESULT", f.draft(), output_tokens=180))),
                "output_tokens": 180, "finish_reason": "stop"}
        def offline_process_factory(**kwargs):
            backend = port(kwargs["cwd"], packet=wire)
            ports.append(backend)
            return backend
        def factory(*args):
            return execution
        def command(verb):
            output = io.StringIO()
            with redirect_stdout(output):
                code = main([verb, "--admission", str(self.root/"binding-admission.json"), "--admission-sha256", execution.binding_sha256],
                            runtime_manifest_sha256="1"*64, _execution_factory=factory)
            return code, json.loads(output.getvalue())
        with patch("cerg_s26.execution.ProcessBackend", offline_process_factory):
            code, result = command("run")
            self.assertEqual(code, 0, result)
            future = self.now + timedelta(minutes=20)
            class Later(datetime):
                @classmethod
                def now(cls, tz=None):
                    return future
            with patch("cerg_s26.execution.datetime", Later):
                code, result = command("resume")
            self.assertEqual(code, 0, result)
            self.assertTrue(result["replayed"])
        self.assertEqual(sum(p.calls for p in ports), 1)

    def test_unpinned_or_unselected_or_unowned_admission_denied(self):
        self.build()
        with self.assertRaises(MembraneHold):
            Execution(self.root/"binding-admission.json", "0"*64, "1"*64, probe=self.probe)
        self.selection["runtime_manifest_sha256"] = "0"*64
        with self.assertRaises(MembraneHold):
            self.build()
        self.selection["runtime_manifest_sha256"] = "1"*64
        self.admission["issued_by"] = "C0"
        with self.assertRaises(MembraneHold):
            self.build()

    def test_provider_policy_calls_and_cross_run_fail_closed(self):
        for field, value in (("calls_authorized", 2), ("calls_authorized", True), ("run_id", "other"), ("spend_usd", 1)):
            with self.subTest(field=field, value=value):
                before = dict(self.provider)
                self.provider[field] = value
                with self.assertRaises((ValueError, MembraneHold)):
                    self.build()
                self.provider = before
        self.provider["derivation_policy"] = self.put("policy", {"decision": "UNRESOLVED"})
        with self.assertRaises(MembraneHold):
            self.build()

    def test_wrong_chip_boot_pressure_reserve_swap_engine_rejected(self):
        execution = self.build()
        for field, value in (("chip", "other"), ("boot_uuid", "reboot"), ("pressure", 2),
                             ("reserve_bytes", 1024), ("swap_used_bytes", 1024**3), ("engine_pids", [123])):
            with self.subTest(field=field):
                prior = dict(self.host)
                self.host[field] = value
                with self.assertRaises(MembraneHold):
                    execution.check(starting=True)
                self.host = prior

    def test_expired_or_too_short_window_never_starts(self):
        for field, value in (("expires_at", self.utc(self.now-timedelta(seconds=1))),
                             ("last_start_at", self.utc(self.now-timedelta(seconds=1))),
                             ("expires_at", self.utc(self.now+timedelta(seconds=2)))):
            with self.subTest(field=field):
                before = dict(self.admission)
                self.admission[field] = value
                with self.assertRaises(MembraneHold):
                    self.build().check(starting=True)
                self.admission = before

    def test_spark_present_or_missing_path_and_m06_drift_denied(self):
        self.host["pids"] = [987654]
        with self.assertRaises(MembraneHold):
            self.build().kwargs()
        self.host["pids"] = [1]
        self.bundle["descriptors"].pop()
        with self.assertRaises((ValueError, MembraneHold)):
            self.build().kwargs()
        self.resource["model_profile_digest"] = "0"*64
        self.admission["resource"] = self.put("resource", self.resource)
        with self.assertRaises(MembraneHold):
            self.build()

    def test_model_and_dependency_tree_exact_membership(self):
        verify_inventory(self.spec["model_inventory"])
        (self.root/"model/unlisted").write_bytes(b"extra")
        with self.assertRaises(MembraneHold):
            verify_inventory(self.spec["model_inventory"])
        (self.root/"dependencies/dependency.fixture").write_bytes(b"DRIFT")
        with self.assertRaises(MembraneHold):
            verify_inventory(self.spec["dependencies"])

    def test_closed_shapes_duplicate_and_nonfinite_json_rejected(self):
        for raw in (b'{"x":1,"x":2}', b'{"x":NaN}'):
            with self.assertRaises(ValueError):
                strict_json(raw)
        self.admission["extra"] = "invalid"
        with self.assertRaises(MembraneHold):
            self.build()

    def test_phase_lock_inside_source_denied_before_any_write(self):
        self.admission["phase_lock_root"] = str(self.fixture.source)
        with self.assertRaises(MembraneHold):
            self.build()
        self.assertFalse((self.fixture.source/"run.lock").exists())

    def test_source_output_overlap_denied_before_any_write(self):
        self.bundle["generation_root"] = str(self.fixture.source)
        with self.assertRaises(MembraneHold):
            self.build()
        self.assertFalse((self.fixture.stage/"generation.started.json").exists())
