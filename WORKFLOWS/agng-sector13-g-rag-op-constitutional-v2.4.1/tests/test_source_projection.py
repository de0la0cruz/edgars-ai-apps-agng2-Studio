from __future__ import annotations

import copy
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PROJECT_ROOT = ROOT.parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agng_grag_op.gateway import ConstitutionalGateway, REQUIRED_COMPONENTS  # noqa: E402
from agng_grag_op.source_projection import (  # noqa: E402
    SourceProjectionError,
    load_projection_request,
    project_source_backed,
    write_projection_result_create_once,
)


SOURCE_NAME = "•  AntiGod_ - ⁻⁻NotGod  •, v5.txt"
SOURCE_SHA256 = "e71968e9e97507a81c7a3e9b1eea6f9b7f0759aa997acd23042d7e79b92948cf"
EXPORT_RELATIVE = (
    "GENERATIONS/RLDLOMLAN/s13rase-e848f0b228250754/20260910T161956Z-owner/"
    "01-rase-export/sector-13b-witness/s13-rase-seated-canary.json"
)
EXPORT_SHA256 = "9f467bef005bf7f6955ac23fcca771fe61cf9c1329107697b13e2e6f9d641f5d"


class SourceBackedProjectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.runtime = ROOT / "runtime"
        cls.runtime.mkdir(exist_ok=True)

    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory(dir=self.runtime)
        self.temp_path = Path(self.temp.name)

    def tearDown(self) -> None:
        self.temp.cleanup()

    def request(self, *, output: Path | None = None) -> dict:
        return {
            "schema": "agng.sector13.b2-source-backed-projection-request.v1",
            "run_id": "s13-playable-c0-20260913T181547Z",
            "question": (
                "How does the selected source distinguish NotGod's discipline of "
                "non-replacement from AntiGod's discipline of anti-idolatrous demotion, "
                "and how does the inscription • AntiGod_:_NotGod • encode their relation?"
            ),
            "source_archive_contract": {
                "path": "knowledge/corpus/source-archive.v1.json",
                "sha256": "b9b521dde28a4619c936792572f30c5290d66aa8655c27a9fd88aeab8d65d9a0",
            },
            "source_canon": {
                "path": "docs/operations/canons/SHARED_SOURCE_ARCHIVE.CANON.v1.md",
                "sha256": "3935c0285fd82ce30c9535d65c99820554c776bdf91d2ca9a69c2cc079813050",
            },
            "source": {
                "root": "CERG-R(ASe)LDLOMLAN SOURCE",
                "relative_path": SOURCE_NAME,
                "revision_id": "rev_a88ce6000843d83cc54b1c20d133f95f",
                "sha256": SOURCE_SHA256,
                "bytes": 243718,
            },
            "input_export": {
                "path": EXPORT_RELATIVE,
                "sha256": EXPORT_SHA256,
                "snapshot_id": "snap-e848f0b228250754",
                "wave_set_id": "s13rase-e848f0b228250754",
                "legacy_source_locator_unit": "UNICODE_CODE_POINT",
            },
            "expected_class_counts": {
                "REGISTRY_LEXICAL": 1,
                "EXCHANGE_OCCURRENCE": 1,
                "ASTSP_STRUCTURAL": 19,
                "SSE_RESONANCE_HYPOTHESIS": 4,
                "RASE_SPARK_PROPOSAL": 1,
            },
            "explicit_relations": [
                {
                    "id": "edge-source-explicit-nonreplacement-antidivinization",
                    "source_node_id": "ast_f55bebaf792f28749c6ab66aec9e23cd",
                    "target_node_id": "ast_d0dca544b0ac415304a11601a875a3a1",
                    "support_locators": [
                        {
                            "node_id": "ast_f55bebaf792f28749c6ab66aec9e23cd",
                            "revision_id": "rev_a88ce6000843d83cc54b1c20d133f95f",
                            "relative_path": SOURCE_NAME,
                            "offset_unit": "UNICODE_CODE_POINT",
                            "start_offset": 205288,
                            "end_offset": 205355,
                            "start_line": 3509,
                            "end_line": 3510,
                            "source_span_digest": "f769cf75bddd9b51b5cd20fc5d289c897b3871f01ba0661fedd8046caff54fec",
                        },
                        {
                            "node_id": "ast_d0dca544b0ac415304a11601a875a3a1",
                            "revision_id": "rev_a88ce6000843d83cc54b1c20d133f95f",
                            "relative_path": SOURCE_NAME,
                            "offset_unit": "UNICODE_CODE_POINT",
                            "start_offset": 208982,
                            "end_offset": 209080,
                            "start_line": 3607,
                            "end_line": 3608,
                            "source_span_digest": "30ffa972b6265de608a23e812961e552e57da509cbbd430f8e44c819890fd8bf",
                        },
                    ],
                }
            ],
            "output": {
                "path": str(output or (self.temp_path / "projection.json")),
                "create_once": True,
                "durable_store_write": False,
            },
        }

    def test_known_export_roundtrips_all_source_locators_and_five_classes(self):
        result = project_source_backed(self.request(), project_root=PROJECT_ROOT)
        measure = result["measurements"]
        self.assertEqual(measure["source_locator_count"], 23)
        self.assertEqual(measure["source_locator_roundtrip_count"], 23)
        self.assertEqual(measure["class_counts"]["ASTSP_STRUCTURAL"], 19)
        self.assertTrue(measure["all_five_classes_present_without_fabrication"])
        self.assertEqual(measure["explicit_relation_count"], 1)
        locators = [
            node["locator"]
            for node in result["graph_snapshot"]["nodes"]
            if node["locator"]["locator_kind"] == "SOURCE"
        ]
        self.assertTrue(all(locator["offset_unit"] == "UTF8_BYTE" for locator in locators))
        self.assertTrue(
            all(locator["content_digest"] == locator["source_span_digest"] for locator in locators)
        )
        relation = result["graph_snapshot"]["edges"][0]
        self.assertEqual(relation["evidence_class"], "SOURCE_EXPLICIT")
        self.assertTrue(relation["explicit_in_source"])
        self.assertEqual(len(relation["support_locators"]), 2)

    def test_selected_revision_drift_is_rejected(self):
        request = self.request()
        request["source"]["revision_id"] = "rev_wrong000000000000000000000000000"
        with self.assertRaisesRegex(SourceProjectionError, "selected revision drift"):
            project_source_backed(request, project_root=PROJECT_ROOT)

    def test_missing_five_class_is_rejected_without_output(self):
        predecessor = json.loads((PROJECT_ROOT / EXPORT_RELATIVE).read_text(encoding="utf-8"))
        predecessor["nodes"] = [
            node for node in predecessor["nodes"] if node["evidence_class"] != "RASE_SPARK_PROPOSAL"
        ]
        altered = self.temp_path / "missing-class.json"
        payload = (json.dumps(predecessor, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")
        altered.write_bytes(payload)
        request = self.request()
        request["input_export"]["path"] = str(altered.relative_to(PROJECT_ROOT))
        request["input_export"]["sha256"] = hashlib.sha256(payload).hexdigest()
        output = Path(request["output"]["path"])
        with self.assertRaisesRegex(SourceProjectionError, "no class may be fabricated"):
            project_source_backed(request, project_root=PROJECT_ROOT)
        self.assertFalse(output.exists())

    def test_explicit_support_digest_tamper_is_rejected(self):
        request = self.request()
        request["explicit_relations"][0]["support_locators"][0]["source_span_digest"] = "0" * 64
        with self.assertRaisesRegex(SourceProjectionError, "explicit support digest drift"):
            project_source_backed(request, project_root=PROJECT_ROOT)

    def test_create_once_refuses_overwrite(self):
        request = self.request()
        result = project_source_backed(request, project_root=PROJECT_ROOT)
        output = Path(request["output"]["path"])
        written = write_projection_result_create_once(
            result,
            destination=output,
            request=request,
            project_root=PROJECT_ROOT,
        )
        self.assertEqual(written["sha256"], hashlib.sha256(output.read_bytes()).hexdigest())
        with self.assertRaisesRegex(SourceProjectionError, "already exists"):
            write_projection_result_create_once(
                result,
                destination=output,
                request=request,
                project_root=PROJECT_ROOT,
            )

    def test_gateway_uses_digest_bound_source_projection_not_project_wave(self):
        request_body = self.request()
        request_path = self.temp_path / "request.json"
        payload = (json.dumps(request_body, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode(
            "utf-8"
        )
        request_path.write_bytes(payload)

        class Service:
            def project_wave(self, _request):
                raise AssertionError("legacy positional project_wave must not be called")

            def stage_typed_records(self, nodes, edges):
                return {"status": "STAGED_EFFECT_FREE", "nodes": len(nodes), "edges": len(edges)}

        gateway = ConstitutionalGateway({name: Service() for name in REQUIRED_COMPONENTS})
        snapshot, receipt = gateway.build_and_stage_graph(
            {
                "source_projection_request": {
                    "path": str(request_path),
                    "sha256": hashlib.sha256(payload).hexdigest(),
                    "schema": "agng.sector13.b2-source-backed-projection-request.v1",
                    "version": "1",
                }
            }
        )
        self.assertEqual(len(snapshot["edges"]), 1)
        self.assertEqual(receipt["status"], "STAGED_EFFECT_FREE")

    def test_request_schema_rejects_unbound_extra_fields(self):
        request = self.request()
        request["invented_threshold"] = True
        request_path = self.temp_path / "request-extra.json"
        request_path.write_text(json.dumps(request), encoding="utf-8")
        with self.assertRaisesRegex(SourceProjectionError, "schema invalid"):
            load_projection_request(
                request_path,
                expected_sha256=hashlib.sha256(request_path.read_bytes()).hexdigest(),
                project_root=PROJECT_ROOT,
            )


if __name__ == "__main__":
    unittest.main()
