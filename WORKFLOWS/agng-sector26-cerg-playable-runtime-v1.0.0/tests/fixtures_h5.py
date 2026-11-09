from __future__ import annotations

import hashlib
import inspect
import json
import tempfile
import unittest
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

from cerg_s26.membrane.bounded_generation import (
    BoundedGenerationController,
    CritiqueDraft,
    GeneratedClaim,
    GenerationAttempt,
    GenerationProfile,
    GenerationRequest,
    INSUFFICIENT_EVIDENCE,
)
from cerg_s26.membrane.citation import verify_exact_citation
from cerg_s26.membrane.contracts import MembraneHold
from cerg_s26.membrane.philosophical_records import (
    CitationLocator,
    ContextPlan,
    CorpusWitness,
    build_passage_span,
)
from cerg_s26.membrane.resource_admission import (
    ResourceAdmissionEnvelope,
    ResourceAdmissionGate,
    ResourceMeasurements,
    ResidentProcess,
)
from cerg_s26.membrane.spark_lifecycle import HeavyPhaseCoordinator
from cerg_s26.membrane.staging import CreateOnceStager


SNAPSHOT = "a" * 64
PROFILE = "b" * 64
MODEL = "c" * 64
ADMISSION = "d" * 64
HOST = "e" * 64
REQUEST = "f" * 64
INPUT = "1" * 64
CONTRACT = "2" * 64
KEY = "3" * 64
SOURCE = b"Because finitude pressures the claim.\nHowever, the claim remains qualified.\nObjection: another passage resists closure.\n"
PASSAGES = (
    b"Because finitude pressures the claim.",
    b"However, the claim remains qualified.",
    b"Objection: another passage resists closure.",
)


def offsets(piece: bytes) -> tuple[int, int]:
    start = SOURCE.index(piece)
    return start, start + len(piece)


def witness() -> CorpusWitness:
    return CorpusWitness(
        witness_id="witness-1",
        work_id="work-1",
        source_snapshot_sha256=SNAPSHOT,
        source_sha256=hashlib.sha256(SOURCE).hexdigest(),
        relative_path="philosophy/work.txt",
        revision_id="rev-1",
        language="en",
        edition="edition-1",
        translation="UNKNOWN",
        citation_scheme="PARAGRAPH",
        locators=tuple(
            CitationLocator("PARAGRAPH", f"p{index}", *offsets(piece))
            for index, piece in enumerate(PASSAGES, 1)
        ),
    )


def spans():
    item = witness()
    values = tuple(build_passage_span(item, *offsets(piece)) for piece in PASSAGES)
    return {value.span_id: value for value in values}


def citations():
    item = witness()
    values = tuple(spans().values())
    return {
        value.span_id: verify_exact_citation(
            item,
            SOURCE,
            value,
            PASSAGES[index],
            claimed_edition="edition-1",
            claimed_revision_id="rev-1",
            claimed_locus=f"p{index + 1}",
            offset_unit="UTF8_BYTE",
        )
        for index, value in enumerate(values)
    }


def context_plan() -> ContextPlan:
    values = tuple(spans())
    return ContextPlan(
        plan_id="context-1",
        witness_id="witness-1",
        primary_span_id=values[0],
        selected_span_ids=values,
        qualification_span_ids=(values[1],),
        countercontext_span_ids=(values[2],),
        omitted_levels=(),
        token_limit=800,
    )


def profile(**changes) -> GenerationProfile:
    values = {
        "profile_id": "offline-profile-1",
        "profile_sha256": PROFILE,
        "model_sha256": MODEL,
        "phase": "OLLAMA_GENERATION",
        "backend_kind": "DETERMINISTIC_TEST_DOUBLE",
        "max_output_tokens": 800,
        "max_claims": 4,
        "min_substantive_chars": 20,
    }
    values.update(changes)
    return GenerationProfile(**values)


def request(**changes) -> GenerationRequest:
    values = {
        "run_id": "run-1",
        "wave_set_id": "wave-1",
        "request_sha256": REQUEST,
        "input_sha256": INPUT,
        "evidence_contract_sha256": CONTRACT,
        "source_snapshot_sha256": SNAPSHOT,
        "witness_id": "witness-1",
        "context_plan": context_plan(),
        "profile_sha256": PROFILE,
        "resource_admission_sha256": ADMISSION,
        "idempotency_key": KEY,
        "question": "What pressure does finitude place on the claim?",
        "voice": "bounded philosophical critic",
        "scope": "witness-1 admitted context only",
    }
    values.update(changes)
    return GenerationRequest(**values)


def draft(**changes) -> CritiqueDraft:
    values = tuple(spans())
    data = {
        "voice": "bounded philosophical critic",
        "scope": "witness-1 admitted context only",
        "substantive_candidate": "The first passage makes finitude a pressure on assertion rather than a proof of defeat.",
        "alternative_reading": "Alternatively, the qualification may limit only the wording while preserving the broader claim.",
        "counterpressure": "The objection passage resists closure by denying that qualification exhausts the available counterevidence.",
        "strongest_counterpassage_span_id": values[2],
        "unresolved_remainder": "The admitted window does not decide whether the resistance is local or general across the work.",
        "searched_countercontext_span_ids": (values[2],),
        "claims": (
            GeneratedClaim(
                claim_id="claim-1",
                text="Finitude functions here as pressure on the claim.",
                citation_span_ids=(values[0],),
                relation_type="SUPPORTS",
            ),
            GeneratedClaim(
                claim_id="claim-2",
                text="The qualification and objection preserve an unresolved remainder.",
                citation_span_ids=(values[1], values[2]),
                relation_type="QUALIFIES",
            ),
        ),
    }
    data.update(changes)
    return CritiqueDraft(**data)


def admission(*, expires_at: str = "2026-09-27T22:00:00Z") -> ResourceAdmissionEnvelope:
    measured = ResourceMeasurements(
        physical_memory_bytes=24_000_000_000,
        memory_pressure="NORMAL",
        free_memory_bytes=8_000_000_000,
        active_memory_bytes=5_000_000_000,
        wired_memory_bytes=2_000_000_000,
        compressed_memory_bytes=1_000_000_000,
        swap_used_bytes=0,
        swap_delta_bytes=0,
        free_disk_bytes=20_000_000_000,
        disk_reserve_bytes=6_000_000_000,
        temporary_high_water_bytes=2_000_000_000,
        phase_peak_bytes=4_000_000_000,
        resident_processes=(ResidentProcess("membrane", 100_000_000),),
    )
    return ResourceAdmissionEnvelope(
        admission_id="m06-generation",
        receipt_sha256=ADMISSION,
        host_profile_digest=HOST,
        workload_profile_digest=INPUT,
        model_profile_digest=PROFILE,
        engine_digest=MODEL,
        backend_digest="4" * 64,
        telemetry_digest="5" * 64,
        phase="OLLAMA_GENERATION",
        observed_at="2026-09-27T20:00:00Z",
        expires_at=expires_at,
        measurements=measured,
        exclusive_locks=("OLLAMA_GENERATION",),
        logical_ready=True,
        resource_ready=True,
        decision="ADMIT",
        reason="offline H5 test admission",
    )


def spark_completed() -> HeavyPhaseCoordinator:
    phases = HeavyPhaseCoordinator()
    phases.begin("SPARK_CATALYSIS")
    phases.seal_spark_result()
    phases.complete("SPARK_CATALYSIS", process_observed_gone=True)
    return phases


