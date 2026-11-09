"""Bounded H5 generation and run-local critique staging.

The module owns no provider client, model loader, durable registry, or source
writer.  All effectful ports are injected after an exact M06 admission check.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from typing import Callable, Mapping, Optional, Tuple

from .citation import CitationVerification
from .contracts import MembraneHold, StagingResult, require_hex64
from .h2_contracts import require_id
from .philosophical_records import (
    ARGUMENT_RELATION_STATUSES,
    ARGUMENT_RELATION_TYPES,
    ContextPlan,
    CorpusWitness,
    PassageSpan,
)
from .resource_admission import ResourceAdmissionGate
from .spark_lifecycle import HeavyPhaseCoordinator
from .staging import CreateOnceStager


EXACT_RESULT = "EXACT_RESULT"
INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
GENERATION_PHASES = frozenset({"OLLAMA_GENERATION", "MLX_DENSE"})
BACKEND_KINDS = frozenset({"DETERMINISTIC_TEST_DOUBLE", "LOCAL_ADMITTED"})
ALLOWED_MODEL_RELATION_STATUSES = frozenset({"ARGUMENT_RELATION_CANDIDATE", "RELATION_UNKNOWN"})
TEMPLATE_MARKERS = (
    "{{",
    "}}",
    "<insert",
    "[insert",
    "lorem ipsum",
    "substantive candidate goes here",
    "alternative reading goes here",
    "counterpressure goes here",
    "unresolved remainder goes here",
)


def _required_text(value: str, label: str) -> None:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{label} is required")


def _canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")


def _normalized(value: str) -> str:
    return " ".join(value.casefold().split())


@dataclass(frozen=True)
class GenerationProfile:
    profile_id: str
    profile_sha256: str
    model_sha256: str
    phase: str
    backend_kind: str
    max_output_tokens: int
    max_claims: int
    min_substantive_chars: int
    forbidden_output_sha256s: Tuple[str, ...] = ()
    paid_provider: bool = False

    def __post_init__(self) -> None:
        require_id(self.profile_id, "profile_id")
        require_hex64(self.profile_sha256, "profile_sha256")
        require_hex64(self.model_sha256, "model_sha256")
        if self.phase not in GENERATION_PHASES:
            raise ValueError("generation phase is invalid")
        if self.backend_kind not in BACKEND_KINDS:
            raise ValueError("paid or unbound provider backends are forbidden in H5")
        if self.paid_provider:
            raise ValueError("PROVIDER_SPEND is held for H5")
        for label in ("max_output_tokens", "max_claims", "min_substantive_chars"):
            value = getattr(self, label)
            if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
                raise ValueError(f"{label} must be positive")
        if len(self.forbidden_output_sha256s) != len(set(self.forbidden_output_sha256s)):
            raise ValueError("forbidden output digests must be unique")
        for digest in self.forbidden_output_sha256s:
            require_hex64(digest, "forbidden_output_sha256")


@dataclass(frozen=True)
class GeneratedClaim:
    claim_id: str
    text: str
    citation_span_ids: Tuple[str, ...]
    relation_type: str
    relation_status: str = "ARGUMENT_RELATION_CANDIDATE"
    evidence_class: str = "MODEL_PROPOSED"

    def __post_init__(self) -> None:
        require_id(self.claim_id, "claim_id")
        _required_text(self.text, "claim text")
        if not self.citation_span_ids:
            raise ValueError("every generated claim requires exact citation coverage")
        if len(self.citation_span_ids) != len(set(self.citation_span_ids)):
            raise ValueError("claim citation spans must be unique")
        for span_id in self.citation_span_ids:
            require_hex64(span_id, "citation_span_id")
        if self.relation_type not in ARGUMENT_RELATION_TYPES:
            raise ValueError("claim relation_type is invalid")
        if self.relation_status not in ARGUMENT_RELATION_STATUSES:
            raise ValueError("claim relation_status is invalid")
        if self.relation_status not in ALLOWED_MODEL_RELATION_STATUSES:
            raise ValueError("model-proposed relations must remain candidate or unknown")
        if self.evidence_class != "MODEL_PROPOSED":
            raise ValueError("generated claims remain MODEL_PROPOSED")


@dataclass(frozen=True)
class CritiqueDraft:
    voice: str
    scope: str
    substantive_candidate: str
    alternative_reading: str
    counterpressure: str
    strongest_counterpassage_span_id: str
    unresolved_remainder: str
    searched_countercontext_span_ids: Tuple[str, ...]
    claims: Tuple[GeneratedClaim, ...]

    def __post_init__(self) -> None:
        for label in (
            "voice",
            "scope",
            "substantive_candidate",
            "alternative_reading",
            "counterpressure",
            "unresolved_remainder",
        ):
            _required_text(getattr(self, label), label)
        require_hex64(self.strongest_counterpassage_span_id, "strongest_counterpassage_span_id")
        if not self.searched_countercontext_span_ids:
            raise ValueError("searched countercontext must be disclosed")
        if len(self.searched_countercontext_span_ids) != len(set(self.searched_countercontext_span_ids)):
            raise ValueError("searched countercontext spans must be unique")
        for span_id in self.searched_countercontext_span_ids:
            require_hex64(span_id, "searched_countercontext_span_id")
        if self.strongest_counterpassage_span_id not in self.searched_countercontext_span_ids:
            raise ValueError("strongest counterpassage must occur in searched countercontext")
        if not self.claims:
            raise ValueError("a substantive critique requires at least one claim")
        claim_ids = [claim.claim_id for claim in self.claims]
        if len(claim_ids) != len(set(claim_ids)):
            raise ValueError("claim ids must be unique")


@dataclass(frozen=True)
class GenerationAttempt:
    terminal: str
    draft: Optional[CritiqueDraft] = None
    insufficiency_reason: Optional[str] = None
    output_tokens: int = 0

    def __post_init__(self) -> None:
        if self.terminal not in {EXACT_RESULT, INSUFFICIENT_EVIDENCE}:
            raise ValueError("generation attempt terminal is invalid")
        if isinstance(self.output_tokens, bool) or not isinstance(self.output_tokens, int) or self.output_tokens < 0:
            raise ValueError("output_tokens must be a non-negative measured integer")
        if self.terminal == EXACT_RESULT:
            if self.draft is None or self.insufficiency_reason is not None or self.output_tokens == 0:
                raise ValueError("EXACT_RESULT requires a draft and forbids insufficiency")
        else:
            if self.draft is not None:
                raise ValueError("INSUFFICIENT_EVIDENCE cannot carry a generated draft")
            _required_text(self.insufficiency_reason or "", "insufficiency_reason")


@dataclass(frozen=True)
class GenerationRequest:
    run_id: str
    wave_set_id: str
    request_sha256: str
    input_sha256: str
    evidence_contract_sha256: str
    source_snapshot_sha256: str
    witness_id: str
    context_plan: ContextPlan
    profile_sha256: str
    resource_admission_sha256: str
    idempotency_key: str
    question: str
    voice: str
    scope: str

    def __post_init__(self) -> None:
        for label in ("run_id", "wave_set_id", "witness_id"):
            require_id(getattr(self, label), label)
        for label in (
            "request_sha256",
            "input_sha256",
            "evidence_contract_sha256",
            "source_snapshot_sha256",
            "profile_sha256",
            "resource_admission_sha256",
            "idempotency_key",
        ):
            require_hex64(getattr(self, label), label)
        for label in ("question", "voice", "scope"):
            _required_text(getattr(self, label), label)
        if self.context_plan.witness_id != self.witness_id:
            raise ValueError("context plan must bind the selected witness")


@dataclass(frozen=True)
class BoundedGenerationResult:
    terminal: str
    run_id: str
    resource_admission_sha256: str
    profile_sha256: str
    candidate_sha256: Optional[str]
    stage: Optional[StagingResult]
    insufficiency_reason: Optional[str]
    provider_calls: int = 0
    provider_spend_usd: float = 0.0
    durable_registration_performed: bool = False

    def __post_init__(self) -> None:
        if self.terminal not in {EXACT_RESULT, INSUFFICIENT_EVIDENCE}:
            raise ValueError("bounded result terminal is invalid")
        require_id(self.run_id, "run_id")
        require_hex64(self.resource_admission_sha256, "resource_admission_sha256")
        require_hex64(self.profile_sha256, "profile_sha256")
        if self.provider_calls != 0 or self.provider_spend_usd != 0.0:
            raise ValueError("H5 cannot report paid/cloud provider activity")
        if self.durable_registration_performed:
            raise ValueError("H5 never performs durable registration")
        if self.terminal == EXACT_RESULT:
            if self.candidate_sha256 is None or self.stage is None or self.insufficiency_reason is not None:
                raise ValueError("EXACT_RESULT requires one staged candidate")
            require_hex64(self.candidate_sha256, "candidate_sha256")
            if self.stage.sha256 != self.candidate_sha256:
                raise ValueError("staged bytes must match the candidate digest")
        else:
            if self.candidate_sha256 is not None or self.stage is not None:
                raise ValueError("insufficiency cannot stage or register a candidate")
            _required_text(self.insufficiency_reason or "", "insufficiency_reason")


def _reject_canned(draft: CritiqueDraft, profile: GenerationProfile) -> None:
    parts = (
        draft.substantive_candidate,
        draft.alternative_reading,
        draft.counterpressure,
        draft.unresolved_remainder,
    )
    normalized = tuple(_normalized(part) for part in parts)
    if any(len(part) < profile.min_substantive_chars for part in normalized):
        raise MembraneHold(INSUFFICIENT_EVIDENCE, "generated critique is not substantive")
    if len(set(normalized)) != len(normalized):
        raise MembraneHold(INSUFFICIENT_EVIDENCE, "fixed repeated prose is not stageable")
    for part in normalized:
        if any(marker in part for marker in TEMPLATE_MARKERS):
            raise MembraneHold(INSUFFICIENT_EVIDENCE, "template or placeholder prose is not stageable")
        if hashlib.sha256(part.encode("utf-8")).hexdigest() in profile.forbidden_output_sha256s:
            raise MembraneHold(INSUFFICIENT_EVIDENCE, "known fixed prose is not stageable")


def _validate_coverage(
    *,
    request: GenerationRequest,
    witness: CorpusWitness,
    spans: Mapping[str, PassageSpan],
    citations: Mapping[str, CitationVerification],
    draft: CritiqueDraft,
    profile: GenerationProfile,
) -> None:
    if witness.witness_id != request.witness_id:
        raise ValueError("witness does not match generation request")
    if witness.source_snapshot_sha256 != request.source_snapshot_sha256:
        raise MembraneHold("STALE_SNAPSHOT", "witness snapshot does not match generation request")
    if draft.voice != request.voice or draft.scope != request.scope:
        raise MembraneHold(INSUFFICIENT_EVIDENCE, "voice and scope must survive generation")
    if len(draft.claims) > profile.max_claims:
        raise MembraneHold(INSUFFICIENT_EVIDENCE, "generated claim count exceeds admitted profile")
    selected = set(request.context_plan.selected_span_ids)
    required_countercontext = set(request.context_plan.countercontext_span_ids)
    if not required_countercontext.issubset(draft.searched_countercontext_span_ids):
        raise MembraneHold(INSUFFICIENT_EVIDENCE, "searched countercontext omits the admitted countercontext")
    used = {draft.strongest_counterpassage_span_id}
    used.update(draft.searched_countercontext_span_ids)
    for claim in draft.claims:
        used.update(claim.citation_span_ids)
    if not used.issubset(selected):
        raise MembraneHold("CITATION_MISMATCH", "generated critique cites outside the admitted M04 window")
    for span_id in used:
        span = spans.get(span_id)
        verification = citations.get(span_id)
        if span is None or verification is None:
            raise MembraneHold("CITATION_MISMATCH", "claim lacks reconstructable citation evidence")
        if span.witness_id != witness.witness_id or span.source_sha256 != witness.source_sha256:
            raise MembraneHold("CITATION_MISMATCH", "citation span is not an M01 span for this witness")
        if verification.terminal != "EXACT":
            raise MembraneHold("CITATION_MISMATCH", "every staged citation must be H4 EXACT")
        if verification.witness_id != witness.witness_id or verification.span_id != span_id:
            raise MembraneHold("CITATION_MISMATCH", "citation verification does not bind the span")


def _candidate_payload(
    request: GenerationRequest,
    witness: CorpusWitness,
    profile: GenerationProfile,
    draft: CritiqueDraft,
    output_tokens: int,
) -> dict[str, object]:
    return {
        "schema": "agng.h5-bounded-critique-candidate.v1",
        "run_id": request.run_id,
        "wave_set_id": request.wave_set_id,
        "request_sha256": request.request_sha256,
        "input_sha256": request.input_sha256,
        "evidence_contract_sha256": request.evidence_contract_sha256,
        "source_snapshot_sha256": request.source_snapshot_sha256,
        "witness": {
            "witness_id": witness.witness_id,
            "revision_id": witness.revision_id,
            "source_sha256": witness.source_sha256,
            "edition": witness.edition,
            "translation": witness.translation,
            "citation_scheme": witness.citation_scheme,
        },
        "context_plan_id": request.context_plan.plan_id,
        "profile": {
            "profile_id": profile.profile_id,
            "profile_sha256": profile.profile_sha256,
            "model_sha256": profile.model_sha256,
            "phase": profile.phase,
            "backend_kind": profile.backend_kind,
        },
        "resource_admission_sha256": request.resource_admission_sha256,
        "output_tokens": output_tokens,
        "voice": draft.voice,
        "scope": draft.scope,
        "substantive_candidate": draft.substantive_candidate,
        "alternative_reading": draft.alternative_reading,
        "counterpressure": draft.counterpressure,
        "strongest_counterpassage_span_id": draft.strongest_counterpassage_span_id,
        "unresolved_remainder": draft.unresolved_remainder,
        "searched_countercontext_span_ids": list(draft.searched_countercontext_span_ids),
        "claims": [
            {
                "claim_id": claim.claim_id,
                "text": claim.text,
                "citation_span_ids": list(claim.citation_span_ids),
                "relation_type": claim.relation_type,
                "relation_status": claim.relation_status,
                "evidence_class": claim.evidence_class,
            }
            for claim in draft.claims
        ],
        "claim_to_citation_coverage_complete": True,
        "durable_registration_performed": False,
        "source_write_performed": False,
        "registry_mutation_performed": False,
    }


def stage_analysis(
    *,
    stager: CreateOnceStager,
    request: GenerationRequest,
    witness: CorpusWitness,
    profile: GenerationProfile,
    draft: CritiqueDraft,
    output_tokens: int,
    spans: Mapping[str, PassageSpan],
    citations: Mapping[str, CitationVerification],
) -> tuple[str, StagingResult]:
    """Validate coverage and create one run-local immutable candidate."""

    _reject_canned(draft, profile)
    _validate_coverage(
        request=request,
        witness=witness,
        spans=spans,
        citations=citations,
        draft=draft,
        profile=profile,
    )
    if output_tokens <= 0 or output_tokens > profile.max_output_tokens:
        raise MembraneHold(INSUFFICIENT_EVIDENCE, "measured generation exceeds the admitted token bound")
    payload = _canonical(_candidate_payload(request, witness, profile, draft, output_tokens))
    digest = hashlib.sha256(payload).hexdigest()
    staged = stager.stage(
        idempotency_key=request.idempotency_key,
        payload=payload,
        expected_sha256=digest,
    )
    return digest, staged


class BoundedGenerationController:
    """One admitted local/test-double generation call followed by H5 staging."""

    def __init__(
        self,
        gate: ResourceAdmissionGate,
        phases: HeavyPhaseCoordinator,
        stager: CreateOnceStager,
        *,
        expected_host_profile_digest: str,
    ) -> None:
        require_hex64(expected_host_profile_digest, "expected_host_profile_digest")
        self._gate = gate
        self._phases = phases
        self._stager = stager
        self._expected_host_profile_digest = expected_host_profile_digest

    def execute(
        self,
        *,
        request: GenerationRequest,
        witness: CorpusWitness,
        profile: GenerationProfile,
        spans: Mapping[str, PassageSpan],
        citations: Mapping[str, CitationVerification],
        now: datetime,
        start: Callable[[], str],
        observe_resident_llms: Callable[[], Tuple[str, ...]],
        generate: Callable[[GenerationRequest], GenerationAttempt],
        stop: Callable[[str], None],
        observe_gone: Callable[[str], bool],
    ) -> BoundedGenerationResult:
        if request.profile_sha256 != profile.profile_sha256:
            raise MembraneHold("RESOURCE_HOLD", "request profile is not the admitted profile")
        envelope = self._gate.require_current(
            request.resource_admission_sha256,
            expected_phase=profile.phase,
            now=now,
        )
        if envelope.host_profile_digest != self._expected_host_profile_digest:
            raise MembraneHold("RESOURCE_HOLD", "M06 receipt is bound to the wrong host profile")
        if envelope.model_profile_digest != profile.profile_sha256:
            raise MembraneHold("RESOURCE_HOLD", "M06 receipt does not bind the generation profile")
        if envelope.engine_digest != profile.model_sha256:
            raise MembraneHold("RESOURCE_HOLD", "M06 receipt does not bind the model digest")
        if "SPARK_CATALYSIS:OBSERVED_GONE" not in self._phases.events:
            raise MembraneHold("RESOURCE_HOLD", "Spark must be stopped and observed gone before generation")

        self._phases.begin(profile.phase)
        process_id = start()
        require_id(process_id, "generation process_id")
        attempt: Optional[GenerationAttempt] = None
        try:
            residents = observe_resident_llms()
            if tuple(residents) != (process_id,):
                raise MembraneHold("RESOURCE_HOLD", "exactly one admitted LLM may be resident")
            attempt = generate(request)
            if not isinstance(attempt, GenerationAttempt):
                raise TypeError("generator must return GenerationAttempt")
            if attempt.output_tokens > profile.max_output_tokens:
                raise MembraneHold(INSUFFICIENT_EVIDENCE, "measured generation exceeds the admitted token bound")
        finally:
            stop(process_id)
            self._phases.complete(profile.phase, process_observed_gone=observe_gone(process_id))

        if attempt is None:
            raise RuntimeError("generation did not return an attempt")
        if attempt.terminal == INSUFFICIENT_EVIDENCE:
            return BoundedGenerationResult(
                terminal=INSUFFICIENT_EVIDENCE,
                run_id=request.run_id,
                resource_admission_sha256=request.resource_admission_sha256,
                profile_sha256=profile.profile_sha256,
                candidate_sha256=None,
                stage=None,
                insufficiency_reason=attempt.insufficiency_reason,
            )
        assert attempt.draft is not None
        candidate_sha256, staged = stage_analysis(
            stager=self._stager,
            request=request,
            witness=witness,
            profile=profile,
            draft=attempt.draft,
            output_tokens=attempt.output_tokens,
            spans=spans,
            citations=citations,
        )
        return BoundedGenerationResult(
            terminal=EXACT_RESULT,
            run_id=request.run_id,
            resource_admission_sha256=request.resource_admission_sha256,
            profile_sha256=profile.profile_sha256,
            candidate_sha256=candidate_sha256,
            stage=staged,
            insufficiency_reason=None,
        )
