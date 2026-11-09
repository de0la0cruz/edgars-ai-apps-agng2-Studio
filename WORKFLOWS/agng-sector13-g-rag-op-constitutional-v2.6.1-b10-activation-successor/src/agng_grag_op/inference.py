"""Constitutional inference engine: loopback Ollama plus Apple MLX."""

from __future__ import annotations

import json
import math
import re
import time
import urllib.request
from dataclasses import dataclass
from http.client import HTTPException

from jsonschema import FormatChecker, validators
from referencing import Registry
from referencing.exceptions import NoSuchResource

from .contracts import canonical_digest, sha256_bytes


class InferenceError(RuntimeError):
    pass


def _assert_loopback(base_url: str) -> None:
    # Match the original spelling, before any URL parser can discard controls,
    # empty queries/fragments, userinfo, or alternate numeric host spellings.
    match = re.fullmatch(
        r"http://(?:127\.0\.0\.1|localhost|\[::1\])(?::([0-9]{1,5}))?/?",
        base_url if isinstance(base_url, str) else "",
    )
    if not match or (match[1] is not None and not 1 <= int(match[1]) <= 65535):
        raise InferenceError("Ollama must use a loopback HTTP endpoint")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise InferenceError("Ollama redirects are forbidden")

    def http_error_302(self, req, fp, code, msg, headers):
        # Reject before urllib even interprets the Location header.
        fp.close()
        raise InferenceError("Ollama redirects are forbidden")

    http_error_301 = http_error_303 = http_error_307 = http_error_308 = http_error_302


