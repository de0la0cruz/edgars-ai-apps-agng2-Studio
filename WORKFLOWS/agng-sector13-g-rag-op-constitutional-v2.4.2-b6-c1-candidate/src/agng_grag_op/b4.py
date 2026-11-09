"""B4 source-backed inference, with an ephemeral, revision-scoped LlamaIndex.

This is a read/compute slice, not graph admission, an A0 audit, or registration.
It never opens a durable store. Source text is private input, never telemetry.
"""
from __future__ import annotations

import copy
import json
import math
from pathlib import Path

from .contracts import canonical_digest, sha256_bytes, sha256_file
from .inference import MlxKernel, OllamaBinding, OllamaClient
from .b4_prompts import pack_evidence, candidate_prompt, critique_prompt


class B4Error(RuntimeError):
    pass


def normalize(vectors):
    output = MlxKernel.normalize(vectors)
    if any(not all(math.isfinite(v) for v in row) or not any(v != 0 for v in row) for row in output):
        raise B4Error("MLX_NORMALIZATION_NONFINITE_OR_ZERO")
    return output


def load_source_records(projection: dict, *, expected_run: str,
                        expected_snapshot: str, source_root: Path) -> list[dict]:
    """Use ONLY selected, whole-file-pinned revisions and exact UTF8 spans."""
    if projection.get("run_id") != expected_run:
        raise B4Error("RUN_MISMATCH")
    snapshot = projection["graph_snapshot"]
    if canonical_digest(snapshot) != expected_snapshot:
        raise B4Error("SNAPSHOT_MISMATCH")
    source = projection["input_pins"]["source_revision"]
    path = Path(source["path"]).resolve()
    root = source_root.resolve()
    if root not in path.parents or sha256_file(path) != source["sha256"]:
        raise B4Error("SELECTED_SOURCE_REVISION_MISMATCH")
    raw = path.read_bytes()
    if len(raw) != source["bytes"]:
        raise B4Error("SOURCE_LENGTH_MISMATCH")
    raw.decode("utf-8", errors="strict")
    records = []
    seen = set()
    for node in snapshot["nodes"]:
        if node["id"] in seen or node["snapshot_id"] != snapshot["snapshot_id"]:
            raise B4Error("DUPLICATE_OR_CROSS_SNAPSHOT_NODE")
        seen.add(node["id"])
        loc = node["locator"]
        # Registry/proposal metadata is not a primary passage. Never embed its ID.
        if loc.get("locator_kind") != "SOURCE":
            continue
        if (loc.get("revision_id") != source["revision_id"]
                or loc.get("offset_unit") != "UTF8_BYTE"
                or loc.get("relative_path") != path.relative_to(root).as_posix()):
            raise B4Error("SOURCE_LOCATOR_SCOPE_MISMATCH")
        start, end = loc["start_byte"], loc["end_byte"]
        if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(raw):
            raise B4Error("SOURCE_SPAN_BOUNDS")
        span = raw[start:end]
        text = span.decode("utf-8", errors="strict")
        if (sha256_bytes(span) != loc["source_span_digest"]
                or sha256_bytes(span) != loc["content_digest"]):
            raise B4Error("SOURCE_SPAN_DIGEST_MISMATCH")
        start_line = raw[:start].count(b"\n") + 1
        end_line = raw[:end - 1].count(b"\n") + 1
        if (start_line, end_line) != (loc["start_line"], loc["end_line"]):
            raise B4Error("SOURCE_LINE_MISMATCH")
        records.append({"id": node["id"], "text": text,
                        "evidence_class": node["evidence_class"],
                        "locator": copy.deepcopy(loc), "run_id": expected_run,
                        "snapshot_sha256": expected_snapshot,
                        "source_sha256": source["sha256"]})
    if not records or len(records) > 240 or sum(len(r["text"].encode()) for r in records) > 131072:
        raise B4Error("SOURCE_RECORD_BUDGET_OR_ABSENT")
    return records


def pinned_llama_embed(client: OllamaClient):
    from llama_index.core.embeddings import BaseEmbedding
    from pydantic import PrivateAttr

    class PinnedOllamaEmbedding(BaseEmbedding):
        _client: object = PrivateAttr()

        def __init__(self):
            super().__init__(model_name=client.binding.embedding_model,
                             embed_batch_size=8)
            self._client = client

        def _get_text_embedding(self, text):
            return normalize(self._client.embed([text]))[0]

        def _get_query_embedding(self, query):
            return self._get_text_embedding(query)

        async def _aget_query_embedding(self, query):
            return self._get_query_embedding(query)

    return PinnedOllamaEmbedding()


