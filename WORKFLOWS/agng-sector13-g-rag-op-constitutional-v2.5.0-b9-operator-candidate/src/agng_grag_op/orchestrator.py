"""Constitutional LangGraph with deterministic barriers and resumability."""

from __future__ import annotations

from .contracts import canonical_digest
from .admission import AdmissionError, reconcile_task_results
from .state import (GraphState, REQUIRED_LENSES, merge_dicts,
                    validate_task_set, validated_results)


class OrchestrationError(RuntimeError):
    pass


def _runtime(state: GraphState):
    runtime = state.get("runtime")
    if runtime is None:
        raise OrchestrationError("runtime facade is missing")
    return runtime


def admit_request(state: GraphState) -> dict:
    runtime = _runtime(state)
    runtime.validate_run_plan(state["run_plan"])
    runtime.validate_request(state["request"])
    runtime.require_all_component_canaries()
    return {"stage": "REQUEST_ADMITTED"}


def stage_delta(state: GraphState) -> dict:
    receipt = _runtime(state).stage_wave_in_delta(
        state["request"], state["graph_snapshot_digest"]
    )
    return {"stage": "DELTA_STAGED", "component_receipts": {"DELTA_LAKE": receipt}}


def hydrate_abstraction(state: GraphState) -> dict:
    snapshot, receipt = _runtime(state).build_and_stage_graph(state["request"])
    return {
        "stage": "LLAMAINDEX_STAGED",
        "graph_snapshot": snapshot,
        "graph_snapshot_digest": canonical_digest(snapshot),
        "component_receipts": {"LLAMAINDEX": receipt},
    }


def build_vector_cache(state: GraphState) -> dict:
    receipt = _runtime(state).rebuild_vector_cache(
        state["request"], state["graph_snapshot"]
    )
    return {"stage": "VECTOR_CACHE_READY", "component_receipts": {"LANCEDB": receipt}}


def run_spark_catalysis(state: GraphState) -> dict:
    receipt = _runtime(state).run_spark_metrics(state["graph_snapshot"])
    return {"stage": "SPARK_COMPLETE", "component_receipts": {"APACHE_SPARK": receipt}}


def admit_graph(state: GraphState) -> dict:
    receipt = _runtime(state).g0_admit_graph(
        state["request"], state["graph_snapshot"]
    )
    return {"stage": "GRAPH_ADMITTED", "component_receipts": {"NEO4J": receipt}}


def retrieve_subgraph(state: GraphState) -> dict:
    subgraph = _runtime(state).retrieve_asrr(state["request"], state["graph_snapshot"])
    return {
        "stage": "SUBGRAPH_RETRIEVED",
        "subgraph": subgraph,
        "subgraph_digest": canonical_digest(subgraph),
    }


def dispatch_raSe_tasks(state: GraphState) -> dict:
    tasks = _runtime(state).make_task_assignments(
        state["request"],
        state["graph_snapshot_digest"],
        state["subgraph_digest"],
        sorted(REQUIRED_LENSES),
        evidence_ids_by_lens=state["evidence_ids_by_lens"],
        instructions_by_lens=state["instructions_by_lens"],
        request_digest=state["request_digest"],
        source_selection_digest=state["source_selection_digest"],
        component_lock_digest=state["component_lock_digest"],
        model_lock_digest=state["model_lock_digest"],
        schema_lock_digest=state["schema_lock_digest"],
        endpoint_identity_by_lens=state["endpoint_identity_by_lens"],
        deadline_utc=state["task_deadline_utc"],
        allowed_output_root=state["request"]["output_root"],
        resource_admission=state["resource_admission"],
    )
    validate_task_set({**state, "tasks": tasks})
    # Assignment construction is not delivery. This candidate has no transport.
    return {"stage": "EVIDENCE_TASKS_PREPARED", "tasks": tasks}


def await_raSe_results(state: GraphState) -> dict:
    from langgraph.types import interrupt

    saved = validated_results(state, require_complete=False)
    if len(saved) != len(REQUIRED_LENSES):
        resumed = interrupt(
            {
                "kind": "RASE_EVIDENCE_BARRIER",
                "tasks": state["tasks"],
                "required_lenses": sorted(REQUIRED_LENSES),
            }
        )
        if not isinstance(resumed, list):
            raise AdmissionError("resume payload must be the unreduced task-result list")
        results = reconcile_task_results(
            state["tasks"],
            resumed,
            set(state["known_evidence_ids"]),
        )
        saved = validated_results({**state, "results": merge_dicts(saved, results)})
    return {"stage": "EVIDENCE_BARRIER_CLOSED", "results": saved}


def compute_remainder(state: GraphState) -> dict:
    validated_results(state)
    remainder = _runtime(state).compute_remainder(state)
    return {"stage": "REMAINDER_COMPLETE", "remainder": remainder}


def weave_candidate(state: GraphState) -> dict:
    candidate = _runtime(state).c0_weave(state)
    return {
        "stage": "C0_WEAVE_COMPLETE",
        "candidate": candidate,
        "candidate_digest": canonical_digest(candidate),
    }


def critique_candidate(state: GraphState) -> dict:
    critique = _runtime(state).a0_critique(state)
    return {"stage": "A0_CRITIQUE_COMPLETE", "critique": critique}


def revise_once(state: GraphState) -> dict:
    candidate = _runtime(state).c0_revise_once(state)
    return {
        "stage": "C0_REVISION_COMPLETE",
        "candidate": candidate,
        "candidate_digest": canonical_digest(candidate),
    }


def audit_candidate(state: GraphState) -> dict:
    audit = _runtime(state).a0_audit(state)
    if audit.get("decision") != "PASS":
        raise OrchestrationError("A0 audit did not pass")
    return {"stage": "A0_AUDIT_PASSED", "audit": audit}


def register_candidate(state: GraphState) -> dict:
    registration = _runtime(state).g0_register_candidate(state)
    return {"stage": "COMPLETE", "registration": registration}


def build_graph(checkpoint_path):
    import sqlite3

    from langgraph.checkpoint.sqlite import SqliteSaver
    from langgraph.graph import END, START, StateGraph

    builder = StateGraph(GraphState)
    nodes = [
        ("admit_request", admit_request),
        ("hydrate_abstraction", hydrate_abstraction),
        ("stage_delta", stage_delta),
        ("build_vector_cache", build_vector_cache),
        ("run_spark_catalysis", run_spark_catalysis),
        ("admit_graph", admit_graph),
        ("retrieve_subgraph", retrieve_subgraph),
        ("dispatch_raSe_tasks", dispatch_raSe_tasks),
        ("await_raSe_results", await_raSe_results),
        ("compute_remainder", compute_remainder),
        ("weave_candidate", weave_candidate),
        ("critique_candidate", critique_candidate),
        ("revise_once", revise_once),
        ("audit_candidate", audit_candidate),
        ("register_candidate", register_candidate),
    ]
    for name, function in nodes:
        builder.add_node(name, function)
    builder.add_edge(START, "admit_request")
    names = [name for name, _ in nodes]
    for left, right in zip(names, names[1:]):
        builder.add_edge(left, right)
    builder.add_edge("register_candidate", END)
    connection = sqlite3.connect(str(checkpoint_path), check_same_thread=False)
    checkpointer = SqliteSaver(connection)
    return builder.compile(checkpointer=checkpointer)
