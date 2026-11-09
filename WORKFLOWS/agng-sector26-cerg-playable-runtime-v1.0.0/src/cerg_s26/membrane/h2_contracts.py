"""Truth-neutral H2 call, result, and scratch contracts."""

from __future__ import annotations

import re
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any, Mapping, Optional, Tuple

from .contracts import require_hex64


ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
TERMINALS = frozenset(
    {
        "EXACT_RESULT",
        "INSUFFICIENT_EVIDENCE",
        "BACKEND_UNBOUND",
        "UNSUPPORTED_FORMAT",
        "LOCATOR_CANDIDATE_ONLY",
        "CITATION_MISMATCH",
        "BOUNDARY_RISK",
        "RESOURCE_HOLD",
        "STALE_SNAPSHOT",
        "CUSTODY_HOLD",
        "UNKNOWN_EFFECT",
        "CONFLICT",
    }
)
CLOSED_TOOL_NAMES = frozenset(
    {
        "list_corpus",
        "get_work_meta",
        "read_passage",
        "search_registry",
        "search_exchange",
        "search_structure",
        "search_semantic",
        "search_spark_candidates",
        "hybrid_search",
        "segment_passage",
        "extract_senses",
        "extract_arguments",
        "cite_verify",
        "stage_analysis",
        "resource_snapshot",
    }
)


def require_id(value: str, label: str) -> None:
    if not isinstance(value, str) or ID.fullmatch(value) is None:
        raise ValueError(f"{label} is invalid")


def frozen_mapping(value: Mapping[str, Any], label: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise TypeError(f"{label} must be a mapping")
    if any(not isinstance(key, str) for key in value):
        raise ValueError(f"{label} keys must be strings")
    return MappingProxyType(dict(value))


@dataclass(frozen=True)
class WitnessRevision:
    witness_id: str
    revision_id: str
    source_sha256: str

    def __post_init__(self) -> None:
        require_id(self.witness_id, "witness_id")
        require_id(self.revision_id, "revision_id")
        require_hex64(self.source_sha256, "source_sha256")


@dataclass(frozen=True)
class MembraneToolCall:
    """One strict, run-bound call on the closed membrane tool surface."""

    run_id: str
    wave_set_id: str
    request_sha256: str
    source_snapshot_sha256: str
    selected_witnesses: Tuple[WitnessRevision, ...]
    tool: str
    profile_version: str
    input_sha256: str
    evidence_contract_sha256: str
    arguments: Mapping[str, Any]
    resource_admission_sha256: Optional[str] = None

    def __post_init__(self) -> None:
        require_id(self.run_id, "run_id")
        require_id(self.wave_set_id, "wave_set_id")
        require_hex64(self.request_sha256, "request_sha256")
        require_hex64(self.source_snapshot_sha256, "source_snapshot_sha256")
        require_hex64(self.input_sha256, "input_sha256")
        require_hex64(self.evidence_contract_sha256, "evidence_contract_sha256")
        if not self.selected_witnesses:
            raise ValueError("selected_witnesses must not be empty")
        identities = [(item.witness_id, item.revision_id, item.source_sha256) for item in self.selected_witnesses]
        if len(identities) != len(set(identities)):
            raise ValueError("selected_witnesses must be unique")
        if self.tool not in CLOSED_TOOL_NAMES:
            raise ValueError("tool is outside the closed membrane surface")
        require_id(self.profile_version, "profile_version")
        object.__setattr__(self, "arguments", frozen_mapping(self.arguments, "arguments"))
        if self.resource_admission_sha256 is not None:
            require_hex64(self.resource_admission_sha256, "resource_admission_sha256")


@dataclass(frozen=True)
class MembraneToolResult:
    """Typed result; a non-success cannot be wrapped as an exact result."""

    terminal: str
    request_sha256: str
    tool: str
    payload: Optional[Mapping[str, Any]] = None
    output_sha256: Optional[str] = None
    error: Optional[str] = None
    resource_admission_sha256: Optional[str] = None

    def __post_init__(self) -> None:
        if self.terminal not in TERMINALS:
            raise ValueError("terminal is not recognized")
        require_hex64(self.request_sha256, "request_sha256")
        if self.tool not in CLOSED_TOOL_NAMES:
            raise ValueError("tool is outside the closed membrane surface")
        if self.resource_admission_sha256 is not None:
            require_hex64(self.resource_admission_sha256, "resource_admission_sha256")
        if self.terminal == "EXACT_RESULT":
            if self.payload is None or self.output_sha256 is None or self.error is not None:
                raise ValueError("EXACT_RESULT requires payload and digest and forbids error")
            require_hex64(self.output_sha256, "output_sha256")
            object.__setattr__(self, "payload", frozen_mapping(self.payload, "payload"))
        else:
            if self.error is None or not isinstance(self.error, str) or not self.error:
                raise ValueError("typed non-success requires error")
            if self.payload is not None or self.output_sha256 is not None:
                raise ValueError("typed non-success cannot carry success payload")


@dataclass(frozen=True)
class ScratchHandle:
    """Opaque run-bound handle; preview is explicitly non-evidentiary."""

    handle_sha256: str
    content_sha256: str
    run_id: str
    bytes: int
    expires_at: str
    preview_utf8: str
    preview_evidentiary: bool = False

    def __post_init__(self) -> None:
        require_hex64(self.handle_sha256, "handle_sha256")
        require_hex64(self.content_sha256, "content_sha256")
        require_id(self.run_id, "run_id")
        if isinstance(self.bytes, bool) or not isinstance(self.bytes, int) or self.bytes < 0:
            raise ValueError("bytes must be a non-negative integer")
        if self.preview_evidentiary:
            raise ValueError("scratch previews are never evidentiary")
