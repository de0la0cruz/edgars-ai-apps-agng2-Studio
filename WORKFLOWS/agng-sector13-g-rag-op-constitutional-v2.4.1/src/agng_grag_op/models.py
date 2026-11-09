"""Strict execution contracts.

Domain graph classes are generated from schemas/rase_graph.yaml at activation.
These hand-authored models cover orchestration and custody envelopes only.
"""

from __future__ import annotations

from enum import StrEnum
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(
        strict=True,
        extra="forbid",
        frozen=True,
        populate_by_name=True,
        serialize_by_alias=True,
        validate_default=True,
        validate_assignment=True,
    )


class EvidenceClass(StrEnum):
    REGISTRY_LEXICAL = "REGISTRY_LEXICAL"
    EXCHANGE_OCCURRENCE = "EXCHANGE_OCCURRENCE"
    SOURCE_EXPLICIT = "SOURCE_EXPLICIT"
    ASTSP_STRUCTURAL = "ASTSP_STRUCTURAL"
    SSE_RESONANCE_HYPOTHESIS = "SSE_RESONANCE_HYPOTHESIS"
    RASE_SPARK_PROPOSAL = "RASE_SPARK_PROPOSAL"
    APACHE_SPARK_DERIVATION = "APACHE_SPARK_DERIVATION"
    SYNTHETIC_INFERENCE = "SYNTHETIC_INFERENCE"
    RELATION_UNKNOWN = "RELATION_UNKNOWN"


class ComponentBinding(StrictModel):
    component_id: str
    version: str
    artifact_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    required: Literal[True] = True
    canary_receipt_digest: str = Field(pattern=r"^[a-f0-9]{64}$")


class WaveBinding(StrictModel):
    wave_set_id: str
    manifests: list[str]
    manifest_digests: list[str]
    observed_artifact_count: int = Field(ge=0)

    @model_validator(mode="after")
    def manifests_have_digests(self) -> "WaveBinding":
        if len(self.manifests) != len(self.manifest_digests):
            raise ValueError("every wave manifest must have exactly one digest")
        for manifest in self.manifests:
            if not Path(manifest).is_absolute():
                raise ValueError("wave manifest paths must be absolute")
        for digest in self.manifest_digests:
            if len(digest) != 64 or any(ch not in "0123456789abcdef" for ch in digest):
                raise ValueError("wave manifest digests must be lowercase SHA-256")
        return self


class CustodyBinding(StrictModel):
    writer: Literal["MINI/G0"]
    aen_epoch: str
    aen_fence: str
    writer_lease_digest: str = Field(pattern=r"^[a-f0-9]{64}$")


class SourceProjectionBinding(StrictModel):
    path: str = Field(min_length=1)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    schema_id: Literal["agng.sector13.b2-source-backed-projection-request.v1"] = Field(
        alias="schema"
    )
    version: Literal["1"]


class OrchestrationRequest(StrictModel):
    protocol: Literal["AGNG-SECTOR13-G-RAG-OP-CONSTITUTIONAL/2.0.0"]
    run_id: str
    wave: WaveBinding
    components: list[ComponentBinding]
    custody: CustodyBinding
    source_projection_request: SourceProjectionBinding
    query: str = Field(min_length=1, max_length=4096)
    max_graph_nodes: int = Field(default=240, ge=20, le=2000)
    max_resonance_neighbors: int = Field(default=24, ge=3, le=100)
    output_root: str

    @model_validator(mode="after")
    def all_components_present(self) -> "OrchestrationRequest":
        required = {
            "NEO4J",
            "LLAMAINDEX",
            "LANGGRAPH",
            "APACHE_SPARK",
            "PYDANTIC_LINKML",
            "OLLAMA_MLX",
            "DELTA_LAKE",
            "LANCEDB",
        }
        component_ids = [binding.component_id for binding in self.components]
        observed = set(component_ids)
        missing = required - observed
        unexpected = observed - required
        duplicates = sorted(
            component_id
            for component_id in observed
            if component_ids.count(component_id) > 1
        )
        if missing or unexpected or duplicates or len(component_ids) != len(required):
            raise ValueError(
                "constitutional component set must be exact: "
                f"missing={sorted(missing)} unexpected={sorted(unexpected)} "
                f"duplicates={duplicates}"
            )
        if not Path(self.output_root).is_absolute():
            raise ValueError("output_root must be absolute")
        return self


