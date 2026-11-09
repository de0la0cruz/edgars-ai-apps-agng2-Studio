"""Truth-neutral M01-M04 records and full passage-span identity for H4."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Optional, Tuple

from .contracts import require_hex64
from .h2_contracts import require_id


SPAN_DOMAIN = b"agng.passage-span.v1\0"
SPAN_SCHEMA_VERSION = "1.0.0"
OFFSET_UNIT = "UTF8_BYTE"
UNKNOWN = "UNKNOWN"
MAPPING_STATUSES = frozenset(
    {
        "SOURCE_EXPLICIT_MAPPING",
        "EDITORIAL_MAPPING",
        "EXTERNAL_REFERENCE_MAPPING",
        "MODEL_PROPOSED_MAPPING",
        "OWNER_ADMITTED_INTERPRETIVE_MAPPING",
        "RELATION_UNKNOWN",
    }
)
ARGUMENT_UNIT_TYPES = frozenset(
    {
        "CLAIM",
        "PREMISE_CANDIDATE",
        "CONCLUSION_CANDIDATE",
        "OBJECTION",
        "REPLY",
        "DEFINITION",
        "DISTINCTION",
        "QUESTION",
        "OTHER",
    }
)
ARGUMENT_RELATION_TYPES = frozenset(
    {
        "SUPPORTS",
        "ATTACKS",
        "QUALIFIES",
        "REPLIES_TO",
        "DEFINES",
        "DISTINGUISHES",
        "SEQUENCES",
        "UNKNOWN",
    }
)
ARGUMENT_RELATION_STATUSES = frozenset(
    {
        "SOURCE_EXPLICIT_ARGUMENT_RELATION",
        "EDITORIAL_ARGUMENT_ANNOTATION",
        "ARGUMENT_RELATION_CANDIDATE",
        "RELATION_UNKNOWN",
    }
)
PRODUCER_CLASSES = frozenset({"MODEL", "DETERMINISTIC", "EDITORIAL", "SOURCE_RECONSTRUCTION"})


def _nonempty(value: str, label: str) -> None:
    if not isinstance(value, str) or not value:
        raise ValueError(f"{label} is required")


@dataclass(frozen=True)
class CitationLocator:
    scheme: str
    locus: str
    start_byte: int
    end_byte: int
    offset_unit: str = OFFSET_UNIT

    def __post_init__(self) -> None:
        _nonempty(self.scheme, "scheme")
        _nonempty(self.locus, "locus")
        if self.offset_unit != OFFSET_UNIT:
            raise ValueError("citation locators must use UTF8_BYTE")
        if any(isinstance(value, bool) or not isinstance(value, int) for value in (self.start_byte, self.end_byte)):
            raise ValueError("citation offsets must be integers")
        if self.start_byte < 0 or self.end_byte <= self.start_byte:
            raise ValueError("citation byte range is invalid")


@dataclass(frozen=True)
class CorpusWitness:
    """M01 exact witness; unknown bibliography stays the literal UNKNOWN."""

    witness_id: str
    work_id: str
    source_snapshot_sha256: str
    source_sha256: str
    relative_path: str
    revision_id: str
    language: str
    edition: str
    translation: str
    citation_scheme: str
    locators: Tuple[CitationLocator, ...]

    def __post_init__(self) -> None:
        for label in ("witness_id", "work_id", "revision_id"):
            require_id(getattr(self, label), label)
        require_hex64(self.source_snapshot_sha256, "source_snapshot_sha256")
        require_hex64(self.source_sha256, "source_sha256")
        path = PurePosixPath(self.relative_path)
        if path.is_absolute() or not self.relative_path or ".." in path.parts:
            raise ValueError("relative_path must be a safe relative witness path")
        for label in ("language", "edition", "translation", "citation_scheme"):
            _nonempty(getattr(self, label), label)
        if not self.locators:
            raise ValueError("a witness must carry at least one attested locator")
        if any(not isinstance(item, CitationLocator) for item in self.locators):
            raise TypeError("locators must contain CitationLocator records")
        if any(item.scheme != self.citation_scheme for item in self.locators):
            raise ValueError("locator scheme must match the witness citation scheme")
        loci = [item.locus for item in self.locators]
        if len(loci) != len(set(loci)):
            raise ValueError("witness loci must be unique")

    def locator(self, locus: str) -> Optional[CitationLocator]:
        return next((item for item in self.locators if item.locus == locus), None)


def derive_span_id(
    *,
    source_snapshot_sha256: str,
    witness_id: str,
    source_sha256: str,
    revision_id: str,
    offset_unit: str,
    start_byte: int,
    end_byte: int,
) -> str:
    """Hash the canonical structured tuple; callers still must enforce UTF8_BYTE."""

    require_hex64(source_snapshot_sha256, "source_snapshot_sha256")
    require_hex64(source_sha256, "source_sha256")
    require_id(witness_id, "witness_id")
    require_id(revision_id, "revision_id")
    _nonempty(offset_unit, "offset_unit")
    if any(isinstance(value, bool) or not isinstance(value, int) for value in (start_byte, end_byte)):
        raise ValueError("span offsets must be integers")
    if start_byte < 0 or end_byte <= start_byte:
        raise ValueError("span byte range is invalid")
    payload = {
        "end_byte": end_byte,
        "offset_unit": offset_unit,
        "revision_id": revision_id,
        "schema_version": SPAN_SCHEMA_VERSION,
        "source_digest": source_sha256,
        "source_snapshot_digest": source_snapshot_sha256,
        "start_byte": start_byte,
        "witness_id": witness_id,
    }
    canonical = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return hashlib.sha256(SPAN_DOMAIN + canonical).hexdigest()


@dataclass(frozen=True)
class PassageSpan:
    schema_version: str
    span_id: str
    source_snapshot_sha256: str
    witness_id: str
    source_sha256: str
    revision_id: str
    offset_unit: str
    start_byte: int
    end_byte: int

    def __post_init__(self) -> None:
        if self.schema_version != SPAN_SCHEMA_VERSION:
            raise ValueError("span schema version is not supported")
        if self.offset_unit != OFFSET_UNIT:
            raise ValueError("passage spans must use UTF8_BYTE")
        expected = derive_span_id(
            source_snapshot_sha256=self.source_snapshot_sha256,
            witness_id=self.witness_id,
            source_sha256=self.source_sha256,
            revision_id=self.revision_id,
            offset_unit=self.offset_unit,
            start_byte=self.start_byte,
            end_byte=self.end_byte,
        )
        if self.span_id != expected:
            raise ValueError("span_id does not match the full canonical tuple")


def build_passage_span(
    witness: CorpusWitness, start_byte: int, end_byte: int, *, offset_unit: str = OFFSET_UNIT
) -> PassageSpan:
    if offset_unit != OFFSET_UNIT:
        raise ValueError("only UTF8_BYTE passage spans are admissible")
    span_id = derive_span_id(
        source_snapshot_sha256=witness.source_snapshot_sha256,
        witness_id=witness.witness_id,
        source_sha256=witness.source_sha256,
        revision_id=witness.revision_id,
        offset_unit=offset_unit,
        start_byte=start_byte,
        end_byte=end_byte,
    )
    return PassageSpan(
        schema_version=SPAN_SCHEMA_VERSION,
        span_id=span_id,
        source_snapshot_sha256=witness.source_snapshot_sha256,
        witness_id=witness.witness_id,
        source_sha256=witness.source_sha256,
        revision_id=witness.revision_id,
        offset_unit=offset_unit,
        start_byte=start_byte,
        end_byte=end_byte,
    )


@dataclass(frozen=True)
class ConceptSenseObservation:
    """M02 source-local sense; never a universal definition."""

    observation_id: str
    witness_id: str
    span_ids: Tuple[str, ...]
    surface_form: str
    gloss: str
    scope: str
    nearby_contrast: str
    mapping_status: str
    provenance_sha256: str
    external_reference_id: Optional[str] = None

    def __post_init__(self) -> None:
        require_id(self.observation_id, "observation_id")
        require_id(self.witness_id, "witness_id")
        if not self.span_ids:
            raise ValueError("ConceptSenseObservation requires exact passage spans")
        for span_id in self.span_ids:
            require_hex64(span_id, "span_id")
        for label in ("surface_form", "gloss", "scope", "nearby_contrast"):
            _nonempty(getattr(self, label), label)
        if self.mapping_status not in MAPPING_STATUSES:
            raise ValueError("mapping_status is invalid")
        require_hex64(self.provenance_sha256, "provenance_sha256")
        if self.mapping_status == "EXTERNAL_REFERENCE_MAPPING" and self.external_reference_id is None:
            raise ValueError("external mapping requires an external reference")
        if self.external_reference_id is not None:
            require_id(self.external_reference_id, "external_reference_id")


@dataclass(frozen=True)
class ArgumentCandidate:
    """M03 candidate; deterministic/model cues cannot mint source-explicit status."""

    argument_id: str
    witness_id: str
    unit_type: str
    relation_type: str
    relation_status: str
    producer_class: str
    producer_office: str
    span_ids: Tuple[str, ...]
    deterministic_cues: Tuple[str, ...]
    qualification_span_ids: Tuple[str, ...]
    counterevidence_span_ids: Tuple[str, ...]
    provenance_sha256: str
    citation_terminal: str = "UNVERIFIED"

    def __post_init__(self) -> None:
        require_id(self.argument_id, "argument_id")
        require_id(self.witness_id, "witness_id")
        if self.unit_type not in ARGUMENT_UNIT_TYPES:
            raise ValueError("argument unit_type is invalid")
        if self.relation_type not in ARGUMENT_RELATION_TYPES:
            raise ValueError("argument relation_type is invalid")
        if self.relation_status not in ARGUMENT_RELATION_STATUSES:
            raise ValueError("argument relation_status is invalid")
        if self.producer_class not in PRODUCER_CLASSES:
            raise ValueError("producer_class is invalid")
        _nonempty(self.producer_office, "producer_office")
        if not self.span_ids:
            raise ValueError("argument candidates require reconstructable exact spans")
        for collection in (self.span_ids, self.qualification_span_ids, self.counterevidence_span_ids):
            for span_id in collection:
                require_hex64(span_id, "span_id")
        if any(not isinstance(cue, str) or not cue for cue in self.deterministic_cues):
            raise ValueError("deterministic cues must be non-empty strings")
        if self.producer_class in {"MODEL", "DETERMINISTIC"} and self.relation_status not in {
            "ARGUMENT_RELATION_CANDIDATE",
            "RELATION_UNKNOWN",
        }:
            raise ValueError("model or deterministic proposals must remain candidate or unknown")
        if self.producer_class == "EDITORIAL" and self.relation_status != "EDITORIAL_ARGUMENT_ANNOTATION":
            raise ValueError("editorial producer requires editorial relation status")
        if self.relation_status == "SOURCE_EXPLICIT_ARGUMENT_RELATION" and (
            self.producer_class != "SOURCE_RECONSTRUCTION" or self.citation_terminal != "EXACT"
        ):
            raise ValueError("source-explicit relation requires exact source reconstruction")
        require_hex64(self.provenance_sha256, "provenance_sha256")
        if self.citation_terminal not in {"UNVERIFIED", "EXACT"}:
            raise ValueError("citation_terminal is invalid")


@dataclass(frozen=True)
class ContextPlan:
    """M04 bounded context with qualification and countercontext retained."""

    plan_id: str
    witness_id: str
    primary_span_id: str
    selected_span_ids: Tuple[str, ...]
    qualification_span_ids: Tuple[str, ...]
    countercontext_span_ids: Tuple[str, ...]
    omitted_levels: Tuple[str, ...]
    token_limit: int
    evidence_class: str = "DERIVED_NAVIGATION_ONLY"

    def __post_init__(self) -> None:
        require_id(self.plan_id, "plan_id")
        require_id(self.witness_id, "witness_id")
        require_hex64(self.primary_span_id, "primary_span_id")
        if isinstance(self.token_limit, bool) or not isinstance(self.token_limit, int) or self.token_limit <= 0:
            raise ValueError("token_limit must be positive")
        if not self.selected_span_ids or self.primary_span_id not in self.selected_span_ids:
            raise ValueError("selected context must contain the primary span")
        if len(self.selected_span_ids) != len(set(self.selected_span_ids)):
            raise ValueError("selected context spans must be unique")
        for collection in (
            self.selected_span_ids,
            self.qualification_span_ids,
            self.countercontext_span_ids,
        ):
            for span_id in collection:
                require_hex64(span_id, "span_id")
        selected = set(self.selected_span_ids)
        if not set(self.qualification_span_ids).issubset(selected):
            raise ValueError("qualification must survive context windowing")
        if not set(self.countercontext_span_ids).issubset(selected):
            raise ValueError("countercontext must survive context windowing")
        if any(not isinstance(level, str) or not level for level in self.omitted_levels):
            raise ValueError("omitted_levels must contain non-empty labels")
        if self.evidence_class != "DERIVED_NAVIGATION_ONLY":
            raise ValueError("context plans are navigation, not source evidence")
