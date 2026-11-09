"""Offline, structure-first H4 passage candidates for one pinned witness."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Tuple

from .contracts import require_hex64
from .h2_contracts import require_id
from .philosophical_records import CorpusWitness, PassageSpan, build_passage_span


SEGMENT_DOMAIN = b"agng.segment-candidate.v1\0"
NATIVE_METHOD = "ATTESTED_NATIVE_STRUCTURE"
NAVIGATION_METHOD = "EMBEDDING_TEXTTILING_NAVIGATION_ONLY"


@dataclass(frozen=True)
class NativeBoundary:
    locus: str
    start_byte: int
    end_byte: int
    structure_kind: str

    def __post_init__(self) -> None:
        if not isinstance(self.locus, str) or not self.locus:
            raise ValueError("locus is required")
        if not isinstance(self.structure_kind, str) or not self.structure_kind:
            raise ValueError("structure_kind is required")
        if any(isinstance(value, bool) or not isinstance(value, int) for value in (self.start_byte, self.end_byte)):
            raise ValueError("boundary offsets must be integers")
        if self.start_byte < 0 or self.end_byte <= self.start_byte:
            raise ValueError("boundary byte range is invalid")


@dataclass(frozen=True)
class PassageCandidate:
    seg_id: str
    span: PassageSpan
    method: str
    profile_sha256: str
    score: float
    citation_locus: str
    structure_kind: str
    evidence_class: str = "PASSAGE_CANDIDATE"
    seg_id_is_citation: bool = False

    def __post_init__(self) -> None:
        require_hex64(self.seg_id, "seg_id")
        if not isinstance(self.span, PassageSpan):
            raise TypeError("span must be a PassageSpan")
        if self.method != NATIVE_METHOD:
            raise ValueError("passage candidates enter through attested native structure")
        require_hex64(self.profile_sha256, "profile_sha256")
        if isinstance(self.score, bool) or not isinstance(self.score, (int, float)) or not 0 <= self.score <= 1:
            raise ValueError("score must be in [0, 1]")
        if not self.citation_locus or not self.structure_kind:
            raise ValueError("citation locus and structure kind are required")
        if self.evidence_class != "PASSAGE_CANDIDATE":
            raise ValueError("segmentation cannot mint source evidence")
        if self.seg_id_is_citation:
            raise ValueError("seg_id is never a citation")


@dataclass(frozen=True)
class NavigationSegment:
    segment_id: str
    witness_id: str
    covering_span_ids: Tuple[str, ...]
    profile_sha256: str
    method: str = NAVIGATION_METHOD
    evidence_class: str = "DERIVED_NAVIGATION_ONLY"
    segment_id_is_citation: bool = False

    def __post_init__(self) -> None:
        require_hex64(self.segment_id, "segment_id")
        require_id(self.witness_id, "witness_id")
        if not self.covering_span_ids:
            raise ValueError("navigation segment must cover an attested passage candidate")
        for span_id in self.covering_span_ids:
            require_hex64(span_id, "span_id")
        require_hex64(self.profile_sha256, "profile_sha256")
        if self.method != NAVIGATION_METHOD or self.evidence_class != "DERIVED_NAVIGATION_ONLY":
            raise ValueError("optional tiling is navigation only")
        if self.segment_id_is_citation:
            raise ValueError("navigation segment id is never a citation")


def _seg_id(span: PassageSpan, *, method: str, profile_sha256: str, locus: str) -> str:
    payload = {
        "citation_locus": locus,
        "method": method,
        "profile_sha256": profile_sha256,
        "span_id": span.span_id,
    }
    canonical = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return hashlib.sha256(SEGMENT_DOMAIN + canonical).hexdigest()


def segment_native_structure(
    witness: CorpusWitness,
    source_bytes: bytes,
    boundaries: Tuple[NativeBoundary, ...],
    *,
    profile_sha256: str,
) -> Tuple[PassageCandidate, ...]:
    """Create passage candidates from attested structure; never resegment an archive."""

    if not isinstance(source_bytes, bytes):
        raise TypeError("source_bytes must be exact bytes")
    if hashlib.sha256(source_bytes).hexdigest() != witness.source_sha256:
        raise ValueError("source bytes do not match the pinned witness")
    require_hex64(profile_sha256, "profile_sha256")
    if not boundaries:
        raise ValueError("at least one attested native boundary is required")
    candidates = []
    for boundary in boundaries:
        if not isinstance(boundary, NativeBoundary):
            raise TypeError("boundaries must contain NativeBoundary records")
        locator = witness.locator(boundary.locus)
        if locator is None or (locator.start_byte, locator.end_byte) != (
            boundary.start_byte,
            boundary.end_byte,
        ):
            raise ValueError("native boundary does not match the witness locator")
        if boundary.end_byte > len(source_bytes):
            raise ValueError("native boundary exceeds the pinned witness bytes")
        span = build_passage_span(witness, boundary.start_byte, boundary.end_byte)
        candidates.append(
            PassageCandidate(
                seg_id=_seg_id(span, method=NATIVE_METHOD, profile_sha256=profile_sha256, locus=boundary.locus),
                span=span,
                method=NATIVE_METHOD,
                profile_sha256=profile_sha256,
                score=1.0,
                citation_locus=boundary.locus,
                structure_kind=boundary.structure_kind,
            )
        )
    return tuple(candidates)


def navigation_segment(
    witness_id: str, passage_span_ids: Tuple[str, ...], *, profile_sha256: str
) -> NavigationSegment:
    require_id(witness_id, "witness_id")
    require_hex64(profile_sha256, "profile_sha256")
    if not passage_span_ids:
        raise ValueError("navigation requires passage candidates")
    for span_id in passage_span_ids:
        require_hex64(span_id, "span_id")
    canonical = json.dumps(
        {
            "method": NAVIGATION_METHOD,
            "profile_sha256": profile_sha256,
            "span_ids": list(passage_span_ids),
            "witness_id": witness_id,
        },
        separators=(",", ":"),
        sort_keys=True,
    ).encode("utf-8")
    return NavigationSegment(
        segment_id=hashlib.sha256(SEGMENT_DOMAIN + canonical).hexdigest(),
        witness_id=witness_id,
        covering_span_ids=passage_span_ids,
        profile_sha256=profile_sha256,
    )
