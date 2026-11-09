"""LangGraph state schema and barrier rules."""

from __future__ import annotations

from typing import Annotated, Any, TypedDict


def merge_dicts(left: dict, right: dict) -> dict:
    return {**left, **right}


class GraphState(TypedDict, total=False):
    request: dict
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


def evidence_barrier(state: GraphState) -> bool:
    results = state.get("results", {})
    closed = {
        result.get("lens")
        for result in results.values()
        if result.get("status") == "COMPLETE"
    }
    return REQUIRED_LENSES.issubset(closed)
