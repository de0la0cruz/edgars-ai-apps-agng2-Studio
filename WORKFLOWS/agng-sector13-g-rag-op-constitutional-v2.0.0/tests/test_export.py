from __future__ import annotations

import json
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
                write_exported_snapshot(dest, snapshot, require_five_class=True)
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
            written = write_exported_snapshot(dest, snapshot, require_five_class=True)
            self.assertTrue(written["dest_written"])
            self.assertTrue(written["measure"]["five_on_nodes"])
            self.assertEqual(len(written["file_sha256"]), 64)
            payload = json.loads(dest.read_text(encoding="utf-8"))
            self.assertEqual(len(payload["nodes"]), 5)
            with self.assertRaises(ExportError):
                write_exported_snapshot(dest, snapshot, require_five_class=True)


if __name__ == "__main__":
    unittest.main()
