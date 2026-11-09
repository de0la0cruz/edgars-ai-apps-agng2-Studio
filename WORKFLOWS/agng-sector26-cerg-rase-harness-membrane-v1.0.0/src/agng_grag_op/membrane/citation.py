"""Exact raw-byte H4 citation verification; no fuzzy success path exists."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, replace

from .contracts import require_hex64
from .philosophical_records import ArgumentCandidate, CorpusWitness, OFFSET_UNIT, PassageSpan


CITATION_TERMINALS = frozenset(
    {
        "EXACT",
        "STALE_SNAPSHOT",
        "LOCATOR_MISMATCH",
        "EDITION_MISMATCH",
        "REVISION_MISMATCH",
        "OFFSET_UNIT_MISMATCH",
        "CITATION_MISMATCH",
    }
)


@dataclass(frozen=True)
class CitationVerification:
    terminal: str
    witness_id: str
    span_id: str
    claimed_locus: str
    raw_span_sha256: str | None
    reason: str

    def __post_init__(self) -> None:
        if self.terminal not in CITATION_TERMINALS:
            raise ValueError("citation terminal is invalid")
        if not self.witness_id or not self.claimed_locus or not self.reason:
            raise ValueError("citation verification fields are required")
        require_hex64(self.span_id, "span_id")
        if self.terminal == "EXACT":
            if self.raw_span_sha256 is None:
                raise ValueError("EXACT requires the raw span digest")
            require_hex64(self.raw_span_sha256, "raw_span_sha256")
        elif self.raw_span_sha256 is not None:
            raise ValueError("typed citation non-success cannot carry a verified span digest")


def _result(terminal: str, witness: CorpusWitness, span: PassageSpan, locus: str, reason: str) -> CitationVerification:
    return CitationVerification(
        terminal=terminal,
        witness_id=witness.witness_id,
        span_id=span.span_id,
        claimed_locus=locus,
        raw_span_sha256=None,
        reason=reason,
    )


def verify_exact_citation(
    witness: CorpusWitness,
    source_bytes: bytes,
    span: PassageSpan,
    quote_bytes: bytes,
    *,
    claimed_edition: str,
    claimed_revision_id: str,
    claimed_locus: str,
    offset_unit: str,
) -> CitationVerification:
    if not isinstance(source_bytes, bytes) or not isinstance(quote_bytes, bytes):
        raise TypeError("citation verification requires raw bytes")
    if offset_unit != OFFSET_UNIT:
        return _result("OFFSET_UNIT_MISMATCH", witness, span, claimed_locus, "offset unit is not UTF8_BYTE")
    if claimed_edition != witness.edition:
        return _result("EDITION_MISMATCH", witness, span, claimed_locus, "edition does not match witness")
    if claimed_revision_id != witness.revision_id or span.revision_id != witness.revision_id:
        return _result("REVISION_MISMATCH", witness, span, claimed_locus, "revision does not match witness")
    if hashlib.sha256(source_bytes).hexdigest() != witness.source_sha256 or span.source_sha256 != witness.source_sha256:
        return _result("STALE_SNAPSHOT", witness, span, claimed_locus, "source bytes or span digest are stale")
    if (
        span.witness_id != witness.witness_id
        or span.source_snapshot_sha256 != witness.source_snapshot_sha256
    ):
        return _result("STALE_SNAPSHOT", witness, span, claimed_locus, "span is not bound to this witness snapshot")
    locator = witness.locator(claimed_locus)
    if locator is None or (locator.start_byte, locator.end_byte) != (span.start_byte, span.end_byte):
        return _result("LOCATOR_MISMATCH", witness, span, claimed_locus, "locus does not resolve to the claimed span")
    if span.end_byte > len(source_bytes):
        return _result("CITATION_MISMATCH", witness, span, claimed_locus, "span exceeds source bytes")
    raw_span = source_bytes[span.start_byte : span.end_byte]
    if raw_span != quote_bytes:
        return _result("CITATION_MISMATCH", witness, span, claimed_locus, "quote is not byte-exact")
    return CitationVerification(
        terminal="EXACT",
        witness_id=witness.witness_id,
        span_id=span.span_id,
        claimed_locus=claimed_locus,
        raw_span_sha256=hashlib.sha256(raw_span).hexdigest(),
        reason="exact raw UTF-8 byte span",
    )


def attach_citation(
    argument: ArgumentCandidate, verification: CitationVerification
) -> ArgumentCandidate:
    """Record exact citation without promoting the independent relation status."""

    if verification.witness_id != argument.witness_id or verification.span_id not in argument.span_ids:
        raise ValueError("citation does not bind the argument candidate")
    if verification.terminal != "EXACT":
        raise ValueError("only an exact verification can attach as EXACT")
    return replace(argument, citation_terminal="EXACT")
