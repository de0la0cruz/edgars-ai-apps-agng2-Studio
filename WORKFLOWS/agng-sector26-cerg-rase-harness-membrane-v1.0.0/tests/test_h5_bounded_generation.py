from __future__ import annotations

import hashlib
import inspect
import json
import tempfile
import unittest
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

from agng_grag_op.membrane.bounded_generation import (
    BoundedGenerationController,
    CritiqueDraft,
    GeneratedClaim,
    GenerationAttempt,
    GenerationProfile,
    GenerationRequest,
    INSUFFICIENT_EVIDENCE,
)
from agng_grag_op.membrane.citation import verify_exact_citation
from agng_grag_op.membrane.contracts import MembraneHold
from agng_grag_op.membrane.philosophical_records import (
    CitationLocator,
    ContextPlan,
    CorpusWitness,
    build_passage_span,
)
from agng_grag_op.membrane.resource_admission import (
    ResourceAdmissionEnvelope,
    ResourceAdmissionGate,
    ResourceMeasurements,
    ResidentProcess,
)
from agng_grag_op.membrane.spark_lifecycle import HeavyPhaseCoordinator
from agng_grag_op.membrane.staging import CreateOnceStager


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


class H5BoundedGenerationTests(unittest.TestCase):
    def run_exact(self, root: Path, *, attempt: GenerationAttempt | None = None, phase=None):
        events: list[str] = []
        calls: list[str] = []
        phases = phase or spark_completed()
        controller = BoundedGenerationController(
            ResourceAdmissionGate({ADMISSION: admission()}),
            phases,
            CreateOnceStager(root),
            expected_host_profile_digest=HOST,
        )
        outcome = controller.execute(
            request=request(),
            witness=witness(),
            profile=profile(),
            spans=spans(),
            citations=citations(),
            now=datetime(2026, 9, 27, 21, tzinfo=timezone.utc),
            start=lambda: events.append("start") or "llm-1",
            observe_resident_llms=lambda: ("llm-1",),
            generate=lambda item: calls.append(item.run_id) or attempt or GenerationAttempt("EXACT_RESULT", draft(), output_tokens=180),
            stop=lambda process_id: events.append(f"stop:{process_id}"),
            observe_gone=lambda process_id: events.append(f"gone:{process_id}") or True,
        )
        return outcome, events, calls, phases

    def test_exact_offline_generation_stages_one_run_local_candidate(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            outcome, events, calls, phases = self.run_exact(Path(directory))
            self.assertEqual(outcome.terminal, "EXACT_RESULT")
            self.assertEqual(outcome.provider_calls, 0)
            self.assertEqual(outcome.provider_spend_usd, 0.0)
            self.assertFalse(outcome.durable_registration_performed)
            self.assertEqual(calls, ["run-1"])
            self.assertEqual(events, ["start", "stop:llm-1", "gone:llm-1"])
            self.assertLess(
                phases.events.index("SPARK_CATALYSIS:OBSERVED_GONE"),
                phases.events.index("OLLAMA_GENERATION:STARTED"),
            )
            payload = json.loads(Path(outcome.stage.path).read_text(encoding="utf-8"))
            self.assertTrue(payload["claim_to_citation_coverage_complete"])
            self.assertEqual(payload["output_tokens"], 180)
            self.assertFalse(payload["durable_registration_performed"])
            self.assertFalse(payload["source_write_performed"])
            self.assertFalse(payload["registry_mutation_performed"])

    def test_identical_replay_is_create_once_noop(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            first, *_ = self.run_exact(Path(directory))
            second, *_ = self.run_exact(Path(directory))
            self.assertFalse(first.stage.replayed)
            self.assertTrue(second.stage.replayed)
            self.assertEqual(first.candidate_sha256, second.candidate_sha256)

    def test_generation_without_current_m06_fails_before_start(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            called: list[str] = []
            controller = BoundedGenerationController(
                ResourceAdmissionGate({}), spark_completed(), CreateOnceStager(Path(directory)),
                expected_host_profile_digest=HOST,
            )
            with self.assertRaisesRegex(MembraneHold, "unavailable"):
                controller.execute(
                    request=request(), witness=witness(), profile=profile(), spans=spans(), citations=citations(),
                    now=datetime(2026, 9, 27, 21, tzinfo=timezone.utc),
                    start=lambda: called.append("start") or "llm-1",
                    observe_resident_llms=lambda: ("llm-1",),
                    generate=lambda item: GenerationAttempt("EXACT_RESULT", draft(), output_tokens=180),
                    stop=lambda item: None, observe_gone=lambda item: True,
                )
            self.assertEqual(called, [])
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_generation_waits_for_observed_spark_shutdown(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            called: list[str] = []
            controller = BoundedGenerationController(
                ResourceAdmissionGate({ADMISSION: admission()}), HeavyPhaseCoordinator(), CreateOnceStager(Path(directory)),
                expected_host_profile_digest=HOST,
            )
            with self.assertRaisesRegex(MembraneHold, "Spark"):
                controller.execute(
                    request=request(), witness=witness(), profile=profile(), spans=spans(), citations=citations(),
                    now=datetime(2026, 9, 27, 21, tzinfo=timezone.utc),
                    start=lambda: called.append("start") or "llm-1",
                    observe_resident_llms=lambda: ("llm-1",),
                    generate=lambda item: GenerationAttempt("EXACT_RESULT", draft(), output_tokens=180),
                    stop=lambda item: None, observe_gone=lambda item: True,
                )
            self.assertEqual(called, [])

    def test_exactly_one_llm_must_be_observed(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            controller = BoundedGenerationController(
                ResourceAdmissionGate({ADMISSION: admission()}), spark_completed(), CreateOnceStager(Path(directory)),
                expected_host_profile_digest=HOST,
            )
            stopped: list[str] = []
            with self.assertRaisesRegex(MembraneHold, "exactly one"):
                controller.execute(
                    request=request(), witness=witness(), profile=profile(), spans=spans(), citations=citations(),
                    now=datetime(2026, 9, 27, 21, tzinfo=timezone.utc),
                    start=lambda: "llm-1", observe_resident_llms=lambda: ("llm-1", "llm-2"),
                    generate=lambda item: GenerationAttempt("EXACT_RESULT", draft(), output_tokens=180),
                    stop=lambda item: stopped.append(item), observe_gone=lambda item: True,
                )
            self.assertEqual(stopped, ["llm-1"])
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_profile_and_model_must_match_admission(self) -> None:
        for changed, message in (
            (replace(profile(), profile_sha256="6" * 64), "request profile"),
            (replace(profile(), model_sha256="7" * 64), "model digest"),
        ):
            with self.subTest(message=message), tempfile.TemporaryDirectory() as directory:
                with self.assertRaisesRegex(MembraneHold, message):
                    BoundedGenerationController(
                        ResourceAdmissionGate({ADMISSION: admission()}), spark_completed(), CreateOnceStager(Path(directory)),
                        expected_host_profile_digest=HOST,
                    ).execute(
                        request=request(), witness=witness(), profile=changed, spans=spans(), citations=citations(),
                        now=datetime(2026, 9, 27, 21, tzinfo=timezone.utc),
                        start=lambda: "llm-1", observe_resident_llms=lambda: ("llm-1",),
                        generate=lambda item: GenerationAttempt("EXACT_RESULT", draft(), output_tokens=180),
                        stop=lambda item: None, observe_gone=lambda item: True,
                    )

    def test_paid_or_cloud_profile_is_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "forbidden"):
            profile(backend_kind="CLOUD_PAID")
        with self.assertRaisesRegex(ValueError, "PROVIDER_SPEND"):
            profile(paid_provider=True)

    def test_canned_template_is_rejected_before_staging(self) -> None:
        item = replace(draft(), substantive_candidate="{{ substantive candidate goes here }}")
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(MembraneHold, "template"):
                self.run_exact(Path(directory), attempt=GenerationAttempt("EXACT_RESULT", item, output_tokens=180))
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_known_fixed_output_digest_is_rejected(self) -> None:
        text = draft().substantive_candidate
        digest = hashlib.sha256(" ".join(text.casefold().split()).encode("utf-8")).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            phases = spark_completed()
            controller = BoundedGenerationController(
                ResourceAdmissionGate({ADMISSION: admission()}), phases, CreateOnceStager(Path(directory)),
                expected_host_profile_digest=HOST,
            )
            with self.assertRaisesRegex(MembraneHold, "fixed prose"):
                controller.execute(
                    request=request(), witness=witness(), profile=profile(forbidden_output_sha256s=(digest,)),
                    spans=spans(), citations=citations(), now=datetime(2026, 9, 27, 21, tzinfo=timezone.utc),
                    start=lambda: "llm-1", observe_resident_llms=lambda: ("llm-1",),
                    generate=lambda item: GenerationAttempt("EXACT_RESULT", draft(), output_tokens=180),
                    stop=lambda item: None, observe_gone=lambda item: True,
                )
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_measured_output_token_bound_is_enforced_before_staging(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(MembraneHold, "token bound"):
                self.run_exact(
                    Path(directory),
                    attempt=GenerationAttempt("EXACT_RESULT", draft(), output_tokens=801),
                )
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_missing_or_nonexact_citation_coverage_never_stages(self) -> None:
        exact = citations()
        first_id = next(iter(exact))
        bad = dict(exact)
        first_span = spans()[first_id]
        bad[first_id] = verify_exact_citation(
            witness(), SOURCE, first_span, b"not the exact quote",
            claimed_edition="edition-1", claimed_revision_id="rev-1",
            claimed_locus="p1", offset_unit="UTF8_BYTE",
        )
        for evidence in ({}, {first_id: exact[first_id]}, bad):
            with self.subTest(evidence=len(evidence)), tempfile.TemporaryDirectory() as directory:
                controller = BoundedGenerationController(
                    ResourceAdmissionGate({ADMISSION: admission()}), spark_completed(), CreateOnceStager(Path(directory)),
                    expected_host_profile_digest=HOST,
                )
                with self.assertRaisesRegex(MembraneHold, "citation"):
                    controller.execute(
                        request=request(), witness=witness(), profile=profile(), spans=spans(), citations=evidence,
                        now=datetime(2026, 9, 27, 21, tzinfo=timezone.utc),
                        start=lambda: "llm-1", observe_resident_llms=lambda: ("llm-1",),
                        generate=lambda item: GenerationAttempt("EXACT_RESULT", draft(), output_tokens=180),
                        stop=lambda item: None, observe_gone=lambda item: True,
                    )
                self.assertEqual(list(Path(directory).iterdir()), [])

    def test_negative_22_model_supports_cannot_promote(self) -> None:
        values = tuple(spans())
        with self.assertRaisesRegex(ValueError, "remain candidate"):
            GeneratedClaim(
                claim_id="claim-explicit", text="A model proposal.", citation_span_ids=(values[0],),
                relation_type="SUPPORTS", relation_status="SOURCE_EXPLICIT_ARGUMENT_RELATION",
            )

    def test_voice_or_scope_shift_is_rejected(self) -> None:
        for changed in (replace(draft(), voice="unbound voice"), replace(draft(), scope="whole archive")):
            with self.subTest(changed=changed.voice), tempfile.TemporaryDirectory() as directory:
                with self.assertRaisesRegex(MembraneHold, "voice and scope"):
                    self.run_exact(Path(directory), attempt=GenerationAttempt("EXACT_RESULT", changed, output_tokens=180))
                self.assertEqual(list(Path(directory).iterdir()), [])

    def test_counterpressure_must_disclose_strongest_searched_passage(self) -> None:
        values = tuple(spans())
        with self.assertRaisesRegex(ValueError, "strongest counterpassage"):
            draft(strongest_counterpassage_span_id=values[1])

    def test_insufficient_evidence_registers_and_stages_nothing(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            result, _, calls, _ = self.run_exact(
                Path(directory),
                attempt=GenerationAttempt(INSUFFICIENT_EVIDENCE, insufficiency_reason="countercontext is too thin"),
            )
            self.assertEqual(result.terminal, INSUFFICIENT_EVIDENCE)
            self.assertIsNone(result.stage)
            self.assertIsNone(result.candidate_sha256)
            self.assertFalse(result.durable_registration_performed)
            self.assertEqual(result.provider_calls, 0)
            self.assertEqual(calls, ["run-1"])
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_schemas_are_strict_and_no_provider_or_durable_writer_is_owned(self) -> None:
        root = Path(__file__).resolve().parents[1]
        for name in (
            "GenerationProfile.schema.v1.json",
            "BoundedCritiqueCandidate.schema.v1.json",
            "BoundedGenerationResult.schema.v1.json",
        ):
            schema = json.loads((root / "schemas" / name).read_text(encoding="utf-8"))
            self.assertFalse(schema["additionalProperties"])
        source = inspect.getsource(__import__("agng_grag_op.membrane.bounded_generation", fromlist=["*"]))
        forbidden = (
            "subprocess",
            "requests.",
            "urllib",
            "neo4j",
            "deltalake",
            "import membrane" + ".py",
            "register_candidate",
        )
        for token in forbidden:
            self.assertNotIn(token, source.casefold())


if __name__ == "__main__":
    unittest.main()
