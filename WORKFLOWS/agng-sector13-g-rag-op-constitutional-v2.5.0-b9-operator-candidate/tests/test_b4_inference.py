"""B4 inference boundary tests: the real urllib opener, mocked HTTP only."""

from __future__ import annotations

import io
import json
import socket
import sys
import traceback
import unittest
import urllib.error
import urllib.request
import urllib.response
from collections import deque
from dataclasses import replace
from email.message import Message
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agng_grag_op.contracts import canonical_digest, sha256_bytes  # noqa: E402
from agng_grag_op.inference import (  # noqa: E402
    InferenceError,
    OllamaBinding,
    OllamaClient,
)


BINDING = OllamaBinding(
    "http://127.0.0.1:11434", "embed:fixed", "a" * 64,
    "generate:fixed", "b" * 64, 3,
)
SCHEMA = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
        "claims": {
            "type": "array", "minItems": 1,
            "items": {
                "type": "object",
                "properties": {
                    "text": {"type": "string", "minLength": 1},
                    "rank": {"type": "integer", "minimum": 1, "maximum": 3},
                },
                "required": ["text", "rank"], "additionalProperties": False,
            },
        },
    },
    "required": ["claims"], "additionalProperties": False,
}
OUTPUT = {"claims": [{"text": "fixture-only claim", "rank": 1}]}


