from __future__ import annotations

import contextlib
import hashlib
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PROJECT_ROOT = ROOT.parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agng_grag_op.custody import CustodyError, G0DeltaCustodyGate  # noqa: E402
from agng_grag_op.ledger import DeltaLedger, LedgerConflict, make_write_intent  # noqa: E402


NOW = datetime(2026, 9, 13, 19, 34, 53, tzinfo=timezone.utc)
RUN_ID = "s13-playable-c0-20260913T181547Z"


def canonical(value: object) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()


class FakeSink:
    def __init__(self) -> None:
        self.write_calls = 0
        self.history: list[dict] = []

    def createDataFrame(self, rows):
        return FakeFrame(self, rows)


class FakeFrame:
    def __init__(self, sink: FakeSink, rows) -> None:
        self.write = FakeWriter(sink, rows)


class FakeWriter:
    def __init__(self, sink: FakeSink, rows) -> None:
        self.sink = sink
        self.rows = rows
        self.metadata = None

    def format(self, value):
        assert value == "delta"
        return self

    def mode(self, value):
        assert value == "append"
        return self

    def option(self, key, value):
        assert key == "userMetadata"
        self.metadata = value
        return self

    def partitionBy(self, *columns):
        return self

    def save(self, path):
        self.sink.write_calls += 1
        self.sink.history.insert(
            0,
            {
                "version": self.sink.write_calls - 1,
                "timestamp": NOW.isoformat(),
                "operation": "WRITE",
                "userMetadata": self.metadata,
            },
        )


class BoundaryTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.temp_path = Path(self.temp.name)
        self.lease_path = self.temp_path / "lease.json"
        self.observation_calls = 0
        self.observation = {
            "ledger_valid": True,
            "ledger_head_seq": 7000,
            "root_id": "G0",
            "current_at_audit_time": True,
            "endpoint_subject": "agentastic://workspace/terminal/G0",
            "epoch_id": "epoch_local_20260813_9cb592af",
            "fence": "1",
            "observed_at_utc": NOW.isoformat().replace("+00:00", "Z"),
        }
        self.sink = FakeSink()

    def write_lease(self, **changes) -> str:
        lease = {
            "writer": "MINI/G0",
            "issuedBy": "MINI/G0",
            "run_id": RUN_ID,
            "boundToThisRun": True,
            "aen_epoch": "epoch_local_20260813_9cb592af",
            "aen_fence": "1",
            "issuedAtUtc": "2026-09-13T19:00:20Z",
            "expiresAtUtc": "2026-09-13T23:00:20Z",
            "mayBeConsumedNow": True,
            "consumed": False,
            "revoked": False,
            "writeScopes": [
                {
                    "surface": "DELTA_LAKE",
                    "operation": "APPEND",
                    "run_id": RUN_ID,
                    "tables": ["wave_manifests"],
                }
            ],
        }
        lease.update(changes)
        payload = canonical(lease)
        self.lease_path.write_bytes(payload)
        return hashlib.sha256(payload).hexdigest()

    def currentness(self) -> dict:
        self.observation_calls += 1
        return dict(self.observation)

    def lock(self, intent):
        @contextlib.contextmanager
        def acquired():
            yield {
                "acquired": True,
                "surface": "DELTA_LAKE",
                "run_id": intent.run_id,
                "effect_id": intent.effect_id,
                "aen_epoch": "epoch_local_20260813_9cb592af",
                "aen_fence": "1",
            }

        return acquired()

    def ledger(self, digest: str) -> DeltaLedger:
        gate = G0DeltaCustodyGate(
            lease_path=self.lease_path,
            expected_lease_sha256=digest,
            currentness_provider=self.currentness,
            clock=lambda: NOW,
        )
        return DeltaLedger(
            self.sink,
            self.temp_path / "delta",
            custody_gate=gate,
            effect_lock=self.lock,
            history_provider=lambda _table: list(self.sink.history),
        )

    def attempt(self, ledger: DeltaLedger, rows=None, effect_id="effect-1"):
        rows = rows or [{"wave_set_id": "wave-1", "manifest_digest": "a" * 64}]
        intent = make_write_intent(
            run_id=RUN_ID,
            table="wave_manifests",
            effect_id=effect_id,
            rows=rows,
            partition_by=["wave_set_id"],
        )
        return ledger.append(
            "wave_manifests",
            rows,
            intent=intent,
            partition_by=["wave_set_id"],
        )

    def test_valid_current_scoped_lease_writes_once_and_replays_without_write(self):
        ledger = self.ledger(self.write_lease())
        first = self.attempt(ledger)
        second = self.attempt(ledger)
        self.assertTrue(first["durable_write_performed"])
        self.assertFalse(first["replayed"])
        self.assertTrue(second["replayed"])
        self.assertFalse(second["durable_write_performed"])
        self.assertEqual(self.sink.write_calls, 1)
        self.assertEqual(self.observation_calls, 1)

    def test_same_effect_id_different_bytes_is_conflict_with_zero_new_write(self):
        ledger = self.ledger(self.write_lease())
        self.attempt(ledger)
        with self.assertRaisesRegex(LedgerConflict, "different bytes|exact rows"):
            self.attempt(ledger, rows=[{"wave_set_id": "wave-2"}])
        self.assertEqual(self.sink.write_calls, 1)

    def test_expired_lease_causes_zero_writes(self):
        ledger = self.ledger(self.write_lease(expiresAtUtc="2026-09-13T19:00:21Z"))
        with self.assertRaisesRegex(CustodyError, "not current"):
            self.attempt(ledger)
        self.assertEqual(self.sink.write_calls, 0)

    def test_wrong_run_scope_causes_zero_writes(self):
        digest = self.write_lease(run_id="another-run")
        ledger = self.ledger(digest)
        with self.assertRaisesRegex(CustodyError, "different run"):
            self.attempt(ledger)
        self.assertEqual(self.sink.write_calls, 0)

    def test_revoked_lease_causes_zero_writes(self):
        ledger = self.ledger(self.write_lease(revoked=True))
        with self.assertRaisesRegex(CustodyError, "revoked"):
            self.attempt(ledger)
        self.assertEqual(self.sink.write_calls, 0)

    def test_stale_g0_causes_zero_writes(self):
        self.observation["current_at_audit_time"] = False
        ledger = self.ledger(self.write_lease())
        with self.assertRaisesRegex(CustodyError, "G0 is not current"):
            self.attempt(ledger)
        self.assertEqual(self.sink.write_calls, 0)

    def test_digest_drift_causes_zero_writes(self):
        digest = self.write_lease()
        self.lease_path.write_bytes(self.lease_path.read_bytes() + b" ")
        ledger = self.ledger(digest)
        with self.assertRaisesRegex(CustodyError, "digest drift"):
            self.attempt(ledger)
        self.assertEqual(self.sink.write_calls, 0)

    def test_current_cited_lease_is_rejected_as_not_write_scoped(self):
        cited = PROJECT_ROOT / ".agng/state/G0/s13b/M_G0_S13B_TEMPORARY_WRITER_LEASE.20260913T190020Z.v1.json"
        gate = G0DeltaCustodyGate(
            lease_path=cited,
            expected_lease_sha256="d3785ddef3d7a3ee838c41bd3b8b50d477fff5a7bcbe41bb829b6fc1485b8359",
            currentness_provider=self.currentness,
            clock=lambda: NOW,
        )
        ledger = DeltaLedger(
            self.sink,
            self.temp_path / "delta",
            custody_gate=gate,
            effect_lock=self.lock,
            history_provider=lambda _table: list(self.sink.history),
        )
        with self.assertRaisesRegex(CustodyError, "may not be consumed|no explicit Delta write scope"):
            self.attempt(ledger)
        self.assertEqual(self.sink.write_calls, 0)


if __name__ == "__main__":
    unittest.main()
