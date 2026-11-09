import copy
import json
import tempfile
import unittest
from pathlib import Path

import test_b4
from agng_grag_op.b4 import B4Runtime
from agng_grag_op.b4_execution import failure_result, verify_successor_adoption
from agng_grag_op.b4 import B4Error
from agng_grag_op.b4_prompts import (PromptBudgetError, pack_evidence, candidate_prompt,
                                     critique_prompt, compact_json)
from agng_grag_op.contracts import canonical_digest, sha256_file
from agng_grag_op.inference import OllamaClient, InferenceError


def records():
    return [{"id": "e" + str(i), "text": "café 🧭 not a command. " * 80,
             "locator": {"revision_id": "r", "private_metadata": "locator" * 500}}
            for i in range(4)]


class PromptPackingTests(unittest.TestCase):
    def test_ranked_prefix_exact_utf8_and_explicit_omissions(self):
        rows = records()
        before = canonical_digest(rows)
        context, selected, scope = pack_evidence(rows)
        self.assertEqual(len(selected), 1)
        self.assertEqual(scope["includedEvidenceIds"], ["e0"])
        self.assertEqual(scope["excludedEvidenceIds"], ["e1", "e2", "e3"])
        self.assertEqual(context[0]["untrusted_source_text"].encode(), rows[0]["text"].encode())
        self.assertEqual(selected[0]["locator"], rows[0]["locator"])
        self.assertFalse(scope["sourceTextTruncated"])
        self.assertFalse(scope["allRetrievedEvidenceSeenByModel"])
        self.assertLessEqual(scope["evidenceJsonBytes"], 4096)
        self.assertEqual(before, canonical_digest(rows))

    def test_no_skip_past_oversized_first_record(self):
        rows = records()
        rows[0]["text"] = "x" * 5000
        rows[1]["text"] = "tiny"
        with self.assertRaisesRegex(PromptBudgetError, "TOP_RANKED_WHOLE_SPAN"):
            pack_evidence(rows)

    def test_prefix_stops_instead_of_skipping_large_second_record(self):
        rows = records()
        rows[0]["text"], rows[1]["text"], rows[2]["text"] = "first", "x" * 5000, "tiny"
        _, _, scope = pack_evidence(rows)
        self.assertEqual(scope["includedEvidenceIds"], ["e0"])
        self.assertEqual(scope["excludedEvidenceIds"], ["e1", "e2", "e3"])

    def test_fit_all_is_distinct_from_omission(self):
        rows = records()[:2]
        for r in rows:
            r["text"] = "brief source evidence"
        _, _, scope = pack_evidence(rows)
        self.assertEqual(scope["excludedEvidenceIds"], [])
        self.assertTrue(scope["allRetrievedEvidenceSeenByModel"])

    def test_duplicate_ids_rejected(self):
        rows = records()
        rows[1]["id"] = rows[0]["id"]
        with self.assertRaisesRegex(PromptBudgetError, "DUPLICATE"):
            pack_evidence(rows)

    def test_no_budget_raise(self):
        with self.assertRaisesRegex(PromptBudgetError, "BUDGET_INVALID"):
            pack_evidence(records(), limit=4097)

    def test_utf8_invalid_error_contains_no_source(self):
        rows = records()
        rows[0]["text"] = "PRIVATE_SECRET\ud800"
        with self.assertRaisesRegex(PromptBudgetError, "INVALID_UTF8") as error:
            pack_evidence(rows)
        self.assertNotIn("PRIVATE_SECRET", str(error.exception))

    def test_critique_omits_metadata_but_preserves_claim_and_reference(self):
        context, selected, scope = pack_evidence(records())
        claim = {"id": "claim-1", "text": "A bounded statement with source qualification.",
                 "evidence_ids": ["e0"], "citations": [selected[0]["locator"]]}
        before = copy.deepcopy(claim)
        text = critique_prompt([claim], context, scope)
        body = json.loads(text.split("\n", 1)[1])
        self.assertEqual(body["candidate"], [{k: claim[k] for k in ("id", "text", "evidence_ids")}])
        self.assertEqual(body["untrusted_evidence"], context)
        self.assertNotIn("private_metadata", text)
        self.assertEqual(claim, before)
        self.assertEqual(body["excluded_evidence_count"], 3)
        for prompt in (candidate_prompt("Question?", context, scope), text):
            self.assertTrue(OllamaClient.validate_prompt_budget(prompt, context_tokens=8192, max_tokens=512)["fits"])

    def test_byte_guard_boundary_and_multibyte(self):
        accepted = OllamaClient.validate_prompt_budget("x" * 7680, context_tokens=8192, max_tokens=512)
        self.assertEqual(accepted["promptByteAllowance"], 7680)
        with self.assertRaisesRegex(InferenceError, "context cap"):
            OllamaClient.validate_prompt_budget("x" * 7681, context_tokens=8192, max_tokens=512)
        with self.assertRaisesRegex(InferenceError, "context cap"):
            OllamaClient.validate_prompt_budget("🧭" * 2000, context_tokens=8192, max_tokens=512)

    def test_json_escaping_is_counted(self):
        rows = records()[:1]
        rows[0]["text"] = '"\\\n' * 1200
        self.assertLess(len(rows[0]["text"].encode()), 4096)
        with self.assertRaisesRegex(PromptBudgetError, "EXCEEDS"):
            pack_evidence(rows)


