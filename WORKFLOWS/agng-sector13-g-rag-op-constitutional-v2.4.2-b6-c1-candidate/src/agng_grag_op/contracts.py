"""Digest, evidence, and output-boundary checks shared by every plane."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Iterable


class ContractError(RuntimeError):
    pass


ALLOWED_EVIDENCE_CLASSES = {
    "REGISTRY_LEXICAL",
    "EXCHANGE_OCCURRENCE",
    "SOURCE_EXPLICIT",
    "ASTSP_STRUCTURAL",
    "SSE_RESONANCE_HYPOTHESIS",
    "RASE_SPARK_PROPOSAL",
    "APACHE_SPARK_DERIVATION",
    "SYNTHETIC_INFERENCE",
    "RELATION_UNKNOWN",
}

INFERENCE_EDGE_CLASSES = {
    "SEMANTIC_NEIGHBOR",
    "DERIVED_FROM",
    "SYNTHESIZES",
    "COUNTERPOINT_TO",
    "REMAINDER_OF",
    "RELATION_UNKNOWN",
}


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def canonical_digest(value: object) -> str:
    payload = json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return sha256_bytes(payload)


def assert_digest(value: str, label: str) -> None:
    if len(value) != 64 or any(ch not in "0123456789abcdef" for ch in value):
        raise ContractError(f"{label} must be a lowercase SHA-256 digest")


def assert_no_source_overlap(output: Path, protected_roots: Iterable[Path]) -> None:
    resolved = output.resolve()
    for root in protected_roots:
        protected = root.resolve()
        if resolved == protected or protected in resolved.parents or resolved in protected.parents:
            raise ContractError(f"output overlaps protected root: {protected}")


def validate_node(node: dict) -> None:
    evidence_class = node.get("evidence_class")
    if evidence_class not in ALLOWED_EVIDENCE_CLASSES:
        raise ContractError(f"unknown node evidence class: {evidence_class}")


def validate_edge(edge: dict) -> None:
    evidence_class = edge.get("evidence_class")
    if evidence_class not in ALLOWED_EVIDENCE_CLASSES:
        raise ContractError(f"unknown evidence class: {evidence_class}")
    if edge.get("edge_kind") == "EXPLICIT_RELATION":
        if evidence_class != "SOURCE_EXPLICIT" or edge.get("explicit_in_source") is not True:
            raise ContractError("EXPLICIT_RELATION requires explicit primary-source evidence")
        support = edge.get("support_locators")
        if not isinstance(support, list) or len(support) < 1:
            raise ContractError("EXPLICIT_RELATION requires exact source support locators")
        for locator in support:
            if locator.get("locator_kind") != "SOURCE":
                raise ContractError("explicit relation support must be SOURCE-local")
            if locator.get("offset_unit") != "UTF8_BYTE":
                raise ContractError("explicit relation support must use normalized UTF8_BYTE offsets")
            assert_digest(locator.get("source_span_digest", ""), "explicit source span digest")
    if evidence_class in {"SSE_RESONANCE_HYPOTHESIS", "SYNTHETIC_INFERENCE"}:
        if edge.get("edge_kind") not in INFERENCE_EDGE_CLASSES:
            raise ContractError("inference cannot mint a deterministic or explicit edge")
    if evidence_class == "SSE_RESONANCE_HYPOTHESIS":
        assert_digest(edge.get("model_digest", ""), "semantic edge model_digest")


def require_primary_citations(candidate: dict, node_by_id: dict[str, dict]) -> None:
    claims = candidate.get("claims")
    if not isinstance(claims, list) or not claims:
        raise ContractError("candidate must contain at least one substantive claim")
    for claim in claims:
        claim_text = claim.get("text", claim.get("claim"))
        if not isinstance(claim_text, str) or not claim_text.strip():
            raise ContractError(f"claim has no substantive text: {claim.get('id')}")
        evidence_ids = claim.get("evidence_ids", [])
        if not isinstance(evidence_ids, list) or not evidence_ids:
            raise ContractError(f"claim has no evidence IDs: {claim.get('id')}")
        unknown = [item for item in evidence_ids if item not in node_by_id]
        if unknown:
            raise ContractError(
                f"claim cites unknown evidence: {claim.get('id')} unknown={unknown}"
            )
        evidence = [node_by_id[item] for item in evidence_ids]
        if not any(
            item
            and item.get("evidence_class")
            in {"REGISTRY_LEXICAL", "EXCHANGE_OCCURRENCE", "SOURCE_EXPLICIT", "ASTSP_STRUCTURAL"}
            for item in evidence
        ):
            raise ContractError(f"claim lacks a primary or deterministic citation: {claim.get('id')}")
