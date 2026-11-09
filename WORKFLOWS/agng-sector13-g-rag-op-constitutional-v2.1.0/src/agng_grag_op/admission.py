"""Strict, effect-free admission for the first playable Sector 13 slice.

This module validates plans, assignments, and returned evidence bytes.  It does
not open model, graph, ledger, vector, or chain services.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Iterable

from jsonschema import Draft202012Validator
from pydantic import ValidationError

from .contracts import canonical_digest, sha256_file
from .models import TaskAssignmentV1, TaskResult


class AdmissionError(RuntimeError):
    """A binding failed before any runtime effect was admitted."""


def _format_schema_error(error) -> str:
    location = "/".join(str(item) for item in error.absolute_path) or "$"
    return f"{location}: {error.message}"


def _artifact_refs(value: object):
    if isinstance(value, dict):
        if {"path", "file_sha256", "bytes"}.issubset(value):
            yield value
        for child in value.values():
            yield from _artifact_refs(child)
    elif isinstance(value, list):
        for child in value:
            yield from _artifact_refs(child)


def validate_run_plan(plan: dict, schema_path: Path) -> dict:
    """Validate the strict proposed RunPlan without treating it as authority."""

    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    errors = sorted(
        Draft202012Validator(schema).iter_errors(plan),
        key=lambda item: tuple(str(part) for part in item.absolute_path),
    )
    if errors:
        raise AdmissionError(
            "run plan schema rejected: "
            + "; ".join(_format_schema_error(error) for error in errors)
        )
    for reference in _artifact_refs(plan):
        path = Path(reference["path"])
        if not path.is_file():
            raise AdmissionError(f"bound artifact is absent: {path}")
        if path.stat().st_size != reference["bytes"]:
            raise AdmissionError(f"bound artifact byte count drift: {path}")
        if sha256_file(path) != reference["file_sha256"]:
            raise AdmissionError(f"bound artifact digest drift: {path}")
    logical = Path(plan["output"]["logical_run_root"]).resolve(strict=False)
    resolved = Path(plan["output"]["resolved_run_root"]).resolve(strict=False)
    if logical != resolved:
        raise AdmissionError(
            f"logical and resolved run roots differ: logical={logical} resolved={resolved}"
        )
    return copy.deepcopy(plan)


def digest_without_field(record: dict, field: str) -> str:
    payload = copy.deepcopy(record)
    payload.pop(field, None)
    return canonical_digest(payload)


def seal_task_assignment(record: dict) -> dict:
    """Return a validated assignment with its self-digest filled in."""

    payload = copy.deepcopy(record)
    payload.pop("assignment_digest", None)
    payload["assignment_digest"] = canonical_digest(payload)
    try:
        return TaskAssignmentV1.model_validate(payload, strict=True).model_dump(mode="json")
    except ValidationError as error:
        raise AdmissionError(f"task assignment schema rejected: {error}") from error


def seal_task_result(record: dict) -> dict:
    """Return a validated result with its content digest filled in."""

    payload = copy.deepcopy(record)
    payload.pop("result_digest", None)
    payload["result_digest"] = canonical_digest(payload)
    try:
        return TaskResult.model_validate(payload, strict=True).model_dump(mode="json")
    except ValidationError as error:
        raise AdmissionError(f"task result schema rejected: {error}") from error


def validate_assignment(record: dict) -> dict:
    try:
        assignment = TaskAssignmentV1.model_validate(record, strict=True)
    except ValidationError as error:
        raise AdmissionError(f"task assignment schema rejected: {error}") from error
    expected = digest_without_field(record, "assignment_digest")
    if assignment.assignment_digest != expected:
        raise AdmissionError("task assignment digest mismatch")
    return assignment.model_dump(mode="json")


def _artifact_is_beneath(path: Path, root: Path) -> bool:
    resolved_path = path.resolve(strict=False)
    resolved_root = root.resolve(strict=False)
    return resolved_path == resolved_root or resolved_root in resolved_path.parents


def validate_task_result(
    assignment_record: dict,
    result_record: dict,
    known_evidence_ids: Iterable[str],
) -> dict:
    assignment_data = validate_assignment(assignment_record)
    assignment = TaskAssignmentV1.model_validate(assignment_data, strict=True)
    try:
        result = TaskResult.model_validate(result_record, strict=True)
    except ValidationError as error:
        raise AdmissionError(f"task result schema rejected: {error}") from error

    task = assignment.task
    exact_pairs = {
        "task_id": (result.task_id, task.task_id),
        "run_id": (result.run_id, task.run_id),
        "lens": (result.lens, task.lens),
        "producer_endpoint": (result.producer_endpoint, task.assigned_endpoint),
        "assignment_digest": (result.assignment_digest, assignment.assignment_digest),
        "source_selection_digest": (
            result.source_selection_digest,
            assignment.source_selection_digest,
        ),
        "graph_snapshot_digest": (
            result.graph_snapshot_digest,
            task.graph_snapshot_digest,
        ),
        "subgraph_digest": (result.subgraph_digest, task.subgraph_digest),
    }
    mismatches = [name for name, pair in exact_pairs.items() if pair[0] != pair[1]]
    if mismatches:
        raise AdmissionError(f"task result binding mismatch: {sorted(mismatches)}")

    known = set(known_evidence_ids)
    cited = set(result.cited_evidence_ids)
    assigned = set(task.evidence_ids)
    if not cited.issubset(known) or not cited.issubset(assigned):
        raise AdmissionError(
            "task result cites unknown or unassigned evidence: "
            f"{sorted(cited - known | cited - assigned)}"
        )
    if result.status != "COMPLETED_WITH_RECEIPT":
        raise AdmissionError(f"task result does not close barrier: {result.status}")

    artifact_path = Path(result.result_artifact.path)
    allowed_root = Path(assignment.allowed_output_root)
    if not artifact_path.is_absolute() or not _artifact_is_beneath(artifact_path, allowed_root):
        raise AdmissionError("task result artifact escapes allowed output root")
    if not artifact_path.is_file():
        raise AdmissionError("task result artifact is absent")
    if sha256_file(artifact_path) != result.result_artifact.sha256:
        raise AdmissionError("task result artifact digest mismatch")

    expected_result_digest = digest_without_field(result_record, "result_digest")
    if result.result_digest != expected_result_digest:
        raise AdmissionError("task result content digest mismatch")
    return result.model_dump(mode="json")


def reconcile_task_results(
    assignment_records: list[dict],
    result_records: list[dict],
    known_evidence_ids: Iterable[str],
) -> dict[str, dict]:
    """Close the exact barrier; identical retransmission is the only duplicate no-op."""

    assignments = {
        item["task"]["task_id"]: validate_assignment(item)
        for item in assignment_records
    }
    if len(assignments) != len(assignment_records):
        raise AdmissionError("duplicate task assignment")

    unique_results: dict[str, dict] = {}
    canonical_payloads: dict[str, str] = {}
    for result in result_records:
        task_id = result.get("task_id")
        if task_id not in assignments:
            raise AdmissionError(f"unexpected task result: {task_id}")
        canonical = json.dumps(
            result,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        if task_id in unique_results:
            if canonical_payloads[task_id] != canonical:
                raise AdmissionError(f"conflicting duplicate task result: {task_id}")
            continue
        unique_results[task_id] = validate_task_result(
            assignments[task_id], result, known_evidence_ids
        )
        canonical_payloads[task_id] = canonical

    if set(unique_results) != set(assignments):
        missing = sorted(set(assignments) - set(unique_results))
        raise AdmissionError(f"task result set does not exactly close the barrier: missing={missing}")
    return unique_results
