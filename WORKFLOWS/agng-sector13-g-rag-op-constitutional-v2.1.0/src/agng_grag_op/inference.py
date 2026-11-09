"""Constitutional inference engine: loopback Ollama plus Apple MLX."""

from __future__ import annotations

import json
import math
import urllib.request
from dataclasses import dataclass
from urllib.parse import urlparse

from .contracts import canonical_digest


class InferenceError(RuntimeError):
    pass


def _assert_loopback(base_url: str) -> None:
    parsed = urlparse(base_url)
    if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise InferenceError("Ollama must use a loopback HTTP endpoint")


@dataclass(frozen=True)
class OllamaBinding:
    base_url: str
    embedding_model: str
    embedding_model_digest: str
    generation_model: str
    generation_model_digest: str
    dimension: int


class OllamaClient:
    def __init__(self, binding: OllamaBinding, timeout_seconds: int = 120):
        _assert_loopback(binding.base_url)
        if binding.dimension < 1:
            raise InferenceError("embedding dimension is not bound")
        self.binding = binding
        self.timeout_seconds = timeout_seconds

    def _post(self, path: str, body: dict) -> dict:
        request = urllib.request.Request(
            self.binding.base_url.rstrip("/") + path,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=self.timeout_seconds) as response:
            return json.loads(response.read().decode("utf-8"))

    def embed(self, texts: list[str]) -> list[list[float]]:
        response = self._post(
            "/api/embed",
            {"model": self.binding.embedding_model, "input": texts},
        )
        vectors = response.get("embeddings")
        if not isinstance(vectors, list) or len(vectors) != len(texts):
            raise InferenceError("Ollama returned an invalid embedding batch")
        for vector in vectors:
            if len(vector) != self.binding.dimension:
                raise InferenceError("embedding dimension drift")
            if not all(math.isfinite(float(value)) for value in vector):
                raise InferenceError("embedding contains a non-finite value")
        return vectors

    def generate_json(self, prompt: str, json_schema: dict) -> dict:
        response = self._post(
            "/api/generate",
            {
                "model": self.binding.generation_model,
                "prompt": prompt,
                "format": json_schema,
                "stream": False,
            },
        )
        result = json.loads(response["response"])
        result["_inference_receipt"] = {
            "model": self.binding.generation_model,
            "model_digest": self.binding.generation_model_digest,
            "prompt_digest": canonical_digest(prompt),
        }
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
