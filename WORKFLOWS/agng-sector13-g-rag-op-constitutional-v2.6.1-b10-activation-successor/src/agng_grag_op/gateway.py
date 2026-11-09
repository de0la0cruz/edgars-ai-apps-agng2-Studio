"""One facade over all constitutional components.

Agents receive task capsules and return results. They do not receive direct
database, vector-cache, Delta, or signing credentials.
"""

from __future__ import annotations

import json
from pathlib import Path

from .admission import reconcile_task_results, seal_task_assignment, validate_run_plan
from .contracts import (
    canonical_digest,
    require_primary_citations,
    sha256_file,
)
from .write_boundary import (
    StoreWriteAuthorization,
    assert_store_write_authorization,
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
    def __init__(
        self,
        services: dict,
        *,
        write_authorizations: dict[str, StoreWriteAuthorization] | None = None,
    ):
        missing = REQUIRED_COMPONENTS - set(services)
        if missing:
            raise GatewayError(f"missing constitutional services: {sorted(missing)}")
        self.services = services
        self.write_authorizations = write_authorizations or {}

    def _write_authorization(
        self,
        *,
        effect: str,
        target_id: str,
        input_sha256: str,
        snapshot_sha256: str,
    ) -> StoreWriteAuthorization:
        for authorization in self.write_authorizations.values():
            try:
                assert_store_write_authorization(
                    authorization,
                    effect=effect,
                    target_id=target_id,
                    input_sha256=input_sha256,
                    snapshot_sha256=snapshot_sha256,
                )
            except Exception:
                continue
            return authorization
        raise GatewayError(
            f"fresh process-local B3 write authorization absent: {effect} {target_id}"
        )

    def validate_request(self, request: dict) -> None:
        from .models import OrchestrationRequest

        OrchestrationRequest.model_validate(request, strict=True)

    def validate_run_plan(self, plan: dict) -> dict:
        schema = Path(__file__).resolve().parents[2] / "schemas/playable-run-plan.v1.schema.json"
        return validate_run_plan(plan, schema)

    def require_all_component_canaries(self) -> None:
        failed = [
            name
            for name in REQUIRED_COMPONENTS
            if self.services[name].canary_receipt().get("status") != "PASS"
        ]
        if failed:
            raise GatewayError(f"constitutional component canaries failed: {failed}")

    def stage_wave_in_delta(self, request: dict, snapshot_sha256: str) -> dict:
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
        target_id = f"delta:wave_manifests:{request['run_id']}:STAGE_DELTA"
        authorization = self._write_authorization(
            effect="STAGE_DELTA",
            target_id=target_id,
            input_sha256=canonical_digest(rows),
            snapshot_sha256=snapshot_sha256,
        )
        return self.services["DELTA_LAKE"].append(
            "wave_manifests",
            rows,
            authorization=authorization,
            partition_by=["wave_set_id"],
        )

    def build_and_stage_graph(self, request: dict) -> tuple[dict, dict]:
        from .source_projection import load_projection_request, project_source_backed

        binding = request.get("source_projection_request")
        if not isinstance(binding, dict):
            raise GatewayError("B2 source_projection_request binding is absent")
        project_root = Path(__file__).resolve().parents[4]
        request_path = Path(binding["path"])
        if not request_path.is_absolute():
            request_path = project_root / request_path
        try:
            projection_request = load_projection_request(
                request_path,
                expected_sha256=binding["sha256"],
                project_root=project_root,
            )
            projection = project_source_backed(projection_request, project_root=project_root)
        except Exception as error:
            raise GatewayError(f"B2 source-backed projection failed: {error}") from error
        snapshot = projection["graph_snapshot"]
        receipt = self.services["LLAMAINDEX"].stage_typed_records(
            snapshot["nodes"],
            snapshot["edges"],
        )
        return snapshot, receipt

    def rebuild_vector_cache(self, request: dict, snapshot: dict) -> dict:
        rows = self.services["OLLAMA_MLX"].embedding_rows(snapshot)
        snapshot_sha256 = canonical_digest(snapshot)
        target_id = f"lance:snapshot:{snapshot_sha256}"
        authorization = self._write_authorization(
            effect="BUILD_VECTOR_CACHE",
            target_id=target_id,
            input_sha256=canonical_digest(rows),
            snapshot_sha256=snapshot_sha256,
        )
        return self.services["LANCEDB"].rebuild(
            rows,
            snapshot_sha256=snapshot_sha256,
            authorization=authorization,
        )

    def run_spark_metrics(self, snapshot: dict) -> dict:
        return self.services["APACHE_SPARK"].run(snapshot)

    def g0_admit_graph(self, request: dict, snapshot: dict) -> dict:
        snapshot_sha256 = canonical_digest(snapshot)
        authorization = self._write_authorization(
            effect="ADMIT_GRAPH",
            target_id=f"neo4j:snapshot:{snapshot['snapshot_id']}",
            input_sha256=snapshot_sha256,
            snapshot_sha256=snapshot_sha256,
        )
        return self.services["NEO4J"].admit(snapshot, authorization=authorization)

    def retrieve_asrr(self, request: dict, snapshot: dict) -> dict:
        return self.services["LLAMAINDEX"].retrieve_asrr(request, snapshot)

    def make_task_assignments(
        self,
        request: dict,
        graph_digest: str,
        subgraph_digest: str,
        lenses: list[str],
        *,
        evidence_ids_by_lens: dict[str, list[str]],
        instructions_by_lens: dict[str, str],
        request_digest: str,
        source_selection_digest: str,
        component_lock_digest: str,
        model_lock_digest: str,
        schema_lock_digest: str,
        endpoint_identity_by_lens: dict[str, dict],
        deadline_utc: str,
        allowed_output_root: str,
        resource_admission: dict,
    ) -> list[dict]:
        assignments = self.services["LANGGRAPH"].assign(lenses)
        records = []
        for lens in lenses:
            if lens not in evidence_ids_by_lens or lens not in instructions_by_lens:
                raise GatewayError(f"task inputs absent for lens: {lens}")
            if lens not in endpoint_identity_by_lens:
                raise GatewayError(f"endpoint identity absent for lens: {lens}")
            task = {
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
                "evidence_ids": evidence_ids_by_lens[lens],
                "instructions": instructions_by_lens[lens],
            }
            records.append(
                seal_task_assignment(
                    {
                        "schema": "agng.sector13.task-assignment.v1",
                        "task": task,
                        "request_digest": request_digest,
                        "source_selection_digest": source_selection_digest,
                        "component_lock_digest": component_lock_digest,
                        "model_lock_digest": model_lock_digest,
                        "schema_lock_digest": schema_lock_digest,
                        "endpoint_identity": endpoint_identity_by_lens[lens],
                        "attempt": 1,
                        "deadline_utc": deadline_utc,
                        "allowed_output_root": allowed_output_root,
                        "resource_admission": resource_admission,
                    }
                )
            )
        return records

    def validate_task_results(
        self,
        task_assignments: list[dict],
        resumed: dict,
        known_evidence_ids: set[str],
    ) -> dict:
        observed = resumed.get("results")
        if not isinstance(observed, list):
            raise GatewayError("task results must be an ordered list of immutable records")
        try:
            return reconcile_task_results(
                task_assignments,
                observed,
                known_evidence_ids,
            )
        except Exception as error:
            raise GatewayError(str(error)) from error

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
        rows = [
            {
                "wave_set_id": state["request"]["wave"]["wave_set_id"],
                "run_id": state["request"]["run_id"],
                "candidate_digest": state["candidate_digest"],
                "audit_digest": canonical_digest(state["audit"]),
                "status": "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
            }
        ]
        snapshot_sha256 = state["graph_snapshot_digest"]
        target_id = (
            f"delta:candidate_receipts:{state['request']['run_id']}:REGISTER_CANDIDATE"
        )
        authorization = self._write_authorization(
            effect="REGISTER_CANDIDATE",
            target_id=target_id,
            input_sha256=canonical_digest(rows),
            snapshot_sha256=snapshot_sha256,
        )
        return self.services["DELTA_LAKE"].append(
            "candidate_receipts",
            rows,
            authorization=authorization,
            partition_by=["wave_set_id"],
        )
