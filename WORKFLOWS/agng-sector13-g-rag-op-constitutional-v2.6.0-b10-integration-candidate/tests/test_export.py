from __future__ import annotations

import json
import hashlib
from datetime import datetime, timezone
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agng_grag_op.cli import build_parser  # noqa: E402
from agng_grag_op.export import (  # noqa: E402
    ExportError,
    assert_lawful_rase_export_dest,
    measure_five_class_nodes,
    write_exported_snapshot,
)
from agng_grag_op.contracts import canonical_digest  # noqa: E402
from agng_grag_op.write_boundary import StoreWriteBoundary, WriteIntent  # noqa: E402


class ExportVerbTests(unittest.TestCase):
    def test_gragctl_exposes_export_rase(self):
        parser = build_parser()
        args = parser.parse_args(
            [
                "--config",
                "/tmp/runtime.toml",
                "export-rase",
                "--snapshot-id",
                "snap-wave_7700da7bf33f43fd",
                "--dest",
                "/tmp/GENERATIONS/RLDLOMLAN/wave_x/run_y/01-rase-export/sector-13b-witness/snap.json",
                "--write-plan",
                "/tmp/b3-write-plan.json",
            ]
        )
        self.assertEqual(args.command, "export-rase")
        self.assertFalse(args.allow_incomplete)

    def test_named_witness_route_is_lawful(self):
        dest = Path(
            "/Users/x/proj/GENERATIONS/RLDLOMLAN/wave_7700da7bf33f43fd/"
            "sector13-shadow-wave_7700da7bf33f43fd-20260909T221300Z/"
            "01-rase-export/sector-13b-witness/snap-wave_7700da7bf33f43fd.json"
        )
        route = assert_lawful_rase_export_dest(dest)
        self.assertEqual(route["wave_set_id"], "wave_7700da7bf33f43fd")
        self.assertEqual(route["route"], "01-rase-export/sector-13b-witness/")

    def test_warehouse_physical_witness_route_is_lawful(self):
        dest = Path(
            "/Users/x/proj/GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/"
            "wave_7700da7bf33f43fd/run-1/01-rase-export/sector-13b-witness/snap.json"
        )
        route = assert_lawful_rase_export_dest(dest)
        self.assertEqual(route["run_id"], "run-1")

    def test_live_root_pad_is_unlawful(self):
        dest = Path(
            "/Users/x/proj/GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/dump.json"
        )
        with self.assertRaises(ExportError):
            assert_lawful_rase_export_dest(dest)

    def test_examples_and_s12a_are_unlawful(self):
        for dest in [
            Path("/Users/x/proj/WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.0.0/examples/graph-snapshot.example.json"),
            Path("/Users/x/proj/GENERATIONS_WAREHOUSE/02_PRESENT/S12A_RASe/wave/run/01-rase-export/sector-13b-witness/x.json"),
            Path("/Users/x/proj/.sector12/generations/sector12a-wave/01-rase-export/sector-13b-witness/x.json"),
        ]:
            with self.assertRaises(ExportError):
                assert_lawful_rase_export_dest(dest)

    def test_measure_requires_five_classes_on_nodes_not_edges(self):
        snapshot = {
            "nodes": [
                {"id": "n1", "evidence_class": "REGISTRY_LEXICAL"},
                {"id": "n2", "evidence_class": "EXCHANGE_OCCURRENCE"},
            ],
            "edges": [{"id": "e1", "evidence_class": "ASTSP_STRUCTURAL"}],
        }
        measure = measure_five_class_nodes(snapshot)
        self.assertFalse(measure["five_on_nodes"])
        self.assertIn("ASTSP_STRUCTURAL", measure["missing"])
        self.assertIn("SSE_RESONANCE_HYPOTHESIS", measure["missing"])
        self.assertIn("RASE_SPARK_PROPOSAL", measure["missing"])

    def test_write_refuses_incomplete_and_does_not_invent(self):
        with tempfile.TemporaryDirectory() as root:
            dest = Path(root) / "GENERATIONS/RLDLOMLAN/wave_x/run_y/01-rase-export/sector-13b-witness/snap.json"
            dest = dest.resolve()
            snapshot = {
                "nodes": [{"id": "n1", "evidence_class": "REGISTRY_LEXICAL"}],
                "edges": [],
            }
            with self.assertRaises(ExportError):
                write_exported_snapshot(
                    dest, snapshot, require_five_class=True, authorization=None
                )
            self.assertFalse(dest.exists())

    def test_write_five_class_create_once(self):
        with tempfile.TemporaryDirectory() as root:
            dest = Path(root) / "GENERATIONS/RLDLOMLAN/wave_x/run_y/01-rase-export/sector-13b-witness/snap.json"
            dest = dest.resolve()
            snapshot = {
                "nodes": [
                    {"id": "a", "evidence_class": "REGISTRY_LEXICAL"},
                    {"id": "b", "evidence_class": "EXCHANGE_OCCURRENCE"},
                    {"id": "c", "evidence_class": "ASTSP_STRUCTURAL"},
                    {"id": "d", "evidence_class": "SSE_RESONANCE_HYPOTHESIS"},
                    {"id": "e", "evidence_class": "RASE_SPARK_PROPOSAL"},
                ],
                "edges": [],
            }
            authorization = self._export_authorization(Path(root), dest, snapshot)
            written = write_exported_snapshot(
                dest,
                snapshot,
                require_five_class=True,
                authorization=authorization,
            )
            self.assertTrue(written["dest_written"])
            self.assertTrue(written["measure"]["five_on_nodes"])
            self.assertEqual(len(written["file_sha256"]), 64)
            payload = json.loads(dest.read_text(encoding="utf-8"))
            self.assertEqual(len(payload["nodes"]), 5)
            replay = write_exported_snapshot(
                dest,
                snapshot,
                require_five_class=True,
                authorization=authorization,
            )
            self.assertFalse(replay["dest_written"])
            self.assertTrue(replay["identical_noop"])

    def _export_authorization(self, root: Path, dest: Path, snapshot: dict):
        run_id = "run_y"
        playable = "a" * 64
        lease_path = (root / "lease.json").resolve()
        custody_path = (root / "custody.json").resolve()
        owner_path = (root / "owner.json").resolve()
        lease = {
            "writer": "MINI/G0",
            "issuedBy": "MINI/G0",
            "run_id": run_id,
            "boundToThisRun": True,
            "live": True,
            "revoked": False,
            "consumed": False,
            "status": "TEMPORARY_LEASE_BOUND_TO_PLAYABLE_RUN_NOT_CONSUMED",
            "expiresAtUtc": "2030-01-01T00:00:00Z",
            "mayBeConsumedNow": True,
            "allowed_effects": ["EXPORT_GRAPH"],
            "aen_epoch": "fixture-epoch",
            "aen_fence": "fixture-fence",
            "cites": {"playableBindSha256": playable},
        }
        lease_path.write_text(json.dumps(lease, sort_keys=True) + "\n", encoding="utf-8")
        lease_sha = hashlib.sha256(lease_path.read_bytes()).hexdigest()
        custody = {
            "issuedBy": "MINI/G0",
            "attestorSeat": "G0",
            "status": "BOUND",
            "run_id": run_id,
            "leaseConsumed": False,
            "durableWrite": False,
            "playableBind": {"sha256": playable},
            "writerLeaseBound": {"path": str(lease_path), "sha256": lease_sha},
        }
        custody_path.write_text(json.dumps(custody, sort_keys=True) + "\n", encoding="utf-8")
        custody_sha = hashlib.sha256(custody_path.read_bytes()).hexdigest()
        owner = {
            "run_id": run_id,
            "playableBindSha": playable,
            "effects": {
                "b3StoreWriteBoundary": True,
                "consumeG0CustodyOnRun": True,
            },
        }
        owner_path.write_text(json.dumps(owner, sort_keys=True) + "\n", encoding="utf-8")
        owner_sha = hashlib.sha256(owner_path.read_bytes()).hexdigest()
        snapshot_sha = canonical_digest(snapshot)
        intent = WriteIntent(
            effect="EXPORT_GRAPH",
            support_seat="MINI/G0",
            target_id=f"export:{dest.resolve()}",
            input_sha256=snapshot_sha,
            snapshot_sha256=snapshot_sha,
        )
        boundary = StoreWriteBoundary(
            run_id=run_id,
            playable_bind_sha256=playable,
            lease_path=lease_path,
            lease_sha256=lease_sha,
            custody_path=custody_path,
            custody_sha256=custody_sha,
            owner_authorization_path=owner_path,
            owner_authorization_sha256=owner_sha,
            currentness_probe=lambda: {
                "root": "G0",
                "current_at_audit_time": True,
                "proof_sha256": "b" * 64,
                "observed_at_utc": datetime.now(timezone.utc).isoformat(),
            },
            consumption_root=(root / "consumption").resolve(),
        )
        return boundary.authorize_batch(
            [intent], destination_probes={intent.target_id: lambda: None}
        )[intent.effect_id]


if __name__ == "__main__":
    unittest.main()
