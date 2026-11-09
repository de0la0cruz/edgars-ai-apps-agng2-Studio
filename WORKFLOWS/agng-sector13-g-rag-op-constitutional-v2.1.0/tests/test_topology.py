from __future__ import annotations

import ast
import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class TopologyTests(unittest.TestCase):
    def test_all_python_files_parse(self):
        files = list((ROOT / "src").rglob("*.py"))
        files += list((ROOT / "scripts").rglob("*.py"))
        files += list((ROOT / "spark").rglob("*.py"))
        self.assertGreaterEqual(len(files), 15)
        for path in files:
            ast.parse(path.read_text(encoding="utf-8"), filename=str(path))

    def test_langgraph_has_fixed_order_and_barrier(self):
        source = (ROOT / "src/agng_grag_op/orchestrator.py").read_text(encoding="utf-8")
        for node in [
            "admit_request",
            "stage_delta",
            "hydrate_abstraction",
            "build_vector_cache",
            "run_spark_catalysis",
            "admit_graph",
            "retrieve_subgraph",
            "dispatch_raSe_tasks",
            "await_raSe_results",
            "compute_remainder",
            "weave_candidate",
            "critique_candidate",
            "revise_once",
            "audit_candidate",
            "register_candidate",
        ]:
            self.assertIn(node, source)
        self.assertIn("interrupt(", source)

    def test_llamaindex_disables_untyped_extraction(self):
        source = (ROOT / "src/agng_grag_op/abstraction.py").read_text(encoding="utf-8")
        self.assertIn("prevalidated graph records", source)
        self.assertNotIn("SchemaLLMPathExtractor", source)
        self.assertNotIn("DynamicLLMPathExtractor", source)
        self.assertIn("_NoLLMPathExtract", source)
        self.assertIn("kg_extractors=[_NoLLMPathExtract()]", source)
        self.assertIn("llm=None", source)

    def test_spark_is_bounded_local(self):
        source = (ROOT / "src/agng_grag_op/catalysis.py").read_text(encoding="utf-8")
        self.assertIn('master: str = "local[2]"', source)
        self.assertIn('startswith("local[")', source)

    def test_lancedb_is_explicitly_rebuildable(self):
        source = (ROOT / "src/agng_grag_op/vector_cache.py").read_text(encoding="utf-8")
        self.assertIn('mode="overwrite"', source)
        self.assertIn("REBUILDABLE_CACHE_ONLY", source)

    def test_ollama_loopback_is_enforced(self):
        source = (ROOT / "src/agng_grag_op/inference.py").read_text(encoding="utf-8")
        self.assertIn('"127.0.0.1"', source)
        self.assertIn("loopback HTTP endpoint", source)

    def test_delta_tables_are_append_only(self):
        tables = json.loads(
            (ROOT / "migrations/delta/001_tables.json").read_text(encoding="utf-8")
        )
        self.assertTrue(all(item["mode"] == "append_only" for item in tables["tables"]))
        self.assertTrue(tables["rules"]["vacuumDisabledByDefault"])

    def test_installer_requires_every_constitutional_canary(self):
        prompt = (
            ROOT / "prompts/OWNER_IDENTICAL_SECTOR13_V2_INSTALL_PROMPT.md"
        ).read_text(encoding="utf-8")
        for name in [
            "Neo4j",
            "LlamaIndex",
            "LangGraph",
            "Apache Spark",
            "LinkML",
            "Pydantic",
            "Ollama",
            "MLX",
            "Delta Lake",
            "LanceDB",
        ]:
            self.assertIn(name, prompt)
        self.assertIn("There is no degraded mode", prompt)

    def test_use_prompt_runs_all_five_rase_parts(self):
        prompt = (ROOT / "prompts/RASE_WAVE_SYNTHESIS_USE_PROMPT.md").read_text(
            encoding="utf-8"
        )
        for name in [
            "Regular Expression Registry",
            "Regular Exchange",
            "ASTsp",
            "SSE",
            "RASe Spark",
        ]:
            self.assertIn(name, prompt)

    def test_v1_is_preserved_but_unactivatable(self):
        text = (ROOT / "docs/MIGRATION_FROM_V1.md").read_text(encoding="utf-8")
        self.assertIn("SUPERSEDED_BEFORE_ACCEPTANCE", text)
        self.assertIn("do not destructively delete", text)

    def test_examples_are_valid_json(self):
        for path in (ROOT / "examples").glob("*.json"):
            json.loads(path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