class B4InferenceTests(unittest.TestCase):
    def setUp(self):
        self.responses = deque()
        self.requests = []
        transport = patch.object(urllib.request.HTTPHandler, "http_open", autospec=True)
        self.http_open = transport.start()
        self.addCleanup(transport.stop)
        self.http_open.side_effect = self._http_open
        # Any accidentally unmocked transport (including schema retrieval) fails.
        for target in ("socket.create_connection", "urllib.request.HTTPSHandler.https_open",
                       "urllib.request.urlopen"):
            guard = patch(target, side_effect=AssertionError("live transport is forbidden"))
            guard.start()
            self.addCleanup(guard.stop)
        self.client = OllamaClient(BINDING)

    def _http_open(self, handler, request):
        self.requests.append(request)
        if not self.responses:
            raise AssertionError("unexpected HTTP request")
        status, body, headers, final_url = self.responses.popleft()
        if isinstance(body, Exception):
            raise body
        payload = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        metadata = Message()
        for name, value in headers.items():
            metadata[name] = value
        response = urllib.response.addinfourl(
            io.BytesIO(payload), metadata, final_url or request.full_url, status,
        )
        response.msg = "fixture response"
        return response

    def queue(self, body, status=200, headers=None, final_url=None):
        self.responses.append((status, body, headers or {}, final_url))

    def tags(self, embedding_digest="a" * 64, generation_digest="b" * 64):
        return {"models": [
            {"name": "embed:fixed", "model": "embed:fixed", "digest": embedding_digest},
            {"name": "generate:fixed", "model": "generate:fixed", "digest": generation_digest},
        ]}

    def generated(self, output=OUTPUT, **overrides):
        return {
            "model": "generate:fixed", "response": json.dumps(output), "done": True,
            "done_reason": "stop", "total_duration": 150000000,
            "load_duration": 10000000, "prompt_eval_duration": 20000000,
            "eval_duration": 120000000, "eval_count": 17, **overrides,
        }

    def embedded(self, vectors=None, **overrides):
        return {"model": "embed:fixed", "embeddings": vectors or [[0.1, 0.2, 0.3]],
                "total_duration": 100000000, **overrides}

    def test_only_exact_loopback_origins_are_allowed(self):
        for url in (
            "http://127.0.0.1", "http://localhost:11434/", "http://[::1]:11434",
        ):
            with self.subTest(url=url):
                OllamaClient(replace(BINDING, base_url=url))
        for url in (
            "https://127.0.0.1:11434", "http://127.0.0.2:11434", "http://127.1",
            "http://2130706433", "http://0x7f000001", "http://0177.0.0.1",
            "http://localhost.example", "http://localhost.", "http://[::ffff:127.0.0.1]",
            "http://[0:0:0:0:0:0:0:1]", "http://[::1%25en0]", "http://0.0.0.0",
            "http://example.com", "http://user:secret@localhost", "http://@localhost",
            "http://127.0.0.1?", "http://127.0.0.1?target=cloud", "http://127.0.0.1#",
            "http://127.0.0.1#fragment", "http://127.0.0.1/api", "http://127.0.0.1//",
            "http://127.0.0.1:0", "http://127.0.0.1:65536", "http://127.0.0.1:",
            "http://127.0.0.1:+80", " http://127.0.0.1", "http://local\nhost",
            "http://127.0.0.1\t", "http://127.0.0.1\\@example.com", None,
        ):
            with self.subTest(url=url), self.assertRaises(InferenceError):
                OllamaClient(replace(BINDING, base_url=url))
        self.assertEqual(self.requests, [])

    def test_localhost_uses_numeric_loopback_and_ignores_proxy_environment(self):
        with patch.dict("os.environ", {
            "http_proxy": "http://proxy.invalid:8080", "HTTP_PROXY": "http://proxy.invalid:8080",
            "ALL_PROXY": "http://proxy.invalid:8080", "no_proxy": "", "NO_PROXY": "",
        }):
            client = OllamaClient(replace(BINDING, base_url="http://localhost:11434/"))
            self.queue(self.tags())
            client.check_models()
        self.assertEqual(self.requests[0].full_url, "http://127.0.0.1:11434/api/tags")
        self.assertEqual(self.requests[0].host, "127.0.0.1:11434")
        self.assertEqual(self.requests[0].selector, "/api/tags")
        self.assertFalse(self.requests[0].has_header("Proxy-authorization"))

    def test_redirects_are_rejected_without_a_followup_on_all_endpoints(self):
        for operation in ("tags", "embed", "generate"):
            for status in (301, 302, 303, 307, 308):
                for location in ("https://cloud.invalid/inference", "http://127.0.0.1:11434/other"):
                    with self.subTest(operation=operation, status=status, location=location):
                        before = len(self.requests)
                        if operation != "tags":
                            self.queue(self.tags())
                        self.queue(b"private redirect body", status, {"Location": location})
                        with self.assertRaisesRegex(InferenceError, "redirects"):
                            if operation == "tags":
                                self.client.check_models()
                            elif operation == "embed":
                                self.client.embed(["fixture"])
                            else:
                                self.client.generate_json("fixture", SCHEMA)
                        self.assertEqual(len(self.requests) - before, 1 if operation == "tags" else 2)
                        self.assertFalse(self.responses)

    def test_inventory_verifies_both_pins_without_inference(self):
        self.queue(self.tags(embedding_digest="sha256:" + "a" * 64))
        self.assertEqual(self.client.check_models(), {
            "embedding": {"model": "embed:fixed", "model_digest": "a" * 64},
            "generation": {"model": "generate:fixed", "model_digest": "b" * 64},
        })
        self.assertEqual(self.requests[0].get_method(), "GET")
        self.assertIsNone(self.requests[0].data)

    def test_missing_ambiguous_or_changed_inventory_blocks_model_request(self):
        inventories = [
            {}, {"models": None}, {"models": [None]}, {"models": []},
            self.tags(embedding_digest="c" * 64), self.tags(embedding_digest="missing"),
            {"models": [self.tags()["models"][0]] * 2},
            {"models": [{"name": "embed:fixed", "model": "other", "digest": "a" * 64}]},
            {"models": [{"name": "embed:fixed", "digest": "a" * 64,
                         "remote_host": "https://cloud.invalid"}]},
        ]
        for inventory in inventories:
            with self.subTest(inventory=inventory):
                before = len(self.requests)
                self.queue(inventory)
                with self.assertRaises(InferenceError):
                    self.client.embed(["fixture"])
                self.assertEqual(len(self.requests) - before, 1)
                self.assertIsNone(self.client.last_embedding_receipt)

    def test_embedding_rechecks_digest_every_time_including_after_check_models(self):
        self.queue(self.tags())
        self.client.check_models()
        self.queue(self.tags())
        self.queue(self.embedded())
        self.client.embed(["fixture"])
        self.queue(self.tags(embedding_digest="c" * 64))
        with self.assertRaisesRegex(InferenceError, "digest mismatch"):
            self.client.embed(["second fixture"])
        self.assertEqual([r.selector for r in self.requests], [
            "/api/tags", "/api/tags", "/api/embed", "/api/tags",
        ])
        self.assertIsNone(self.client.last_embedding_receipt)

    def test_generation_rechecks_its_own_digest_before_each_call(self):
        self.queue(self.tags())
        self.queue(self.generated())
        self.client.generate_json("fixture", SCHEMA)
        self.queue(self.tags(generation_digest="c" * 64))
        with self.assertRaisesRegex(InferenceError, "digest mismatch"):
            self.client.generate_json("second fixture", SCHEMA)
        self.assertEqual([r.selector for r in self.requests], [
            "/api/tags", "/api/generate", "/api/tags",
        ])
        self.assertIsNone(self.client.last_generation_receipt)

    def test_only_relevant_pin_is_required_in_each_inventory(self):
        self.queue({"models": [self.tags()["models"][0]]})
        self.queue(self.embedded())
        self.client.embed(["fixture"])
        self.queue({"models": [self.tags()["models"][1]]})
        self.queue(self.generated())
        self.client.generate_json("fixture", SCHEMA)

    def test_returned_model_must_match_exactly(self):
        for model in (None, "other:fixed", "generate", "embed", "embed:fixed:latest"):
            for operation in ("embed", "generate"):
                with self.subTest(model=model, operation=operation):
                    self.queue(self.tags())
                    self.queue(self.embedded(model=model) if operation == "embed"
                               else self.generated(model=model))
                    with self.assertRaisesRegex(InferenceError, "different .* model"):
                        if operation == "embed":
                            self.client.embed(["fixture"])
                        else:
                            self.client.generate_json("fixture", SCHEMA)

    def test_embedding_batch_shape_finite_numeric_dimensions_and_nonzero_norm(self):
        for vectors in (
            None, {}, [], [[1, 2, 3], [1, 2, 3]], [None], ["123"], [{"a": 1}],
            [[1, 2]], [[1, 2, 3, 4]], [[0, 0, -0.0]], [[True, 1, 2]],
            [["0.1", 1, 2]], [[None, 1, 2]], [[{}, 1, 2]],
            [[float("nan"), 1, 2]], [[float("inf"), 1, 2]], [[-float("inf"), 1, 2]],
            [[10 ** 400, 1, 2]],
        ):
            with self.subTest(vectors=vectors):
                self.queue(self.tags())
                self.queue({"model": "embed:fixed", "embeddings": vectors})
                with self.assertRaises(InferenceError):
                    self.client.embed(["fixture"])
                self.assertIsNone(self.client.last_embedding_receipt)

    def test_embedding_preserves_list_return_and_records_measured_metadata(self):
        vectors = [[1e-300, 0, 0], [0.2, -0.1, 0.3]]
        self.queue(self.tags())
        self.queue(self.embedded(vectors))
        with patch("agng_grag_op.inference.time.perf_counter", side_effect=[10, 11, 13.5, 14]):
            self.assertEqual(self.client.embed(["one", "two"]), vectors)
        receipt = self.client.last_embedding_receipt
        self.assertEqual(receipt["model_digest"], "a" * 64)
        self.assertEqual(receipt["prompt_digest"], canonical_digest(["one", "two"]))
        self.assertEqual(receipt["output_digest"], canonical_digest(vectors))
        self.assertEqual(receipt["duration_seconds"], 2.5)
        self.assertEqual(receipt["total_duration_seconds"], 4)
        self.assertEqual(receipt["runtime_durations_ns"], {"total_duration": 100000000})
        self.assertEqual(receipt["context_tokens"], 2048)
        self.assertEqual(receipt["keep_alive"], 0)
        self.assertEqual(receipt["release_status"], "REQUESTED_NOT_MEASURED")
        body = json.loads(self.requests[-1].data)
        self.assertFalse(body["truncate"])
        self.assertEqual(body["options"], {"num_ctx": 2048})
        self.assertEqual(body["keep_alive"], 0)

    def test_context_defaults_preserve_existing_binding_fixtures(self):
        self.assertEqual(BINDING.embedding_context_tokens, 2048)
        self.assertEqual(BINDING.generation_context_tokens, 8192)

    def test_invalid_context_caps_fail_at_binding_construction_without_http(self):
        for field in ("embedding_context_tokens", "generation_context_tokens"):
            for value in (0, -1, True, False, 2048.0, "8192", None,
                          float("nan"), float("inf")):
                with self.subTest(field=field, value=value):
                    with self.assertRaisesRegex(InferenceError, field):
                        replace(BINDING, **{field: value})
        self.assertEqual(self.requests, [])

    def test_custom_context_caps_and_release_requests_match_both_receipts(self):
        binding = replace(BINDING, embedding_context_tokens=1024, generation_context_tokens=4096)
        client = OllamaClient(binding)
        self.queue(self.tags())
        self.queue(self.embedded())
        client.embed(["fixture"])
        embed_body = json.loads(self.requests[-1].data)
        self.assertEqual(embed_body["options"], {"num_ctx": 1024})
        self.assertEqual(embed_body["keep_alive"], 0)
        self.assertEqual(client.last_embedding_receipt["context_tokens"], 1024)
        self.assertEqual(client.last_embedding_receipt["keep_alive"], 0)
        self.assertEqual(client.last_embedding_receipt["release_status"], "REQUESTED_NOT_MEASURED")

        self.queue(self.tags())
        self.queue(self.generated())
        result = client.generate_json("fixture", SCHEMA)
        generate_body = json.loads(self.requests[-1].data)
        self.assertEqual(generate_body["options"], {"num_ctx": 4096, "num_predict": 512})
        self.assertEqual(generate_body["keep_alive"], 0)
        receipt = result["_inference_receipt"]
        self.assertEqual(receipt["context_tokens"], 4096)
        self.assertEqual(receipt["keep_alive"], 0)
        self.assertEqual(receipt["release_status"], "REQUESTED_NOT_MEASURED")

    def test_generation_prompt_byte_budget_rejects_before_tags_or_model_call(self):
        for maximum in (1, 512, 1024):
            client = OllamaClient(BINDING, max_tokens=maximum)
            available = BINDING.generation_context_tokens - maximum
            for prompt in ("x" * (available + 1), "é" * (available // 2 + 1)):
                with self.subTest(maximum=maximum, bytes=len(prompt.encode("utf-8"))):
                    self.assertGreater(len(prompt.encode("utf-8")) + maximum, 8192)
                    with self.assertRaisesRegex(InferenceError, "context cap"):
                        client.generate_json(prompt, SCHEMA)
                    self.assertIsNone(client.last_generation_receipt)
        self.assertEqual(self.requests, [])

    def test_generation_accepts_exact_utf8_byte_boundary_and_clears_stale_receipt(self):
        client = OllamaClient(replace(BINDING, generation_context_tokens=516))
        self.queue(self.tags())
        self.queue(self.generated())
        client.generate_json("éé", SCHEMA)  # Four bytes plus 512 requested tokens.
        self.assertIsNotNone(client.last_generation_receipt)
        before = len(self.requests)
        with self.assertRaisesRegex(InferenceError, "context cap"):
            client.generate_json("ééx", SCHEMA)
        self.assertEqual(len(self.requests), before)
        self.assertIsNone(client.last_generation_receipt)

    def test_output_token_reservation_alone_can_exceed_context_before_http(self):
        client = OllamaClient(replace(BINDING, generation_context_tokens=511))
        with self.assertRaisesRegex(InferenceError, "context cap"):
            client.generate_json("", SCHEMA)
        self.assertEqual(self.requests, [])

    def test_invalid_binding_limits_and_inputs_fail_before_http(self):
        for updates in (
            {"dimension": 0}, {"dimension": True}, {"dimension": 3.0},
            {"embedding_model_digest": ""}, {"generation_model_digest": "latest"},
            {"generation_model_digest": "b" * 63}, {"embedding_model_digest": None},
            {"generation_model": ""}, {"embedding_model": "model\nsecret"},
        ):
            with self.subTest(updates=updates), self.assertRaises(InferenceError):
                OllamaClient(replace(BINDING, **updates))
        for limit in (0, -1, -2, 1025, True, 1.5, None):
            with self.subTest(limit=limit), self.assertRaises(InferenceError):
                OllamaClient(BINDING, max_tokens=limit)
        for timeout in (0, -1, True, None, "120", float("nan"), float("inf"), 301):
            with self.subTest(timeout=timeout), self.assertRaises(InferenceError):
                OllamaClient(BINDING, timeout)
        for texts in ([], "fixture", [1], [None]):
            with self.subTest(texts=texts), self.assertRaises(InferenceError):
                self.client.embed(texts)
        self.assertEqual(self.requests, [])

    def test_generation_enforces_schema_and_never_repairs_invalid_output(self):
        for output in (
            {}, {"claims": []}, {"claims": [{"text": "x"}]},
            {"claims": [{"text": "", "rank": 1}]},
            {"claims": [{"text": "x", "rank": "1"}]},
            {"claims": [{"text": "x", "rank": True}]},
            {"claims": [{"text": "x", "rank": 4}]},
            {"claims": [{"text": "x", "rank": 1, "extra": 1}]},
            {**OUTPUT, "extra": "value"}, {**OUTPUT, "_inference_receipt": {"forged": True}},
            [], None, "string",
        ):
            with self.subTest(output=output):
                self.queue(self.tags())
                self.queue(self.generated(output))
                with self.assertRaisesRegex(InferenceError, "strict JSON schema"):
                    self.client.generate_json("fixture", SCHEMA)
                self.assertIsNone(self.client.last_generation_receipt)

    def test_generation_rejects_non_json_duplicate_keys_and_nonfinite_numbers(self):
        for raw in (
            "```json\n{}\n```", "{", '{} trailing',
            '{"a":1,"a":2}', '{"a":{"b":1,"b":2}}',
            '{"a":NaN}', '{"a":Infinity}', '{"a":-Infinity}', '{"a":1e400}',
            '{"a":"\\ud800"}',
            42, None,
        ):
            with self.subTest(raw=raw):
                self.queue(self.tags())
                self.queue(self.generated(response=raw))
                with self.assertRaisesRegex(InferenceError, "strict JSON schema"):
                    self.client.generate_json("fixture", {"type": "object"})

    def test_generation_uses_dialect_refs_combinators_and_formats(self):
        schema = {
            "$schema": "http://json-schema.org/draft-07/schema#", "type": "object",
            "definitions": {"id": {"type": "string", "pattern": "^id-[0-9]+$"}},
            "properties": {"id": {"$ref": "#/definitions/id"},
                           "email": {"type": "string", "format": "email"}},
            "required": ["id", "email"], "additionalProperties": False,
            "oneOf": [{"properties": {"id": {"const": "id-1"}}},
                      {"properties": {"id": {"const": "id-2"}}}],
        }
        for output in ({"id": "id-1", "email": "a@example.invalid"},
                       {"id": "id-3", "email": "a@example.invalid"},
                       {"id": "id-1", "email": "invalid"}):
            self.queue(self.tags())
            self.queue(self.generated(output))
            if output["id"] == "id-1" and "@" in output["email"]:
                self.assertEqual(self.client.generate_json("fixture", schema)["id"], "id-1")
            else:
                with self.assertRaises(InferenceError):
                    self.client.generate_json("fixture", schema)

    def test_remote_schema_refs_never_fetch_network_or_files(self):
        for reference in ("https://schema.invalid/private", "http://127.0.0.1:9999/schema",
                          "file:///private/tmp/unread-schema.json"):
            with self.subTest(reference=reference):
                before = len(self.requests)
                self.queue(self.tags())
                self.queue(self.generated())
                with self.assertRaisesRegex(InferenceError, "strict JSON schema"):
                    self.client.generate_json("fixture", {"$ref": reference})
                self.assertEqual(len(self.requests) - before, 2)

    def test_invalid_schemas_and_prompt_types_fail_before_inference(self):
        for schema in (None, True, {"type": "made-up"}, {"required": "x"},
                       {"type": "number", "minimum": float("nan")},
                       {"$schema": "https://schema.invalid/unsupported"}):
            with self.subTest(schema=schema), self.assertRaises(InferenceError):
                self.client.generate_json("fixture", schema)
        with self.assertRaises(InferenceError):
            self.client.generate_json(None, SCHEMA)
        self.assertEqual(self.requests, [])

    def test_invalid_unicode_input_is_rejected_without_http_or_body_disclosure(self):
        secret = "PRIVATE-SOURCE-MARKER\ud800"
        for operation in ("embed", "generate"):
            with self.subTest(operation=operation):
                try:
                    if operation == "embed":
                        self.client.embed([secret])
                    else:
                        self.client.generate_json(secret, SCHEMA)
                except InferenceError as exc:
                    self.assertNotIn("PRIVATE-SOURCE-MARKER", "".join(traceback.format_exception(exc)))
                else:
                    self.fail("invalid UTF-8 was accepted")
        self.assertEqual(self.requests, [])

    def test_generation_receipt_hashes_validated_output_and_measured_durations(self):
        prompt = "private prompt fixture"
        self.queue(self.tags())
        response = self.generated()
        self.queue(response)
        with patch("agng_grag_op.inference.time.perf_counter", side_effect=[10, 11, 13, 14]):
            result = self.client.generate_json(prompt, SCHEMA)
        receipt = result.pop("_inference_receipt")
        self.assertEqual(result, OUTPUT)
        self.assertEqual(receipt["model"], "generate:fixed")
        self.assertEqual(receipt["model_digest"], "b" * 64)
        self.assertEqual(receipt["prompt_digest"], canonical_digest(prompt))
        self.assertEqual(receipt["output_digest"], canonical_digest(OUTPUT))
        self.assertEqual(receipt["response_digest"], sha256_bytes(response["response"].encode("utf-8")))
        self.assertEqual(receipt["duration_seconds"], 2)
        self.assertEqual(receipt["total_duration_seconds"], 4)
        self.assertEqual(receipt["runtime_durations_ns"]["eval_duration"], 120000000)
        self.assertEqual(receipt["max_tokens"], 512)
        self.assertEqual(receipt["context_tokens"], 8192)
        self.assertEqual(receipt["keep_alive"], 0)
        self.assertEqual(receipt["release_status"], "REQUESTED_NOT_MEASURED")
        self.assertNotIn(prompt, json.dumps(receipt))
        self.assertNotIn(OUTPUT["claims"][0]["text"], json.dumps(receipt))

    def test_token_limit_configuration_and_compatible_positional_timeout(self):
        for maximum in (1, 512, 1024):
            client = OllamaClient(BINDING, 7, max_tokens=maximum)
            self.queue(self.tags())
            self.queue(self.generated(eval_count=1))
            client.generate_json("fixture", SCHEMA)
            request = self.requests[-1]
            body = json.loads(request.data)
            self.assertEqual(body["options"]["num_predict"], maximum)
            self.assertEqual(body["options"]["num_ctx"], 8192)
            self.assertEqual(body["keep_alive"], 0)
            self.assertIs(body["stream"], False)
            self.assertEqual(body["format"], SCHEMA)
            self.assertEqual(request.timeout, 7)
            self.assertEqual(self.requests[-2].timeout, 7)

    def test_incomplete_or_over_budget_generation_is_rejected(self):
        for overrides in ({"done": False}, {"done": None}, {"done": 1},
                          {"done_reason": "length"}, {"eval_count": 513},
                          {"eval_count": -1}, {"eval_count": True}):
            with self.subTest(overrides=overrides):
                self.queue(self.tags())
                self.queue(self.generated(**overrides))
                with self.assertRaises(InferenceError):
                    self.client.generate_json("fixture", SCHEMA)
                self.assertIsNone(self.client.last_generation_receipt)

    def test_runtime_duration_metadata_cannot_be_fabricated_or_nonfinite(self):
        for value in (-1, True, "123", float("nan"), None):
            for operation in ("embed", "generate"):
                with self.subTest(value=value, operation=operation):
                    self.queue(self.tags())
                    self.queue(self.embedded(total_duration=value) if operation == "embed"
                               else self.generated(total_duration=value))
                    with self.assertRaises(InferenceError):
                        if operation == "embed":
                            self.client.embed(["fixture"])
                        else:
                            self.client.generate_json("fixture", SCHEMA)

    def test_missing_server_durations_are_not_replaced_with_canned_values(self):
        self.queue(self.tags())
        response = self.generated()
        for key in ("total_duration", "load_duration", "prompt_eval_duration", "eval_duration"):
            del response[key]
        self.queue(response)
        result = self.client.generate_json("fixture", SCHEMA)
        self.assertEqual(result["_inference_receipt"]["runtime_durations_ns"], {})
        self.assertGreaterEqual(result["_inference_receipt"]["duration_seconds"], 0)

    def test_http_json_size_status_and_response_url_errors_fail_closed(self):
        for body, status, final_url in (
            (b'{"models": [], "models": []}', 200, None),
            (b'{"models": [], "number": 1e400}', 200, None),
            (b"not json", 200, None), (b"\xff", 200, None),
            ([], 200, None), ({"error": "private response body"}, 200, None),
            ({}, 300, None), ({}, 500, None),
            (self.tags(), 200, "https://cloud.invalid/result"),
        ):
            with self.subTest(status=status, final_url=final_url):
                self.queue(body, status, final_url=final_url)
                with self.assertRaises(InferenceError):
                    self.client.check_models()
        self.queue(b"x" * 33)
        with patch.object(self.client, "MAX_RESPONSE_BYTES", 32):
            with self.assertRaisesRegex(InferenceError, "byte limit"):
                self.client.check_models()

    def test_timeouts_never_retry_and_errors_do_not_disclose_bodies_or_prompts(self):
        secret = "PRIVATE-SOURCE-MARKER"
        for error in (socket.timeout(secret), urllib.error.URLError(secret)):
            for operation in ("tags", "embed", "generate"):
                with self.subTest(error=type(error), operation=operation):
                    before = len(self.requests)
                    if operation != "tags":
                        self.queue(self.tags())
                    self.queue(error)
                    try:
                        if operation == "tags":
                            self.client.check_models()
                        elif operation == "embed":
                            self.client.embed([secret])
                        else:
                            self.client.generate_json(secret, SCHEMA)
                    except InferenceError as exc:
                        rendered = "".join(traceback.format_exception(exc))
                        self.assertNotIn(secret, rendered)
                    else:
                        self.fail("transport failure returned a result")
                    self.assertEqual(len(self.requests) - before, 1 if operation == "tags" else 2)
        self.queue(self.tags())
        self.queue(self.generated({"unexpected": secret}))
        with patch("sys.stdout", new_callable=io.StringIO) as stdout, \
             patch("sys.stderr", new_callable=io.StringIO) as stderr:
            with self.assertRaises(InferenceError) as caught:
                self.client.generate_json(secret, SCHEMA)
        self.assertNotIn(secret, str(caught.exception))
        self.assertEqual(stdout.getvalue() + stderr.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
