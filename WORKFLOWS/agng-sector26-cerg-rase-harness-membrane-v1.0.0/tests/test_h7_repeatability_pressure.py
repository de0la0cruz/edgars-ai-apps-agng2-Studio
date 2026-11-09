from __future__ import annotations

import hashlib
import inspect
import json
import tempfile
import unittest
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

from agng_grag_op.membrane.contracts import MembraneHold
from agng_grag_op.membrane.repeatability_pressure import (
    H7_COMPLETE,
    FrozenHoldout,
    H7CloseEvidence,
    HoldoutCase,
    HoldoutObservation,
    LifecycleArtifact,
    attempt_pressure_guarded_effect,
    build_m07_release_reachability,
    close_h7,
    evaluate_blind_holdout,
    resume_create_once_effect,
    retain_unsupported_format,
    source_drift_canary,
    stage_interrupt_checkpoint,
)
from agng_grag_op.membrane.resource_admission import (
    ResourceAdmissionEnvelope,
    ResourceAdmissionGate,
    ResourceMeasurements,
    ResidentProcess,
)
from agng_grag_op.membrane.staging import CreateOnceStager


SNAPSHOT = "a" * 64
PROFILE = "b" * 64
ADMISSION = "c" * 64


def digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def holdout(*, baseline: float = 1.0) -> FrozenHoldout:
    return FrozenHoldout(
        profile_sha256=PROFILE,
        source_snapshot_sha256=SNAPSHOT,
        annotation_protocol_sha256="d" * 64,
        adjudicator_office="A0-HUMAN-BOUND",
        calibration_case_ids=("calibration-1", "calibration-2"),
        cases=(
            HoldoutCase("holdout-1", "1" * 64, "EXACT_RESULT", digest(b"one")),
            HoldoutCase("holdout-2", "2" * 64, "INSUFFICIENT_EVIDENCE", digest(b"two")),
        ),
        baseline_exact_match_rate=baseline,
    )


def exact_evaluator(case_id: str, input_sha256: str) -> HoldoutObservation:
    del input_sha256
    if case_id == "holdout-1":
        return HoldoutObservation(case_id, "EXACT_RESULT", digest(b"one"))
    return HoldoutObservation(case_id, "INSUFFICIENT_EVIDENCE", digest(b"two"))


