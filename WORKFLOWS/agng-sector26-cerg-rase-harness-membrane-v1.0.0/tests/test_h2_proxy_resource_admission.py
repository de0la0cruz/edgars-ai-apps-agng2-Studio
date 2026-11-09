from __future__ import annotations

import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from agng_grag_op.membrane.contracts import MembraneHold
from agng_grag_op.membrane.h2_contracts import MembraneToolCall, WitnessRevision
from agng_grag_op.membrane.proxy import MembraneToolProxy, ToolSpec
from agng_grag_op.membrane.resource_admission import (
    ResidentProcess,
    ResourceAdmissionEnvelope,
    ResourceAdmissionGate,
    ResourceMeasurements,
)
from agng_grag_op.membrane.scratch import ScratchHandleStore


HEX_A = "a" * 64
HEX_B = "b" * 64
HEX_C = "c" * 64
HEX_D = "d" * 64
HEX_E = "e" * 64
HEX_F = "f" * 64
NOW = datetime(2026, 9, 26, 20, 0, tzinfo=timezone.utc)


def measurements(*, pressure: str = "NORMAL", peak: int = 1024) -> ResourceMeasurements:
    return ResourceMeasurements(
        physical_memory_bytes=25_769_803_776,
        memory_pressure=pressure,
        free_memory_bytes=8_000_000_000,
        active_memory_bytes=8_000_000_000,
        wired_memory_bytes=2_000_000_000,
        compressed_memory_bytes=1_000_000_000,
        swap_used_bytes=0,
        swap_delta_bytes=0,
        free_disk_bytes=100_000_000_000,
        disk_reserve_bytes=6_442_450_944,
        temporary_high_water_bytes=50_000_000,
        phase_peak_bytes=peak,
        resident_processes=(ResidentProcess("c0", 100_000_000),),
    )


def envelope(
    *,
    pressure: str = "NORMAL",
    decision: str = "ADMIT",
    observed_at: str = "2026-09-26T19:55:00Z",
    expires_at: str = "2026-09-26T20:05:00Z",
    locks=(),
) -> ResourceAdmissionEnvelope:
    return ResourceAdmissionEnvelope(
        admission_id="admission-1",
        receipt_sha256=HEX_A,
        host_profile_digest=HEX_B,
        workload_profile_digest=HEX_C,
        model_profile_digest=HEX_D,
        engine_digest=HEX_E,
        backend_digest=HEX_F,
        telemetry_digest="1" * 64,
        phase="OLLAMA_GENERATION",
        observed_at=observed_at,
        expires_at=expires_at,
        measurements=measurements(pressure=pressure),
        exclusive_locks=tuple(locks),
        logical_ready=True,
        resource_ready=True,
        decision=decision,
        reason="measured canary profile current",
    )


def call(*, receipt=HEX_A, tool: str = "extract_arguments") -> MembraneToolCall:
    return MembraneToolCall(
        run_id="run-1",
        wave_set_id="wave-1",
        request_sha256=HEX_B,
        source_snapshot_sha256=HEX_C,
        selected_witnesses=(WitnessRevision("witness-1", "revision-1", HEX_D),),
        tool=tool,
        profile_version="profile-1",
        input_sha256=HEX_E,
        evidence_contract_sha256=HEX_F,
        arguments={"question": "bounded"},
        resource_admission_sha256=receipt,
    )


def proxy(admissions, handlers=None) -> MembraneToolProxy:
    return MembraneToolProxy(
        {
            "extract_arguments": ToolSpec(
                "extract_arguments", "OLLAMA_GENERATION", requires_engine=True, requires_backend=True
            ),
            "read_passage": ToolSpec("read_passage", None, requires_engine=False, requires_backend=False),
        },
        handlers or {},
        ResourceAdmissionGate(admissions),
    )


