"""Strict M06 receipt validation for H2; this module performs no measurement."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from types import MappingProxyType
from typing import Mapping, Optional, Tuple

from .contracts import MembraneHold, require_hex64
from .h2_contracts import require_id


PHASES = frozenset(
    {
        "STEADY_GRAPH_QUERY",
        "OLLAMA_EMBED_BATCH",
        "OLLAMA_GENERATION",
        "MLX_DENSE",
        "SPARK_CATALYSIS",
        "MAINTENANCE_COMPACTION",
    }
)
HEAVY_PHASES = frozenset(
    {"OLLAMA_GENERATION", "MLX_DENSE", "SPARK_CATALYSIS", "MAINTENANCE_COMPACTION"}
)
PRESSURE_STATES = frozenset({"NORMAL", "WARNING", "CRITICAL", "UNKNOWN"})
DECISIONS = frozenset({"ADMIT", "QUEUE", "BLOCK", "QUARANTINE"})


def _utc(value: str, label: str) -> datetime:
    if not isinstance(value, str) or not value.endswith("Z"):
        raise ValueError(f"{label} must be an explicit UTC timestamp")
    try:
        parsed = datetime.fromisoformat(value[:-1] + "+00:00")
    except ValueError as error:
        raise ValueError(f"{label} is invalid") from error
    return parsed.astimezone(timezone.utc)


@dataclass(frozen=True)
class ResidentProcess:
    process_id: str
    rss_bytes: int

    def __post_init__(self) -> None:
        require_id(self.process_id, "process_id")
        if isinstance(self.rss_bytes, bool) or not isinstance(self.rss_bytes, int) or self.rss_bytes < 0:
            raise ValueError("rss_bytes must be a non-negative integer")


@dataclass(frozen=True)
class ResourceMeasurements:
    physical_memory_bytes: int
    memory_pressure: str
    free_memory_bytes: int
    active_memory_bytes: int
    wired_memory_bytes: int
    compressed_memory_bytes: int
    swap_used_bytes: int
    swap_delta_bytes: int
    free_disk_bytes: int
    disk_reserve_bytes: int
    temporary_high_water_bytes: int
    phase_peak_bytes: int
    resident_processes: Tuple[ResidentProcess, ...]

    def __post_init__(self) -> None:
        if self.memory_pressure not in PRESSURE_STATES:
            raise ValueError("memory_pressure is invalid")
        positive = ("physical_memory_bytes", "disk_reserve_bytes", "phase_peak_bytes")
        non_negative = (
            "free_memory_bytes",
            "active_memory_bytes",
            "wired_memory_bytes",
            "compressed_memory_bytes",
            "swap_used_bytes",
            "free_disk_bytes",
            "temporary_high_water_bytes",
        )
        for label in positive:
            value = getattr(self, label)
            if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
                raise ValueError(f"{label} must be a positive measured integer")
        for label in non_negative:
            value = getattr(self, label)
            if isinstance(value, bool) or not isinstance(value, int) or value < 0:
                raise ValueError(f"{label} must be a non-negative measured integer")
        if isinstance(self.swap_delta_bytes, bool) or not isinstance(self.swap_delta_bytes, int):
            raise ValueError("swap_delta_bytes must be a measured integer")
        if not self.resident_processes:
            raise ValueError("resident_processes must enumerate the measured resident set")
        identifiers = [item.process_id for item in self.resident_processes]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("resident_processes must be unique")


@dataclass(frozen=True)
class ResourceAdmissionEnvelope:
    """Exact receipt plus H2 point-of-use bindings absent from the legacy v1 schema."""

    admission_id: str
    receipt_sha256: str
    host_profile_digest: str
    workload_profile_digest: str
    model_profile_digest: str
    engine_digest: str
    backend_digest: str
    telemetry_digest: str
    phase: str
    observed_at: str
    expires_at: str
    measurements: ResourceMeasurements
    exclusive_locks: Tuple[str, ...]
    logical_ready: bool
    resource_ready: bool
    decision: str
    reason: str

    def __post_init__(self) -> None:
        require_id(self.admission_id, "admission_id")
        for label in (
            "receipt_sha256",
            "host_profile_digest",
            "workload_profile_digest",
            "model_profile_digest",
            "engine_digest",
            "backend_digest",
            "telemetry_digest",
        ):
            require_hex64(getattr(self, label), label)
        if self.phase not in PHASES:
            raise ValueError("phase is invalid")
        if self.decision not in DECISIONS:
            raise ValueError("decision is invalid")
        if not isinstance(self.logical_ready, bool) or not isinstance(self.resource_ready, bool):
            raise ValueError("readiness values must be booleans")
        if not isinstance(self.reason, str) or not self.reason:
            raise ValueError("reason is required")
        if len(self.exclusive_locks) != len(set(self.exclusive_locks)):
            raise ValueError("exclusive_locks must be unique")
        if any(lock not in PHASES for lock in self.exclusive_locks):
            raise ValueError("exclusive_locks contains an unknown phase")
        if _utc(self.expires_at, "expires_at") <= _utc(self.observed_at, "observed_at"):
            raise ValueError("expires_at must follow observed_at")


class ResourceAdmissionGate:
    """Read-only point-of-use gate over prevalidated create-once M06 envelopes."""

    def __init__(self, admissions: Mapping[str, ResourceAdmissionEnvelope]) -> None:
        if not isinstance(admissions, Mapping):
            raise TypeError("admissions must be a mapping")
        copied = dict(admissions)
        for digest, envelope in copied.items():
            require_hex64(digest, "admission map key")
            if not isinstance(envelope, ResourceAdmissionEnvelope) or digest != envelope.receipt_sha256:
                raise ValueError("admission map must be keyed by exact receipt digest")
        self._admissions = MappingProxyType(copied)

    def require_current(
        self, receipt_sha256: Optional[str], *, expected_phase: str, now: datetime
    ) -> ResourceAdmissionEnvelope:
        if receipt_sha256 is None:
            raise MembraneHold("RESOURCE_HOLD", "heavy work requires an exact M06 receipt reference")
        require_hex64(receipt_sha256, "receipt_sha256")
        envelope = self._admissions.get(receipt_sha256)
        if envelope is None:
            raise MembraneHold("RESOURCE_HOLD", "M06 receipt is unavailable at point of use")
        if expected_phase != envelope.phase:
            raise MembraneHold("RESOURCE_HOLD", "M06 receipt phase does not match tool phase")
        if now.tzinfo is None:
            raise ValueError("now must be timezone-aware")
        current = now.astimezone(timezone.utc)
        if current < _utc(envelope.observed_at, "observed_at") or current >= _utc(envelope.expires_at, "expires_at"):
            raise MembraneHold("RESOURCE_HOLD", "M06 receipt is stale or not yet current")
        if envelope.decision != "ADMIT" or not envelope.logical_ready or not envelope.resource_ready:
            raise MembraneHold("RESOURCE_HOLD", "M06 receipt does not admit this effect")
        if envelope.measurements.memory_pressure in {"CRITICAL", "UNKNOWN"}:
            raise MembraneHold("RESOURCE_HOLD", "memory pressure is not admissible")
        if envelope.measurements.free_disk_bytes < envelope.measurements.disk_reserve_bytes:
            raise MembraneHold("RESOURCE_HOLD", "disk reserve is not satisfied")
        if expected_phase in HEAVY_PHASES:
            conflicts = HEAVY_PHASES.intersection(envelope.exclusive_locks) - {expected_phase}
            if conflicts:
                raise MembraneHold("RESOURCE_HOLD", "an incompatible heavy-phase lock is resident")
        return envelope