def measurements(*, pressure: str = "NORMAL") -> ResourceMeasurements:
    return ResourceMeasurements(
        physical_memory_bytes=24_000_000_000,
        memory_pressure=pressure,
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


def admission(*, pressure: str = "NORMAL") -> ResourceAdmissionEnvelope:
    return ResourceAdmissionEnvelope(
        admission_id="m06-h7",
        receipt_sha256=ADMISSION,
        host_profile_digest="3" * 64,
        workload_profile_digest="4" * 64,
        model_profile_digest="5" * 64,
        engine_digest="6" * 64,
        backend_digest="7" * 64,
        telemetry_digest="8" * 64,
        phase="MAINTENANCE_COMPACTION",
        observed_at="2026-09-29T11:00:00Z",
        expires_at="2026-09-29T13:00:00Z",
        measurements=measurements(pressure=pressure),
        exclusive_locks=("MAINTENANCE_COMPACTION",),
        logical_ready=True,
        resource_ready=True,
        decision="ADMIT",
        reason="offline H7 pressure probe",
    )


def artifacts():
    return (
        LifecycleArtifact(
            "source-manifest",
            "1" * 64,
            (),
            SNAPSHOT,
            "COLD_IMMUTABLE",
            (),
            None,
            False,
        ),
        LifecycleArtifact(
            "active-result",
            "2" * 64,
            ("source-manifest",),
            SNAPSHOT,
            "HOT_ACTIVE",
            (),
            None,
            False,
        ),
        LifecycleArtifact(
            "orphan-cache",
            "3" * 64,
            ("source-manifest",),
            SNAPSHOT,
            "REBUILDABLE_CACHE",
            (),
            PROFILE,
            True,
        ),
        LifecycleArtifact(
            "orphan-history",
            "4" * 64,
            ("source-manifest",),
            SNAPSHOT,
            "SUPERSEDED_VISIBLE",
            (),
            None,
            False,
        ),
    )


def m07():
    return build_m07_release_reachability(
        run_id="h7-run",
        source_snapshot_sha256=SNAPSHOT,
        artifacts=artifacts(),
        root_ids=("active-result",),
        available_rebuild_profiles=(PROFILE,),
    )


class H7RepeatabilityPressureTests(unittest.TestCase):
    def test_blind_holdout_is_frozen_disjoint_and_exact(self):
        result = evaluate_blind_holdout(holdout(), exact_evaluator)
        self.assertEqual(result.case_count, 2)
        self.assertEqual(result.exact_match_count, 2)
        self.assertTrue(result.non_regressive)
        self.assertEqual(result.structural_absolute_failures, ())

    def test_holdout_evaluator_never_receives_expected_label(self):
        signature = inspect.signature(evaluate_blind_holdout).parameters
        self.assertEqual(tuple(signature), ("holdout", "evaluator"))
        seen = []

        def observer(case_id, input_sha256):
            seen.append((case_id, input_sha256))
            return exact_evaluator(case_id, input_sha256)

        evaluate_blind_holdout(holdout(), observer)
        self.assertEqual(seen, [("holdout-1", "1" * 64), ("holdout-2", "2" * 64)])

    def test_calibration_overlap_fails_closed(self):
        with self.assertRaises(MembraneHold) as raised:
            replace(holdout(), calibration_case_ids=("holdout-1",))
        self.assertEqual(raised.exception.terminal, "HOLDOUT_NOT_DISJOINT")

    def test_holdout_regression_is_not_passed(self):
        def mismatch(case_id, input_sha256):
            observed = exact_evaluator(case_id, input_sha256)
            if case_id == "holdout-2":
                return replace(observed, output_sha256="f" * 64)
            return observed

        result = evaluate_blind_holdout(holdout(), mismatch)
        self.assertFalse(result.non_regressive)
        self.assertEqual(result.exact_match_rate, 0.5)

    def test_structural_absolute_failure_has_zero_tolerance(self):
        def failure(case_id, input_sha256):
            observed = exact_evaluator(case_id, input_sha256)
            if case_id == "holdout-1":
                return replace(observed, structural_absolute_failures=("FALSE_EXPLICIT_PROMOTION",))
            return observed

        result = evaluate_blind_holdout(holdout(), failure)
        self.assertFalse(result.non_regressive)
        self.assertEqual(result.structural_absolute_failures, ("holdout-1:FALSE_EXPLICIT_PROMOTION",))

    def test_interrupt_resume_creates_effect_once(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            checkpoint = stage_interrupt_checkpoint(
                root, checkpoint_key="a" * 64, checkpoint_payload=b'{"cursor":1}'
            )
            first = resume_create_once_effect(
                root,
                checkpoint=checkpoint,
                checkpoint_payload=b'{"cursor":1}',
                effect_key="b" * 64,
                effect_payload=b'{"effect":"done"}',
            )
            second = resume_create_once_effect(
                root,
                checkpoint=checkpoint,
                checkpoint_payload=b'{"cursor":1}',
                effect_key="b" * 64,
                effect_payload=b'{"effect":"done"}',
            )
            self.assertEqual(first.effect_created_count + second.effect_created_count, 1)
            self.assertFalse(first.effect.replayed)
            self.assertTrue(second.effect.replayed)

    def test_stale_checkpoint_fails_before_effect(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            checkpoint = stage_interrupt_checkpoint(root, checkpoint_key="a" * 64, checkpoint_payload=b"one")
            with self.assertRaises(MembraneHold) as raised:
                resume_create_once_effect(
                    root,
                    checkpoint=checkpoint,
                    checkpoint_payload=b"two",
                    effect_key="b" * 64,
                    effect_payload=b"effect",
                )
            self.assertEqual(raised.exception.terminal, "STALE_CHECKPOINT")
            self.assertFalse((root / f"{'b' * 64}.json").exists())

    def test_duplicate_replay_and_conflict_preserve_original(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stager = CreateOnceStager(root)
            key = "c" * 64
            first = stager.stage(idempotency_key=key, payload=b"original", expected_sha256=digest(b"original"))
            replay = stager.stage(idempotency_key=key, payload=b"original", expected_sha256=digest(b"original"))
            self.assertFalse(first.replayed)
            self.assertTrue(replay.replayed)
            with self.assertRaises(MembraneHold) as raised:
                stager.stage(idempotency_key=key, payload=b"changed", expected_sha256=digest(b"changed"))
            self.assertEqual(raised.exception.terminal, "CONFLICT")
            self.assertEqual(Path(first.path).read_bytes(), b"original")

    def test_unsupported_format_is_retained_as_typed_pending(self):
        result = retain_unsupported_format(media_type="application/x-future", source_sha256="9" * 64)
        self.assertEqual(result.terminal, "PENDING_UNSUPPORTED")
        self.assertFalse(result.effect_performed)

    def test_host_pressure_blocks_before_effect(self):
        calls = []
        gate = ResourceAdmissionGate({ADMISSION: admission(pressure="CRITICAL")})
        result = attempt_pressure_guarded_effect(
            gate,
            ADMISSION,
            expected_phase="MAINTENANCE_COMPACTION",
            now=datetime(2026, 9, 29, 12, 0, tzinfo=timezone.utc),
            effect=lambda: calls.append("effect"),
        )
        self.assertEqual(result.terminal, "RESOURCE_HOLD")
        self.assertFalse(result.effect_performed)
        self.assertEqual(calls, [])

    def test_current_resource_receipt_allows_local_probe(self):
        calls = []
        gate = ResourceAdmissionGate({ADMISSION: admission()})
        result = attempt_pressure_guarded_effect(
            gate,
            ADMISSION,
            expected_phase="MAINTENANCE_COMPACTION",
            now=datetime(2026, 9, 29, 12, 0, tzinfo=timezone.utc),
            effect=lambda: calls.append("effect"),
        )
        self.assertEqual(result.terminal, "RESOURCE_ADMITTED_EFFECT_COMPLETE")
        self.assertTrue(result.effect_performed)
        self.assertEqual(calls, ["effect"])

    def test_source_drift_canary_stops_before_effect(self):
        calls = []
        result = source_drift_canary("1" * 64, "2" * 64, effect=lambda: calls.append("effect"))
        self.assertEqual(result.terminal, "SOURCE_DRIFT_DETECTED")
        self.assertFalse(result.effect_performed)
        self.assertEqual(calls, [])

    def test_source_drift_canary_allows_exact_input(self):
        calls = []
        result = source_drift_canary("1" * 64, "1" * 64, effect=lambda: calls.append("effect"))
        self.assertEqual(result.terminal, "SOURCE_DRIFT_CANARY_CLEAR")
        self.assertEqual(calls, ["effect"])

    def test_m07_releases_only_unreachable_rebuildable_cache(self):
        receipt = m07()
        self.assertEqual(receipt.terminal, "M07_RELEASE_REACHABILITY_COMPLETE")
        self.assertEqual(receipt.releasable_ids, ("orphan-cache",))
        self.assertIn("orphan-history", receipt.retained_ids)
        self.assertIn("source-manifest", receipt.reachable_ids)

    def test_m07_missing_ancestry_is_typed_insufficiency(self):
        broken = replace(artifacts()[1], parent_ids=("missing-parent",))
        receipt = build_m07_release_reachability(
            run_id="h7-run",
            source_snapshot_sha256=SNAPSHOT,
            artifacts=(artifacts()[0], broken),
            root_ids=("active-result",),
            available_rebuild_profiles=(PROFILE,),
        )
        self.assertEqual(receipt.terminal, "M07_REACHABILITY_INSUFFICIENT")
        self.assertEqual(receipt.missing_ids, ("missing-parent",))
        self.assertEqual(receipt.releasable_ids, ())

    def test_h7_close_requires_every_evidenced_predicate(self):
        evaluated = evaluate_blind_holdout(holdout(), exact_evaluator)
        evidence = H7CloseEvidence(
            holdout=evaluated,
            interrupt_resume_effect_count=1,
            duplicate_replay_effect_count=1,
            conflict_preserved_original=True,
            unsupported_terminal="PENDING_UNSUPPORTED",
            pressure_terminal="RESOURCE_HOLD",
            pressure_effect_performed=False,
            source_drift_terminal="SOURCE_DRIFT_DETECTED",
            source_drift_effect_performed=False,
            m07=m07(),
        )
        result = close_h7(evidence)
        self.assertEqual(result.terminal, H7_COMPLETE)
        self.assertTrue(result.no_duplicate_effect)
        self.assertTrue(result.non_regressive)
        self.assertEqual(result.structural_absolute_failures, ())

    def test_h7_close_refuses_regression(self):
        evaluated = replace(evaluate_blind_holdout(holdout(), exact_evaluator), non_regressive=False)
        evidence = H7CloseEvidence(
            holdout=evaluated,
            interrupt_resume_effect_count=1,
            duplicate_replay_effect_count=1,
            conflict_preserved_original=True,
            unsupported_terminal="PENDING_UNSUPPORTED",
            pressure_terminal="RESOURCE_HOLD",
            pressure_effect_performed=False,
            source_drift_terminal="SOURCE_DRIFT_DETECTED",
            source_drift_effect_performed=False,
            m07=m07(),
        )
        with self.assertRaises(MembraneHold) as raised:
            close_h7(evidence)
        self.assertEqual(raised.exception.terminal, "H7_TYPED_INSUFFICIENCY")

    def test_h7_schemas_are_strict_and_runtime_has_no_forbidden_surfaces(self):
        root = Path(__file__).resolve().parents[1]
        for name in (
            "H7RepeatabilityPressureResult.schema.v1.json",
            "M07ReleaseReachabilityReceipt.schema.v1.json",
        ):
            schema = json.loads((root / "schemas" / name).read_text())
            self.assertFalse(schema["additionalProperties"])
        source = inspect.getsource(__import__(
            "agng_grag_op.membrane.repeatability_pressure", fromlist=["*"]
        ))
        self.assertNotIn("membrane.attachments", source)
        self.assertNotIn("subprocess", source)
        self.assertNotIn("requests.", source)
        self.assertNotIn("openai", source.lower())
        self.assertNotIn("anthropic", source.lower())


if __name__ == "__main__":
    unittest.main()
