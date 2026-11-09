"""B10 integration acceptance over the exact saved playable run.

The tests are effect-free: they bind immutable real artifacts, exercise the
operator checkpoints in temporary roots, and never invoke a model or store.
"""

from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import test_playable_admission as fixtures
from agng_grag_op.operator_surface import (
    EVIDENCE_SCHEMA,
    EXPECTED_STATUS,
    OperatorSurfaceError,
    create_plan_checkpoint,
    result_projection,
    resume_checkpoint,
    status_projection,
)


PACKAGE_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = PACKAGE_ROOT.parents[1]
RUN_ID = "s13-playable-c0-20260913T181547Z"
SOURCE = REPO_ROOT / "CERG-R(ASe)LDLOMLAN SOURCE/•  AntiGod_ - ⁻⁻NotGod  •, v5.txt"
REAL_ARTIFACTS = {
    "ADMISSION": REPO_ROOT / ".agng/state/c0/s13/M_C0_S13_PLAYABLE_CASE_BIND.20260913T181547Z.v1.json",
    "RESULT_REGISTRY": REPO_ROOT / ".agng/state/a1/s13/b6-results/s13-playable-c0-20260913T181547Z/REGISTRY.attempt3.result.v1.json",
    "RESULT_EXCHANGE": REPO_ROOT / ".agng/state/a1/s13/b6-results/s13-playable-c0-20260913T181547Z/EXCHANGE.attempt1.result.v1.json",
    "RESULT_ASTSP": REPO_ROOT / ".agng/state/a1/s13/b6-results/s13-playable-c0-20260913T181547Z/ASTSP.attempt1.result.v1.json",
    "RESULT_SSE": REPO_ROOT / ".agng/state/a1/s13/b6-results/s13-playable-c0-20260913T181547Z/SSE.attempt1.result.v1.json",
    "RESULT_RASE_SPARK": REPO_ROOT / ".agng/state/a1/s13/b6-results/s13-playable-c0-20260913T181547Z/RASE_SPARK.attempt1.result.v1.json",
    "CANDIDATE": REPO_ROOT / ".agng/state/c0/s13/b8-candidate-audit-register-20260916T163608Z/CANDIDATE_V3_A0_AUDIT_REPAIRED.v1.json",
    "AUDIT": REPO_ROOT / ".agng/state/a0/s13/M_A0_S13_B8_DESIGNATED_SUCCESSOR_AUDIT_ecbb70ba.20260916T184600Z.v1.json",
    "REGISTRATION": REPO_ROOT / ".agng/state/g0/s13/M_G0_S13_B8_CANDIDATE_V3_G0_REGISTRATION.20260916T192719Z.v1.json",
}


def file_ref(path: Path) -> dict:
    payload = path.read_bytes()
    return {
        "path": str(path.resolve()),
        "sha256": hashlib.sha256(payload).hexdigest(),
        "bytes": len(payload),
    }


