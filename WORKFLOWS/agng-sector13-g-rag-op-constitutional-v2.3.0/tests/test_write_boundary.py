from __future__ import annotations

import hashlib
import inspect
import json
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agng_grag_op.receipts import (  # noqa: E402
    ReceiptConflict,
    write_atomic_bytes_create_once,
)
from agng_grag_op.write_boundary import (  # noqa: E402
    CustodyRejected,
    DestinationConflict,
    StoreWriteBoundary,
    WriteBoundaryError,
    WriteIntent,
    assert_store_write_authorization,
)
from agng_grag_op.export import write_exported_snapshot  # noqa: E402
from agng_grag_op.graph_store import Neo4jTruthEngine  # noqa: E402
from agng_grag_op.ledger import DeltaLedger  # noqa: E402
from agng_grag_op.vector_cache import LanceVectorCache  # noqa: E402


RUN_ID = "s13-playable-c0-20260913T181547Z"
PLAYABLE = "5" * 64
SNAPSHOT = "6" * 64


class BoundaryFixture:
    def __init__(self, root: Path, **lease_overrides):
        self.root = root
        self.lease_path = (root / "lease.json").resolve()
        self.custody_path = (root / "custody.json").resolve()
        self.owner_path = (root / "owner.json").resolve()
        self.consumption_root = (root / "consumption").resolve()
        self.current = True
        self.probe_calls = 0
        self.lease = {
            "writer": "MINI/G0",
            "issuedBy": "MINI/G0",
            "run_id": RUN_ID,
            "boundToThisRun": True,
            "live": True,
            "revoked": False,
            "consumed": False,
            "status": "TEMPORARY_LEASE_BOUND_TO_PLAYABLE_RUN_NOT_CONSUMED",
            "expiresAtUtc": "2027-01-01T00:00:00Z",
            "mayBeConsumedNow": True,
            "allowed_effects": [
                "STAGE_DELTA",
                "BUILD_VECTOR_CACHE",
                "ADMIT_GRAPH",
                "EXPORT_GRAPH",
                "REGISTER_CANDIDATE",
            ],
            "aen_epoch": "epoch-fixture",
            "aen_fence": "fence-fixture",
            "cites": {"playableBindSha256": PLAYABLE},
        }
        self.lease.update(lease_overrides)
        self._write_evidence()

    def _write_evidence(self):
        self.lease_path.write_text(
            json.dumps(self.lease, sort_keys=True) + "\n", encoding="utf-8"
        )
        self.lease_sha = hashlib.sha256(self.lease_path.read_bytes()).hexdigest()
        self.custody = {
            "issuedBy": "MINI/G0",
            "attestorSeat": "G0",
            "status": "BOUND",
            "run_id": RUN_ID,
            "leaseConsumed": False,
            "durableWrite": False,
            "playableBind": {"sha256": PLAYABLE},
            "writerLeaseBound": {
                "path": str(self.lease_path),
                "sha256": self.lease_sha,
            },
        }
        self.custody_path.write_text(
            json.dumps(self.custody, sort_keys=True) + "\n", encoding="utf-8"
        )
        self.custody_sha = hashlib.sha256(self.custody_path.read_bytes()).hexdigest()
        self.owner = {
            "run_id": RUN_ID,
            "playableBindSha": PLAYABLE,
            "effects": {
                "b3StoreWriteBoundary": True,
                "consumeG0CustodyOnRun": True,
            },
        }
        self.owner_path.write_text(
            json.dumps(self.owner, sort_keys=True) + "\n", encoding="utf-8"
        )
        self.owner_sha = hashlib.sha256(self.owner_path.read_bytes()).hexdigest()

    def probe(self):
        self.probe_calls += 1
        return {
            "root": "G0",
            "current_at_audit_time": self.current,
            "proof_sha256": "7" * 64,
            "observed_at_utc": "2026-09-13T20:00:00Z",
        }

    def boundary(self):
        return StoreWriteBoundary(
            run_id=RUN_ID,
            playable_bind_sha256=PLAYABLE,
            lease_path=self.lease_path,
            lease_sha256=self.lease_sha,
            custody_path=self.custody_path,
            custody_sha256=self.custody_sha,
            owner_authorization_path=self.owner_path,
            owner_authorization_sha256=self.owner_sha,
            currentness_probe=self.probe,
            consumption_root=self.consumption_root,
        )


