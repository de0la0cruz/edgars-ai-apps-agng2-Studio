import copy
import tempfile
import unittest
from pathlib import Path

from agng_grag_op.b4 import B4Error, B4Runtime, load_source_records
from agng_grag_op.contracts import canonical_digest, sha256_bytes
from agng_grag_op.inference import OllamaBinding


class FakeClient:
    """Explicitly test-only; production assembly never accepts this class."""
    def __init__(self, binding):
        self.binding = binding
        self.inputs = []
        self.generate_count = 0

    def embed(self, texts):
        self.inputs.extend(texts)
        return [[1., 0.] if "alpha" in t else [0., 1.] for t in texts]

    def generate_json(self, prompt, schema):
        self.generate_count += 1
        if "claims" in schema["properties"]:
            evidence = schema["properties"]["claims"]["items"]["properties"]["evidence_ids"]["items"]["enum"]
            return {"claims": [{"text": "The source offers a bounded local statement.", "evidence_ids": [evidence[0]]}],
                    "remainder": "Other evidence remains unexamined."}
        return {"findings": [{"claim_id": "claim-1", "assessment": "PARTIAL", "reason": "Further source context is needed."}],
                "limitations": "Not an independent audit."}


class B4Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        raw = "alpha café\nbeta negation\n".encode()
        self.path = self.root / "s.txt"
        self.path.write_bytes(raw)
        nodes = []
        cursor = 0
        for i, span in enumerate(raw.splitlines(keepends=True)):
            loc = {"locator_kind": "SOURCE", "offset_unit": "UTF8_BYTE", "relative_path": "s.txt",
                   "revision_id": "rev1", "start_byte": cursor, "end_byte": cursor + len(span),
                   "start_line": i + 1, "end_line": i + 1,
                   "source_span_digest": sha256_bytes(span), "content_digest": sha256_bytes(span)}
            nodes.append({"id": str(i), "snapshot_id": "snap", "evidence_class": "ASTSP_STRUCTURAL", "locator": loc})
            cursor += len(span)
        self.projection = {"run_id": "run1", "graph_snapshot": {"nodes": nodes, "snapshot_id": "snap"},
                           "input_pins": {"source_revision": {"path": str(self.path), "sha256": sha256_bytes(raw),
                                                               "bytes": len(raw), "revision_id": "rev1"}}}
        self.digest = canonical_digest(self.projection["graph_snapshot"])
        self.binding = OllamaBinding("http://127.0.0.1:11434", "embed", "a"*64, "gen", "b"*64, 2)

    def tearDown(self):
        self.tmp.cleanup()

    def load(self):
        return load_source_records(self.projection, expected_run="run1", expected_snapshot=self.digest, source_root=self.root)

    def runtime(self, before=None):
        self.client = FakeClient(self.binding)
        return B4Runtime(self.load(), self.binding, run_id="run1", snapshot_sha256=self.digest,
                         before_call=before or (lambda phase: None), client=self.client)

    def test_utf8_lossless_source_text_not_ids(self):
        rt = self.runtime()
        rt.embedding_rows()
        self.assertIn("alpha café\n", self.client.inputs)
        self.assertNotIn("0", self.client.inputs)

    def test_wrong_revision_blocks_before_inference(self):
        self.path.write_bytes(b"new revision")
        with self.assertRaisesRegex(B4Error, "REVISION_MISMATCH"):
            self.load()

    def test_wrong_run_blocks(self):
        self.projection["run_id"] = "other"
        with self.assertRaisesRegex(B4Error, "RUN_MISMATCH"):
            self.load()

    def test_wrong_snapshot_blocks(self):
        self.projection["graph_snapshot"]["snapshot_id"] = "other"
        with self.assertRaisesRegex(B4Error, "SNAPSHOT_MISMATCH"):
            self.load()

    def test_bad_span_digest_blocks(self):
        self.projection["graph_snapshot"]["nodes"][0]["locator"]["source_span_digest"] = "0"*64
        self.digest = canonical_digest(self.projection["graph_snapshot"])
        with self.assertRaisesRegex(B4Error, "SPAN_DIGEST"):
            self.load()

    def test_wrong_line_blocks(self):
        self.projection["graph_snapshot"]["nodes"][0]["locator"]["start_line"] = 9
        self.digest = canonical_digest(self.projection["graph_snapshot"])
        with self.assertRaisesRegex(B4Error, "LINE_MISMATCH"):
            self.load()

    def test_query_differential_real_llama_index(self):
        rt = self.runtime()
        a = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?", "max_resonance_neighbors": 1})
        b = rt.retrieve_asrr({"run_id": "run1", "question": "beta?", "max_resonance_neighbors": 1})
        self.assertEqual(a["seed_ids"], ["0"])
        self.assertEqual(b["seed_ids"], ["1"])
        self.assertFalse(a["durableStoreWrite"])

    def test_source_subset_filtered_before_retrieval(self):
        rt = self.runtime()
        a = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?", "evidence_ids": ["1"]})
        self.assertEqual(a["seed_ids"], ["1"])

    def test_unselected_evidence_rejected(self):
        rt = self.runtime()
        with self.assertRaisesRegex(B4Error, "UNSELECTED"):
            rt.retrieve_asrr({"run_id": "run1", "question": "alpha?", "evidence_ids": ["missing"]})
        self.assertEqual(self.client.inputs, [])

    def test_resource_gate_blocks_before_first_call(self):
        def denied(phase):
            raise B4Error("M06_NOT_ADMITTED")
        rt = self.runtime(denied)
        with self.assertRaisesRegex(B4Error, "M06_NOT_ADMITTED"):
            rt.embedding_rows()
        self.assertEqual(self.client.inputs, [])

    def test_weave_and_critique_are_separate_calls(self):
        rt = self.runtime()
        subgraph = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?"})
        candidate = rt.weave({"subgraph": subgraph})
        critique = rt.critique({"subgraph": subgraph, "candidate": candidate})
        self.assertEqual(self.client.generate_count, 2)
        self.assertTrue(candidate["claims"][0]["citations"])
        self.assertFalse(critique["independentA0Audit"])
        self.assertFalse(candidate["fullFiveResultBarrierClosed"])

    def test_durable_json_not_retrieval_capability(self):
        rt = self.runtime()
        other = self.runtime()
        r = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?"})
        with self.assertRaisesRegex(B4Error, "PROCESS_LOCAL"):
            other.weave({"subgraph": r})

    def test_changed_candidate_blocks_critique(self):
        rt = self.runtime()
        r = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?"})
        c = rt.weave({"subgraph": r})
        c["claims"][0]["text"] = "changed"
        with self.assertRaisesRegex(B4Error, "CHANGED"):
            rt.critique({"subgraph": r, "candidate": c})

    def test_changed_context_blocks_critique(self):
        rt = self.runtime()
        r = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?"})
        c = rt.weave({"subgraph": r})
        r["records"][0]["text"] = "injected replacement"
        with self.assertRaisesRegex(B4Error, "CONTEXT_MISMATCH"):
            rt.critique({"subgraph": r, "candidate": c})

    def test_records_cross_run_rejected(self):
        records = self.load()
        records[0]["run_id"] = "cross"
        with self.assertRaisesRegex(B4Error, "SCOPE_MISMATCH"):
            B4Runtime(records, self.binding, run_id="run1", snapshot_sha256=self.digest, before_call=lambda phase: None)


if __name__ == "__main__":
    unittest.main()
