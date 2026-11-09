"""Pure frozen external-reference resolver for H4; it never fetches."""

from __future__ import annotations

from dataclasses import dataclass
from types import MappingProxyType
from typing import Mapping, Optional

from .contracts import require_hex64
from .h2_contracts import require_id


REFERENCE_SCHEMES = frozenset({"INPHO", "SEP", "SKOS", "OWL"})


@dataclass(frozen=True)
class FrozenExternalReference:
    reference_id: str
    scheme: str
    version: str
    content_sha256: str
    license_terms: str
    retrieved_at_utc: str
    provenance_sha256: str
    owner_admitted: bool

    def __post_init__(self) -> None:
        require_id(self.reference_id, "reference_id")
        if self.scheme not in REFERENCE_SCHEMES:
            raise ValueError("external reference scheme is invalid")
        if not self.version or not self.license_terms or not self.retrieved_at_utc.endswith("Z"):
            raise ValueError("external reference version, terms, and UTC retrieval time are required")
        require_hex64(self.content_sha256, "content_sha256")
        require_hex64(self.provenance_sha256, "provenance_sha256")
        if not isinstance(self.owner_admitted, bool):
            raise ValueError("owner_admitted must be boolean")


@dataclass(frozen=True)
class ExternalReferenceResolution:
    status: str
    reference_id: str
    scheme: str
    content_sha256: Optional[str]
    evidence_class: str
    reason: str

    def __post_init__(self) -> None:
        if self.status not in {"EXTERNAL_REFERENCE", "EXTERNAL_REFERENCE_UNBOUND"}:
            raise ValueError("external reference status is invalid")
        require_id(self.reference_id, "reference_id")
        if self.scheme not in REFERENCE_SCHEMES:
            raise ValueError("external reference scheme is invalid")
        if not self.reason:
            raise ValueError("external reference reason is required")
        if self.status == "EXTERNAL_REFERENCE":
            if self.content_sha256 is None or self.evidence_class != "EXTERNAL_REFERENCE":
                raise ValueError("bound external reference requires frozen digest and evidence class")
            require_hex64(self.content_sha256, "content_sha256")
        elif self.content_sha256 is not None or self.evidence_class != "EXTERNAL_REFERENCE_UNBOUND":
            raise ValueError("unbound external reference cannot carry external evidence")


class ExternalReferenceResolver:
    """Read-only resolver over already-frozen records."""

    def __init__(self, references: Mapping[str, FrozenExternalReference]) -> None:
        if not isinstance(references, Mapping):
            raise TypeError("references must be a mapping")
        copied = dict(references)
        if any(key != value.reference_id for key, value in copied.items()):
            raise ValueError("external references must be keyed by exact reference_id")
        self._references = MappingProxyType(copied)

    def resolve(self, reference_id: str, *, scheme: str) -> ExternalReferenceResolution:
        require_id(reference_id, "reference_id")
        if scheme not in REFERENCE_SCHEMES:
            raise ValueError("external reference scheme is invalid")
        reference = self._references.get(reference_id)
        if reference is None or reference.scheme != scheme or not reference.owner_admitted:
            return ExternalReferenceResolution(
                status="EXTERNAL_REFERENCE_UNBOUND",
                reference_id=reference_id,
                scheme=scheme,
                content_sha256=None,
                evidence_class="EXTERNAL_REFERENCE_UNBOUND",
                reason="no admitted frozen reference is bound",
            )
        return ExternalReferenceResolution(
            status="EXTERNAL_REFERENCE",
            reference_id=reference.reference_id,
            scheme=reference.scheme,
            content_sha256=reference.content_sha256,
            evidence_class="EXTERNAL_REFERENCE",
            reason="resolved from admitted frozen digest-addressed reference",
        )