class TaskCapsule(StrictModel):
    task_id: str
    run_id: str
    assigned_endpoint: str
    lens: Literal[
        "REGISTRY",
        "EXCHANGE",
        "ASTSP",
        "SSE",
        "RASE_SPARK",
        "REMAINDER",
        "WEAVE",
        "CRITIQUE",
        "REVISION",
        "AUDIT",
        "REGISTER",
    ]
    graph_snapshot_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    subgraph_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    evidence_ids: list[str] = Field(min_length=1)
    instructions: str = Field(min_length=1)

    @model_validator(mode="after")
    def evidence_is_unique(self) -> "TaskCapsule":
        if len(set(self.evidence_ids)) != len(self.evidence_ids):
            raise ValueError("task evidence_ids must be unique")
        return self


class ArtifactReference(StrictModel):
    path: str = Field(min_length=1)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    schema_id: str = Field(alias="schema", min_length=1)
    version: str = Field(min_length=1)


class EndpointIdentityProof(StrictModel):
    endpoint_subject: str = Field(min_length=1)
    legal_root: str = Field(min_length=1)
    observed_at_utc: str = Field(min_length=1)
    proof_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class TaskAssignmentV1(StrictModel):
    schema_id: Literal["agng.sector13.task-assignment.v1"] = Field(alias="schema")
    task: TaskCapsule
    assignment_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    request_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    source_selection_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    component_lock_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    model_lock_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    schema_lock_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    endpoint_identity: EndpointIdentityProof
    attempt: Literal[1]
    deadline_utc: str = Field(min_length=1)
    allowed_output_root: str = Field(min_length=1)
    resource_admission: ArtifactReference

    @model_validator(mode="after")
    def assignment_bindings_are_coherent(self) -> "TaskAssignmentV1":
        if self.task.assigned_endpoint != self.endpoint_identity.endpoint_subject:
            raise ValueError("task endpoint differs from endpoint identity proof")
        if not Path(self.allowed_output_root).is_absolute():
            raise ValueError("allowed_output_root must be absolute")
        return self


class TaskResult(StrictModel):
    schema_id: Literal["agng.sector13.task-result.v1"] = Field(alias="schema")
    task_id: str
    run_id: str
    lens: Literal["REGISTRY", "EXCHANGE", "ASTSP", "SSE", "RASE_SPARK"]
    producer_endpoint: str
    assignment_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    source_selection_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    graph_snapshot_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    subgraph_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    result_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    cited_evidence_ids: list[str] = Field(default_factory=list)
    result_artifact: ArtifactReference
    observations: list[dict[str, Any]] = Field(default_factory=list)
    claims: list[dict[str, Any]]
    model_receipt: ArtifactReference | None = None
    resource_receipt: ArtifactReference | None = None
    status: Literal["COMPLETED_WITH_RECEIPT", "INSUFFICIENT_EVIDENCE", "REJECTED"]

    @model_validator(mode="after")
    def completed_result_has_substance(self) -> "TaskResult":
        if len(set(self.cited_evidence_ids)) != len(self.cited_evidence_ids):
            raise ValueError("result cited_evidence_ids must be unique")
        if self.status == "COMPLETED_WITH_RECEIPT":
            if not self.cited_evidence_ids:
                raise ValueError("completed result must cite evidence")
            if not self.observations and not self.claims:
                raise ValueError("completed result must contain observations or claims")
        return self


class RunState(StrictModel):
    request: OrchestrationRequest
    stage: str
    graph_snapshot_digest: str | None = None
    subgraph_digest: str | None = None
    tasks: list[TaskCapsule] = Field(default_factory=list)
    results: list[TaskResult] = Field(default_factory=list)
    candidate_digest: str | None = None
    audit_digest: str | None = None
    registration_digest: str | None = None
    errors: list[str] = Field(default_factory=list)