class H2ProxyResourceAdmissionTests(unittest.TestCase):
    def test_closed_tool_surface_and_nonempty_selection(self) -> None:
        with self.assertRaises(ValueError):
            call(tool="run_command")
        with self.assertRaises(ValueError):
            MembraneToolCall(
                "run-1", "wave-1", HEX_A, HEX_B, (), "read_passage", "profile-1", HEX_C, HEX_D, {}
            )

    def test_missing_backend_fails_closed(self) -> None:
        result = proxy({HEX_A: envelope()}).dispatch(call(), now=NOW)
        self.assertEqual(result.terminal, "BACKEND_UNBOUND")
        self.assertIsNone(result.payload)

    def test_heavy_effect_does_not_start_without_current_receipt(self) -> None:
        invoked = []
        result = proxy({}, {"extract_arguments": lambda item: invoked.append(item) or {"ok": True}}).dispatch(
            call(receipt=None), now=NOW
        )
        self.assertEqual(result.terminal, "RESOURCE_HOLD")
        self.assertEqual(invoked, [])

    def test_stale_and_critical_receipts_do_not_start_handler(self) -> None:
        invoked = []
        handler = {"extract_arguments": lambda item: invoked.append(item) or {"ok": True}}
        stale = envelope(observed_at="2026-09-26T19:00:00Z", expires_at="2026-09-26T19:30:00Z")
        critical = envelope(pressure="CRITICAL")
        self.assertEqual(proxy({HEX_A: stale}, handler).dispatch(call(), now=NOW).terminal, "RESOURCE_HOLD")
        self.assertEqual(proxy({HEX_A: critical}, handler).dispatch(call(), now=NOW).terminal, "RESOURCE_HOLD")
        self.assertEqual(invoked, [])

    def test_unknown_cost_cannot_be_encoded_as_zero(self) -> None:
        with self.assertRaises(ValueError):
            measurements(peak=0)

    def test_missing_engine_backend_or_telemetry_is_rejected_by_contract(self) -> None:
        for field in ("engine_digest", "backend_digest", "telemetry_digest"):
            values = dict(envelope().__dict__)
            values[field] = ""
            with self.assertRaises(ValueError, msg=field):
                ResourceAdmissionEnvelope(**values)

    def test_current_admission_runs_once_and_is_bound_to_result(self) -> None:
        invoked = []

        def handler(item):
            invoked.append(item.request_sha256)
            return {"candidate": True}

        result = proxy({HEX_A: envelope()}, {"extract_arguments": handler}).dispatch(call(), now=NOW)
        self.assertEqual(result.terminal, "EXACT_RESULT")
        self.assertEqual(invoked, [HEX_B])
        self.assertEqual(result.resource_admission_sha256, HEX_A)
        self.assertRegex(result.output_sha256 or "", r"^[0-9a-f]{64}$")

    def test_typed_child_failure_is_not_wrapped_as_success(self) -> None:
        def handler(_item):
            raise MembraneHold("INSUFFICIENT_EVIDENCE", "countercontext absent")

        result = proxy({HEX_A: envelope()}, {"extract_arguments": handler}).dispatch(call(), now=NOW)
        self.assertEqual(result.terminal, "INSUFFICIENT_EVIDENCE")
        self.assertIsNone(result.output_sha256)

    def test_untyped_handler_failure_is_not_obscured(self) -> None:
        def handler(_item):
            raise RuntimeError("adapter defect")

        with self.assertRaisesRegex(RuntimeError, "adapter defect"):
            proxy({HEX_A: envelope()}, {"extract_arguments": handler}).dispatch(call(), now=NOW)

    def test_scratch_handles_are_full_digest_run_bound_and_create_once(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            store = ScratchHandleStore(
                root, run_id="run-1", max_item_bytes=32, max_total_bytes=48, ttl_seconds=60
            )
            first = store.put(b"exact payload", now=NOW)
            second = store.put(b"exact payload", now=NOW)
            other_run = ScratchHandleStore(
                root, run_id="run-2", max_item_bytes=32, max_total_bytes=48, ttl_seconds=60
            ).put(b"exact payload", now=NOW)
            self.assertEqual(first.handle_sha256, second.handle_sha256)
            self.assertNotEqual(first.handle_sha256, other_run.handle_sha256)
            self.assertEqual(len(first.handle_sha256), 64)
            self.assertFalse(first.preview_evidentiary)
            self.assertNotIn(str(root), first.preview_utf8)
            self.assertEqual(len(list(root.glob("*.bin"))), 2)

    def test_scratch_constructor_does_not_write_and_quota_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            missing = Path(temporary) / "missing"
            store = ScratchHandleStore(
                missing, run_id="run-1", max_item_bytes=4, max_total_bytes=4, ttl_seconds=60
            )
            self.assertFalse(missing.exists())
            with self.assertRaises(MembraneHold) as caught:
                store.put(b"12345", now=NOW)
            self.assertEqual(caught.exception.terminal, "RESOURCE_HOLD")
            self.assertFalse(missing.exists())

    def test_strict_schemas_and_no_arbitrary_subprocess_surface(self) -> None:
        package = Path(__file__).resolve().parents[1]
        for name in (
            "MembraneToolCall.schema.v1.json",
            "MembraneToolResult.schema.v1.json",
            "ResourceAdmissionEnvelope.schema.v1.json",
            "ScratchHandle.schema.v1.json",
        ):
            schema = json.loads((package / "schemas" / name).read_text(encoding="utf-8"))
            self.assertIs(schema["additionalProperties"], False)
            self.assertTrue(schema["required"])
        source = "\n".join(path.read_text(encoding="utf-8") for path in (package / "src").rglob("*.py"))
        self.assertNotIn("import sub" + "process", source)
        self.assertNotIn("shell=" + "True", source)
        self.assertNotIn("run_" + "command", source)
        self.assertNotIn("import membrane" + ".py", source)


if __name__ == "__main__":
    unittest.main()