def _strict_json_loads(payload: str) -> object:
    def reject_constant(value):
        raise ValueError("non-finite JSON number")

    def finite_float(value):
        result = float(value)
        if not math.isfinite(result):
            raise ValueError("non-finite JSON number")
        return result

    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate JSON key")
            result[key] = value
        return result

    result = json.loads(
        payload, parse_constant=reject_constant, parse_float=finite_float,
        object_pairs_hook=unique_object,
    )
    # Reject lone UTF-16 surrogates before hashing UTF-8 evidence. JSON's parser
    # otherwise accepts them and a later encoding exception can expose content.
    json.dumps(result, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return result


def _assert_utf8(text: str) -> None:
    try:
        text.encode("utf-8")
    except UnicodeError:
        raise InferenceError("inference input must be valid UTF-8 text") from None


def _model_digest(value: str) -> str:
    if not isinstance(value, str):
        raise InferenceError("model digest must be a pinned SHA-256")
    digest = value.removeprefix("sha256:")
    if re.fullmatch(r"[0-9a-f]{64}", digest) is None:
        raise InferenceError("model digest must be a pinned SHA-256")
    return digest


def _deny_schema_resource(uri: str):
    # jsonschema must never turn a schema reference into network/file access.
    raise NoSuchResource(ref=uri)


@dataclass(frozen=True)
class OllamaBinding:
    """Pinned models and proposed execution caps, not host resource safety evidence."""

    base_url: str
    embedding_model: str
    embedding_model_digest: str
    generation_model: str
    generation_model_digest: str
    dimension: int
    embedding_context_tokens: int = 2048
    generation_context_tokens: int = 8192

    def __post_init__(self) -> None:
        for field in ("embedding_context_tokens", "generation_context_tokens"):
            value = getattr(self, field)
            if type(value) is not int or value < 1:
                raise InferenceError(f"{field} must be a positive integer")


class OllamaClient:
    DEFAULT_MAX_TOKENS = 512
    MAX_TOKENS = 1024
    MAX_RESPONSE_BYTES = 16 * 1024 * 1024

    def __init__(
        self, binding: OllamaBinding, timeout_seconds: int = 120,
        *, max_tokens: int = DEFAULT_MAX_TOKENS,
    ):
        _assert_loopback(binding.base_url)
        if type(binding.dimension) is not int or binding.dimension < 1:
            raise InferenceError("embedding dimension is not bound")
        for model, digest in (
            (binding.embedding_model, binding.embedding_model_digest),
            (binding.generation_model, binding.generation_model_digest),
        ):
            if not isinstance(model, str) or not model or any(c.isspace() for c in model):
                raise InferenceError("model name is not bound")
            _model_digest(digest)
        if (
            type(timeout_seconds) not in (int, float)
            or not 0 < timeout_seconds <= 300
        ):
            raise InferenceError("timeout must be positive and at most 300 seconds")
        if type(max_tokens) is not int or not 1 <= max_tokens <= self.MAX_TOKENS:
            raise InferenceError("generation token limit must be between 1 and 1024")
        self.binding = binding
        self.timeout_seconds = timeout_seconds
        self.max_tokens = max_tokens
        # Dedicated opener: never inherit process-global openers or proxy env.
        self._opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), _NoRedirect(),
        )
        self.last_embedding_receipt: dict | None = None
        self.last_generation_receipt: dict | None = None

    def _request(self, path: str, body: dict | None = None) -> dict:
        _assert_loopback(self.binding.base_url)
        if path not in {"/api/tags", "/api/embed", "/api/generate"}:
            raise InferenceError("unsupported Ollama endpoint")
        # Preserve localhost constructor compatibility without relying on DNS.
        base_url = self.binding.base_url.rstrip("/").replace(
            "http://localhost", "http://127.0.0.1", 1,
        )
        request = urllib.request.Request(
            base_url + path,
            data=json.dumps(body, allow_nan=False).encode("utf-8") if body is not None else None,
            headers={"Content-Type": "application/json"},
            method="POST" if body is not None else "GET",
        )
        try:
            with self._opener.open(request, timeout=self.timeout_seconds) as response:
                if not 200 <= response.getcode() < 300:
                    raise InferenceError("Ollama returned an unsuccessful HTTP status")
                if response.geturl() != request.full_url:
                    raise InferenceError("Ollama response URL mismatch")
                raw = response.read(self.MAX_RESPONSE_BYTES + 1)
            if len(raw) > self.MAX_RESPONSE_BYTES:
                raise InferenceError("Ollama response exceeds the byte limit")
            result = _strict_json_loads(raw.decode("utf-8"))
        except (OSError, HTTPException, ValueError, RecursionError):
            # Exception text from transport/JSON may contain private response data.
            raise InferenceError("Ollama request failed or returned invalid JSON") from None
        if not isinstance(result, dict) or "error" in result:
            raise InferenceError("Ollama returned an invalid response envelope")
        return result

    def _post(self, path: str, body: dict) -> dict:
        return self._request(path, body)

    def _check_models(self, roles: tuple[str, ...]) -> dict:
        response = self._request("/api/tags")
        models = response.get("models")
        if not isinstance(models, list) or any(not isinstance(item, dict) for item in models):
            raise InferenceError("Ollama returned an invalid model inventory")
        checked = {}
        for role in roles:
            model = getattr(self.binding, f"{role}_model")
            digest = getattr(self.binding, f"{role}_model_digest")
            matches = [item for item in models if model in (item.get("name"), item.get("model"))]
            if len(matches) != 1:
                raise InferenceError("pinned Ollama model is missing or ambiguous")
            item = matches[0]
            if any(item[key] != model for key in ("name", "model") if key in item):
                raise InferenceError("Ollama model inventory identity mismatch")
            if item.get("remote_host") or item.get("remote_model"):
                raise InferenceError("remote Ollama models are forbidden")
            if _model_digest(item.get("digest")) != _model_digest(digest):
                raise InferenceError("pinned Ollama model digest mismatch")
            checked[role] = {"model": model, "model_digest": digest}
        return checked

    def check_models(self) -> dict:
        """Read and verify both pins; this never pulls or invokes a model.

        This check is not cached: each inference call rechecks its relevant pin.
        """
        return self._check_models(("embedding", "generation"))

    @staticmethod
    def validate_prompt_budget(prompt: str, *, context_tokens: int, max_tokens: int) -> dict:
        """The same conservative guard for assembly and transport, no cap raise."""
        if not isinstance(prompt, str):
            raise InferenceError("generation requires a string prompt")
        _assert_utf8(prompt)
        if (type(context_tokens) is not int or context_tokens < 1
                or type(max_tokens) is not int or not 1 <= max_tokens <= OllamaClient.MAX_TOKENS):
            raise InferenceError("invalid generation context or output allowance")
        size = len(prompt.encode("utf-8"))
        if size + max_tokens > context_tokens:
            raise InferenceError("generation prompt and token limit exceed the context cap")
        return {"promptUtf8Bytes": size, "contextTokens": context_tokens,
                "outputTokenReserve": max_tokens, "promptByteAllowance": context_tokens - max_tokens,
                "measurementMethod": "CONSERVATIVE_UTF8_BYTES_NOT_TOKENIZER",
                "fits": True}

    @staticmethod
    def _receipt(
        response: dict, model: dict, prompt: object, output: object,
        started: float, inference_started: float, inference_finished: float,
        *, context_tokens: int,
    ) -> dict:
        durations = {}
        for key in ("total_duration", "load_duration", "prompt_eval_duration", "eval_duration"):
            if key in response:
                value = response[key]
                if type(value) is not int or value < 0:
                    raise InferenceError("Ollama returned invalid runtime duration metadata")
                durations[key] = value
        return {
            **model,
            "prompt_digest": canonical_digest(prompt),
            "output_digest": canonical_digest(output),
            "duration_seconds": inference_finished - inference_started,
            "total_duration_seconds": time.perf_counter() - started,
            "runtime_durations_ns": durations,
            "context_tokens": context_tokens,
            "keep_alive": 0,
            # Request configuration is not an observation of model residency.
            "release_status": "REQUESTED_NOT_MEASURED",
        }

    def embed(self, texts: list[str]) -> list[list[float]]:
        self.last_embedding_receipt = None
        if not isinstance(texts, list) or not texts or any(not isinstance(text, str) for text in texts):
            raise InferenceError("embedding input must be a nonempty string batch")
        for text in texts:
            _assert_utf8(text)
        started = time.perf_counter()
        model = self._check_models(("embedding",))["embedding"]
        inference_started = time.perf_counter()
        response = self._post(
            "/api/embed",
            {
                "model": self.binding.embedding_model,
                "input": texts,
                "truncate": False,
                "options": {"num_ctx": self.binding.embedding_context_tokens},
                "keep_alive": 0,
            },
        )
        inference_finished = time.perf_counter()
        if response.get("model") != model["model"]:
            raise InferenceError("Ollama returned a different embedding model")
        vectors = response.get("embeddings")
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise InferenceError("Ollama returned an invalid embedding batch")
        for vector in vectors:
            if not isinstance(vector, list) or len(vector) != self.binding.dimension:
                raise InferenceError("embedding dimension drift")
            try:
                valid = all(type(value) in (int, float) and math.isfinite(value) for value in vector)
            except OverflowError:
                valid = False
            if not valid:
                raise InferenceError("embedding contains a non-numeric or non-finite value")
            if not any(value != 0 for value in vector):
                raise InferenceError("zero-norm embedding")
        self.last_embedding_receipt = self._receipt(
            response, model, texts, vectors, started, inference_started, inference_finished,
            context_tokens=self.binding.embedding_context_tokens,
        )
        return vectors

    def generate_json(self, prompt: str, json_schema: dict) -> dict:
        """Validate the model object before adding the reserved receipt field.

        output_digest covers the validated object without the receipt;
        response_digest covers the exact UTF-8 model response string. Durations
        are observed wall time and, when supplied, Ollama's nanosecond metrics.
        """
        self.last_generation_receipt = None
        if not isinstance(prompt, str) or not isinstance(json_schema, dict):
            raise InferenceError("generation requires a string prompt and an object schema")
        self.validate_prompt_budget(prompt, context_tokens=self.binding.generation_context_tokens,
                                    max_tokens=self.max_tokens)
        try:
            schema = _strict_json_loads(json.dumps(json_schema, allow_nan=False))
            validator_class = (
                validators.validator_for(schema, default=None)
                if "$schema" in schema else validators.validator_for(schema)
            )
            if validator_class is None:
                raise ValueError("unsupported schema dialect")
            validator_class.check_schema(schema)
            validator = validator_class(
                schema, format_checker=FormatChecker(),
                registry=Registry(retrieve=_deny_schema_resource),
            )
        except Exception:
            raise InferenceError("invalid generation JSON schema") from None
        started = time.perf_counter()
        model = self._check_models(("generation",))["generation"]
        inference_started = time.perf_counter()
        response = self._post(
            "/api/generate",
            {
                "model": self.binding.generation_model,
                "prompt": prompt,
                "format": schema,
                "stream": False,
                "options": {
                    "num_predict": self.max_tokens,
                    "num_ctx": self.binding.generation_context_tokens,
                },
                "keep_alive": 0,
            },
        )
        inference_finished = time.perf_counter()
        if response.get("model") != model["model"]:
            raise InferenceError("Ollama returned a different generation model")
        if response.get("done") is not True or response.get("done_reason") == "length":
            raise InferenceError("Ollama generation did not complete within the token limit")
        if "eval_count" in response and (
            type(response["eval_count"]) is not int
            or not 0 <= response["eval_count"] <= self.max_tokens
        ):
            raise InferenceError("Ollama returned an invalid generation token count")
        try:
            raw = response["response"]
            if not isinstance(raw, str):
                raise ValueError("response must be a string")
            result = _strict_json_loads(raw)
            if not isinstance(result, dict) or "_inference_receipt" in result:
                raise ValueError("response must be an object without reserved metadata")
            validator.validate(result)
        except Exception:
            # Never include a ValidationError, instance, or model text in logs.
            raise InferenceError("Ollama output failed strict JSON schema validation") from None
        receipt = self._receipt(
            response, model, prompt, result, started, inference_started, inference_finished,
            context_tokens=self.binding.generation_context_tokens,
        )
        receipt["response_digest"] = sha256_bytes(raw.encode("utf-8"))
        receipt["max_tokens"] = self.max_tokens
        self.last_generation_receipt = receipt
        result["_inference_receipt"] = dict(receipt)
        return result


class MlxKernel:
    """Dense numerical kernels; MLX is mandatory and never an authority."""

    @staticmethod
    def canary() -> dict:
        import mlx.core as mx

        left = mx.array([1.0, 2.0, 3.0])
        right = mx.array([3.0, 2.0, 1.0])
        value = mx.sum(left * right)
        mx.eval(value)
        observed = float(value.item())
        if observed != 10.0:
            raise InferenceError("MLX canary returned the wrong value")
        return {"status": "PASS", "value": observed}

    @staticmethod
    def normalize(vectors: list[list[float]]) -> list[list[float]]:
        import mlx.core as mx

        matrix = mx.array(vectors)
        norms = mx.sqrt(mx.sum(matrix * matrix, axis=1, keepdims=True))
        if bool(mx.any(norms == 0).item()):
            raise InferenceError("zero-norm embedding")
        normalized = matrix / norms
        mx.eval(normalized)
        return normalized.tolist()

    @staticmethod
    def cosine_matrix(vectors: list[list[float]]) -> list[list[float]]:
        import mlx.core as mx

        normalized = mx.array(MlxKernel.normalize(vectors))
        matrix = normalized @ mx.transpose(normalized)
        mx.eval(matrix)
        return matrix.tolist()
