"""LangGraph state schema and barrier rules."""

from __future__ import annotations

from typing import Annotated, Any, TypedDict
from copy import deepcopy

from .admission import AdmissionError, validate_assignment, validate_task_result
from .contracts import canonical_digest


def merge_dicts(left: dict, right: dict) -> dict:
    """Immutable evidence union: conflict stops before checkpoint reduction."""
    for key in left.keys() & right.keys():
        if canonical_digest(left[key]) != canonical_digest(right[key]):
            raise AdmissionError(f"conflicting duplicate task result: {key}")
    return deepcopy({**left, **right})


class GraphState(TypedDict, total=False):
    run_plan: dict
    request: dict
    request_digest: str
    source_selection_digest: str
    component_lock_digest: str
    model_lock_digest: str
    schema_lock_digest: str
    evidence_ids_by_lens: dict[str, list[str]]
    instructions_by_lens: dict[str, str]
    endpoint_identity_by_lens: dict[str, dict]
    task_deadline_utc: str
    resource_admission: dict
    known_evidence_ids: list[str]
    stage: str
    component_receipts: dict[str, dict]
    graph_snapshot: dict
    graph_snapshot_digest: str
    subgraph: dict
    subgraph_digest: str
    tasks: list[dict]
    results: Annotated[dict[str, dict], merge_dicts]
    remainder: list[dict]
    candidate: dict
    candidate_digest: str
    critique: dict
    audit: dict
    registration: dict
    errors: list[str]
    runtime: Any


REQUIRED_LENSES = {"REGISTRY", "EXCHANGE", "ASTSP", "SSE", "RASE_SPARK"}


def validate_task_set(state: GraphState) -> dict[str, dict]:
    """Bind the exact five assignments to the caller's frozen state.

    This does not establish route eligibility or authenticate that state against
    the role-map artifact. Those remain separate C0 admission obligations.
    """
    try:
        tasks = [validate_assignment(item) for item in state["tasks"]]
        if len(tasks) != 5 or {a["task"]["lens"] for a in tasks} != REQUIRED_LENSES:
            raise AdmissionError("assignment set must contain exactly five distinct RASe lenses")
        indexed = {a["task"]["task_id"]: a for a in tasks}
        if len(indexed) != 5:
            raise AdmissionError("duplicate task assignment")
        for assignment in tasks:
            task = assignment["task"]
            lens = task["lens"]
            expected_task = {
                "run_id": state["request"]["run_id"],
                "graph_snapshot_digest": state["graph_snapshot_digest"],
                "subgraph_digest": state["subgraph_digest"],
                "assigned_endpoint": state["endpoint_identity_by_lens"][lens]["endpoint_subject"],
                "evidence_ids": state["evidence_ids_by_lens"][lens],
                "instructions": state["instructions_by_lens"][lens],
            }
            for key, expected in expected_task.items():
                if task[key] != expected:
                    raise AdmissionError(f"assignment frozen-state mismatch: {key}")
            for key in ("request_digest", "source_selection_digest", "component_lock_digest",
                        "model_lock_digest", "schema_lock_digest", "resource_admission"):
                if assignment[key] != state[key]:
                    raise AdmissionError(f"assignment frozen-state mismatch: {key}")
            if assignment["endpoint_identity"] != state["endpoint_identity_by_lens"][lens]:
                raise AdmissionError("assignment endpoint identity mismatch")
            if assignment["allowed_output_root"] != state["request"]["output_root"]:
                raise AdmissionError("assignment output root mismatch")
            if assignment["deadline_utc"] != state["task_deadline_utc"]:
                raise AdmissionError("assignment deadline mismatch")
            if not set(task["evidence_ids"]).issubset(state["known_evidence_ids"]):
                raise AdmissionError("assignment evidence is outside frozen known set")
        return indexed
    except (KeyError, TypeError, AttributeError) as error:
        raise AdmissionError("missing or malformed frozen task state") from error


def validated_results(state: GraphState, *, require_complete: bool = True) -> dict[str, dict]:
    assignments = validate_task_set(state)
    results = state.get("results", {})
    if not isinstance(results, dict):
        raise AdmissionError("result state must be a task-id map")
    checked = {}
    for key, result in results.items():
        if key not in assignments or not isinstance(result, dict) or result.get("task_id") != key:
            raise AdmissionError("unexpected or mis-keyed task result")
        checked[key] = validate_task_result(assignments[key], result, state["known_evidence_ids"])
    if require_complete and set(checked) != set(assignments):
        raise AdmissionError("task result set does not exactly close the five-result barrier")
    return checked


def evidence_barrier(state: GraphState) -> bool:
    try:
        validated_results(state)
        return True
    except AdmissionError:
        return False
