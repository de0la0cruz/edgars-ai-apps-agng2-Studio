"""One facade over all constitutional components.

Agents receive task capsules and return results. They do not receive direct
database, vector-cache, Delta, or signing credentials.
"""

from __future__ import annotations

import json
from pathlib import Path

from .contracts import (
    canonical_digest,
    require_primary_citations,
    sha256_file,
)


class GatewayError(RuntimeError):
    pass


REQUIRED_COMPONENTS = {
    "NEO4J",
    "LLAMAINDEX",
    "LANGGRAPH",
    "APACHE_SPARK",
    "PYDANTIC_LINKML",
    "OLLAMA_MLX",
    "DELTA_LAKE",
    "LANCEDB",
}


class ConstitutionalGateway:
    def __init__(self, services: dict):
        missing = REQUIRED_COMPONENTS - set(services)
        if missing:
            raise GatewayError(f"missing constitutional services: {sorted(missing)}")
        self.services = services

    def validate_request(self, request: dict) -> None:
        from .models import OrchestrationRequest

        OrchestrationRequest.model_validate(request, strict=True)

    def require_all_component_canaries(self) -> None:
        failed = [
            name
            for name in REQUIRED_COMPONENTS
            if self.services[name].canary_receipt().get("status") != "PASS"
        ]
        if failed:
            raise GatewayError(f"constitutional component canaries failed: {failed}")

    def stage_wave_in_delta(self, request: dict) -> dict:
        rows = []
        wave = request["wave"]
        for path, digest in zip(wave["manifests"], wave["manifest_digests"], strict=True):
            if sha256_file(Path(path)) != digest:
                raise GatewayError(f"wave manifest digest drift: {path}")
            rows.append(
                {
                    "wave_set_id": wave["wave_set_id"],
                    "manifest_path": path,
                    "manifest_digest": digest,
                    "observed_artifact_count": wave["observed_artifact_count"],
                }
            )
        return self.services["DELTA_LAKE"].append(
            "wave_manifests",
            rows,
            partition_by=["wave_set_id"],
        )

    def build_and_stage_graph(self, request: dict) -> tuple[dict, dict]:
        snapshot = self.services["PYDANTIC_LINKML"].project_wave(request)
        receipt = self.services["LLAMAINDEX"].stage_typed_records(
            snapshot["nodes"],
            snapshot["edges"],
        )
        return snapshot, receipt

    def rebuild_vector_cache(self, snapshot: dict) -> dict:
        rows = self.services["OLLAMA_MLX"].embedding_rows(snapshot)
        return self.services["LANCEDB"].rebuild(rows)

    def run_spark_metrics(self, snapshot: dict) -> dict:
        return self.services["APACHE_SPARK"].run(snapshot)

    def g0_admit_graph(self, snapshot: dict) -> dict:
        return self.services["NEO4J"].admit(snapshot)

    def retrieve_asrr(self, request: dict, snapshot: dict) -> dict:
        return self.services["LLAMAINDEX"].retrieve_asrr(request, snapshot)

    def make_tasks(
        self,
        request: dict,
        graph_digest: str,
        subgraph_digest: str,
        lenses: list[str],
    ) -> list[dict]:
        assignments = self.services["LANGGRAPH"].assign(lenses)
        return [
            {
                "task_id": canonical_digest(
                    {
                        "run_id": request["run_id"],
                        "lens": lens,
                        "graph": graph_digest,
                        "subgraph": subgraph_digest,
                    }
                ),
                "run_id": request["run_id"],
                "assigned_endpoint": assignments[lens],
                "lens": lens,
                "graph_snapshot_digest": graph_digest,
                "subgraph_digest": subgraph_digest,
                "status": "OPEN",
            }
            for lens in lenses
        ]

    def validate_task_results(self, tasks: list[dict], resumed: dict) -> dict:
        expected = {task["task_id"]: task for task in tasks}
        observed = resumed.get("results", {})
        if set(observed) != set(expected):
            raise GatewayError("task result set does not exactly close the barrier")
        for task_id, result in observed.items():
            if result["task_id"] != task_id:
                raise GatewayError("task identity mismatch")
            if result["lens"] != expected[task_id]["lens"]:
                raise GatewayError("task lens mismatch")
            if result["status"] != "COMPLETE":
                raise GatewayError("incomplete task result")
        return observed

    def compute_remainder(self, state: dict) -> list[dict]:
        covered = {
            evidence_id
            for result in state["results"].values()
            for evidence_id in result.get("cited_evidence_ids", [])
        }
        return self.services["APACHE_SPARK"].remainder(
            state["graph_snapshot"]["nodes"],
            covered,
        )

    def c0_weave(self, state: dict) -> dict:
        return self.services["OLLAMA_MLX"].weave(state, actor="MINI/C0")

    def a0_critique(self, state: dict) -> dict:
        return self.services["OLLAMA_MLX"].critique(state, actor="MINI/A0")

    def c0_revise_once(self, state: dict) -> dict:
        return self.services["OLLAMA_MLX"].revise(state, actor="MINI/C0")

    def a0_audit(self, state: dict) -> dict:
        nodes = {node["id"]: node for node in state["graph_snapshot"]["nodes"]}
        require_primary_citations(state["candidate"], nodes)
        return self.services["PYDANTIC_LINKML"].audit(state)

    def g0_register_candidate(self, state: dict) -> dict:
        if state["audit"].get("decision") != "PASS":
            raise GatewayError("G0 registration requires A0 PASS")
        return self.services["DELTA_LAKE"].append(
            "candidate_receipts",
            [
                {
                    "wave_set_id": state["request"]["wave"]["wave_set_id"],
                    "run_id": state["request"]["run_id"],
                    "candidate_digest": state["candidate_digest"],
                    "audit_digest": canonical_digest(state["audit"]),
                    "status": "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
                }
            ],
            partition_by=["wave_set_id"],
        )
