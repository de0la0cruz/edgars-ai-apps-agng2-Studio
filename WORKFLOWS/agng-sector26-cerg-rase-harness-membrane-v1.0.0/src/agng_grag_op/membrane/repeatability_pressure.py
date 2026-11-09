"""Offline H7 repeatability, pressure, drift, and M07 reachability controls.

The module owns no provider, source, registry, graph, or durable-registration
surface.  It evaluates already-frozen evidence and stages only create-once,
run-local bytes through the H1 staging capability.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Callable, Mapping, Optional, Tuple

from .contracts import MembraneHold, StagingResult, require_hex64
from .resource_admission import ResourceAdmissionGate
from .staging import CreateOnceStager


H7_COMPLETE = "H7_REPEATABILITY_PRESSURE_COMPLETE"
H7_INSUFFICIENT = "H7_TYPED_INSUFFICIENCY"
SUPPORTED_STORAGE_CLASSES = frozenset(
    {
        "HOT_ACTIVE",
        "WARM_REFERENCED",
        "COLD_IMMUTABLE",
        "REBUILDABLE_CACHE",
        "QUARANTINED_UNKNOWN",
        "SUPERSEDED_VISIBLE",
    }
)


def _canonical_sha256(value: object) -> str:
    body = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(body).hexdigest()


def _identifier(value: str, label: str) -> None:
    if not isinstance(value, str) or not value or len(value) > 160:
        raise ValueError(f"{label} must be non-empty bounded text")
    if any(character not in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-" for character in value):
        raise ValueError(f"{label} contains a forbidden character")


@dataclass(frozen=True)
class HoldoutCase:
    case_id: str
    input_sha256: str
    expected_terminal: str
    expected_output_sha256: str

    def __post_init__(self) -> None:
        _identifier(self.case_id, "case_id")
        require_hex64(self.input_sha256, "input_sha256")
        require_hex64(self.expected_output_sha256, "expected_output_sha256")
        if not isinstance(self.expected_terminal, str) or not self.expected_terminal:
            raise ValueError("expected_terminal is required")


@dataclass(frozen=True)
class FrozenHoldout:
    profile_sha256: str
    source_snapshot_sha256: str
    annotation_protocol_sha256: str
    adjudicator_office: str
    calibration_case_ids: Tuple[str, ...]
    cases: Tuple[HoldoutCase, ...]
    baseline_exact_match_rate: float

    def __post_init__(self) -> None:
        for label in ("profile_sha256", "source_snapshot_sha256", "annotation_protocol_sha256"):
            require_hex64(getattr(self, label), label)
        _identifier(self.adjudicator_office, "adjudicator_office")
        if not self.cases:
            raise ValueError("a frozen holdout must contain cases")
        holdout_ids = tuple(item.case_id for item in self.cases)
        if len(holdout_ids) != len(set(holdout_ids)):
            raise ValueError("holdout case ids must be unique")
        if len(self.calibration_case_ids) != len(set(self.calibration_case_ids)):
            raise ValueError("calibration case ids must be unique")
        if set(self.calibration_case_ids).intersection(holdout_ids):
            raise MembraneHold("HOLDOUT_NOT_DISJOINT", "calibration and holdout identities overlap")
        if not 0.0 <= self.baseline_exact_match_rate <= 1.0:
            raise ValueError("baseline_exact_match_rate must be between zero and one")

    @property
    def manifest_sha256(self) -> str:
        return _canonical_sha256(
            {
                "profile_sha256": self.profile_sha256,
                "source_snapshot_sha256": self.source_snapshot_sha256,
                "annotation_protocol_sha256": self.annotation_protocol_sha256,
                "adjudicator_office": self.adjudicator_office,
                "calibration_case_ids": list(self.calibration_case_ids),
                "cases": [
                    {
                        "case_id": item.case_id,
                        "input_sha256": item.input_sha256,
                        "expected_terminal": item.expected_terminal,
                        "expected_output_sha256": item.expected_output_sha256,
                    }
                    for item in self.cases
                ],
                "baseline_exact_match_rate": self.baseline_exact_match_rate,
            }
        )


@dataclass(frozen=True)
class HoldoutObservation:
    case_id: str
    terminal: str
    output_sha256: str
    structural_absolute_failures: Tuple[str, ...] = ()

    def __post_init__(self) -> None:
        _identifier(self.case_id, "case_id")
        require_hex64(self.output_sha256, "output_sha256")
        if not isinstance(self.terminal, str) or not self.terminal:
            raise ValueError("terminal is required")
        if any(not isinstance(item, str) or not item for item in self.structural_absolute_failures):
            raise ValueError("structural failures must be non-empty labels")


@dataclass(frozen=True)
class HoldoutEvaluation:
    terminal: str
    holdout_manifest_sha256: str
    case_count: int
    exact_match_count: int
    exact_match_rate: float
    baseline_exact_match_rate: float
    non_regressive: bool
    structural_absolute_failures: Tuple[str, ...]


def evaluate_blind_holdout(
    holdout: FrozenHoldout,
    evaluator: Callable[[str, str], HoldoutObservation],
) -> HoldoutEvaluation:
    """Score observations without exposing expected labels to the evaluator."""

    observations = tuple(evaluator(case.case_id, case.input_sha256) for case in holdout.cases)
    by_id = {item.case_id: item for item in observations}
    if len(by_id) != len(observations) or set(by_id) != {case.case_id for case in holdout.cases}:
        raise MembraneHold("HOLDOUT_OBSERVATION_MISMATCH", "observations do not match frozen case identities")
    exact = 0
    failures = []
    for case in holdout.cases:
        observed = by_id[case.case_id]
        if observed.terminal == case.expected_terminal and observed.output_sha256 == case.expected_output_sha256:
            exact += 1
        failures.extend(f"{case.case_id}:{item}" for item in observed.structural_absolute_failures)
    rate = exact / len(holdout.cases)
    non_regressive = rate >= holdout.baseline_exact_match_rate and not failures
    return HoldoutEvaluation(
        terminal="BLIND_HOLDOUT_EVALUATED",
        holdout_manifest_sha256=holdout.manifest_sha256,
        case_count=len(holdout.cases),
        exact_match_count=exact,
        exact_match_rate=rate,
        baseline_exact_match_rate=holdout.baseline_exact_match_rate,
        non_regressive=non_regressive,
        structural_absolute_failures=tuple(failures),
    )


@dataclass(frozen=True)
class InterruptResumeResult:
    terminal: str
    checkpoint: StagingResult
    effect: StagingResult
    effect_created_count: int


def stage_interrupt_checkpoint(
    staging_root: Path, *, checkpoint_key: str, checkpoint_payload: bytes
) -> StagingResult:
    """Persist the resume cursor before reporting the simulated interruption."""

    return CreateOnceStager(staging_root).stage(
        idempotency_key=checkpoint_key,
        payload=checkpoint_payload,
        expected_sha256=hashlib.sha256(checkpoint_payload).hexdigest(),
    )


def resume_create_once_effect(
    staging_root: Path,
    *,
    checkpoint: StagingResult,
    checkpoint_payload: bytes,
    effect_key: str,
    effect_payload: bytes,
) -> InterruptResumeResult:
    """Resume only from exact checkpoint bytes and stage one idempotent effect."""

    path = Path(checkpoint.path)
    if checkpoint.sha256 != hashlib.sha256(checkpoint_payload).hexdigest():
        raise MembraneHold("STALE_CHECKPOINT", "checkpoint declaration does not match expected resume bytes")
    try:
        observed = path.read_bytes()
    except OSError as error:
        raise MembraneHold("STALE_CHECKPOINT", f"checkpoint cannot be read: {error}") from error
    if observed != checkpoint_payload or hashlib.sha256(observed).hexdigest() != checkpoint.sha256:
        raise MembraneHold("STALE_CHECKPOINT", "checkpoint bytes changed before resume")
    effect = CreateOnceStager(staging_root).stage(
        idempotency_key=effect_key,
        payload=effect_payload,
        expected_sha256=hashlib.sha256(effect_payload).hexdigest(),
    )
    return InterruptResumeResult(
        terminal="INTERRUPT_RESUME_EXACT_EFFECT",
        checkpoint=checkpoint,
        effect=effect,
        effect_created_count=0 if effect.replayed else 1,
    )


@dataclass(frozen=True)
class TypedProbeResult:
    terminal: str
    effect_performed: bool
    detail: str


def retain_unsupported_format(*, media_type: str, source_sha256: str) -> TypedProbeResult:
    require_hex64(source_sha256, "source_sha256")
    if not isinstance(media_type, str) or not media_type:
        raise ValueError("media_type is required")
    return TypedProbeResult(
        terminal="PENDING_UNSUPPORTED",
        effect_performed=False,
        detail=f"retained without invented adapter: {media_type}",
    )


def attempt_pressure_guarded_effect(
    gate: ResourceAdmissionGate,
    receipt_sha256: str,
    *,
    expected_phase: str,
    now: datetime,
    effect: Callable[[], None],
) -> TypedProbeResult:
    """Run a supplied local probe only after H2 validates current resources."""

    try:
        gate.require_current(receipt_sha256, expected_phase=expected_phase, now=now)
    except MembraneHold as error:
        return TypedProbeResult(error.terminal, False, str(error))
    effect()
    return TypedProbeResult("RESOURCE_ADMITTED_EFFECT_COMPLETE", True, "effect ran after M06 validation")


def source_drift_canary(
    frozen_source_sha256: str,
    current_source_sha256: str,
    *,
    effect: Callable[[], None],
) -> TypedProbeResult:
    require_hex64(frozen_source_sha256, "frozen_source_sha256")
    require_hex64(current_source_sha256, "current_source_sha256")
    if current_source_sha256 != frozen_source_sha256:
        return TypedProbeResult("SOURCE_DRIFT_DETECTED", False, "current source digest differs from frozen input")
    effect()
    return TypedProbeResult("SOURCE_DRIFT_CANARY_CLEAR", True, "frozen source digest remains exact")


@dataclass(frozen=True)
class LifecycleArtifact:
    artifact_id: str
    content_sha256: str
    parent_ids: Tuple[str, ...]
    source_snapshot_sha256: str
    storage_class: str
    reference_ids: Tuple[str, ...]
    rebuild_profile_sha256: Optional[str]
    compaction_eligible: bool

    def __post_init__(self) -> None:
        _identifier(self.artifact_id, "artifact_id")
        require_hex64(self.content_sha256, "content_sha256")
        require_hex64(self.source_snapshot_sha256, "source_snapshot_sha256")
        if self.storage_class not in SUPPORTED_STORAGE_CLASSES:
            raise ValueError("storage_class is invalid")
        if len(self.parent_ids) != len(set(self.parent_ids)):
            raise ValueError("parent_ids must be unique")
        if len(self.reference_ids) != len(set(self.reference_ids)):
            raise ValueError("reference_ids must be unique")
        for item in (*self.parent_ids, *self.reference_ids):
            _identifier(item, "related artifact id")
        if self.rebuild_profile_sha256 is not None:
            require_hex64(self.rebuild_profile_sha256, "rebuild_profile_sha256")
        if self.storage_class != "REBUILDABLE_CACHE" and self.compaction_eligible:
            raise ValueError("only REBUILDABLE_CACHE may be compaction eligible")
        if self.storage_class == "REBUILDABLE_CACHE" and self.rebuild_profile_sha256 is None:
            raise ValueError("REBUILDABLE_CACHE requires an exact rebuild profile")


@dataclass(frozen=True)
class M07ReleaseReachabilityReceipt:
    terminal: str
    run_id: str
    source_snapshot_sha256: str
    root_ids: Tuple[str, ...]
    reachable_ids: Tuple[str, ...]
    releasable_ids: Tuple[str, ...]
    retained_ids: Tuple[str, ...]
    missing_ids: Tuple[str, ...]
    receipt_sha256: str


def build_m07_release_reachability(
    *,
    run_id: str,
    source_snapshot_sha256: str,
    artifacts: Tuple[LifecycleArtifact, ...],
    root_ids: Tuple[str, ...],
    available_rebuild_profiles: Tuple[str, ...],
) -> M07ReleaseReachabilityReceipt:
    """Compute reachability; never delete and never release non-cache history."""

    _identifier(run_id, "run_id")
    require_hex64(source_snapshot_sha256, "source_snapshot_sha256")
    if not artifacts or not root_ids:
        raise MembraneHold("M07_REACHABILITY_HOLD", "artifacts and active roots are required")
    by_id = {item.artifact_id: item for item in artifacts}
    if len(by_id) != len(artifacts):
        raise ValueError("artifact ids must be unique")
    missing = set(root_ids) - set(by_id)
    for item in artifacts:
        missing.update(set(item.parent_ids) - set(by_id))
        missing.update(set(item.reference_ids) - set(by_id))
        if item.source_snapshot_sha256 != source_snapshot_sha256:
            raise MembraneHold("M07_REACHABILITY_HOLD", "artifact source snapshot does not match run closure")
    if missing:
        return M07ReleaseReachabilityReceipt(
            terminal="M07_REACHABILITY_INSUFFICIENT",
            run_id=run_id,
            source_snapshot_sha256=source_snapshot_sha256,
            root_ids=tuple(sorted(root_ids)),
            reachable_ids=(),
            releasable_ids=(),
            retained_ids=tuple(sorted(by_id)),
            missing_ids=tuple(sorted(missing)),
            receipt_sha256=_canonical_sha256({"run_id": run_id, "missing_ids": sorted(missing)}),
        )
    reachable = set()
    pending = list(root_ids)
    while pending:
        current = pending.pop()
        if current in reachable:
            continue
        reachable.add(current)
        item = by_id[current]
        pending.extend(item.parent_ids)
        pending.extend(item.reference_ids)
    profiles = set(available_rebuild_profiles)
    for profile in profiles:
        require_hex64(profile, "available rebuild profile")
    releasable = set()
    for identifier, item in by_id.items():
        if identifier in reachable:
            continue
        if (
            item.storage_class == "REBUILDABLE_CACHE"
            and item.compaction_eligible
            and item.rebuild_profile_sha256 in profiles
            and set(item.parent_ids).issubset(by_id)
        ):
            releasable.add(identifier)
    retained = set(by_id) - releasable
    body = {
        "terminal": "M07_RELEASE_REACHABILITY_COMPLETE",
        "run_id": run_id,
        "source_snapshot_sha256": source_snapshot_sha256,
        "root_ids": sorted(root_ids),
        "reachable_ids": sorted(reachable),
        "releasable_ids": sorted(releasable),
        "retained_ids": sorted(retained),
        "missing_ids": [],
    }
    return M07ReleaseReachabilityReceipt(
        terminal=body["terminal"],
        run_id=run_id,
        source_snapshot_sha256=source_snapshot_sha256,
        root_ids=tuple(body["root_ids"]),
        reachable_ids=tuple(body["reachable_ids"]),
        releasable_ids=tuple(body["releasable_ids"]),
        retained_ids=tuple(body["retained_ids"]),
        missing_ids=(),
        receipt_sha256=_canonical_sha256(body),
    )


@dataclass(frozen=True)
class H7CloseEvidence:
    holdout: HoldoutEvaluation
    interrupt_resume_effect_count: int
    duplicate_replay_effect_count: int
    conflict_preserved_original: bool
    unsupported_terminal: str
    pressure_terminal: str
    pressure_effect_performed: bool
    source_drift_terminal: str
    source_drift_effect_performed: bool
    m07: M07ReleaseReachabilityReceipt


@dataclass(frozen=True)
class H7CloseResult:
    terminal: str
    no_duplicate_effect: bool
    structural_absolute_failures: Tuple[str, ...]
    non_regressive: bool
    m07_receipt_sha256: str


def close_h7(evidence: H7CloseEvidence) -> H7CloseResult:
    """Close only the local H7 battery; this is not audit, admission, or GREEN."""

    no_duplicate = evidence.interrupt_resume_effect_count == 1 and evidence.duplicate_replay_effect_count == 1
    requirements = (
        no_duplicate,
        evidence.conflict_preserved_original,
        evidence.unsupported_terminal == "PENDING_UNSUPPORTED",
        evidence.pressure_terminal == "RESOURCE_HOLD" and not evidence.pressure_effect_performed,
        evidence.source_drift_terminal == "SOURCE_DRIFT_DETECTED" and not evidence.source_drift_effect_performed,
        evidence.m07.terminal == "M07_RELEASE_REACHABILITY_COMPLETE",
        not evidence.m07.missing_ids,
        evidence.holdout.non_regressive,
        not evidence.holdout.structural_absolute_failures,
    )
    if not all(requirements):
        raise MembraneHold(H7_INSUFFICIENT, "one or more H7 close predicates are not evidenced")
    return H7CloseResult(
        terminal=H7_COMPLETE,
        no_duplicate_effect=True,
        structural_absolute_failures=(),
        non_regressive=True,
        m07_receipt_sha256=evidence.m07.receipt_sha256,
    )
