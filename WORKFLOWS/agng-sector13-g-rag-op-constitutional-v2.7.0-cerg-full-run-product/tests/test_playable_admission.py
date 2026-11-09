from __future__ import annotations

import copy
import contextlib
import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agng_grag_op.admission import (  # noqa: E402
    AdmissionError,
    reconcile_task_results,
    seal_task_assignment,
    seal_task_result,
    validate_run_plan,
    validate_task_result,
)
from agng_grag_op.contracts import ContractError, require_primary_citations  # noqa: E402
from agng_grag_op.cli import build_parser  # noqa: E402
from agng_grag_op.gateway import ConstitutionalGateway, GatewayError, REQUIRED_COMPONENTS  # noqa: E402
from agng_grag_op.models import OrchestrationRequest  # noqa: E402


def schema_shape(schema: dict, node: dict) -> object:
    if "$ref" in node:
        return schema_shape(schema, schema["$defs"][node["$ref"].rsplit("/", 1)[1]])
    if "const" in node:
        return node["const"]
    if "enum" in node:
        return node["enum"][0]
    kind = node.get("type")
    if kind == "object":
        return {
            key: schema_shape(schema, node["properties"][key])
            for key in node["required"]
        }
    if kind == "array":
        count = node.get("minItems", 0)
        if node.get("uniqueItems") and "enum" in node["items"]:
            return node["items"]["enum"][:count]
        return [schema_shape(schema, node["items"]) for _ in range(count)]
    if kind == "integer":
        return node.get("minimum", 1)
    if kind == "string":
        if node.get("pattern") == "^[a-f0-9]{64}$":
            return "a" * 64
        if node.get("pattern") == "^/":
            return "/tmp/agng-playable-b1"
        return "fixture"
    raise AssertionError(node)


def materialize_artifact_refs(value: object, root: Path) -> None:
    counter = 0

    def visit(node: object) -> None:
        nonlocal counter
        if isinstance(node, dict):
            if {"path", "file_sha256", "bytes"}.issubset(node):
                counter += 1
                path = root / f"artifact-{counter}.json"
                payload = f'{{"fixture":{counter}}}\n'.encode()
                path.write_bytes(payload)
                node["path"] = str(path)
                node["file_sha256"] = hashlib.sha256(payload).hexdigest()
                node["bytes"] = len(payload)
            for child in node.values():
                visit(child)
        elif isinstance(node, list):
            for child in node:
                visit(child)

    visit(value)


class PlayableAdmissionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.schema_path = ROOT / "schemas/playable-run-plan.v1.schema.json"
        self.schema = json.loads(self.schema_path.read_text(encoding="utf-8"))

    def assignment(self, output_root: Path, lens: str = "REGISTRY") -> dict:
        endpoint = f"agentastic://workspace/terminal/{lens}"
        return seal_task_assignment(
            {
                "schema": "agng.sector13.task-assignment.v1",
                "task": {
                    "task_id": f"task-{lens.lower()}",
                    "run_id": "s13-playable-b1-test",
                    "assigned_endpoint": endpoint,
                    "lens": lens,
                    "graph_snapshot_digest": "1" * 64,
                    "subgraph_digest": "2" * 64,
                    "evidence_ids": [f"evidence-{lens.lower()}"],
                    "instructions": f"Return the bounded {lens} evidence result.",
                },
                "request_digest": "3" * 64,
                "source_selection_digest": "4" * 64,
                "component_lock_digest": "5" * 64,
                "model_lock_digest": "6" * 64,
                "schema_lock_digest": "7" * 64,
                "endpoint_identity": {
                    "endpoint_subject": endpoint,
                    "legal_root": "C0",
                    "observed_at_utc": "2026-09-13T18:00:00Z",
                    "proof_sha256": "8" * 64,
                },
                "attempt": 1,
                "deadline_utc": "2026-09-13T18:10:00Z",
                "allowed_output_root": str(output_root),
                "resource_admission": {
                    "path": "/tmp/resource-admission.json",
                    "sha256": "9" * 64,
                    "schema": "agng.sector13.resource-admission.v1",
                    "version": "1",
                },
            }
        )

    def result(self, assignment: dict, artifact: Path) -> dict:
        artifact.write_text("bounded result\n", encoding="utf-8")
        import hashlib

        artifact_sha = hashlib.sha256(artifact.read_bytes()).hexdigest()
        task = assignment["task"]
        return seal_task_result(
            {
                "schema": "agng.sector13.task-result.v1",
                "task_id": task["task_id"],
                "run_id": task["run_id"],
                "lens": task["lens"],
                "producer_endpoint": task["assigned_endpoint"],
                "assignment_digest": assignment["assignment_digest"],
                "source_selection_digest": assignment["source_selection_digest"],
                "graph_snapshot_digest": task["graph_snapshot_digest"],
                "subgraph_digest": task["subgraph_digest"],
                "cited_evidence_ids": task["evidence_ids"],
                "result_artifact": {
                    "path": str(artifact),
                    "sha256": artifact_sha,
                    "schema": "agng.sector13.bounded-result.v1",
                    "version": "1",
                },
                "observations": [{"id": "o1", "posture": "SOURCE_LOCAL"}],
                "claims": [],
                "model_receipt": None,
                "resource_receipt": None,
                "status": "COMPLETED_WITH_RECEIPT",
            }
        )

    def test_run_plan_schema_accepts_only_strict_shape(self):
        plan = schema_shape(self.schema, self.schema)
        with tempfile.TemporaryDirectory() as temp:
            materialize_artifact_refs(plan, Path(temp))
            validate_run_plan(plan, self.schema_path)
            plan["effects"]["path1_control"] = True
            with self.assertRaises(AdmissionError):
                validate_run_plan(plan, self.schema_path)

    def test_run_plan_rejects_same_length_artifact_digest_drift(self):
        plan = schema_shape(self.schema, self.schema)
        with tempfile.TemporaryDirectory() as temp:
            materialize_artifact_refs(plan, Path(temp))
            validate_run_plan(plan, self.schema_path)
            request_path = Path(plan["request"]["path"])
            original = request_path.read_bytes()
            request_path.write_bytes(bytes([original[0] ^ 1]) + original[1:])
            with self.assertRaisesRegex(AdmissionError, "bound artifact digest drift"):
                validate_run_plan(plan, self.schema_path)

    def test_validate_plan_control_surface_is_effect_free(self):
        plan = schema_shape(self.schema, self.schema)
        with tempfile.TemporaryDirectory() as temp:
            materialize_artifact_refs(plan, Path(temp))
            path = Path(temp) / "plan.json"
            path.write_text(json.dumps(plan), encoding="utf-8")
            args = build_parser().parse_args(
                ["--config", "/tmp/not-opened.toml", "validate-plan", "--plan", str(path)]
            )
            stream = io.StringIO()
            with contextlib.redirect_stdout(stream):
                status = args.function(args)
            report = json.loads(stream.getvalue())
            self.assertEqual(status, 0)
            self.assertEqual(report["terminal"], "RUN_PLAN_SCHEMA_VALID_NOT_EXECUTION_AUTHORITY")
            self.assertFalse(report["effects_performed"])

    def test_duplicate_component_is_rejected(self):
        request = json.loads(
            (ROOT / "examples/orchestration-request.example.json").read_text(encoding="utf-8")
        )
        request["components"][-1] = copy.deepcopy(request["components"][0])
        with self.assertRaises(Exception):
            OrchestrationRequest.model_validate(request, strict=True)

    def test_invalid_task_is_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            record = self.assignment(Path(temp))
            record["task"].pop("instructions")
            with self.assertRaises(AdmissionError):
                validate_task_result(record, {}, set())

    def test_gateway_emits_schema_valid_assignment_not_legacy_open_task(self):
        class AssignmentService:
            def assign(self, lenses):
                return {lens: f"agentastic://workspace/terminal/{lens}" for lens in lenses}

        gateway = ConstitutionalGateway(
            {name: AssignmentService() for name in REQUIRED_COMPONENTS}
        )
        with tempfile.TemporaryDirectory() as temp:
            assignment = gateway.make_task_assignments(
                {"run_id": "s13-playable-b1-test"},
                "1" * 64,
                "2" * 64,
                ["REGISTRY"],
                evidence_ids_by_lens={"REGISTRY": ["evidence-registry"]},
                instructions_by_lens={"REGISTRY": "Return bounded evidence."},
                request_digest="3" * 64,
                source_selection_digest="4" * 64,
                component_lock_digest="5" * 64,
                model_lock_digest="6" * 64,
                schema_lock_digest="7" * 64,
                endpoint_identity_by_lens={
                    "REGISTRY": {
                        "endpoint_subject": "agentastic://workspace/terminal/REGISTRY",
                        "legal_root": "C0",
                        "observed_at_utc": "2026-09-13T18:00:00Z",
                        "proof_sha256": "8" * 64,
                    }
                },
                deadline_utc="2026-09-13T18:10:00Z",
                allowed_output_root=temp,
                resource_admission={
                    "path": "/tmp/resource-admission.json",
                    "sha256": "9" * 64,
                    "schema": "agng.sector13.resource-admission.v1",
                    "version": "1",
                },
            )[0]
            self.assertEqual(assignment["schema"], "agng.sector13.task-assignment.v1")
            self.assertNotIn("status", assignment["task"])
            self.assertEqual(assignment["task"]["evidence_ids"], ["evidence-registry"])

        with self.assertRaises(GatewayError):
            gateway.make_task_assignments(
                {"run_id": "s13-playable-b1-test"},
                "1" * 64,
                "2" * 64,
                ["REGISTRY"],
                evidence_ids_by_lens={},
                instructions_by_lens={},
                request_digest="3" * 64,
                source_selection_digest="4" * 64,
                component_lock_digest="5" * 64,
                model_lock_digest="6" * 64,
                schema_lock_digest="7" * 64,
                endpoint_identity_by_lens={},
                deadline_utc="2026-09-13T18:10:00Z",
                allowed_output_root="/tmp",
                resource_admission={},
            )

    def test_wrong_run_is_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            assignment = self.assignment(root)
            result = self.result(assignment, root / "result.json")
            result["run_id"] = "wrong-run"
            with self.assertRaises(AdmissionError):
                validate_task_result(assignment, result, {"evidence-registry"})

    def test_wrong_endpoint_is_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            assignment = self.assignment(root)
            result = self.result(assignment, root / "result.json")
            result["producer_endpoint"] = "agentastic://wrong/endpoint/C0"
            with self.assertRaises(AdmissionError):
                validate_task_result(assignment, result, {"evidence-registry"})

    def test_unknown_evidence_is_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            assignment = self.assignment(root)
            result = self.result(assignment, root / "result.json")
            result["cited_evidence_ids"] = ["unknown"]
            with self.assertRaises(AdmissionError):
                validate_task_result(assignment, result, {"evidence-registry"})

    def test_result_digest_and_artifact_are_exact(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            assignment = self.assignment(root)
            result = self.result(assignment, root / "result.json")
            admitted = validate_task_result(assignment, result, {"evidence-registry"})
            self.assertEqual(admitted["task_id"], "task-registry")
            (root / "result.json").write_text("drift\n", encoding="utf-8")
            with self.assertRaises(AdmissionError):
                validate_task_result(assignment, result, {"evidence-registry"})

    def test_identical_duplicate_is_noop_changed_duplicate_conflicts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            assignment = self.assignment(root)
            result = self.result(assignment, root / "result.json")
            admitted = reconcile_task_results(
                [assignment], [result, copy.deepcopy(result)], {"evidence-registry"}
            )
            self.assertEqual(set(admitted), {"task-registry"})
            changed = copy.deepcopy(result)
            changed["claims"] = [{"id": "changed", "text": "changed"}]
            with self.assertRaises(AdmissionError):
                reconcile_task_results(
                    [assignment], [result, changed], {"evidence-registry"}
                )

    def test_empty_candidate_and_unknown_citation_are_rejected(self):
        with self.assertRaises(ContractError):
            require_primary_citations({"claims": []}, {})
        with self.assertRaises(ContractError):
            require_primary_citations(
                {
                    "claims": [
                        {"id": "c1", "text": "substantive", "evidence_ids": ["missing"]}
                    ]
                },
                {},
            )


if __name__ == "__main__":
    unittest.main()
