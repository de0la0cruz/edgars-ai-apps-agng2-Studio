"""Strict H3 bindings for the five independent RASe result paths.

This module validates already-produced descriptors.  It does not search the
corpus, execute the reference prototype, or start an engine.
"""

from __future__ import annotations

from dataclasses import dataclass
from types import MappingProxyType
from typing import Mapping, Optional, Tuple

from .contracts import require_hex64
from .h2_contracts import TERMINALS, require_id


LENS_TERMINALS = MappingProxyType(
    {
        "REGISTRY": "RESULT_REGISTRY",
        "EXCHANGE": "RESULT_EXCHANGE",
        "ASTSP": "RESULT_ASTSP",
        "SSE": "RESULT_SSE",
        "RASE_SPARK": "RESULT_RASE_SPARK",
    }
)
LENS_ENGINES = MappingProxyType(
    {
        "REGISTRY": "EDGAR_REGISTRY",
        "EXCHANGE": "EXCHANGE",
        "ASTSP": "ASTSP",
        "SSE": "SSE",
        "RASE_SPARK": "APACHE_SPARK",
    }
)
TYPED_INSUFFICIENCY_TERMINALS = TERMINALS - {"EXACT_RESULT"}
BARRIER_EXACT = "FIVE_EXACT_TERMINALS"
BARRIER_INSUFFICIENT = "TYPED_INSUFFICIENCY"
SPARK_VERSION = "3.5.7"
SUPPLEMENTAL_ENGINES = frozenset({"DUCKDB", "POLARS", "DELTALAKE"})


@dataclass(frozen=True)
class RasePathDescriptor:
    """One immutable lens result, with a truth-neutral evidence class and rank."""

    run_id: str
    wave_set_id: str
    source_snapshot_sha256: str
    witness_id: str
    revision_id: str
    source_sha256: str
    lens: str
    terminal: str
    evidence_class: str
    rank: int
    engine: str
    descriptor_sha256: str
    result_sha256: Optional[str] = None
    insufficiency: Optional[str] = None
    engine_version: Optional[str] = None
    resource_admission_sha256: Optional[str] = None
    process_id: Optional[str] = None
    spark_stopped: bool = False
    process_observed_gone: bool = False

    def __post_init__(self) -> None:
        for label in ("run_id", "wave_set_id", "witness_id", "revision_id"):
            require_id(getattr(self, label), label)
        for label in (
            "source_snapshot_sha256",
            "source_sha256",
            "descriptor_sha256",
        ):
            require_hex64(getattr(self, label), label)
        if self.lens not in LENS_TERMINALS:
            raise ValueError("lens is not one of the five RASe paths")
        if not isinstance(self.evidence_class, str) or not self.evidence_class:
            raise ValueError("evidence_class is required")
        if isinstance(self.rank, bool) or not isinstance(self.rank, int) or self.rank <= 0:
            raise ValueError("rank must be a positive integer")
        if not isinstance(self.engine, str) or not self.engine:
            raise ValueError("engine is required")

        expected_terminal = LENS_TERMINALS[self.lens]
        if self.terminal == expected_terminal:
            if self.result_sha256 is None or self.insufficiency is not None:
                raise ValueError("an exact lens terminal requires a result digest and forbids insufficiency")
            require_hex64(self.result_sha256, "result_sha256")
        elif self.terminal in TYPED_INSUFFICIENCY_TERMINALS:
            if self.result_sha256 is not None:
                raise ValueError("typed insufficiency cannot carry a result digest")
            if not isinstance(self.insufficiency, str) or not self.insufficiency:
                raise ValueError("typed insufficiency requires an explanation")
        else:
            raise ValueError("terminal is neither the exact lens terminal nor typed insufficiency")

        expected_engine = LENS_ENGINES[self.lens]
        if self.engine != expected_engine:
            raise ValueError("lens engine does not match its constitutional path")
        if self.engine in SUPPLEMENTAL_ENGINES:
            raise ValueError("a supplemental engine cannot stand in for a RASe path")

        if self.lens == "RASE_SPARK" and self.terminal == expected_terminal:
            if self.engine_version != SPARK_VERSION:
                raise ValueError("RESULT_RASE_SPARK requires Apache Spark 3.5.7")
            if self.resource_admission_sha256 is None:
                raise ValueError("RESULT_RASE_SPARK requires its exact M06 admission")
            require_hex64(self.resource_admission_sha256, "resource_admission_sha256")
            if self.process_id is None:
                raise ValueError("RESULT_RASE_SPARK requires an observed process identity")
            require_id(self.process_id, "process_id")
            if not self.spark_stopped or not self.process_observed_gone:
                raise ValueError("RESULT_RASE_SPARK is unavailable until Spark is stopped and observed gone")
        elif self.lens != "RASE_SPARK":
            if any(
                value is not None
                for value in (self.engine_version, self.resource_admission_sha256, self.process_id)
            ) or self.spark_stopped or self.process_observed_gone:
                raise ValueError("Spark lifecycle fields are exclusive to RASE_SPARK")

    @property
    def exact(self) -> bool:
        return self.terminal == LENS_TERMINALS[self.lens]


