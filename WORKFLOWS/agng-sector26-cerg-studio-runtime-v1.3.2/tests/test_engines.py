"""Boundary tests plus opt-in real local five-engine integration canary."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
import uuid

PACKAGE = Path(__file__).resolve().parents[1]
REPO = PACKAGE.parents[1]
spec = importlib.util.spec_from_file_location("cerg_studio_engines_under_test", PACKAGE / "src/cerg_studio/engines.py")
engines = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engines)


def fixture(root):
    source_root = root / "source"
    source_root.mkdir()
    raw = ("# • AntiGod_:_NotGod •\n\n"
           "AG:NG is a lexical name in this synthetic installation check. A name does not verify a referent.\n\n"
           "> This quotation qualifies the preceding claim; it does not establish truth.\n\n"
           "PREMISE: [name] --supports--> [truth]\n\n"
           "OBJECTION: [name] --contradicts--> [truth]\n").encode("utf-8")
    source = source_root / "fixture.md"
    source.write_bytes(raw)
    registry = REPO / "knowledge/regex/library/AGNG_COMPREHENSIVE_EDGAR_REGEX_REGISTRY.v2.json"
    selection = {"run_id": "engine-test-" + uuid.uuid4().hex[:16], "snapshot_sha256": hashlib.sha256(raw).hexdigest(),
        "sources": [{"source_path": str(source), "relative_path": "fixture.md", "sha256": engines.sha(raw), "bytes": len(raw)}],
        "spans": [], "registry": {"path": str(registry), "sha256": engines.file_ref(registry)["sha256"],
                                    "id": "AGNG_COMPREHENSIVE_EDGAR_REGEX_REGISTRY", "version": "2.0.0"}}
    cursor = 0
    for number, part in enumerate(raw.split(b"\n\n")):
        if not part:
            continue
        start, end = cursor, cursor + len(part)
        selection["spans"].append({"span_id": "span-" + str(number), "source_path": str(source),
            "source_relative_path": "fixture.md", "source_sha256": engines.sha(raw), "start_byte": start,
            "end_byte": end, "line_start": raw[:start].count(b"\n") + 1,
            "line_end": raw[:end - 1].count(b"\n") + 1, "text": part.decode("utf-8")})
        cursor = end + 2
    config = {"root": str(REPO), "source_root": str(source_root)}
    return selection, config, source


class EngineBoundaries(unittest.TestCase):
    def test_unicode_chunking_preserves_every_byte(self):
        text = "λ🙂量 quoted\n" * 500
        chunks = engines.split_utf8(text, 1024)
        self.assertEqual("".join(chunks), text)
        self.assertTrue(all(0 < len(s.encode("utf-8")) <= 1024 for s in chunks))

    def test_weighted_pool_is_normalized_and_rejects_bad_vectors(self):
        v = engines.pool_vectors([[1.0, 0.0], [0.0, 1.0]], [3, 4], 2)
        self.assertAlmostEqual(v[0], 0.6)
        self.assertAlmostEqual(v[1], 0.8)
        for bad in ([float("nan"), 0], [0, 0], [1], [True, 0]):
            with self.assertRaises(engines.EngineError):
                engines.normalize(bad, 2)

    def test_actual_bytes_and_revision_are_required(self):
        with tempfile.TemporaryDirectory() as d:
            selection, config, source = fixture(Path(d).resolve())
            self.assertEqual(len(engines.validate_selection(selection, config)), 1)
            selection["spans"][0]["text"] += " invented"
            with self.assertRaisesRegex(engines.EngineError, "SPAN_BYTES_CHANGED"):
                engines.validate_selection(selection, config)
            source.write_bytes(source.read_bytes() + b"changed")
            with self.assertRaises(engines.EngineError):
                engines.validate_selection(selection, config)

    def test_symlink_and_path_escape_fail_closed(self):
        with tempfile.TemporaryDirectory() as d:
            selection, config, source = fixture(Path(d).resolve())
            link = source.parent / "link.md"
            link.symlink_to(source)
            selection["sources"][0]["source_path"] = str(link)
            with self.assertRaisesRegex(engines.EngineError, "SYMLINK"):
                engines.validate_selection(selection, config)

    def test_empty_lexical_results_do_not_become_semantic_agreement(self):
        results = {"REGISTRY": {"items": []}, "SSE": {"items": [
            {"span_ids": ["span-1"], "score": 0.25, "rank": 1}]}}
        self.assertEqual(engines.coverage_rows({}, results), [("span-1", "SSE", 1, 0.25)])

    def test_remainder_ranges_preserve_uncovered_bytes(self):
        self.assertEqual(engines.complement_ranges(5, 30, [(2, 9), (8, 12), (19, 21), (25, 40)]),
                         [[12, 19], [21, 25]])
        self.assertEqual(engines.complement_ranges(5, 30, []), [[5, 30]])

    def test_external_embedding_endpoint_is_rejected_before_network(self):
        with self.assertRaisesRegex(engines.EngineError, "LOOPBACK_ENDPOINT_REQUIRED"):
            engines.loopback_json("https://example.com", "/api/embed", {"input": "never sent"})

    def test_real_repository_cpu_producers(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve()
            selection, config, _ = fixture(root)
            stage = root / "lenses"
            stage.mkdir(mode=0o700)
            results = engines.cpu_lenses(stage, selection, config)
            self.assertEqual(set(results), {"REGISTRY", "EXCHANGE", "ASTSP"})
            ids = {s["span_id"] for s in selection["spans"]}
            for result in results.values():
                self.assertEqual(set(result["covered_span_ids"]), ids)
                self.assertFalse(result["canonical"])
                self.assertEqual(result["registry"]["version"], "2.0.0")
            self.assertTrue(any(x["type"] == "heading" for x in results["ASTSP"]["items"]))
            # Only the capsule algorithm receives synthetic SSE evidence here;
            # the optional integration test below measures actual embeddings.
            results["SSE"] = {"evidence_class": "EMBEDDING_SIMILARITY_ONLY", "items": [
                {"span_ids": [s["span_id"]], "score": 0.5, "rank": i + 1}
                for i, s in enumerate(selection["spans"])]}
            capsules = engines.rase_capsules(stage, selection, results)
            self.assertEqual(capsules["evidence_class"], "RASE_SPARK_PROPOSAL")
            self.assertEqual(len(capsules["items"]), len(selection["spans"]))
            payload = json.loads(Path(capsules["capsules"]["path"]).read_text())
            self.assertEqual(len(payload["potential_conflicts"]), 1)
            self.assertFalse(payload["potential_conflicts"][0]["semantic_contradiction_asserted"])
            self.assertTrue(any(r["kind"] == "BYTES_OUTSIDE_LEXICAL_ANCHORS" for r in payload["remainder_nodes"]))
            self.assertTrue(any(r["kind"] == "QUALIFICATION_CUES_REQUIRE_INTERPRETATION" for r in payload["remainder_nodes"]))
            for item in capsules["items"]:
                self.assertEqual(item["candidate_status"], "PROPOSED_NOT_CANONICAL")
                self.assertTrue(item["resonance_node_ids"])
                self.assertTrue(item["remainder_node_ids"])

    @unittest.skipUnless(os.environ.get("CERG_TEST_REAL_ENGINES") == "1", "requires actual loopback services and Java")
    def test_real_five_engines_and_persistent_stores(self):
        parent = REPO / "runtime/studio-install-records"
        root = Path(tempfile.mkdtemp(prefix="cerg-engine-canary-", dir=parent)).resolve()
        selection, config, source = fixture(root)
        run = root / "run"
        run.mkdir(mode=0o700)
        install = json.loads((parent / "python-java-20261029/installation.json").read_text())
        config.update(java_home=install["java_home"],
                      spark_jars=[str(REPO / "runtime/studio-jars" / name) for name in engines.JAR_SHA])
        before = engines.file_ref(source)
        answer = engines.run_lenses(run, selection, "How does the passage qualify the relation between a name and truth?", config)
        self.assertEqual(set(answer["results"]), set(engines.LENSES))
        self.assertEqual(before, engines.file_ref(source))
        self.assertEqual(set(answer["ranked_span_ids"]), {s["span_id"] for s in selection["spans"]})
        self.assertTrue(answer["components"]["llamaindex"]["roundtrip_verified"])
        index_receipt = answer["components"]["llamaindex"]["index_artifact"]
        self.assertEqual(index_receipt, engines.file_ref(index_receipt["path"]))
        index = json.loads(Path(index_receipt["path"]).read_text())
        self.assertEqual(index["index_class"], "PropertyGraphIndex")
        self.assertEqual(set(index["node_ids"]), set(index["retrieved_ids"]))
        self.assertFalse(index["implicit_llm"])
        self.assertTrue(answer["components"]["ollama"]["unloaded_observed"])
        self.assertEqual(answer["components"]["spark"]["neo4j_rows_read"], len(selection["spans"]))
        self.assertTrue(answer["components"]["spark"]["isolated_interpreter"])
        self.assertEqual(answer["components"]["spark"]["worker_exit_code"], 0)
        self.assertEqual(answer["components"]["delta"]["rows"], len(selection["spans"]))
        self.assertFalse(answer["results"]["RASE_SPARK"]["historical_rase_spark_capsule_protocol_executed"])
        self.assertEqual(answer["results"]["RASE_SPARK"]["evidence_class"], "RASE_SPARK_PROPOSAL")
        derivation = json.loads(Path(answer["results"]["RASE_SPARK"]["apache_spark_catalysis"]["path"]).read_text())
        self.assertEqual(derivation["evidence_class"], "APACHE_SPARK_DERIVATION")
        self.assertTrue(all(item["capsule_sha256"] and item["contributions"] for item in derivation["items"]))
        self.assertTrue((run / "lenses/COMPLETE.json").is_file())
        print(json.dumps({"synthetic_engine_canary": str(run / "lenses/COMPLETE.json")}))


if __name__ == "__main__":
    unittest.main()