def intents():
    return [
        WriteIntent(
            effect="STAGE_DELTA",
            support_seat="MINI/C1",
            target_id=f"delta:wave_manifests:{RUN_ID}:STAGE_DELTA",
            input_sha256="1" * 64,
            snapshot_sha256=SNAPSHOT,
        ),
        WriteIntent(
            effect="BUILD_VECTOR_CACHE",
            support_seat="MINI/G1",
            target_id=f"lance:snapshot:{SNAPSHOT}",
            input_sha256="2" * 64,
            snapshot_sha256=SNAPSHOT,
        ),
        WriteIntent(
            effect="ADMIT_GRAPH",
            support_seat="MINI/G0",
            target_id="neo4j:snapshot:snapshot-fixture",
            input_sha256=SNAPSHOT,
            snapshot_sha256=SNAPSHOT,
        ),
    ]


def absent_probes(records):
    return {record.target_id: (lambda: None) for record in records}


class StoreWriteBoundaryTests(unittest.TestCase):
    NOW = datetime(2026, 9, 13, 20, 0, tzinfo=timezone.utc)

    def test_three_surfaces_share_one_fence_and_one_consumption(self):
        with tempfile.TemporaryDirectory() as temp:
            fixture = BoundaryFixture(Path(temp))
            records = intents()
            admitted = fixture.boundary().authorize_batch(
                records,
                destination_probes=absent_probes(records),
                now=self.NOW,
            )
            self.assertEqual(len(admitted), 3)
            self.assertEqual({item.aen_fence for item in admitted.values()}, {"fence-fixture"})
            self.assertEqual(
                {item.support_seat for item in admitted.values()},
                {"MINI/C1", "MINI/G1", "MINI/G0"},
            )
            receipts = list(fixture.consumption_root.glob("*.consumption.json"))
            self.assertEqual(len(receipts), 1)
            body = json.loads(receipts[0].read_text(encoding="utf-8"))
            self.assertEqual(body["transition"], "BOUND_NOT_CONSUMED_TO_CONSUMED_ON_WRITE")
            self.assertFalse(body["crossStoreExactlyOnceClaimed"])
            self.assertFalse(body["green"])

    def test_all_durable_store_entrypoints_require_authorization(self):
        for function in [
            DeltaLedger.append,
            LanceVectorCache.rebuild,
            Neo4jTruthEngine.migrate,
            Neo4jTruthEngine.admit_snapshot,
            write_exported_snapshot,
        ]:
            self.assertIn("authorization", inspect.signature(function).parameters)

    def test_every_capability_is_exact_and_module_issued(self):
        with tempfile.TemporaryDirectory() as temp:
            fixture = BoundaryFixture(Path(temp))
            record = intents()[0]
            authorization = fixture.boundary().authorize_batch(
                [record],
                destination_probes=absent_probes([record]),
                now=self.NOW,
            )[record.effect_id]
            assert_store_write_authorization(
                authorization,
                effect=record.effect,
                target_id=record.target_id,
                input_sha256=record.input_sha256,
                snapshot_sha256=record.snapshot_sha256,
            )
            with self.assertRaises(CustodyRejected):
                assert_store_write_authorization(
                    authorization,
                    effect=record.effect,
                    target_id=record.target_id,
                    input_sha256="8" * 64,
                    snapshot_sha256=record.snapshot_sha256,
                )

    def test_expired_revoked_wrong_run_wrong_scope_and_unconsumable_are_zero_write(self):
        cases = {
            "expired": {"expiresAtUtc": "2026-09-13T19:59:59Z"},
            "revoked": {"revoked": True},
            "wrong_run": {"run_id": "other-run"},
            "wrong_scope": {"allowed_effects": ["EXPORT_GRAPH"]},
            "unconsumable": {"mayBeConsumedNow": False},
        }
        for label, overrides in cases.items():
            with self.subTest(label=label), tempfile.TemporaryDirectory() as temp:
                fixture = BoundaryFixture(Path(temp), **overrides)
                records = intents()
                with self.assertRaises(CustodyRejected):
                    fixture.boundary().authorize_batch(
                        records,
                        destination_probes=absent_probes(records),
                        now=self.NOW,
                    )
                self.assertFalse(fixture.consumption_root.exists())

    def test_false_currentness_is_zero_write(self):
        with tempfile.TemporaryDirectory() as temp:
            fixture = BoundaryFixture(Path(temp))
            fixture.current = False
            records = intents()
            with self.assertRaises(CustodyRejected):
                fixture.boundary().authorize_batch(
                    records,
                    destination_probes=absent_probes(records),
                    now=self.NOW,
                )
            self.assertFalse(fixture.consumption_root.exists())

    def test_same_id_different_bytes_is_quarantined_without_consumption(self):
        with tempfile.TemporaryDirectory() as temp:
            fixture = BoundaryFixture(Path(temp))
            record = intents()[0]
            with self.assertRaises(DestinationConflict):
                fixture.boundary().authorize_batch(
                    [record],
                    destination_probes={record.target_id: lambda: "9" * 64},
                    now=self.NOW,
                )
            self.assertEqual(len(list((fixture.consumption_root / "conflicts").glob("*.json"))), 1)
            self.assertEqual(len(list(fixture.consumption_root.glob("*.consumption.json"))), 0)

    def test_identical_destination_is_read_only_noop(self):
        with tempfile.TemporaryDirectory() as temp:
            fixture = BoundaryFixture(Path(temp), mayBeConsumedNow=False)
            record = intents()[0]
            admitted = fixture.boundary().authorize_batch(
                [record],
                destination_probes={record.target_id: lambda: record.input_sha256},
                now=self.NOW,
            )
            self.assertEqual(admitted, {})
            self.assertFalse(fixture.consumption_root.exists())

    def test_snapshot_isolation_rejects_mixed_snapshots_before_consumption(self):
        with tempfile.TemporaryDirectory() as temp:
            fixture = BoundaryFixture(Path(temp))
            records = intents()
            records[1] = WriteIntent(
                effect=records[1].effect,
                support_seat=records[1].support_seat,
                target_id=records[1].target_id,
                input_sha256=records[1].input_sha256,
                snapshot_sha256="a" * 64,
            )
            with self.assertRaises(WriteBoundaryError):
                fixture.boundary().authorize_batch(
                    records,
                    destination_probes=absent_probes(records),
                    now=self.NOW,
                )
            self.assertFalse(fixture.consumption_root.exists())

    def test_g4_support_seat_is_rejected(self):
        with self.assertRaises(WriteBoundaryError):
            WriteIntent(
                effect="ADMIT_GRAPH",
                support_seat="MINI/G4",
                target_id="neo4j:snapshot:x",
                input_sha256="1" * 64,
                snapshot_sha256=SNAPSHOT,
            )

    def test_atomic_finalizer_has_one_creator_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "final.json"
            results = []
            errors = []

            def write_same():
                try:
                    results.append(write_atomic_bytes_create_once(path, b"same\n"))
                except Exception as error:  # pragma: no cover - captured for assertion
                    errors.append(error)

            threads = [threading.Thread(target=write_same) for _ in range(8)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
            self.assertEqual(errors, [])
            self.assertEqual(sum(result["created"] for result in results), 1)
            self.assertEqual(path.read_bytes(), b"same\n")
            with self.assertRaises(ReceiptConflict):
                write_atomic_bytes_create_once(path, b"different\n")
            self.assertEqual(path.read_bytes(), b"same\n")


if __name__ == "__main__":
    unittest.main()
