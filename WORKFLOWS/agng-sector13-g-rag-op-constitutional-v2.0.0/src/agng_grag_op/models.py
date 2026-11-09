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


class OrchestrationRequest(StrictModel):
    protocol: Literal["AGNG-SECTOR13-G-RAG-OP-CONSTITUTIONAL/2.0.0"]
    run_id: str
    wave: WaveBinding
    components: list[ComponentBinding]
    custody: CustodyBinding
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
        observed = {binding.component_id for binding in self.components}
        missing = required - observed
        if missing:
            raise ValueError(f"constitutional components missing: {sorted(missing)}")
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
    evidence_ids: list[str]
    instructions: str


class TaskResult(StrictModel):
    task_id: str
    run_id: str
    producer_endpoint: str
    result_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    cited_evidence_ids: list[str]
    claims: list[dict[str, Any]]
    status: Literal["COMPLETE", "REJECTED"]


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
