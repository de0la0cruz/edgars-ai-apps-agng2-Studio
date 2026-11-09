"""Injected H3 Spark lifecycle; no process launcher or engine implementation lives here."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Callable, Optional, Tuple

from .contracts import MembraneHold, require_hex64
from .h2_contracts import require_id
from .rase_paths import RasePathDescriptor, SPARK_VERSION
from .resource_admission import HEAVY_PHASES, ResourceAdmissionGate


@dataclass(frozen=True)
class SparkSeal:
    process_id: str
    descriptor_sha256: str
    result_sha256: str

    def __post_init__(self) -> None:
        require_id(self.process_id, "process_id")
        require_hex64(self.descriptor_sha256, "descriptor_sha256")
        require_hex64(self.result_sha256, "result_sha256")


class HeavyPhaseCoordinator:
    """One in-memory lifecycle guard; completion requires observed process absence."""

    def __init__(self) -> None:
        self._active: Optional[str] = None
        self._spark_observed_gone = False
        self._events: list[str] = []

    @property
    def events(self) -> Tuple[str, ...]:
        return tuple(self._events)

    def begin(self, phase: str) -> None:
        if phase not in HEAVY_PHASES:
            raise ValueError("phase is not heavy")
        if self._active is not None:
            raise MembraneHold("RESOURCE_HOLD", "another heavy phase is active")
        if phase == "OLLAMA_GENERATION" and not self._spark_observed_gone:
            raise MembraneHold("RESOURCE_HOLD", "generation waits for observed Spark unload")
        self._active = phase
        self._events.append(f"{phase}:STARTED")

    def seal_spark_result(self) -> None:
        if self._active != "SPARK_CATALYSIS":
            raise MembraneHold("RESOURCE_HOLD", "Spark result cannot seal outside SPARK_CATALYSIS")
        self._events.append("RESULT_RASE_SPARK:SEALED")

    def complete(self, phase: str, *, process_observed_gone: bool) -> None:
        if self._active != phase:
            raise MembraneHold("RESOURCE_HOLD", "heavy phase completion does not match the active phase")
        if not process_observed_gone:
            raise MembraneHold("RESOURCE_HOLD", "phase unload must be observed")
        if phase == "SPARK_CATALYSIS":
            if not self._events or "RESULT_RASE_SPARK:SEALED" not in self._events:
                raise MembraneHold("RESOURCE_HOLD", "Spark must seal its result before stopping")
            self._spark_observed_gone = True
        self._events.append(f"{phase}:OBSERVED_GONE")
        self._active = None


class SparkCatalysisController:
    """Runs injected Spark ports only after exact point-of-use admission checks."""

    def __init__(
        self,
        gate: ResourceAdmissionGate,
        phases: HeavyPhaseCoordinator,
        *,
        expected_host_profile_digest: str,
    ) -> None:
        require_hex64(expected_host_profile_digest, "expected_host_profile_digest")
        self._gate = gate
        self._phases = phases
        self._expected_host_profile_digest = expected_host_profile_digest

    def produce(
        self,
        *,
        admission_sha256: str,
        now: datetime,
        start: Callable[[], str],
        seal: Callable[[str], SparkSeal],
        stop: Callable[[str], None],
        observe_gone: Callable[[str], bool],
        descriptor_fields: dict[str, object],
    ) -> RasePathDescriptor:
        envelope = self._gate.require_current(
            admission_sha256, expected_phase="SPARK_CATALYSIS", now=now
        )
        if envelope.host_profile_digest != self._expected_host_profile_digest:
            raise MembraneHold("RESOURCE_HOLD", "M06 receipt is bound to the wrong host profile")
        self._phases.begin("SPARK_CATALYSIS")
        process_id = start()
        require_id(process_id, "process_id")
        try:
            sealed = seal(process_id)
            if sealed.process_id != process_id:
                raise MembraneHold("UNKNOWN_EFFECT", "Spark seal names a different process")
            self._phases.seal_spark_result()
        finally:
            stop(process_id)
        gone = observe_gone(process_id)
        self._phases.complete("SPARK_CATALYSIS", process_observed_gone=gone)
        supplied = dict(descriptor_fields)
        for protected in (
            "lens",
            "terminal",
            "engine",
            "engine_version",
            "resource_admission_sha256",
            "process_id",
            "descriptor_sha256",
            "result_sha256",
            "spark_stopped",
            "process_observed_gone",
        ):
            if protected in supplied:
                raise ValueError(f"descriptor_fields cannot override {protected}")
        return RasePathDescriptor(
            **supplied,
            lens="RASE_SPARK",
            terminal="RESULT_RASE_SPARK",
            engine="APACHE_SPARK",
            engine_version=SPARK_VERSION,
            resource_admission_sha256=admission_sha256,
            process_id=process_id,
            descriptor_sha256=sealed.descriptor_sha256,
            result_sha256=sealed.result_sha256,
            spark_stopped=True,
            process_observed_gone=True,
        )
