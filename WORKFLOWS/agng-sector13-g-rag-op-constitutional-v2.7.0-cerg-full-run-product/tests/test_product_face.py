"""Reusable product-face acceptance tests over the exact accepted run bytes."""

from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import test_playable_admission as fixtures
from test_b10_integration_acceptance import REAL_ARTIFACTS, file_ref

from agng_grag_op.operator_surface import EVIDENCE_SCHEMA, EXPECTED_STATUS
from agng_grag_op.product import ProductError, face_board, run, verify_activation


class ProductFaceTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="cerg-product-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.generation_root = self.root / "GENERATIONS" / "RLDLOMLAN"
        self.run_root = self.generation_root / "wave-product" / "run-product"
        self.run_root.mkdir(parents=True)

        package_root = Path(__file__).resolve().parents[1]
        schema_path = package_root / "schemas/playable-run-plan.v1.schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        self.plan = fixtures.schema_shape(schema, schema)
        fixtures.materialize_artifact_refs(self.plan, self.root)
        self.plan["run_id"] = "run-product"
        self.plan["wave_set_id"] = "wave-product"
        self.plan["output"]["logical_run_root"] = str(self.run_root)
        self.plan["output"]["resolved_run_root"] = str(self.run_root)
        self.plan_path = self.root / "run-plan.json"
        self.plan_path.write_text(json.dumps(self.plan), encoding="utf-8")

        self.case_path = self.root / "case.json"
        self.case_path.write_text(json.dumps({
            "schema": "agng.sector13.operator-case.v1",
            "run_id": "run-product",
            "case_id": "reusable-full-run",
            "question": "Open the exact audited and registered source-local result.",
        }), encoding="utf-8")

        self.boot = "TEST-BOOT-0001"
        self.activation_path = self.root / "activation.json"
        self.activation_path.write_text(json.dumps({
            "token": "LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE",
            "status": "ACTIVATION_REGISTERED",
            "all23GatesPass": True,
            "rootAuditPass": True,
            "activationRegistrationComplete": True,
            "green": True,
            "live": True,
            "greenTokenMinted": True,
            "path1Hold": False,
            "boot": self.boot,
        }), encoding="utf-8")
        self.activation_sha = hashlib.sha256(self.activation_path.read_bytes()).hexdigest()
        self.evidence_root = self.run_root / "00-control/sector-13b/cerg-face/evidence"
        self.evidence_root.mkdir(parents=True)

    def _descriptor(self, kind: str) -> Path:
        bindings: dict[str, str] = {}
        if kind == "AUDIT":
            bindings["candidate_sha256"] = file_ref(REAL_ARTIFACTS["CANDIDATE"])["sha256"]
        elif kind == "REGISTRATION":
            bindings = {
                "candidate_sha256": file_ref(REAL_ARTIFACTS["CANDIDATE"])["sha256"],
                "audit_sha256": file_ref(REAL_ARTIFACTS["AUDIT"])["sha256"],
            }
        path = self.evidence_root / f"{kind}.json"
        path.write_text(json.dumps({
            "schema": EVIDENCE_SCHEMA,
            "run_id": "run-product",
            "kind": kind,
            "status": EXPECTED_STATUS[kind],
            "artifact": file_ref(REAL_ARTIFACTS[kind]),
            "bindings": bindings,
        }), encoding="utf-8")
        return path

    def _run(self) -> dict:
        return run(
            plan_path=self.plan_path,
            case_path=self.case_path,
            activation_path=self.activation_path,
            activation_sha256=self.activation_sha,
            generation_root=self.generation_root,
            evidence_root=self.evidence_root,
            boot_reader=lambda: self.boot,
        )

    def test_face_names_product_and_honest_effect_classes(self):
        board = face_board()
        self.assertEqual(board["product"], "CERG-R(ASe)LDLOMLAN")
        effects = {item["command"]: item["effect"] for item in board["commands"]}
        self.assertEqual(effects["run"], "CREATE_ONCE_CONTROL")
        self.assertEqual(effects["export"], "G0_GUARDED_WRITE")

    def test_one_command_initializes_waits_then_completes_from_exact_evidence(self):
        waiting = self._run()
        self.assertEqual(waiting["terminal"], "CERG_FULL_RUN_WAITING")
        self.assertEqual(waiting["named_waits"], ["ADMISSION"])

        for kind in EXPECTED_STATUS:
            self._descriptor(kind)
        complete = self._run()
        self.assertEqual(complete["terminal"], "CERG_FULL_RUN_COMPLETE")
        self.assertTrue(complete["result_ready"])
        self.assertEqual(complete["result"]["answer"], json.loads(
            REAL_ARTIFACTS["CANDIDATE"].read_text(encoding="utf-8")
        )["answer"])
        self.assertFalse(complete["result"]["canonical"])
        self.assertFalse(complete["result"]["approved"])

        duplicate = self._run()
        self.assertEqual(duplicate["checkpoint"]["sha256"], complete["checkpoint"]["sha256"])

    def test_stale_boot_and_digest_fail_before_checkpoint(self):
        with self.assertRaisesRegex(ProductError, "digest mismatch"):
            verify_activation(
                self.activation_path,
                "0" * 64,
                boot_reader=lambda: self.boot,
            )
        with self.assertRaisesRegex(ProductError, "boot is stale"):
            self._run_with_boot("ANOTHER-BOOT")
        self.assertFalse((self.run_root / "00-control/sector-13b/cerg-face/checkpoint-000.json").exists())

    def _run_with_boot(self, boot: str) -> dict:
        return run(
            plan_path=self.plan_path,
            case_path=self.case_path,
            activation_path=self.activation_path,
            activation_sha256=self.activation_sha,
            generation_root=self.generation_root,
            evidence_root=self.evidence_root,
            boot_reader=lambda: boot,
        )

    def test_output_root_must_be_inside_generations(self):
        self.plan["output"]["logical_run_root"] = str(self.root / "outside")
        self.plan["output"]["resolved_run_root"] = str(self.root / "outside")
        self.plan_path.write_text(json.dumps(self.plan), encoding="utf-8")
        with self.assertRaisesRegex(ProductError, "run output escapes"):
            self._run()

    def test_existing_run_rejects_different_case(self):
        self._run()
        different_case = self.root / "different-case.json"
        different_case.write_text(json.dumps({
            "schema": "agng.sector13.operator-case.v1",
            "run_id": "run-product",
            "case_id": "different-case",
            "question": "This must not replace the already-bound operator case.",
        }), encoding="utf-8")
        with self.assertRaisesRegex(ProductError, "another operator case"):
            run(
                plan_path=self.plan_path,
                case_path=different_case,
                activation_path=self.activation_path,
                activation_sha256=self.activation_sha,
                generation_root=self.generation_root,
                evidence_root=self.evidence_root,
                boot_reader=lambda: self.boot,
            )


if __name__ == "__main__":
    unittest.main()