class B10IntegrationAcceptanceTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory(prefix="b10-integration-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        schema_path = PACKAGE_ROOT / "schemas/playable-run-plan.v1.schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        self.plan = fixtures.schema_shape(schema, schema)
        fixtures.materialize_artifact_refs(self.plan, self.root)
        self.plan["run_id"] = RUN_ID
        self.plan["wave_set_id"] = "s13rase-e848f0b228250754"
        self.plan["output"]["logical_run_root"] = str(self.root)
        self.plan["output"]["resolved_run_root"] = str(self.root)
        self.plan_path = self.root / "run-plan.json"
        self.plan_path.write_text(json.dumps(self.plan), encoding="utf-8")
        self.case_path = self.root / "case.json"
        self.case_path.write_text(json.dumps({
            "schema": "agng.sector13.operator-case.v1",
            "run_id": RUN_ID,
            "case_id": "b10-positive-playable",
            "question": "Open the exact audited, registered, noncanonical source-local result.",
        }), encoding="utf-8")
        self.state0 = self.root / "operator-00.json"
        create_plan_checkpoint(self.plan_path, self.plan, self.case_path, self.state0)

    def _descriptor(self, kind: str, *, artifact: Path | None = None, run_id: str = RUN_ID) -> Path:
        artifact_path = artifact or REAL_ARTIFACTS[kind]
        bindings: dict[str, str] = {}
        if kind == "AUDIT":
            bindings["candidate_sha256"] = file_ref(REAL_ARTIFACTS["CANDIDATE"])["sha256"]
        if kind == "REGISTRATION":
            bindings = {
                "candidate_sha256": file_ref(REAL_ARTIFACTS["CANDIDATE"])["sha256"],
                "audit_sha256": file_ref(REAL_ARTIFACTS["AUDIT"])["sha256"],
            }
        path = self.root / f"evidence-{kind.lower()}-{hashlib.sha256(str(artifact_path).encode()).hexdigest()[:8]}.json"
        path.write_text(json.dumps({
            "schema": EVIDENCE_SCHEMA,
            "run_id": run_id,
            "kind": kind,
            "status": EXPECTED_STATUS[kind],
            "artifact": file_ref(artifact_path),
            "bindings": bindings,
        }), encoding="utf-8")
        return path

    def test_positive_run_interruption_resume_duplicate_and_result(self):
        state1 = self.root / "operator-01.json"
        resume_checkpoint(self.state0, [("ADMISSION", self._descriptor("ADMISSION"))], state1)

        interrupted = self.root / "operator-02-interrupted.json"
        resume_checkpoint(state1, [
            ("RESULT_REGISTRY", self._descriptor("RESULT_REGISTRY")),
            ("RESULT_EXCHANGE", self._descriptor("RESULT_EXCHANGE")),
        ], interrupted)
        report = status_projection(interrupted)
        self.assertEqual(report["stage"], "ADMITTED_WAITING_RESULTS")
        self.assertEqual(report["named_waits"], [
            "RESULT_ASTSP", "RESULT_SSE", "RESULT_RASE_SPARK",
        ])

        after_results = self.root / "operator-03-results.json"
        resume_checkpoint(interrupted, [
            ("RESULT_ASTSP", self._descriptor("RESULT_ASTSP")),
            ("RESULT_SSE", self._descriptor("RESULT_SSE")),
            ("RESULT_RASE_SPARK", self._descriptor("RESULT_RASE_SPARK")),
        ], after_results)
        self.assertEqual(status_projection(after_results)["named_waits"], ["CANDIDATE"])

        after_candidate = self.root / "operator-04-candidate.json"
        resume_checkpoint(after_results, [("CANDIDATE", self._descriptor("CANDIDATE"))], after_candidate)
        after_audit = self.root / "operator-05-audit.json"
        resume_checkpoint(after_candidate, [("AUDIT", self._descriptor("AUDIT"))], after_audit)
        complete = self.root / "operator-06-complete.json"
        resume_checkpoint(after_audit, [("REGISTRATION", self._descriptor("REGISTRATION"))], complete)

        duplicate_destination = self.root / "operator-duplicate-must-not-exist.json"
        outcome = resume_checkpoint(
            complete,
            [("REGISTRATION", self._descriptor("REGISTRATION"))],
            duplicate_destination,
        )
        self.assertTrue(outcome["identical_noop"])
        self.assertFalse(duplicate_destination.exists())
        result = result_projection(complete)
        self.assertEqual(result["answer"], json.loads(REAL_ARTIFACTS["CANDIDATE"].read_text())["answer"])
        self.assertEqual(len(result["claims"]), 6)
        self.assertFalse(result["canonical"])
        self.assertFalse(result["approved"])

    def test_cross_run_and_conflicting_retransmission_fail_without_successor(self):
        forged = self._descriptor("ADMISSION", run_id="another-run")
        with self.assertRaisesRegex(OperatorSurfaceError, "run_id or kind mismatch"):
            resume_checkpoint(self.state0, [("ADMISSION", forged)], self.root / "forged.json")
        self.assertFalse((self.root / "forged.json").exists())

        admission = self._descriptor("ADMISSION")
        state1 = self.root / "operator-01.json"
        resume_checkpoint(self.state0, [("ADMISSION", admission)], state1)
        conflicting_artifact = self.root / "conflicting-admission.json"
        conflicting_artifact.write_text('{"different":true}', encoding="utf-8")
        conflict = self._descriptor("ADMISSION", artifact=conflicting_artifact)
        with self.assertRaisesRegex(OperatorSurfaceError, "conflicting duplicate"):
            resume_checkpoint(state1, [("ADMISSION", conflict)], self.root / "conflict.json")
        self.assertFalse((self.root / "conflict.json").exists())

    def test_real_b7_records_have_lineage_and_one_source_explicit_relation(self):
        output = REPO_ROOT / ".agng/state/c0/s13/b7-cerg-source-controls-20260916T155307Z/output"
        witness = json.loads((output / "01-rase-export/sector-13b-witness/CORPUS_WITNESS.v1.json").read_text())
        sense = json.loads((output / "02-schema-guard/sector-13b-epistemics/CONCEPT_SENSE_OBSERVATION.v1.json").read_text())
        argument = json.loads((output / "02-schema-guard/sector-13b-epistemics/ARGUMENT_CANDIDATE.v1.json").read_text())
        context = json.loads((output / "10-neo4j-retrieval/sector-13b-context/CONTEXT_ENVELOPE.v1.json").read_text())
        self.assertEqual(sense["witness_id"], witness["witness_id"])
        self.assertEqual(argument["witness_id"], witness["witness_id"])
        self.assertEqual(argument["relation_status"], "SOURCE_EXPLICIT_ARGUMENT_RELATION")
        selected_ids = {item["item_id"] for item in context["selected_items"]}
        self.assertIn(witness["witness_id"], selected_ids)
        self.assertIn(sense["observation_id"], selected_ids)
        self.assertIn(argument["argument_id"], selected_ids)
        for unit in argument["units"]:
            locator = unit["locator"]
            span = SOURCE.read_bytes()[locator["start_offset"]:locator["end_offset"]]
            self.assertEqual(hashlib.sha256(span).hexdigest(), locator["text_digest"])

    def test_new_disjoint_blind_source_probes_hide_expected_answers(self):
        source_bytes = SOURCE.read_bytes()
        ranges = [(4096, 4160), (8192, 8256), (12288, 12352)]
        public_manifest = {
            "schema": "agng.sector13.b10-blind-probe-manifest.v1",
            "source": file_ref(SOURCE),
            "probes": [
                {"probe_id": f"blind-{index}", "start_offset": start, "end_offset": end,
                 "offset_unit": "UTF8_BYTE"}
                for index, (start, end) in enumerate(ranges, 1)
            ],
        }
        expected = {
            probe["probe_id"]: hashlib.sha256(
                source_bytes[probe["start_offset"]:probe["end_offset"]]
            ).hexdigest()
            for probe in public_manifest["probes"]
        }
        serialized_public = json.dumps(public_manifest, sort_keys=True)
        self.assertNotIn("expected", serialized_public)
        self.assertTrue(all(value not in serialized_public for value in expected.values()))
        self.assertTrue(all(
            right[0] >= left[1] for left, right in zip(ranges, ranges[1:])
        ))
        self.assertTrue(all(end <= 200000 for _, end in ranges))

        # The producer sees only the public locators and source binding. The
        # evaluator-owned expected map is not passed into this function.
        def producer_observations(manifest: dict) -> dict[str, str]:
            source = Path(manifest["source"]["path"])
            payload = source.read_bytes()
            self.assertEqual(hashlib.sha256(payload).hexdigest(), manifest["source"]["sha256"])
            return {
                probe["probe_id"]: hashlib.sha256(
                    payload[probe["start_offset"]:probe["end_offset"]]
                ).hexdigest()
                for probe in manifest["probes"]
            }

        observed = producer_observations(public_manifest)
        self.assertEqual(observed, expected)

    def test_root_escape_and_same_name_overwrite_fail_closed(self):
        outside = self.root.parent / "outside-b10.json"
        with self.assertRaisesRegex(OperatorSurfaceError, "escapes run output root"):
            create_plan_checkpoint(self.plan_path, self.plan, self.case_path, outside)
        existing = self.root / "already-present.json"
        existing.write_text('{"foreign":true}', encoding="utf-8")
        with self.assertRaises(OperatorSurfaceError):
            create_plan_checkpoint(self.plan_path, self.plan, self.case_path, existing)
        self.assertEqual(existing.read_text(), '{"foreign":true}')


if __name__ == "__main__":
    unittest.main()
