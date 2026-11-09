from __future__ import annotations

import inspect
import json
import unittest
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

from agng_grag_op.membrane.contracts import MembraneHold
from agng_grag_op.membrane.rase_paths import (
    BARRIER_EXACT,
    BARRIER_INSUFFICIENT,
    LENS_ENGINES,
    LENS_TERMINALS,
    RasePathDescriptor,
    bind_five_rase_paths,
)
from agng_grag_op.membrane.resource_admission import (
    ResourceAdmissionEnvelope,
    ResourceAdmissionGate,
    ResourceMeasurements,
    ResidentProcess,
)
from agng_grag_op.membrane.spark_lifecycle import (
    HeavyPhaseCoordinator,
    SparkCatalysisController,
    SparkSeal,
)


H = "a" * 64
S = "b" * 64
D = "c" * 64
R = "d" * 64
ADMISSION = "e" * 64
HOST = "f" * 64


def base_fields() -> dict[str, object]:
    return {
        "run_id": "run-1",
        "wave_set_id": "wave-1",
        "source_snapshot_sha256": H,
        "witness_id": "work-1",
        "revision_id": "revision-1",
        "source_sha256": S,
        "evidence_class": "CORPUS_EXPLICIT",
        "rank": 1,
    }


def descriptor(lens: str, *, terminal: str | None = None) -> RasePathDescriptor:
    exact_terminal = LENS_TERMINALS[lens]
    chosen = terminal or exact_terminal
    fields = base_fields()
    fields.update(
        {
            "lens": lens,
            "terminal": chosen,
            "engine": LENS_ENGINES[lens],
            "descriptor_sha256": D,
            "result_sha256": R if chosen == exact_terminal else None,
            "insufficiency": None if chosen == exact_terminal else "bounded evidence absent",
        }
    )
    if lens == "RASE_SPARK" and chosen == exact_terminal:
        fields.update(
            {
                "engine_version": "3.5.7",
                "resource_admission_sha256": ADMISSION,
                "process_id": "spark-101",
                "spark_stopped": True,
                "process_observed_gone": True,
            }
        )
    return RasePathDescriptor(**fields)


def five() -> tuple[RasePathDescriptor, ...]:
    return tuple(descriptor(lens) for lens in LENS_TERMINALS)


def admission(*, host: str = HOST, expires_at: str = "2026-09-27T13:00:00Z") -> ResourceAdmissionEnvelope:
    measurements = ResourceMeasurements(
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
        admission_id="m06-spark",
        receipt_sha256=ADMISSION,
        host_profile_digest=host,
        workload_profile_digest=H,
        model_profile_digest=S,
        engine_digest=D,
        backend_digest=R,
        telemetry_digest="1" * 64,
        phase="SPARK_CATALYSIS",
        observed_at="2026-09-27T11:00:00Z",
        expires_at=expires_at,
        measurements=measurements,
        exclusive_locks=("SPARK_CATALYSIS",),
        logical_ready=True,
        resource_ready=True,
        decision="ADMIT",
        reason="bounded test admission",
    )