class B4Runtime:
    """One maintained implementation used by both selected runtime and proofs."""

    def __init__(self, records: list[dict], binding: OllamaBinding, *,
                 run_id: str, snapshot_sha256: str, before_call,
                 client=None):
        self.records = copy.deepcopy(records)
        self.binding = binding
        self.run_id = run_id
        self.snapshot_sha256 = snapshot_sha256
        self.before_call = before_call
        self.client = client or OllamaClient(binding, timeout_seconds=120)
        self._vectors = None
        self._retrievals = {}
        self._candidates = {}
        self._candidate_contexts = {}
        self.calls = []
        self.prompt_measurements = []
        self.current_phase = "NOT_STARTED"
        if not records or len({r["id"] for r in records}) != len(records):
            raise B4Error("EMPTY_OR_DUPLICATE_SOURCE_RECORDS")
        if any(r["run_id"] != run_id or r["snapshot_sha256"] != snapshot_sha256
               for r in records):
            raise B4Error("RECORD_SCOPE_MISMATCH")

    def _before(self, phase):
        self.current_phase = phase
        self.before_call(phase)

    def _prompt_preflight(self, phase, prompt):
        self.current_phase = phase + "_PROMPT_PREFLIGHT"
        metadata = OllamaClient.validate_prompt_budget(
            prompt, context_tokens=self.binding.generation_context_tokens,
            max_tokens=getattr(self.client, "max_tokens", OllamaClient.DEFAULT_MAX_TOKENS))
        self.prompt_measurements.append({"phase": phase, **metadata,
                                         "promptSha256": sha256_bytes(prompt.encode("utf-8"))})

    def redacted_progress(self):
        return {"currentPhase": self.current_phase, "completedCalls": copy.deepcopy(self.calls),
                "promptMeasurements": copy.deepcopy(self.prompt_measurements),
                "incompletePhaseOutcome": "NOT_PROVEN_BY_COMPLETED_CALLS",
                "containsSourceOrCandidateProse": False}

    def embedding_rows(self, snapshot=None):
        if snapshot is not None and canonical_digest(snapshot) != self.snapshot_sha256:
            raise B4Error("SNAPSHOT_MISMATCH")
        if self._vectors is None:
            self._vectors = []
            for offset in range(0, len(self.records), 8):
                texts = [r["text"] for r in self.records[offset:offset + 8]]
                self._before("SOURCE_EMBEDDING")
                vectors = normalize(self.client.embed(texts))
                self._vectors.extend(vectors)
                self.calls.append({"phase": "SOURCE_EMBEDDING", "count": len(texts),
                                   "input_sha256": canonical_digest(texts),
                                   "output_sha256": canonical_digest(vectors)})
        return [{"id": r["id"], "vector": vector,
                 "model_digest": self.binding.embedding_model_digest,
                 "source_span_digest": r["locator"]["source_span_digest"],
                 "revision_id": r["locator"]["revision_id"],
                 "run_id": self.run_id, "snapshot_sha256": self.snapshot_sha256,
                 "evidence_class": r["evidence_class"]}
                for r, vector in zip(self.records, self._vectors, strict=True)]

    def retrieve_asrr(self, request: dict, snapshot=None):
        from llama_index.core import VectorStoreIndex
        from llama_index.core.schema import QueryBundle, TextNode
        if request.get("run_id") != self.run_id:
            raise B4Error("QUERY_RUN_MISMATCH")
        if snapshot is not None and canonical_digest(snapshot) != self.snapshot_sha256:
            raise B4Error("QUERY_SNAPSHOT_MISMATCH")
        question = request.get("question", "")
        limit = request.get("max_resonance_neighbors", 4)
        if not isinstance(question, str) or not question.strip() or len(question) > 8000:
            raise B4Error("QUERY_EMPTY_OR_TOO_LARGE")
        if type(limit) is not int or not 1 <= limit <= 24:
            raise B4Error("QUERY_LIMIT")
        allowed = request.get("evidence_ids", [r["id"] for r in self.records])
        if not allowed or not set(allowed) <= {r["id"] for r in self.records}:
            raise B4Error("UNSELECTED_EVIDENCE")
        rows = self.embedding_rows(snapshot)
        selected = {r["id"]: r for r in self.records if r["id"] in allowed}
        nodes = [TextNode(id_=r["id"], text=selected[r["id"]]["text"],
                          embedding=r["vector"])
                 for r in rows if r["id"] in selected]
        # Explicit local embedding implementation prevents LlamaIndex defaulting
        # to OpenAI. Precomputed vectors and QueryBundle avoid hidden calls.
        index = VectorStoreIndex(nodes, embed_model=pinned_llama_embed(self.client),
                                 transformations=[], show_progress=False)
        self._before("QUERY_EMBEDDING")
        vector = normalize(self.client.embed([question]))[0]
        hits = index.as_retriever(similarity_top_k=min(limit, len(nodes))).retrieve(
            QueryBundle(query_str=question, embedding=vector))
        if not hits or any(h.node.node_id not in selected or not math.isfinite(h.score) for h in hits):
            raise B4Error("EMPTY_OR_INVALID_ASRR_RESULT")
        result = {"mode": "SOURCE_BACKED_QUERY_LLAMA_INDEX_EPHEMERAL",
                  "run_id": self.run_id, "snapshot_sha256": self.snapshot_sha256,
                  "query_sha256": canonical_digest(question),
                  "model_digest": self.binding.embedding_model_digest,
                  "seed_ids": [h.node.node_id for h in hits],
                  "records": [{**copy.deepcopy(selected[h.node.node_id]), "score": h.score}
                              for h in hits],
                  "fullFiveResultBarrierClosed": False, "durableStoreWrite": False}
        digest = canonical_digest(result)
        self._retrievals[digest] = question
        self.calls.append({"phase": "QUERY_RETRIEVAL", "input_sha256": canonical_digest(request),
                           "output_sha256": digest})
        return result

    def weave(self, state: dict, actor="MINI/C0"):
        if actor != "MINI/C0":
            raise B4Error("WEAVE_ACTOR_MISMATCH")
        retrieval = state["subgraph"]
        digest = canonical_digest(retrieval)
        if digest not in self._retrievals:
            raise B4Error("UNRECONCILED_RETRIEVAL_NOT_PROCESS_LOCAL")
        self.current_phase = "CANDIDATE_EVIDENCE_PACKING"
        context, selected, scope = pack_evidence(retrieval["records"])
        ids = scope["includedEvidenceIds"]
        schema = {"type": "object", "additionalProperties": False,
                  "required": ["claims", "remainder"], "properties": {
            "claims": {"type": "array", "minItems": 1, "maxItems": 3, "items": {
                "type": "object", "additionalProperties": False,
                "required": ["text", "evidence_ids"], "properties": {
                    "text": {"type": "string", "minLength": 12, "maxLength": 1200},
                    "evidence_ids": {"type": "array", "minItems": 1, "uniqueItems": True,
                                     "items": {"type": "string", "enum": ids}}}}},
            "remainder": {"type": "string", "minLength": 8, "maxLength": 1600}}}
        prompt = candidate_prompt(self._retrievals[digest], context, scope)
        self._prompt_preflight("CANDIDATE_GENERATION", prompt)
        self._before("CANDIDATE_GENERATION")
        output = self.client.generate_json(prompt, schema)
        from jsonschema import validate
        validate({k: v for k, v in output.items() if k != "_inference_receipt"}, schema)
        if any(not c["text"].strip() for c in output["claims"]):
            raise B4Error("EMPTY_CLAIM")
        for i, claim in enumerate(output["claims"]):
            claim["id"] = f"claim-{i + 1}"
            claim["citations"] = [copy.deepcopy(r["locator"]) for r in selected
                                  if r["id"] in claim["evidence_ids"]]
        candidate = {**output, "actor": actor, "run_id": self.run_id,
                     "status": "PROPOSED_NON_CANONICAL_B4_CANARY_NOT_FINAL",
                     "snapshot_sha256": self.snapshot_sha256, "retrieval_sha256": digest,
                     "fullFiveResultBarrierClosed": False, "auditPassed": False,
                     "evidence_scope": scope}
        candidate_digest = canonical_digest(candidate)
        self._candidates[candidate_digest] = copy.deepcopy(candidate)
        self._candidate_contexts[candidate_digest] = copy.deepcopy(context)
        self.calls.append({"phase": "CANDIDATE_GENERATION", "input_sha256": canonical_digest(prompt),
                           "output_sha256": canonical_digest(candidate)})
        return candidate

    def critique(self, state: dict, actor="MODEL"):
        candidate = state["candidate"]
        digest = canonical_digest(candidate)
        if digest not in self._candidates:
            raise B4Error("CANDIDATE_NOT_PROCESS_LOCAL_OR_CHANGED")
        retrieval = state["subgraph"]
        if canonical_digest(retrieval) != candidate["retrieval_sha256"]:
            raise B4Error("CRITIQUE_CONTEXT_MISMATCH")
        schema = {"type": "object", "additionalProperties": False,
                  "required": ["findings", "limitations"], "properties": {
            "findings": {"type": "array", "minItems": 1, "maxItems": 3, "items": {
                "type": "object", "additionalProperties": False,
                "required": ["claim_id", "assessment", "reason"], "properties": {
                    "claim_id": {"enum": [c["id"] for c in candidate["claims"]]},
                    "assessment": {"enum": ["SUPPORTED", "PARTIAL", "UNSUPPORTED"]},
                    "reason": {"type": "string", "minLength": 12, "maxLength": 1000}}}},
            "limitations": {"type": "string", "minLength": 8, "maxLength": 1000}}}
        prompt = critique_prompt(candidate["claims"], self._candidate_contexts[digest],
                                 candidate["evidence_scope"])
        self._prompt_preflight("CRITIQUE_GENERATION", prompt)
        self._before("CRITIQUE_GENERATION")
        result = self.client.generate_json(prompt, schema)
        from jsonschema import validate
        validate({k: v for k, v in result.items() if k != "_inference_receipt"}, schema)
        result.update({"actor": "MODEL", "requested_actor": actor,
                       "candidate_sha256": digest, "run_id": self.run_id,
                       "independentA0Audit": False, "approval": False,
                       "evidence_scope": copy.deepcopy(candidate["evidence_scope"])})
        self.calls.append({"phase": "CRITIQUE_GENERATION", "input_sha256": canonical_digest(prompt),
                           "output_sha256": canonical_digest(result)})
        return result
