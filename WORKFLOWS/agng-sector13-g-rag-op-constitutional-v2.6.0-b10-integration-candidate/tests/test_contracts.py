from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agng_grag_op.contracts import (  # noqa: E402
    ContractError,
    assert_no_source_overlap,
    canonical_digest,
    validate_edge,
    validate_node,
)
from agng_grag_op.graph_store import Neo4jTruthEngine  # noqa: E402
from agng_grag_op.state import evidence_barrier  # noqa: E402
from agng_grag_op.models import OrchestrationRequest  # noqa: E402


class ConstitutionalContractTests(unittest.TestCase):
    def setUp(self) -> None:
        self.policy = json.loads(
            (ROOT / "config/policy.v2.0.json").read_text(encoding="utf-8")
        )
        self.stack = json.loads(
            (ROOT / "config/constitutional-stack.v2.0.json").read_text(encoding="utf-8")
        )

    def test_protocol_is_v2_replacement(self):
        self.assertEqual(
            self.policy["protocol"],
            "AGNG-SECTOR13-G-RAG-OP-CONSTITUTIONAL/2.0.0",
        )
        self.assertFalse(self.policy["supersession"]["v1MayBeActivated"])

    def test_all_eight_components_are_required(self):
        required = [item for item in self.stack["components"] if item["required"]]
        self.assertEqual(len(required), 8)

    def test_delta_is_selected_not_iceberg(self):
        delta = next(item for item in self.stack["components"] if item["id"] == "DELTA_LAKE")
        self.assertEqual(delta["rejectedAlternative"], "Apache Iceberg")

    def test_lancedb_is_selected_not_qdrant(self):
        lance = next(item for item in self.stack["components"] if item["id"] == "LANCEDB")
        self.assertEqual(lance["rejectedAlternative"], "Qdrant")

    def test_linkml_and_pydantic_are_jointly_required(self):
        guard = next(
            item for item in self.stack["components"] if item["id"] == "PYDANTIC_LINKML"
        )
        self.assertIn("LinkML", guard["selection"])
        self.assertIn("Pydantic", guard["selection"])

    def test_ollama_and_mlx_are_jointly_required(self):
        engine = next(
            item for item in self.stack["components"] if item["id"] == "OLLAMA_MLX"
        )
        self.assertIn("Ollama", engine["selection"])
        self.assertIn("MLX", engine["selection"])

    def test_truth_engine_does_not_promote_canon(self):
        self.assertEqual(
            self.policy["truthSemantics"]["meaning"],
            "ADMITTED_TYPED_GRAPH_STATE_ONLY",
        )
        self.assertFalse(self.policy["truthSemantics"]["graphAdmissionPromotesCanon"])

    def test_raSe_spark_capsule_is_distinct_from_apache_spark(self):
        self.assertEqual(self.policy["rase"]["tier4Input"], "RASE_SPARK_CAPSULE")
        self.assertEqual(self.policy["rase"]["tier4Runtime"], "APACHE_SPARK_CATALYSIS")

    def test_source_and_registry_are_immutable(self):
        safety = self.policy["sourceSafety"]
        self.assertTrue(safety["sourceImmutable"])
        self.assertTrue(safety["registriesImmutable"])
        self.assertFalse(safety["autoCanonPromotion"])

    def test_g0_is_only_durable_writer(self):
        self.assertEqual(self.policy["writeGateway"]["singleWriter"], "MINI/G0")
        self.assertFalse(self.policy["writeGateway"]["directFrameworkWritesByAgents"])

    def test_public_chain_rejects_private_payloads(self):
        chain = self.policy["publicChain"]
        self.assertFalse(chain["privateCorpusAllowed"])
        self.assertFalse(chain["embeddingsAllowed"])
        self.assertFalse(chain["candidateProseAllowed"])

    def test_compose_is_loopback_and_not_latest(self):
        compose = (ROOT / "compose.yaml").read_text(encoding="utf-8")
        self.assertIn("127.0.0.1:", compose)
        self.assertNotIn(":latest", compose)

    def test_pyproject_binds_compatible_spark_lane(self):
        project = (ROOT / "pyproject.toml").read_text(encoding="utf-8")
        self.assertIn('"pyspark==3.5.7"', project)
        self.assertIn('"delta-spark>=3.3,<3.4"', project)

    def test_linkml_schema_has_all_evidence_classes(self):
        schema = (ROOT / "schemas/rase_graph.yaml").read_text(encoding="utf-8")
        for value in [
            "REGISTRY_LEXICAL",
            "EXCHANGE_OCCURRENCE",
            "ASTSP_STRUCTURAL",
            "SSE_RESONANCE_HYPOTHESIS",
            "RASE_SPARK_PROPOSAL",
            "APACHE_SPARK_DERIVATION",
            "SYNTHETIC_INFERENCE",
        ]:
            self.assertIn(value, schema)

    def test_explicit_relation_requires_source_evidence(self):
        with self.assertRaises(ContractError):
            validate_edge(
                {
                    "edge_kind": "EXPLICIT_RELATION",
                    "evidence_class": "SYNTHETIC_INFERENCE",
                    "explicit_in_source": False,
                }
            )

    def test_explicit_relation_requires_normalized_source_support(self):
        with self.assertRaisesRegex(ContractError, "support locators"):
            validate_edge(
                {
                    "edge_kind": "EXPLICIT_RELATION",
                    "evidence_class": "SOURCE_EXPLICIT",
                    "explicit_in_source": True,
                }
            )

    def test_semantic_edge_requires_model_digest(self):
        with self.assertRaises(ContractError):
            validate_edge(
                {
                    "edge_kind": "SEMANTIC_NEIGHBOR",
                    "evidence_class": "SSE_RESONANCE_HYPOTHESIS",
                    "explicit_in_source": False,
                }
            )

    def test_valid_semantic_edge_is_admitted_as_hypothesis(self):
        validate_edge(
            {
                "edge_kind": "SEMANTIC_NEIGHBOR",
                "evidence_class": "SSE_RESONANCE_HYPOTHESIS",
                "explicit_in_source": False,
                "model_digest": "a" * 64,
            }
        )

    def test_unknown_node_evidence_class_is_rejected(self):
        with self.assertRaises(ContractError):
            validate_node(
                {
                    "kind": "REGISTRY_ENTRY",
                    "evidence_class": "NOT_A_TAXONOMY_CLASS",
                }
            )

    def test_missing_node_evidence_class_is_rejected(self):
        with self.assertRaises(ContractError):
            validate_node({"kind": "REGISTRY_ENTRY"})

    def test_valid_node_evidence_class_is_admitted(self):
        validate_node(
            {
                "kind": "REGISTRY_ENTRY",
                "evidence_class": "REGISTRY_LEXICAL",
            }
        )

    def test_admit_snapshot_validates_node_evidence_class_before_write(self):
        source = Neo4jTruthEngine.admit_snapshot.__code__.co_names
        self.assertIn("validate_node", source)

    def test_protected_path_overlap_fails(self):
        with tempfile.TemporaryDirectory() as root:
            source = Path(root) / "source"
            output = source / "generated"
            source.mkdir()
            with self.assertRaises(ContractError):
                assert_no_source_overlap(output, [source])

    def test_disjoint_output_is_allowed(self):
        with tempfile.TemporaryDirectory() as root:
            source = Path(root) / "source"
            output = Path(root) / "generations"
            source.mkdir()
            assert_no_source_overlap(output, [source])

    def test_canonical_digest_is_order_independent(self):
        self.assertEqual(canonical_digest({"a": 1, "b": 2}), canonical_digest({"b": 2, "a": 1}))

    def test_five_result_barrier(self):
        state = {
            "results": {
                lens: {"lens": lens, "status": "COMPLETED_WITH_RECEIPT"}
                for lens in ["REGISTRY", "EXCHANGE", "ASTSP", "SSE", "RASE_SPARK"]
            }
        }
        # Labels alone cannot close the barrier; assignments and artifact bytes are required.
        self.assertFalse(evidence_barrier(state))
        state["results"].pop("SSE")
        self.assertFalse(evidence_barrier(state))

    def test_green_token_requires_host_activation(self):
        gates = json.loads(
            (ROOT / "machine/component-gates.json").read_text(encoding="utf-8")
        )
        self.assertTrue(gates["failClosed"])
        self.assertGreaterEqual(len(gates["activationRequires"]), 20)
        self.assertEqual(gates["greenToken"], "LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE")

    def test_dynamic_counts_are_not_hardcoded(self):
        normative = "\n".join(
            path.read_text(encoding="utf-8")
            for path in [
                ROOT / "README.md",
                ROOT / "config/policy.v2.0.json",
                ROOT / "docs/ARCHITECTURE.md",
                ROOT / "prompts/OWNER_IDENTICAL_SECTOR13_V2_INSTALL_PROMPT.md",
            ]
        )
        self.assertNotIn("2,603", normative)
        self.assertNotIn("294 items", normative)

    def test_generation_status_is_noncanonical(self):
        self.assertEqual(
            self.policy["generation"]["status"],
            "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
        )

    def test_example_request_passes_strict_pydantic(self):
        payload = json.loads(
            (ROOT / "examples/orchestration-request.example.json").read_text(
                encoding="utf-8"
            )
        )
        request = OrchestrationRequest.model_validate(payload, strict=True)
        self.assertEqual(len(request.components), 8)

    def test_runtime_forbids_air_truth_replica(self):
        self.assertIn("AIR_TRUTH_STORE_REPLICA", self.stack["forbidden"])


if __name__ == "__main__":
    unittest.main()