class H3FiveRasePathTests(unittest.TestCase):
    def test_same_run_seals_five_exact_terminals_and_preserves_classes_and_ranks(self) -> None:
        items = tuple(replace(item, evidence_class=f"CLASS_{item.lens}", rank=index + 1) for index, item in enumerate(five()))
        result = bind_five_rase_paths(items)
        self.assertEqual(result.status, BARRIER_EXACT)
        self.assertEqual(result.exact_terminal_count, 5)
        self.assertEqual(result.typed_insufficiency_count, 0)
        self.assertEqual(dict(result.ranks), {lens: index + 1 for index, lens in enumerate(LENS_TERMINALS)})
        self.assertEqual(dict(result.evidence_classes), {lens: f"CLASS_{lens}" for lens in LENS_TERMINALS})

    def test_cross_run_and_cross_edition_merge_reject(self) -> None:
        items = list(five())
        items[1] = replace(items[1], run_id="run-2")
        with self.assertRaisesRegex(ValueError, "cross-run"):
            bind_five_rase_paths(tuple(items))
        items = list(five())
        items[2] = replace(items[2], revision_id="revision-2")
        with self.assertRaisesRegex(ValueError, "cross-run"):
            bind_five_rase_paths(tuple(items))

    def test_missing_or_duplicate_lens_rejects(self) -> None:
        with self.assertRaisesRegex(ValueError, "exactly five"):
            bind_five_rase_paths(five()[:-1])
        items = list(five())
        items[-1] = replace(items[-1], lens="SSE", engine="SSE", engine_version=None, resource_admission_sha256=None, process_id=None, spark_stopped=False, process_observed_gone=False, terminal="RESULT_SSE")
        with self.assertRaisesRegex(ValueError, "one descriptor"):
            bind_five_rase_paths(tuple(items))

    def test_typed_insufficiency_closes_without_fabricated_terminal(self) -> None:
        items = list(five())
        items[2] = descriptor("ASTSP", terminal="INSUFFICIENT_EVIDENCE")
        result = bind_five_rase_paths(tuple(items))
        self.assertEqual(result.status, BARRIER_INSUFFICIENT)
        self.assertEqual(result.exact_terminal_count, 4)
        self.assertEqual(result.typed_insufficiency_count, 1)
        self.assertIsNone(items[2].result_sha256)

    def test_duckdb_or_polars_never_stands_in_for_spark(self) -> None:
        for engine in ("DUCKDB", "POLARS"):
            with self.subTest(engine=engine), self.assertRaisesRegex(ValueError, "engine"):
                replace(descriptor("RASE_SPARK"), engine=engine)

    def test_spark_requires_stop_and_observed_gone(self) -> None:
        for changes in ({"spark_stopped": False}, {"process_observed_gone": False}):
            with self.subTest(changes=changes), self.assertRaisesRegex(ValueError, "observed gone"):
                replace(descriptor("RASE_SPARK"), **changes)

    def test_negative_19_wrong_chip_never_starts_heavy_work(self) -> None:
        phases = HeavyPhaseCoordinator()
        controller = SparkCatalysisController(
            ResourceAdmissionGate({ADMISSION: admission(host="9" * 64)}),
            phases,
            expected_host_profile_digest=HOST,
        )
        called: list[str] = []
        with self.assertRaisesRegex(MembraneHold, "wrong host"):
            controller.produce(
                admission_sha256=ADMISSION,
                now=datetime(2026, 9, 27, 12, tzinfo=timezone.utc),
                start=lambda: called.append("start") or "spark-1",
                seal=lambda process_id: SparkSeal(process_id, D, R),
                stop=lambda process_id: called.append("stop"),
                observe_gone=lambda process_id: True,
                descriptor_fields=base_fields(),
            )
        self.assertEqual(called, [])

    def test_negative_19_stale_profile_never_starts_heavy_work(self) -> None:
        phases = HeavyPhaseCoordinator()
        controller = SparkCatalysisController(
            ResourceAdmissionGate({ADMISSION: admission(expires_at="2026-09-27T11:30:00Z")}),
            phases,
            expected_host_profile_digest=HOST,
        )
        called: list[str] = []
        with self.assertRaisesRegex(MembraneHold, "stale"):
            controller.produce(
                admission_sha256=ADMISSION,
                now=datetime(2026, 9, 27, 12, tzinfo=timezone.utc),
                start=lambda: called.append("start") or "spark-1",
                seal=lambda process_id: SparkSeal(process_id, D, R),
                stop=lambda process_id: called.append("stop"),
                observe_gone=lambda process_id: True,
                descriptor_fields=base_fields(),
            )
        self.assertEqual(called, [])

    def test_negative_19_unload_is_observed_not_inferred(self) -> None:
        phases = HeavyPhaseCoordinator()
        controller = SparkCatalysisController(
            ResourceAdmissionGate({ADMISSION: admission()}), phases, expected_host_profile_digest=HOST
        )
        calls: list[str] = []
        with self.assertRaisesRegex(MembraneHold, "observed"):
            controller.produce(
                admission_sha256=ADMISSION,
                now=datetime(2026, 9, 27, 12, tzinfo=timezone.utc),
                start=lambda: calls.append("start") or "spark-1",
                seal=lambda process_id: SparkSeal(process_id, D, R),
                stop=lambda process_id: calls.append("stop"),
                observe_gone=lambda process_id: False,
                descriptor_fields=base_fields(),
            )
        self.assertEqual(calls, ["start", "stop"])

    def test_negative_20_spark_stops_before_generation_and_is_not_omitted(self) -> None:
        phases = HeavyPhaseCoordinator()
        controller = SparkCatalysisController(
            ResourceAdmissionGate({ADMISSION: admission()}), phases, expected_host_profile_digest=HOST
        )
        external_events: list[str] = []
        spark = controller.produce(
            admission_sha256=ADMISSION,
            now=datetime(2026, 9, 27, 12, tzinfo=timezone.utc),
            start=lambda: external_events.append("spark-start") or "spark-1",
            seal=lambda process_id: SparkSeal(process_id, D, R),
            stop=lambda process_id: external_events.append("spark-stop"),
            observe_gone=lambda process_id: external_events.append("spark-gone") or True,
            descriptor_fields=base_fields(),
        )
        items = list(five())
        items[-1] = spark
        self.assertEqual(bind_five_rase_paths(tuple(items)).status, BARRIER_EXACT)
        phases.begin("OLLAMA_GENERATION")
        self.assertEqual(external_events, ["spark-start", "spark-stop", "spark-gone"])
        self.assertLess(phases.events.index("SPARK_CATALYSIS:OBSERVED_GONE"), phases.events.index("OLLAMA_GENERATION:STARTED"))

    def test_heavy_phase_overlap_and_generation_before_spark_reject(self) -> None:
        phases = HeavyPhaseCoordinator()
        with self.assertRaisesRegex(MembraneHold, "waits"):
            phases.begin("OLLAMA_GENERATION")
        phases.begin("SPARK_CATALYSIS")
        with self.assertRaisesRegex(MembraneHold, "another heavy"):
            phases.begin("MLX_DENSE")

    def test_schemas_are_strict_and_reference_prototype_is_not_imported(self) -> None:
        root = Path(__file__).resolve().parents[1]
        for name in ("RasePathDescriptor.schema.v1.json", "FivePathBarrier.schema.v1.json"):
            schema = json.loads((root / "schemas" / name).read_text(encoding="utf-8"))
            self.assertFalse(schema["additionalProperties"])
        source = inspect.getsource(__import__("agng_grag_op.membrane.rase_paths", fromlist=["*"]))
        lifecycle = inspect.getsource(__import__("agng_grag_op.membrane.spark_lifecycle", fromlist=["*"]))
        forbidden = ("search_" + "regex", "_vector_" + "query", "import membrane" + ".py", "subprocess")
        for token in forbidden:
            self.assertNotIn(token, source + lifecycle)


if __name__ == "__main__":
    unittest.main()
