"""B9 operator plan/status/resume/result tests; no runtime effect is invoked."""

from __future__ import annotations

import copy
import contextlib
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path

import test_playable_admission as fixtures
from agng_grag_op.operator_surface import (
    EVIDENCE_KINDS,
    EXPECTED_STATUS,
    OperatorSurfaceError,
    create_plan_checkpoint,
    load_checkpoint,
    result_projection,
    resume_checkpoint,
    status_projection,
)
from agng_grag_op.cli import build_parser


class OperatorSurfaceTests(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory(prefix="b9-operator-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.schema_path = fixtures.ROOT / "schemas/playable-run-plan.v1.schema.json"
        schema = json.loads(self.schema_path.read_text(encoding="utf-8"))
        self.plan = fixtures.schema_shape(schema, schema)
        fixtures.materialize_artifact_refs(self.plan, self.root)
        self.plan["run_id"] = "b9-operator-test"
        self.plan["wave_set_id"] = "b9-wave-test"
        self.plan["output"]["logical_run_root"] = str(self.root)
        self.plan["output"]["resolved_run_root"] = str(self.root)
        self.plan_path = self.root / "run-plan.json"
        self.plan_path.write_text(json.dumps(self.plan), encoding="utf-8")
        self.case_path = self.root / "case.json"
        self.case_path.write_text(json.dumps({
            "schema": "agng.sector13.operator-case.v1",
            "run_id": self.plan["run_id"],
            "case_id": "case-1",
            "question": "Show the exact registered noncanonical result.",
        }), encoding="utf-8")
        self.state0 = self.root / "operator-00.json"
        create_plan_checkpoint(self.plan_path, self.plan, self.case_path, self.state0)

    def _descriptor(self, kind: str, *, suffix: str = "", bindings: dict | None = None) -> Path:
        artifact = self.root / f"artifact-{kind.lower()}{suffix}.json"
        content = {"kind": kind, "payload": f"exact-{kind}{suffix}"}
        if kind == "CANDIDATE":
            source = self.root / "fixture.txt"
            source.write_bytes(b"fixture")
            content.update({
                "status": "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
                "sourceLocalOnly": True,
                "canonicalTruthClaimed": False,
                "source": {
                    "path": "fixture.txt",
                    "sha256": hashlib.sha256(b"fixture").hexdigest(),
                    "bytes": 7,
                },
                "answer": "A bounded source-local answer supported by the cited fixture span.",
                "claims": [{
                    "id": "claim-1",
                    "text": "The fixture supports one bounded claim.",
                    "citations": [{
                        "relative_path": "fixture.txt",
                        "offset_unit": "UTF8_BYTE",
                        "start_offset": 0,
                        "end_offset": 7,
                        "text_digest": hashlib.sha256(b"fixture").hexdigest(),
                    }],
                }],
                "limitations": "One exact seven-byte test fixture span.",
            })
        elif kind == "AUDIT":
            content["decision"] = "PASS"
        elif kind == "REGISTRATION":
            content["terminal"] = "G0_REGISTERED_PROPOSED_NOT_CANONICAL_NOT_APPROVED"
        artifact.write_text(json.dumps(content), encoding="utf-8")
        payload = artifact.read_bytes()
        descriptor = self.root / f"evidence-{kind.lower()}{suffix}.json"
        descriptor.write_text(json.dumps({
            "schema": "agng.sector13.operator-evidence.v1",
            "run_id": self.plan["run_id"],
            "kind": kind,
            "status": EXPECTED_STATUS[kind],
            "artifact": {
                "path": str(artifact),
                "sha256": hashlib.sha256(payload).hexdigest(),
                "bytes": len(payload),
            },
            "bindings": bindings or {},
        }), encoding="utf-8")
        return descriptor

    def _complete(self) -> tuple[Path, dict[str, Path]]:
        descriptors: dict[str, Path] = {}
        state = self.state0
        descriptors["ADMISSION"] = self._descriptor("ADMISSION")
        state1 = self.root / "operator-01.json"
        resume_checkpoint(state, [("ADMISSION", descriptors["ADMISSION"])], state1)
        state = state1
        result_additions = []
        for kind in EVIDENCE_KINDS[1:6]:
            descriptors[kind] = self._descriptor(kind)
            result_additions.append((kind, descriptors[kind]))
        state2 = self.root / "operator-02.json"
        resume_checkpoint(state, result_additions, state2)
        state = state2
        descriptors["CANDIDATE"] = self._descriptor("CANDIDATE")
        state3 = self.root / "operator-03.json"
        resume_checkpoint(state, [("CANDIDATE", descriptors["CANDIDATE"])], state3)
        state = state3
        candidate_sha = load_checkpoint(state)["evidence"]["CANDIDATE"]["artifact"]["sha256"]
        descriptors["AUDIT"] = self._descriptor(
            "AUDIT", bindings={"candidate_sha256": candidate_sha}
        )
        state4 = self.root / "operator-04.json"
        resume_checkpoint(state, [("AUDIT", descriptors["AUDIT"])], state4)
        state = state4
        loaded = load_checkpoint(state)
        descriptors["REGISTRATION"] = self._descriptor("REGISTRATION", bindings={
            "candidate_sha256": loaded["evidence"]["CANDIDATE"]["artifact"]["sha256"],
            "audit_sha256": loaded["evidence"]["AUDIT"]["artifact"]["sha256"],
        })
        state5 = self.root / "operator-05.json"
        resume_checkpoint(state, [("REGISTRATION", descriptors["REGISTRATION"])], state5)
        return state5, descriptors

    def test_plan_and_status_name_first_wait_without_execution_claim(self):
        report = status_projection(self.state0)
        self.assertEqual(report["stage"], "PLAN_READY")
        self.assertEqual(report["named_waits"], ["ADMISSION"])
        self.assertFalse(report["effects_performed"])
        self.assertFalse(report["green"])
        self.assertFalse(report["live"])

    def test_supported_cli_plan_and_status(self):
        checkpoint = self.root / "operator-cli-00.json"
        parser = build_parser()
        plan_args = parser.parse_args([
            "--config", "/tmp/not-read.toml", "plan",
            "--plan", str(self.plan_path),
            "--case", str(self.case_path),
            "--state-dest", str(checkpoint),
        ])
        stream = io.StringIO()
        with contextlib.redirect_stdout(stream):
            code = plan_args.function(plan_args)
        report = json.loads(stream.getvalue())
        self.assertEqual(code, 0)
        self.assertEqual(report["terminal"], "B9_OPERATOR_PLAN_READY_NOT_EXECUTION_AUTHORITY")
        self.assertTrue(checkpoint.is_file())

        status_args = parser.parse_args([
            "--config", "/tmp/not-read.toml", "status", "--state", str(checkpoint)
        ])
        stream = io.StringIO()
        with contextlib.redirect_stdout(stream):
            code = status_args.function(status_args)
        report = json.loads(stream.getvalue())
        self.assertEqual(code, 0)
        self.assertEqual(report["named_waits"], ["ADMISSION"])

    def test_supported_cli_resume_and_result(self):
        admission = self._descriptor("ADMISSION")
        checkpoint = self.root / "operator-cli-01.json"
        parser = build_parser()
        resume_args = parser.parse_args([
            "--config", "/tmp/not-read.toml", "resume",
            "--state", str(self.state0),
            "--evidence", f"ADMISSION={admission}",
            "--state-dest", str(checkpoint),
        ])
        stream = io.StringIO()
        with contextlib.redirect_stdout(stream):
            code = resume_args.function(resume_args)
        report = json.loads(stream.getvalue())
        self.assertEqual(code, 0)
        self.assertEqual(report["terminal"], "B9_OPERATOR_RESUMED")
        self.assertEqual(report["named_waits"], list(EVIDENCE_KINDS[1:6]))

        complete, _ = self._complete()
        result_args = parser.parse_args([
            "--config", "/tmp/not-read.toml", "result", "--state", str(complete)
        ])
        stream = io.StringIO()
        with contextlib.redirect_stdout(stream):
            code = result_args.function(result_args)
        report = json.loads(stream.getvalue())
        self.assertEqual(code, 0)
        self.assertIn("bounded source-local answer", report["answer"])

    def test_resume_derives_all_named_waits_and_opens_exact_result(self):
        complete, _ = self._complete()
        status = status_projection(complete)
        self.assertEqual(status["stage"], "COMPLETE")
        self.assertEqual(status["named_waits"], [])
        self.assertTrue(status["result_ready"])
        result = result_projection(complete)
        self.assertEqual(result["terminal"], "B9_RESULT_OPENED_FROM_EXACT_REGISTERED_CANDIDATE")
        self.assertIn("bounded source-local answer", result["answer"])
        self.assertEqual(result["candidate_status"], "PROPOSED_NOT_CANONICAL_NOT_APPROVED")
        self.assertFalse(result["canonical"])
        self.assertFalse(result["approved"])

    def test_identical_duplicate_is_noop_without_successor_write(self):
        admission = self._descriptor("ADMISSION")
        state1 = self.root / "operator-01.json"
        resume_checkpoint(self.state0, [("ADMISSION", admission)], state1)
        unused = self.root / "operator-duplicate.json"
        outcome = resume_checkpoint(state1, [("ADMISSION", admission)], unused)
        self.assertTrue(outcome["identical_noop"])
        self.assertEqual(outcome["identical_evidence"], ["ADMISSION"])
        self.assertFalse(unused.exists())

    def test_conflicting_duplicate_is_quarantined_before_write(self):
        admission = self._descriptor("ADMISSION")
        state1 = self.root / "operator-01.json"
        resume_checkpoint(self.state0, [("ADMISSION", admission)], state1)
        conflict = self._descriptor("ADMISSION", suffix="-conflict")
        unused = self.root / "operator-conflict.json"
        with self.assertRaisesRegex(OperatorSurfaceError, "conflicting duplicate"):
            resume_checkpoint(state1, [("ADMISSION", conflict)], unused)
        self.assertFalse(unused.exists())

    def test_bound_artifact_drift_blocks_status_and_result(self):
        complete, descriptors = self._complete()
        candidate_descriptor = json.loads(descriptors["CANDIDATE"].read_text())
        candidate = Path(candidate_descriptor["artifact"]["path"])
        original = candidate.read_bytes()
        candidate.write_bytes(bytes([original[0] ^ 1]) + original[1:])
        with self.assertRaisesRegex(OperatorSurfaceError, "digest drift"):
            status_projection(complete)
        with self.assertRaises(OperatorSurfaceError):
            result_projection(complete)

    def test_result_refuses_to_open_before_registration(self):
        with self.assertRaisesRegex(OperatorSurfaceError, "named waits remain"):
            result_projection(self.state0)

    def test_empty_or_canned_candidate_fails_closed(self):
        for answer, claims, message in [
            ("", [], "answer is empty"),
            ("I don't know.", [{"id": "claim-1"}], "canned"),
        ]:
            descriptor = self._descriptor("CANDIDATE", suffix="-vacuous")
            receipt = json.loads(descriptor.read_text())
            artifact = Path(receipt["artifact"]["path"])
            content = json.loads(artifact.read_text())
            content["answer"] = answer
            content["claims"] = claims
            artifact.write_text(json.dumps(content), encoding="utf-8")
            payload = artifact.read_bytes()
            receipt["artifact"].update({
                "sha256": hashlib.sha256(payload).hexdigest(),
                "bytes": len(payload),
            })
            descriptor.write_text(json.dumps(receipt), encoding="utf-8")
            with self.assertRaisesRegex(OperatorSurfaceError, message):
                resume_checkpoint(self.state0, [("CANDIDATE", descriptor)], self.root / "unused.json")

    def test_uncited_or_source_mismatched_claim_fails_closed(self):
        descriptor = self._descriptor("CANDIDATE", suffix="-uncited")
        receipt = json.loads(descriptor.read_text())
        artifact = Path(receipt["artifact"]["path"])
        content = json.loads(artifact.read_text())
        content["claims"][0]["citations"] = []
        artifact.write_text(json.dumps(content), encoding="utf-8")
        payload = artifact.read_bytes()
        receipt["artifact"].update({
            "sha256": hashlib.sha256(payload).hexdigest(), "bytes": len(payload)
        })
        descriptor.write_text(json.dumps(receipt), encoding="utf-8")
        with self.assertRaisesRegex(OperatorSurfaceError, "uncited"):
            resume_checkpoint(self.state0, [("CANDIDATE", descriptor)], self.root / "unused.json")

        descriptor = self._descriptor("CANDIDATE", suffix="-bad-digest")
        receipt = json.loads(descriptor.read_text())
        artifact = Path(receipt["artifact"]["path"])
        content = json.loads(artifact.read_text())
        content["claims"][0]["citations"][0]["text_digest"] = "0" * 64
        artifact.write_text(json.dumps(content), encoding="utf-8")
        payload = artifact.read_bytes()
        receipt["artifact"].update({
            "sha256": hashlib.sha256(payload).hexdigest(), "bytes": len(payload)
        })
        descriptor.write_text(json.dumps(receipt), encoding="utf-8")
        with self.assertRaisesRegex(OperatorSurfaceError, "does not match source bytes"):
            resume_checkpoint(self.state0, [("CANDIDATE", descriptor)], self.root / "unused-2.json")

    def test_registration_must_bind_exact_candidate_and_audit(self):
        complete, _ = self._complete()
        state = load_checkpoint(complete)
        tampered = copy.deepcopy(state)
        tampered["evidence"]["REGISTRATION"]["bindings"]["candidate_sha256"] = "f" * 64
        tampered.pop("state_digest")
        from agng_grag_op.contracts import canonical_digest
        tampered["state_digest"] = canonical_digest(tampered)
        path = self.root / "operator-tampered.json"
        path.write_text(json.dumps(tampered), encoding="utf-8")
        with self.assertRaisesRegex(OperatorSurfaceError, "REGISTRATION|registration does not bind"):
            load_checkpoint(path)


if __name__ == "__main__":
    unittest.main()