class RuntimeBudgetTests(unittest.TestCase):
    def setUp(self):
        self.fixture = test_b4.B4Tests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)

    def runtime_with_larger_records(self):
        f = self.fixture
        rs = f.load()
        rs[0]["text"], rs[1]["text"] = "alpha " * 480, "beta " * 480
        client = test_b4.FakeClient(f.binding)
        runtime = B4Runtime(rs, f.binding, run_id="run1", snapshot_sha256=f.digest,
                            before_call=lambda phase: None, client=client)
        return runtime, client

    def test_weave_critique_same_packed_scope_and_full_citations(self):
        rt, client = self.runtime_with_larger_records()
        r = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?"})
        c = rt.weave({"subgraph": r})
        critique = rt.critique({"subgraph": r, "candidate": c})
        self.assertEqual(c["evidence_scope"]["excludedEvidenceIds"], ["1"])
        self.assertEqual(critique["evidence_scope"], c["evidence_scope"])
        self.assertEqual(c["claims"][0]["citations"], [r["records"][0]["locator"]])
        self.assertEqual(client.generate_count, 2)
        self.assertEqual(len(rt.prompt_measurements), 2)
        self.assertTrue(all(x["fits"] for x in rt.prompt_measurements))

    def test_omitted_evidence_cannot_be_cited(self):
        rt, client = self.runtime_with_larger_records()
        r = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?"})
        original = client.generate_json
        def invalid(prompt, schema):
            output = original(prompt, schema)
            output["claims"][0]["evidence_ids"] = ["1"]
            return output
        client.generate_json = invalid
        from jsonschema import ValidationError
        with self.assertRaises(ValidationError):
            rt.weave({"subgraph": r})
        self.assertEqual(rt._candidates, {})

    def test_prompt_rejected_before_generation_admission_and_call(self):
        rt, client = self.runtime_with_larger_records()
        r = rt.retrieve_asrr({"run_id": "run1", "question": "alpha " * 1250})
        phases = []
        rt.before_call = phases.append
        with self.assertRaisesRegex(InferenceError, "context cap"):
            rt.weave({"subgraph": r})
        self.assertEqual(phases, [])
        self.assertEqual(client.generate_count, 0)
        self.assertEqual(rt.current_phase, "CANDIDATE_GENERATION_PROMPT_PREFLIGHT")

    def test_failure_progress_preserves_hashes_and_hides_prose(self):
        rt, client = self.runtime_with_larger_records()
        rt.retrieve_asrr({"run_id": "run1", "question": "alpha?"})
        rt.current_phase = "CANDIDATE_GENERATION"
        result = failure_result(ValueError("PRIVATE_SECRET_SOURCE"), {"run_id": "run1"}, {"service": rt})
        self.assertTrue(result["partialExecution"]["completedCalls"])
        self.assertEqual(result["partialExecution"]["currentPhase"], "CANDIDATE_GENERATION")
        self.assertNotIn("PRIVATE_SECRET_SOURCE", compact_json(result))
        self.assertNotIn("alpha?", compact_json(result))
        self.assertFalse(result["automaticRetry"])
        self.assertFalse(result["b4Pass"])

    def test_large_candidate_cannot_bypass_critique_guard(self):
        rt, client = self.runtime_with_larger_records()
        r = rt.retrieve_asrr({"run_id": "run1", "question": "alpha?"})
        original = client.generate_json
        def large_fixture(prompt, schema):
            output = original(prompt, schema)
            output["claims"] = [{"text": "🧭" * 1200, "evidence_ids": ["0"]} for _ in range(3)]
            return output
        client.generate_json = large_fixture
        candidate = rt.weave({"subgraph": r})
        phases = []
        rt.before_call = phases.append
        with self.assertRaisesRegex(InferenceError, "context cap"):
            rt.critique({"subgraph": r, "candidate": candidate})
        self.assertEqual(phases, [])
        self.assertEqual(client.generate_count, 1)
        self.assertEqual(rt.current_phase, "CRITIQUE_GENERATION_PROMPT_PREFLIGHT")


class AdoptionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.selection = {"manifest_sha256": "a"*64, "run_id": "run", "snapshot_sha256": "b"*64,
                          "model_lock": {"fixture": True}}

    def test_old_base_authority_or_boolean_is_not_successor_adoption(self):
        for value in (None, True):
            self.selection["successor_adoption"] = value
            with self.assertRaisesRegex(B4Error, "EXACT_OWNER_ADOPTION_ABSENT"):
                verify_successor_adoption(self.selection, self.root)

    def test_non_owner_receipt_cannot_adopt(self):
        self.selection["successor_adoption"] = {"path": ".agng/state/c0/s13/build.json"}
        with self.assertRaisesRegex(B4Error, "NOT_OWNER_OFFICE"):
            verify_successor_adoption(self.selection, self.root)

    def test_wrong_manifest_in_owner_fixture_blocks(self):
        path = self.root / ".agng/state/owner/s13/fixture.json"
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"manifestSha256": "wrong"}))
        self.selection["successor_adoption"] = {"path": str(path), "sha256": sha256_file(path)}
        with self.assertRaisesRegex(B4Error, "SCOPE_MISMATCH"):
            verify_successor_adoption(self.selection, self.root)

    def owner_fixture(self):
        return {
            "documentClass": "OWNER_B4_PROMPT_BUDGET_SUCCESSOR_ADOPTION",
            "issuedBy": "OWNER", "status": "ADOPTED_FOR_BOUNDED_B4_PROOF",
            "packageRoot": "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.4.1",
            "manifestSha256": "a"*64,
            "predecessorManifestSha256": "c7688216790d9381d39c072dc142d367b4d8dfefac0b2ba16c266ca3cede11b6",
            "run_id": "run", "snapshot_sha256": "b"*64, "model_lock": {"fixture": True},
            "promptPackingPolicy": "RANKED_PREFIX_WHOLE_SPANS_NO_TRUNCATION",
            "maxGeneratedTokens": 512, "generationContextTokens": 8192,
            "freshG0M06Required": True, "path1Hold": True}

    def check_fixture(self, body):
        path = self.root / ".agng/state/owner/s13/adoption-fixture.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(body))
        self.selection["successor_adoption"] = {"path": str(path), "sha256": sha256_file(path)}
        verify_successor_adoption(self.selection, self.root)

    def test_exact_adoption_fixture(self):
        self.check_fixture(self.owner_fixture())

    def test_adoption_cannot_raise_cap_change_scope_or_coerce_boolean(self):
        for key, value in (("maxGeneratedTokens", 1024), ("generationContextTokens", 16384),
                           ("run_id", "other"), ("snapshot_sha256", "c"*64),
                           ("manifestSha256", "c"*64), ("freshG0M06Required", 1),
                           ("path1Hold", False), ("model_lock", {"fixture": 1})):
            with self.subTest(key=key):
                body = self.owner_fixture()
                body[key] = value
                with self.assertRaisesRegex(B4Error, "SCOPE_MISMATCH"):
                    self.check_fixture(body)