@dataclass(frozen=True)
class FivePathBarrierResult:
    """A same-run five-path barrier result; descriptors stay lens-distinct."""

    status: str
    run_id: str
    wave_set_id: str
    source_snapshot_sha256: str
    witness_id: str
    revision_id: str
    source_sha256: str
    descriptors: Tuple[RasePathDescriptor, ...]
    exact_terminal_count: int
    typed_insufficiency_count: int

    def __post_init__(self) -> None:
        if self.status not in {BARRIER_EXACT, BARRIER_INSUFFICIENT}:
            raise ValueError("barrier status is invalid")
        if len(self.descriptors) != len(LENS_TERMINALS):
            raise ValueError("barrier result must retain all five descriptors")
        if self.exact_terminal_count + self.typed_insufficiency_count != len(LENS_TERMINALS):
            raise ValueError("barrier counts do not cover all five paths")
        if self.status == BARRIER_EXACT and self.exact_terminal_count != len(LENS_TERMINALS):
            raise ValueError("exact barrier status requires five exact terminals")
        if self.status == BARRIER_INSUFFICIENT and self.typed_insufficiency_count == 0:
            raise ValueError("insufficient barrier status requires typed insufficiency")
        lenses = [item.lens for item in self.descriptors]
        if set(lenses) != set(LENS_TERMINALS) or len(lenses) != len(set(lenses)):
            raise ValueError("barrier result must retain one descriptor per RASe lens")
        identity = (
            self.run_id,
            self.wave_set_id,
            self.source_snapshot_sha256,
            self.witness_id,
            self.revision_id,
            self.source_sha256,
        )
        if any(
            (
                item.run_id,
                item.wave_set_id,
                item.source_snapshot_sha256,
                item.witness_id,
                item.revision_id,
                item.source_sha256,
            )
            != identity
            for item in self.descriptors
        ):
            raise ValueError("barrier result contains a cross-run or cross-edition descriptor")
        measured_exact = sum(item.exact for item in self.descriptors)
        if measured_exact != self.exact_terminal_count:
            raise ValueError("barrier exact count does not match its descriptors")

    @property
    def evidence_classes(self) -> Mapping[str, str]:
        return MappingProxyType({item.lens: item.evidence_class for item in self.descriptors})

    @property
    def ranks(self) -> Mapping[str, int]:
        return MappingProxyType({item.lens: item.rank for item in self.descriptors})


def bind_five_rase_paths(descriptors: Tuple[RasePathDescriptor, ...]) -> FivePathBarrierResult:
    """Bind exactly one descriptor per lens without cross-run or cross-edition merge."""

    if not isinstance(descriptors, tuple):
        raise TypeError("descriptors must be an immutable tuple")
    if len(descriptors) != len(LENS_TERMINALS):
        raise ValueError("exactly five RASe descriptors are required")
    if any(not isinstance(item, RasePathDescriptor) for item in descriptors):
        raise TypeError("every item must be a RasePathDescriptor")
    lenses = [item.lens for item in descriptors]
    if set(lenses) != set(LENS_TERMINALS) or len(lenses) != len(set(lenses)):
        raise ValueError("the barrier requires one descriptor for each RASe lens")

    anchor = descriptors[0]
    identity = (
        anchor.run_id,
        anchor.wave_set_id,
        anchor.source_snapshot_sha256,
        anchor.witness_id,
        anchor.revision_id,
        anchor.source_sha256,
    )
    for item in descriptors[1:]:
        if (
            item.run_id,
            item.wave_set_id,
            item.source_snapshot_sha256,
            item.witness_id,
            item.revision_id,
            item.source_sha256,
        ) != identity:
            raise ValueError("cross-run, cross-wave, cross-snapshot, or cross-edition merge is forbidden")

    ordered = tuple(sorted(descriptors, key=lambda item: tuple(LENS_TERMINALS).index(item.lens)))
    exact_count = sum(item.exact for item in ordered)
    typed_count = len(ordered) - exact_count
    status = BARRIER_EXACT if typed_count == 0 else BARRIER_INSUFFICIENT
    return FivePathBarrierResult(
        status=status,
        run_id=anchor.run_id,
        wave_set_id=anchor.wave_set_id,
        source_snapshot_sha256=anchor.source_snapshot_sha256,
        witness_id=anchor.witness_id,
        revision_id=anchor.revision_id,
        source_sha256=anchor.source_sha256,
        descriptors=ordered,
        exact_terminal_count=exact_count,
        typed_insufficiency_count=typed_count,
    )
