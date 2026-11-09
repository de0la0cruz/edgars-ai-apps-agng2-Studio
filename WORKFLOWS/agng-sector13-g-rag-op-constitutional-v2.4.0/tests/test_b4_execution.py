import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from datetime import datetime, timedelta, timezone

from agng_grag_op.b4 import B4Error
from agng_grag_op.b4_execution import M06Gate, verify_selection, verify_component_lock
from agng_grag_op.contracts import canonical_digest, sha256_file
from agng_grag_op.runtime import OutsideB4, assemble_b4


class AdmissionTests(unittest.TestCase):
    def setUp(self):
        self.request = {"run_id": "r", "snapshot_sha256": "a"*64, "model_lock": {"bound": "test"},
                        "resource_receipt_schema": {"path": "schema"},
                        "resource_admissions": {"OLLAMA_EMBED_BATCH": {
                            "receipt": {"path": "receipt", "sha256": "b"*64},
                            "host_profile": {"path": "host", "sha256": "c"*64},
                            "workload_profile": {"path": "workload", "sha256": "d"*64},
                            "run_binding": {"path": "binding"}}}}
        now = datetime.now(timezone.utc)
        self.receipt = {"decision": "ADMIT", "phase": "OLLAMA_EMBED_BATCH",
                        "resource_ready": True, "logical_ready": True,
                        "measurements": {"memory_pressure": "NORMAL"},
                        "observed_at": (now - timedelta(seconds=1)).isoformat(),
                        "expires_at": (now + timedelta(seconds=300)).isoformat(),
                        "host_profile_digest": "c"*64, "workload_profile_digest": "d"*64}
        self.binding = {k: self.request[k] for k in ("run_id", "snapshot_sha256", "model_lock")}
        self.binding.update({"admission_sha256": "b"*64, "phase": "OLLAMA_EMBED_BATCH",
                             "max_elapsed_seconds": 300, "max_generated_tokens": 512,
                             "embedding_batch_size": 8, "b4_includes_small_mlx_normalization": True})

    def check(self):
        self.receipt["record_digest"] = canonical_digest({k: v for k, v in self.receipt.items() if k != "record_digest"})
        values = {"schema": {}, "receipt": self.receipt, "host": {}, "workload": {}, "binding": self.binding}
        with patch("agng_grag_op.b4_execution.read_pin", side_effect=lambda ref, root: values[ref["path"]]):
            M06Gate(self.request, Path("/tmp"))("SOURCE_EMBEDDING")

    def test_missing_current_admission(self):
        with self.assertRaisesRegex(B4Error, "CURRENT_M06_INFERENCE_ADMISSION_ABSENT"):
            M06Gate({}, Path("/tmp"))("SOURCE_EMBEDDING")

    def test_missing_generation_rejects_before_source_phase_or_lock(self):
        gate = M06Gate(self.request, Path("/tmp"))
        with patch.object(gate, "_check") as check:
            with self.assertRaisesRegex(B4Error, "ADMISSION_ABSENT:OLLAMA_GENERATION"):
                gate.__enter__()
            check.assert_not_called()
            self.assertIsNone(gate.handle)

    def test_valid_pinned_admission(self):
        self.check()

    def test_expired_admission(self):
        self.receipt["expires_at"] = "2001-01-01T00:00:00Z"
        with self.assertRaisesRegex(B4Error, "M06_NOT_CURRENT"):
            self.check()

    def test_wrong_phase(self):
        self.receipt["phase"] = "STEADY_GRAPH_QUERY"
        with self.assertRaisesRegex(B4Error, "NOT_ADMITTED"):
            self.check()

    def test_warning_pressure(self):
        self.receipt["measurements"]["memory_pressure"] = "WARNING"
        with self.assertRaisesRegex(B4Error, "PRESSURE"):
            self.check()

    def test_wrong_workload_digest(self):
        self.receipt["workload_profile_digest"] = "f"*64
        with self.assertRaisesRegex(B4Error, "PROFILE_BINDING"):
            self.check()

    def test_wrong_run(self):
        self.binding["run_id"] = "other"
        with self.assertRaisesRegex(B4Error, "RUN_WORKLOAD"):
            self.check()

    def test_unbound_budget(self):
        self.binding["max_elapsed_seconds"] = 0
        with self.assertRaisesRegex(B4Error, "BUDGET"):
            self.check()

    def test_unbound_mlx_coexistence(self):
        self.binding["b4_includes_small_mlx_normalization"] = False
        with self.assertRaisesRegex(B4Error, "BUDGET"):
            self.check()

    def test_b4_cannot_call_other_component_writes(self):
        with self.assertRaisesRegex(RuntimeError, "OUTSIDE_ADMITTED_B4"):
            OutsideB4("NEO4J").admit({})

    def test_wrong_selected_package(self):
        with self.assertRaisesRegex(B4Error, "IMPORT_MISMATCH"):
            verify_selection({"package_root": "v2.3.0"}, Path("/tmp"))


class ComponentLockTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.requirements = self.root / "requirements.lock"
        self.requirements.write_text("mlx==0.32.0\nllama-index-core==0.14.0\npydantic==2.11.5\n")
        self.lock = {"python": {"version": sys.version.split()[0], "lockFile": str(self.requirements),
                                 "lockSha256": sha256_file(self.requirements)},
                     "inference": {"mlxVersion": "0.32.0", "embeddingModel": "e", "embeddingModelSha256": "a"*64,
                                   "generationModel": "g", "generationModelSha256": "b"*64, "embeddingDimension": 2},
                     "orchestration": {"llamaIndexVersion": "0.14.0"}, "schema": {"pydanticVersion": "2.11.5"}}
        path = self.root / "lock.json"
        path.write_text(json.dumps(self.lock))
        self.selection = {"component_lock": {"path": str(path), "sha256": sha256_file(path)},
                          "auxiliary_dependency_versions": {"jsonschema": "4.26.0"},
                          "model_lock": {"embedding_model": "e", "embedding_model_digest": "a"*64,
                                         "generation_model": "g", "generation_model_digest": "b"*64, "dimension": 2}}
        self.versions = {"mlx": "0.32.0", "llama-index-core": "0.14.0", "pydantic": "2.11.5", "jsonschema": "4.26.0"}

    def check(self):
        with patch("agng_grag_op.b4_execution.metadata.version", side_effect=self.versions.__getitem__):
            verify_component_lock(self.selection, self.root)

    def test_current_component_pins(self):
        self.check()

    def test_lock_bytes_drift_rejects(self):
        self.selection["component_lock"]["sha256"] = "0"*64
        with self.assertRaisesRegex(B4Error, "INPUT_PIN_MISMATCH"):
            self.check()

    def test_dependency_lock_drift_rejects(self):
        self.requirements.write_text("mlx==changed\n")
        with self.assertRaisesRegex(B4Error, "DEPENDENCY_LOCK_DRIFT"):
            self.check()

    def test_installed_version_drift_rejects(self):
        self.versions["mlx"] = "0.33.0"
        with self.assertRaisesRegex(B4Error, "DEPENDENCY_VERSION_DRIFT:mlx"):
            self.check()

    def test_unbound_auxiliary_dependency_rejects(self):
        del self.selection["auxiliary_dependency_versions"]
        with self.assertRaisesRegex(B4Error, "DEPENDENCY_VERSION_DRIFT:jsonschema"):
            self.check()

    def test_wrong_component_model_digest_rejects(self):
        self.selection["model_lock"]["generation_model_digest"] = "c"*64
        with self.assertRaisesRegex(B4Error, "COMPONENT_MODEL_LOCK_MISMATCH"):
            self.check()
